"""Crops the two part pictures for the closing card around the part itself."""
import sys, numpy as np
from PIL import Image
S = sys.argv[1]
for n in ('bar', 'teeth'):
    im = Image.open(f'{S}/site/shots/{n}-raw.jpg').convert('RGB'); a = np.asarray(im).astype(int)
    part = (a.sum(2) > 330)  # the part is far brighter than the dark ground and its grid
    part[1200:] = False  # the row of view buttons along the bottom is bright too
    xs, ys = np.where(part.sum(0) > 12)[0], np.where(part.sum(1) > 12)[0]; x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    cx, cy, w, h = (x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) * 1.2, (y1 - y0) * 1.45
    w = max(w, h * 430 / 250); h = w * 250 / 430
    cx, cy = min(max(cx, w / 2), im.width - w / 2), min(max(cy, h / 2), im.height - h / 2)
    box = [int(cx - w / 2), int(cy - h / 2), int(cx + w / 2), int(cy + h / 2)]
    print(n, 'part', (x0, y0, x1, y1), 'crop', box, im.size)
    im.crop(box).resize((860, 500), Image.LANCZOS).save(f'{S}/site/shots/{n}.jpg', quality=93)
