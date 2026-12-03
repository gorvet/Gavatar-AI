import numpy as np

from head_common import *

front, side = load_panels()
fm = opened(solid_mask(front))
sm = opened(solid_mask(side))
sf, sb = row_extents(sm)
sf, sb = fill_nan(sf), fill_nan(sb)
fl, fr = row_extents(fm, skip=0)
fl, fr = fill_nan(fl), fill_nan(fr)

print('y_front y_side  zFront zBack  | halfWidth centre')
for y in range(240, 700, 10):
    ys = int(round(float(front_to_side_row(y))))
    zf = (EAR_X - sf[ys]) / SIDE_SCALE
    zb = (EAR_X - sb[ys]) / SIDE_SCALE
    print(f'{y:5d} {ys:5d} {zf:7.1f} {zb:7.1f} | {(fr[y]-fl[y])/2:7.1f} {(fr[y]+fl[y])/2:7.1f}')
