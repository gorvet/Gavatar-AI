"""Shared measurements for the two-view head model (frontal + profile photo).

All pixel coordinates are in the reference-views.png frame: 1536x1024, frontal
panel on the left, profile panel on the right (facing left).
"""
import pathlib

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCE = ROOT / 'public' / 'reference-views.png'

PANEL = 764            # usable width of each panel (divider line excluded)
FRONT_CX = 395.0       # facial midline in the frontal panel
EAR_X = 438.0          # ear canal in the profile panel: z = 0 plane
SIDE_SCALE = 0.96      # profile photo is ~4 % smaller than the frontal one
UNIT = 1 / 330.0       # world units per frontal pixel
EYE_Y = 358.0          # frontal row of the pupils: world y = 0 reference
BG_DISTANCE = 38 / 255


def load_panels():
    image = Image.open(SOURCE).convert('RGB')
    width, height = image.size
    half = width // 2
    front = image.crop((0, 0, PANEL, height))
    side = image.crop((half + 4, 0, half + 4 + PANEL, height))
    return front, side


def solid_mask(panel):
    """Foreground silhouette with interior pockets filled; background is the flat lavender wall."""
    pixels = np.asarray(panel).astype(np.float32) / 255
    corners = np.concatenate([pixels[:40, :40].reshape(-1, 3), pixels[:40, -40:].reshape(-1, 3)])
    background = np.median(corners, axis=0)
    distance = np.sqrt(((pixels - background) ** 2).sum(axis=2))
    mask = distance > BG_DISTANCE
    # Flood the background from the top corners; whatever it cannot reach is solid.
    height, width = mask.shape
    reached = np.zeros_like(mask)
    stack = [(0, 0), (0, width - 1)]
    for y, x in stack:
        reached[y, x] = True
    while stack:
        y, x = stack.pop()
        for ny, nx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
            if 0 <= ny < height and 0 <= nx < width and not mask[ny, nx] and not reached[ny, nx]:
                reached[ny, nx] = True
                stack.append((ny, nx))
    return ~reached


def opened(mask, size=9):
    """Drop stray hair wisps so silhouette extents describe the head, not single strands."""
    image = Image.fromarray((mask * 255).astype(np.uint8))
    image = image.filter(ImageFilter.MinFilter(size)).filter(ImageFilter.MaxFilter(size))
    return np.asarray(image) > 127


def smooth1d(values, sigma):
    radius = int(sigma * 3)
    kernel = np.exp(-0.5 * (np.arange(-radius, radius + 1) / sigma) ** 2)
    kernel /= kernel.sum()
    padded = np.pad(values, radius, mode='edge')
    return np.convolve(padded, kernel, mode='valid')


def row_extents(mask, skip=8):
    """Per-row first/last foreground column (NaN where the row is empty)."""
    height = mask.shape[0]
    first = np.full(height, np.nan)
    last = np.full(height, np.nan)
    for y in range(height):
        xs = np.where(mask[y, skip:])[0]
        if len(xs):
            first[y] = xs.min() + skip
            last[y] = xs.max() + skip
    return first, last


def fill_nan(values):
    index = np.arange(len(values))
    good = ~np.isnan(values)
    return np.interp(index, index[good], values[good])


def front_to_side_row(y):
    """Frontal row -> profile row (linear fit through eyes, mouth, chin landmarks)."""
    return SIDE_SCALE * np.asarray(y, dtype=np.float64) - 0.7
