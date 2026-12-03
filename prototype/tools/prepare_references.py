"""Reframes the neutral frontal + profile photos in reference/ into the frame build_head.py expects.

The generator works in the frame of the first photo pair: frontal pupils at y=358, mouth line at
y=510, facial midline at x=395; profile ear canal at x=438 and profile scale 0.96 of the frontal one.
Each new photo is scaled and shifted (never skewed) so its own landmarks land on those positions.
Landmarks were measured by eye on reference/frontal-neutro.webp and reference/perfil.webp.

Run:  python tools/prepare_references.py
Writes public/reference-views.png (the previous pair is kept as reference/par-original.png).
"""
import pathlib
import shutil

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
WALL = (200, 200, 214)

# frontal-neutro.webp: pupils (477,424) / (670,419), facial midline x=573, mouth line y=603
FRONT = dict(scale=0.805, src_x=573.0, src_y=475.5, dst_x=395.0, dst_y=358.5)
# perfil.webp: eye y=470, ear canal x=611. Side photo is ~8 % larger than the frontal, so its scale is
# 0.96 (expected profile/frontal ratio) * FRONT.scale / 1.08
SIDE = dict(scale=0.96 * 0.805 / 1.08, src_x=611.0, src_y=470.0, dst_x=438.0, dst_y=343.5)


def reframe(path, size, p):
    s = p['scale']
    return Image.open(path).convert('RGB').transform(
        size, Image.AFFINE,
        (1 / s, 0, p['src_x'] - p['dst_x'] / s, 0, 1 / s, p['src_y'] - p['dst_y'] / s),
        resample=Image.BICUBIC, fillcolor=WALL)


if __name__ == '__main__':
    target = ROOT / 'public' / 'reference-views.png'
    backup = ROOT / 'reference' / 'par-original.png'
    if target.exists() and not backup.exists():
        shutil.copy(target, backup)
    panel = (764, 1024)
    front = reframe(ROOT / 'reference' / 'frontal-sonrisa.webp', panel, FRONT)
    side = reframe(ROOT / 'reference' / 'perfil.webp', panel, SIDE)
    sheet = Image.new('RGB', (1536, 1024), (255, 255, 255))
    sheet.paste(front, (0, 0))
    sheet.paste(side, (772, 0))
    sheet.save(target)
    print('written', target)
