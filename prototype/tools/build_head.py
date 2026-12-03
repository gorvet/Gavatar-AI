"""Builds the particle head from the frontal + profile photo pair.

Volume, two surfaces: a face half-ellipsoid whose width follows the measured jaw line and whose
front follows the profile silhouette, and a head / hair / neck ellipse behind and around it.
Nose, eye sockets, brow, lips and chin are local relief, never part of the row shape (a relief that
spans the whole row wraps rings round the cheeks).

Outputs (public/):
  head_pos.bin   float32 x,y,z per particle (world units)
  head_attr.bin  uint8 x12: nx ny nz tone seed size upper jaw corner freedom kind aux
  head_meta.json counts and mouth landmarks for the shader rig

Run:  python tools/build_head.py   (from the tools/ folder)
"""
import json

import numpy as np
from PIL import Image, ImageFilter

from head_common import *

TARGET = 150_000
CANDIDATES_PER_ROW = 2400
rng = np.random.default_rng(4812)

front_img, side_img = load_panels()
FRONT = np.asarray(front_img).astype(np.float32) / 255
SIDE = np.asarray(side_img).astype(np.float32) / 255
HEIGHT = FRONT.shape[0]
front_mask = opened(solid_mask(front_img))
side_mask = opened(solid_mask(side_img))
ROWS = np.arange(HEIGHT, dtype=np.float64)

# ---------------------------------------------------------------- profile curves
side_front, side_back = row_extents(side_mask)
side_front, side_back = fill_nan(side_front), fill_nan(side_back)
side_row = front_to_side_row(ROWS)
zf = smooth1d((EAR_X - np.interp(side_row, ROWS, side_front)) / SIDE_SCALE, 1.5)
zb = smooth1d((EAR_X - np.interp(side_row, ROWS, side_back)) / SIDE_SCALE, 6)

left, right = row_extents(front_mask, skip=0)
left, right = fill_nan(left), fill_nan(right)
hw_head = smooth1d(np.maximum(right - FRONT_CX, FRONT_CX - left), 9)   # skull + hair + neck silhouette


def P(curve, y):
    return np.interp(y, ROWS, curve)


def smoothstep(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def gauss(v, centre, width):
    return np.exp(-((v - centre) / width) ** 2)


# Nose: protrusion of the profile line over the straight plane brow -> upper lip.
NOSE_TOP, NOSE_END = 350, 478
plane = np.interp(ROWS, [NOSE_TOP, NOSE_END], [zf[NOSE_TOP], zf[NOSE_END]])
nose = smooth1d(np.where((ROWS >= NOSE_TOP) & (ROWS <= NOSE_END), np.maximum(zf - plane, 0), 0), 2)
nose_w = smooth1d(np.interp(ROWS, [350, 400, 430, 455, 468, 478], [14, 16, 18, 30, 26, 12]), 4)
zf_no_nose = zf - nose
# Lips and chin protrude a few pixels over the smooth face plane. That residual is applied only
# along the midline.
plane_face = smooth1d(zf_no_nose, 22)
residual = np.where((ROWS > 470) & (ROWS < 622), zf_no_nose - plane_face, 0)
residual_w = np.interp(ROWS, [470, 520, 545, 600, 620], [38, 44, 40, 34, 28])

# ---- face surface: front half-ellipsoid whose width follows the real jaw line (measured on the photo)
FACE_ROWS = [245, 275, 300, 350, 400, 430, 450, 475, 500, 525, 550, 570, 585, 597, 605]
FACE_HALF = [105, 122, 137, 154, 160, 159, 155, 150, 142, 131, 114, 95, 72, 43, 4]
face_top, face_bottom = 245, 606
hw_face = np.interp(ROWS, FACE_ROWS, FACE_HALF)
z_front_face = plane_face   # smooth plane only: lips and chin come from `residual` below, counting them here too doubled the chin
z_back_face = 10 + 110 * smoothstep(520, 600, ROWS)                 # jaw / chin ellipsoid gets shallower, ends at the throat
zc_face, hd_face = (z_front_face + z_back_face) / 2, (z_front_face - z_back_face) / 2

# ---- head surface: skull, hair, neck and shoulders. Behind the chin it sits slightly back so the jaw reads in front of it
z_front_head = smooth1d(zf_no_nose, 18)
z_front_head = z_front_head - 55 * smoothstep(500, 570, ROWS) * (1 - smoothstep(600, 640, ROWS))
zc_head, hd_head = (z_front_head + zb) / 2, (z_front_head - zb) / 2


def bumps(dx, y):
    """Relief added to the face's front surface, in pixels (dx is offset from the midline)."""
    g = lambda cx, cy, sx, sy: np.exp(-((dx - cx) / sx) ** 2 - ((y - cy) / sy) ** 2)
    relief = P(nose, y) * np.exp(-(dx / P(nose_w, y)) ** 2)
    relief += P(residual, y) * np.exp(-(dx / P(residual_w, y)) ** 2)               # lips + chin
    # Preserve the measured profile at the midline after smoothing the broad face plane.
    correction = zf - plane_face - nose - residual
    relief += P(correction, y) * np.exp(-(dx / 48) ** 2)
    # Off-centre relief is what keeps depth between forehead, eyes and cheekbones when the head turns 50-80 degrees.
    # The light is nearly flat now, so these can be deeper without bringing back the drooping-lid shading.
    relief += 10 * np.exp(-(dx / 118) ** 4) * np.exp(-((y - 328) / 13) ** 2)        # brow ridge
    relief -= 9 * (g(-80, 362, 38, 24) + g(80, 362, 38, 24))                          # eye sockets
    relief += 11 * (g(-115, 440, 36, 34) + g(115, 440, 36, 34))                       # cheekbones
    relief += 6 * g(0, 280, 95, 42)                                                   # forehead roundness
    return relief


class Section:
    """Row cross-section: x = hw sin(t), z = zc + hd cos(t), optionally with facial relief on the front."""

    def __init__(self, hw, zc, hd, relief):
        self.hw, self.zc, self.hd, self.relief = hw, zc, hd, relief

    def point(self, y, theta):
        c, s = np.cos(theta), np.sin(theta)
        dx = P(self.hw, y) * s
        z = P(self.zc, y) + P(self.hd, y) * c
        if self.relief:
            z = z + np.clip(c, 0, 1) ** 2 * bumps(dx, y)
        return FRONT_CX + dx, z

    def arclength(self, y, theta, d=0.01):
        xa, za = self.point(y, theta + d)
        xb, zb_ = self.point(y, theta - d)
        return np.hypot(xa - xb, za - zb_) / (2 * d)

    def normals(self, y, theta):
        e, d = 4.0, 0.004
        x1, z1 = self.point(y + e, theta); x0, z0 = self.point(y - e, theta)
        xa, za = self.point(y, theta + d); xb, zb_ = self.point(y, theta - d)
        dy = np.stack([(x1 - x0) / 2, np.full_like(y, e), (z1 - z0) / 2], 1)
        dt = np.stack([(xa - xb) / 2, np.zeros_like(y), (za - zb_) / 2], 1)
        n = np.cross(dt, dy)
        x, z = self.point(y, theta)
        out = np.stack([x - FRONT_CX, np.zeros_like(y), z - P(self.zc, y)], 1)
        n[(n * out).sum(1) < 0] *= -1
        n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-9
        n[:, 1] *= -1                           # image rows grow downward, world y grows upward
        return n


FACE = Section(hw_face, zc_face, hd_face, True)
HEAD = Section(hw_head, zc_head, hd_head, False)


# ---------------------------------------------------------------- photo sampling
def bilinear(image, x, y):
    x = np.clip(x, 0, image.shape[1] - 1.001); y = np.clip(y, 0, image.shape[0] - 1.001)
    x0 = x.astype(int); y0 = y.astype(int); fx = (x - x0)[:, None]; fy = (y - y0)[:, None]
    a = image[y0, x0]; b = image[y0, x0 + 1]; c = image[y0 + 1, x0]; d = image[y0 + 1, x0 + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


lum_w = np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)


def blurred_luma(image, radius):
    lum_map = image @ lum_w
    blurred = np.asarray(Image.fromarray((lum_map * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(radius))).astype(np.float32) / 255
    return lum_map, blurred


def enhanced(image, radius):
    # strong unsharp mask so brows, lashes, nostrils, lip line and hair strands survive the particle sampling
    lum_map, blurred = blurred_luma(image, radius)
    return np.clip(lum_map + 1.3 * (lum_map - blurred), 0, 1)


def contrast(image, radius):
    # where the photo has detail (lashes, brows, nostrils, lip line, jaw edge) the cloud should be denser
    lum_map, blurred = blurred_luma(image, radius)
    detail_map = np.clip(np.abs(lum_map - blurred) / 0.12, 0, 1)
    return np.asarray(Image.fromarray((detail_map * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.5))).astype(np.float32) / 255


FRONT_LUM, SIDE_LUM = enhanced(FRONT, 5), enhanced(SIDE, 5)
FRONT_DETAIL = contrast(FRONT, 5)
wall = np.median(np.concatenate([FRONT[:40, :40].reshape(-1, 3), FRONT[:40, -40:].reshape(-1, 3)]), axis=0)
DS_REF = 600.0   # arc-length weight reference, shared by both surfaces so their densities stay comparable


def sample_surface(section, y_range, theta_range, keep_rule=None):
    candidates = int((y_range[1] - y_range[0]) * CANDIDATES_PER_ROW)
    y = rng.uniform(*y_range, candidates)
    theta = rng.uniform(*theta_range, candidates)
    ds = section.arclength(y, theta)
    x, z = section.point(y, theta)
    dx = x - FRONT_CX
    facing = np.cos(theta)                      # >0 looks at the camera
    front_rgb = bilinear(FRONT, x, y)
    side_x = EAR_X - z * SIDE_SCALE
    side_rgb = bilinear(SIDE, side_x, front_to_side_row(y))
    blend = smoothstep(0.25, 0.65, facing)[:, None]
    wall_front = np.linalg.norm(front_rgb - wall, axis=1) < 0.2
    wall_side = np.linalg.norm(side_rgb - wall, axis=1) < 0.2
    # Pockets between hair and jaw show the studio wall. Facing the camera they stay empty (that shapes
    # the jaw); on oblique surface they are cheek the frontal photo cannot see: borrow the profile photo.
    oblique_pocket = wall_front & (facing > 0.3) & (facing <= 0.55)
    pocket_empty = (wall_front & (facing > 0.55)) | (wall_side & (facing <= 0.3)) | (oblique_pocket & wall_side)
    blend = np.where(oblique_pocket[:, None], 0.0, blend)
    lum = (bilinear(FRONT_LUM[..., None], x, y)[:, 0] * blend[:, 0]
           + bilinear(SIDE_LUM[..., None], side_x, front_to_side_row(y))[:, 0] * (1 - blend[:, 0]))
    fr, fg, fb = front_rgb[:, 0], front_rgb[:, 1], front_rgb[:, 2]
    cyan = np.clip((fb - fr) * 2.4 - 0.08, 0, 1) * (fg > fr * 1.1) * (y > 600) * (facing > 0.2)   # jacket trim / pin

    face_zone = np.exp(-(((dx) / 175) ** 4) - ((y - 450) / 190) ** 4)
    detail = (gauss(dx, -76, 60) + gauss(dx, 76, 60)) * gauss(y, 360, 26) * 1.2        # eyes
    detail += gauss(dx, 0, 85) * gauss(y, 523, 34) * 1.4                                  # lips
    detail += gauss(dx, 0, 55) * gauss(y, 440, 50) * 0.6                                  # nose
    detail += (gauss(dx, -80, 90) + gauss(dx, 80, 90)) * gauss(y, 326, 14) * 0.9          # brows
    front_gate = smoothstep(0.0, 0.45, facing)
    photo_detail = bilinear(FRONT_DETAIL[..., None], x, y)[:, 0]
    # Large density boosts around the eyes made dark brows read as bright ridges.
    # Keep the facial sampling nearly uniform so the photo's tones carry the features.
    importance = 0.14 + 0.75 * face_zone * front_gate + 0.12 * detail * front_gate + 0.18 * photo_detail * front_gate
    importance = np.where(y > 625, np.maximum(importance, 0.55), importance)
    importance = np.where(y > 700, importance * (1 - smoothstep(700, 850, y) * 0.85), importance)
    importance *= np.where(facing < 0, 0.55, 1.0)
    importance += 1.4 * cyan
    importance = np.where(pocket_empty, 0, importance)
    # Use the actual frontal projection for the facial density. Arc length
    # overpopulates steep nasal slopes, producing a luminous seam on the nose.
    sampling_measure = P(section.hw, y) * np.maximum(np.cos(theta), .08) if section is FACE else ds
    accept = np.clip(importance, 0, 1.6) * sampling_measure / DS_REF * (1 - 0.8 * smoothstep(300, 395, np.abs(dx)) * (y > 700))
    keep = rng.uniform(0, 1.0, candidates) < accept
    if keep_rule is not None:
        keep &= keep_rule(y, dx, facing)
    idx = np.flatnonzero(keep)
    return dict(y=y[idx], theta=theta[idx], x=x[idx], z=z[idx], dx=dx[idx], facing=facing[idx], lum=lum[idx], cyan=cyan[idx],
                face_zone=face_zone[idx], oblique_pocket=oblique_pocket[idx], n=section.normals(y[idx], theta[idx]))


# Face: the front of rows 300-621 only. Head: everything else, plus whatever sticks out beyond the face contour.
face = sample_surface(FACE, (face_top, face_bottom), (-1.75, 1.75))


def head_rule(y, dx, facing):
    return (y < face_top) | (y > face_bottom) | (np.abs(dx) > P(hw_face, y) + 4) | (facing < 0.25)


head = sample_surface(HEAD, (22, 850), (-np.pi, np.pi), head_rule)
merged = {k: np.concatenate([face[k], head[k]]) for k in face}
if len(merged['y']) > TARGET:
    pick = rng.choice(len(merged['y']), TARGET, replace=False)
    merged = {k: v[pick] for k, v in merged.items()}
y, theta, x, z, dx, facing, lum, cyan, face_zone, oblique_pocket, n = (merged[k] for k in
    ('y', 'theta', 'x', 'z', 'dx', 'facing', 'lum', 'cyan', 'face_zone', 'oblique_pocket', 'n'))
count = len(y)

# ---------------------------------------------------------------- tone
tone = np.clip(lum, 0, 1) ** 1.2
tone = np.where(oblique_pocket, tone * 0.55, tone)
tone = np.where(y > 650, tone * 0.8, tone)                      # jacket / blouse stay behind the face
tone = np.maximum(tone, cyan * 0.9)
tone = np.clip(tone * np.where(facing < 0, 0.7, 1.0), 0.04, 1)

# ---------------------------------------------------------------- mouth rig weights (frontal px)
z_gate = smoothstep(-60, 80, z)
upper = gauss(dx, 0, 72) * smoothstep(472, 488, y) * (1 - smoothstep(502, 507, y))
# Beside the mouth the skin stays with the face: only the lip centre separates at lip height,
# the whole jaw follows below it, so the gap opens as a lens and not as a full-width slit.
# Centre column: sharp at the lip line. Beside the mouth the same displacement is spread over a long
# ramp down the cheek and jaw, so the skin stretches gradually instead of tearing into a dark band.
centre_weight = smoothstep(503.5, 508, y)
side_weight = 0.9 * smoothstep(510, 606, y)
across = smoothstep(36, 64, np.abs(dx))
jaw = ((centre_weight * (1 - across) + side_weight * across) * (1 - smoothstep(626, 672, y))
       * (1 - 0.6 * smoothstep(110, 160, np.abs(dx))) * z_gate)
# Lip band: how much a point follows the mouth being spread or pursed. The shader scales x about the
# midline by this weight, so the whole lip compresses / widens together (no bunching at the corners)
# and the skin beside the mouth follows smoothly because the weight fades out across the cheek.
corner = gauss(y, 502, 22) * (1 - smoothstep(95, 150, np.abs(dx)))
upper, corner = upper * z_gate, corner * z_gate
# freedom: how loose a particle floats (face centre is stable, hair / jacket drift)
freedom = np.clip(0.16 + 0.75 * (1 - face_zone) + 0.25 * (facing < 0), 0, 1)

# ---------------------------------------------------------------- mouth interior (teeth / tongue)
# Points live in the lens (u across, t from upper lip edge 0 to lower lip edge 1), like the open "A" photo:
# upper teeth along the top, a tongue filling the lower middle, lower teeth on the bottom edge, dark cavity between.
def lens_points(count, t_low, t_high, u_limit=1.0):
    out_u, out_t = [], []
    while len(out_u) < count:
        uu, tt = rng.uniform(-u_limit, u_limit, count * 3), rng.uniform(t_low, t_high, count * 3)
        inside = uu ** 2 + (2 * tt - 1) ** 2 <= 1
        out_u.extend(uu[inside]); out_t.extend(tt[inside])
    return np.array(out_u[:count]), np.array(out_t[:count])


parts = [
    (lens_points(300, 0.0, 0.17), lambda k: 0.38 * (0.85 + 0.15 * rng.uniform(0, 1, k))),     # upper teeth
    (lens_points(220, 0.86, 1.0), lambda k: 0.22 * (0.85 + 0.15 * rng.uniform(0, 1, k))),     # lower teeth
    (lens_points(520, 0.45, 0.9, 0.78), lambda k: 0.36 * (0.7 + 0.3 * rng.uniform(0, 1, k))),  # tongue
    (lens_points(260, 0.17, 0.5), lambda k: 0.06 * (0.7 + 0.3 * rng.uniform(0, 1, k))),       # dark cavity
]
u = np.concatenate([p[0][0] for p in parts]); t = np.concatenate([p[0][1] for p in parts])
itone = np.concatenate([p[1](len(p[0][0])) for p in parts])
interior = len(u)
ix = FRONT_CX + u * 50
iy = np.full(interior, 505.0)
iz = np.full(interior, float(P(z_front_face, 505)) - 26)
inormal = np.tile([0.0, 0.0, 1.0], (interior, 1))

# ---------------------------------------------------------------- depth scatter + dust
# Particles sit slightly off the surface (mostly in depth) so the face reads as a cloud, not a skin.
jitter = rng.normal(size=(count, 3)) * (0.8 + 18 * freedom ** 3)[:, None] * np.array([0.3, 0.3, 1.0])
x, y, z = x + jitter[:, 0], y + jitter[:, 1], z + jitter[:, 2]
surface_count = count
dust = 16000
src = rng.integers(0, count, dust)
reach = rng.exponential(35, dust) + 8
dust_x = x[src] + n[src, 0] * reach + rng.normal(0, 6, dust)
dust_y = y[src] - n[src, 1] * reach + rng.normal(0, 6, dust)       # world y is flipped in image rows
dust_z = z[src] + n[src, 2] * reach + rng.normal(0, 6, dust)
zero = np.zeros(dust)
x, y, z = np.concatenate([x, dust_x]), np.concatenate([y, dust_y]), np.concatenate([z, dust_z])
n = np.concatenate([n, n[src]])
tone = np.concatenate([tone, tone[src] * 0.20])
upper, jaw, corner = (np.concatenate([a, zero]) for a in (upper, jaw, corner))
freedom = np.concatenate([freedom, np.full(dust, 0.95)])
face_zone = np.concatenate([face_zone, face_zone[src] * 0.3])
count = len(x)

# ---------------------------------------------------------------- pack
to_world = lambda px, py, pz: np.stack([(px - FRONT_CX) * UNIT, (EYE_Y - py) * UNIT, pz * UNIT], 1).astype(np.float32)
pos = np.concatenate([to_world(x, y, z), to_world(ix, iy, iz)])
nrm = np.concatenate([n, inormal])
u8 = lambda v: np.clip(np.round(v * 255), 0, 255).astype(np.uint8)
size = rng.uniform(0.5, 1.2, count) * (1 - 0.25 * face_zone)
attr = np.zeros((count + interior, 12), dtype=np.uint8)
attr[:, 0:3] = np.clip(np.round(nrm * 127 + 128), 0, 255).astype(np.uint8)
attr[:count, 3] = u8(tone); attr[count:, 3] = u8(itone)
attr[:, 4] = rng.integers(0, 256, count + interior)
attr[:count, 5] = u8(size / 2); attr[count:, 5] = u8(0.5)
attr[:count, 6] = u8(upper); attr[:count, 7] = u8(jaw); attr[:count, 8] = u8(corner)
attr[:count, 9] = u8(freedom); attr[count:, 9] = u8(0.05)
attr[surface_count:count, 10] = 64  # detached dust, never part of the facial rig
attr[count:, 10] = 255
attr[count:, 11] = u8(u * 0.5 + 0.5)
attr[count:, 6] = u8(t)

(ROOT / 'public' / 'head_pos.bin').write_bytes(pos.astype('<f4').tobytes())
(ROOT / 'public' / 'head_attr.bin').write_bytes(attr.tobytes())
# View-dependent appearance: do not stretch the frontal portrait around the sides.
three_img = np.asarray(Image.open(ROOT / 'reference/tres-cuartos.webp').convert('RGB')).astype(np.float32) / 255
three_lum = enhanced(three_img, 5)
views = np.tile(attr[:, 3:4], (1, 4))
def photo_tone(image, luma, px, py, fallback):
    rgb = bilinear(image, px, py)
    sampled = bilinear(luma[..., None], px, py)[:, 0]
    valid = np.linalg.norm(rgb - wall, axis=1) > .17
    return np.where(valid, u8(np.clip(sampled, 0, 1) ** 1.2), fallback)
views[:count, 0] = photo_tone(FRONT, FRONT_LUM, x, y, attr[:count, 3])
for column, sign in ((1, 1), (2, -1)):
    projection = sign * (x - FRONT_CX) * np.cos(.61) + z * np.sin(.61)
    tx = three_img.shape[1] - (525 + 1.29 * projection)
    ty = 485 + 1.29 * (y - EYE_Y)
    views[:count, column] = photo_tone(three_img, three_lum, tx, ty, attr[:count, 3])
views[:count, 3] = photo_tone(SIDE, SIDE_LUM, EAR_X-z*SIDE_SCALE, front_to_side_row(y), attr[:count, 3])
views[surface_count:count] = attr[surface_count:count, 3:4]
(ROOT / 'public' / 'head_views.bin').write_bytes(views.tobytes())
world = lambda py: (EYE_Y - py) * UNIT
meta = {
    'count': int(count + interior), 'surface': int(count), 'unit': UNIT,
    'mouth': {'centreY': world(505), 'cornerX': 62 * UNIT, 'cornerY': world(502), 'innerHalfWidth': 50 * UNIT, 'lipZ': float(P(z_front_face, 505)) * UNIT},
    'jawHinge': {'y': world(395), 'z': 0.0},
    'bounds': {'top': world(22), 'bottom': world(850)},
}
(ROOT / 'public' / 'head_meta.json').write_text(json.dumps(meta, indent=1))
print('particles', count, '+ interior', interior, '| files', (len(pos) * 12 + len(attr) * 12) / 1e6, 'MB')
