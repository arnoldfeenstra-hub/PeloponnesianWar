"""Base map from Natural Earth (public domain): coastline, rivers and shaded relief.

    python3 -I pipeline/basemap.py <folder with the Natural Earth downloads>

Needs ne_10m_land, ne_10m_minor_islands, ne_10m_rivers_lake_centerlines, ne_10m_rivers_europe
(.geojson, github.com/nvkelso/natural-earth-vector) and SR_HR.tif (naturalearthdata.com).
Writes public/map/land.json and public/map/relief.webp. Coasts are today's, not 431 BC's.
"""
import json
import math
import os
import sys

import numpy as np
from PIL import Image

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "map")
BOX = (4.0, 32.0, 34.0, 45.0)  # wider than the view can pan, so cut edges never show
VIEW = (7.0, 33.6, 31.0, 42.6)  # relief; src/map.ts lays the picture over the same rectangle
Q = 1000  # coordinates are stored as thousandths of a degree, each relative to the last


def features(name):
    for f in json.load(open(os.path.join(SRC, name + ".geojson")))["features"]:
        if f["geometry"]:
            yield f["properties"], f["geometry"]


def clip(ring):
    """Sutherland-Hodgman against BOX."""
    x0, y0, x1, y1 = BOX
    for axis, lim, keep in ((0, x0, 1), (0, x1, -1), (1, y0, 1), (1, y1, -1)):
        out = []
        for a, b in zip(ring, ring[1:] + ring[:1]):
            ia, ib = (a[axis] - lim) * keep >= 0, (b[axis] - lim) * keep >= 0
            if ia != ib:
                t = (lim - a[axis]) / (b[axis] - a[axis])
                cut = (a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))
            if ia:
                out.append(a)
            if ia != ib:
                out.append(cut)
        ring = out
        if not ring:
            break
    return ring


def simplify(pts, tol):
    """Douglas-Peucker."""
    keep, stack = {0, len(pts) - 1}, [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        (ax, ay), (bx, by) = pts[i], pts[j]
        dx, dy = bx - ax, by - ay
        n = math.hypot(dx, dy)
        far, at = 0, None
        for k in range(i + 1, j):
            px, py = pts[k][0] - ax, pts[k][1] - ay
            d = abs(px * dy - py * dx) / n if n else math.hypot(px, py)
            if d > far:
                far, at = d, k
        if far > tol:
            keep.add(at)
            stack += [(i, at), (at, j)]
    return [pts[k] for k in sorted(keep)]


def pack(pts):
    q = [(round(x * Q), round(y * Q)) for x, y in pts]
    out, last = [], (0, 0)
    for p in q:
        if p != last or not out:
            out += [p[0] - last[0], p[1] - last[1]]
            last = p
    return out


land = []
for name in ("ne_10m_land", "ne_10m_minor_islands"):
    for _p, g in features(name):
        for poly in [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]:
            for ring in poly:  # holes come out right with the even-odd rule
                pts = [tuple(p[:2]) for p in ring[:-1]]
                if max(p[0] for p in pts) < BOX[0] or min(p[0] for p in pts) > BOX[2] or max(p[1] for p in pts) < BOX[1] or min(p[1] for p in pts) > BOX[3]:
                    continue
                pts = clip(pts)
                if len(pts) > 2:
                    far = max(range(len(pts)), key=lambda k: math.dist(pts[0], pts[k]))
                    ring = simplify(pts[:far + 1], .0025)[:-1] + simplify(pts[far:] + pts[:1], .0025)[:-1]
                    if len(ring) > 2:
                        land.append(pack(ring))

rivers = []
for name in ("ne_10m_rivers_lake_centerlines", "ne_10m_rivers_europe"):
    for p, g in features(name):
        if "canal" in str(p.get("featurecla", "")).lower():
            continue
        for ln in [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]:
            run = [tuple(q[:2]) for q in ln if VIEW[0] - 1 < q[0] < VIEW[2] + 1 and VIEW[1] - 1 < q[1] < VIEW[3] + 1]
            if len(run) > 3:
                rivers.append(pack(simplify(run, .004)))

os.makedirs(OUT, exist_ok=True)
json.dump({"q": Q, "land": land, "rivers": rivers}, open(os.path.join(OUT, "land.json"), "w"), separators=(",", ":"))

# relief: resampled to Mercator rows; shadow and light as transparent black and white,
# so one file serves the light and the dark theme
Image.MAX_IMAGE_PIXELS = None
im = Image.open(os.path.join(SRC, "sr", "SR_HR.tif"))
k = im.size[0] / 360
x0, y0, x1, y1 = VIEW
merc = lambda la: math.degrees(math.log(math.tan(math.pi / 4 + math.radians(la) / 2)))
a = np.asarray(im.crop((int((x0 + 180) * k), int((90 - y1) * k) - 2, int((x1 + 180) * k), int((90 - y0) * k) + 2)), dtype=float)
W, H = a.shape[1], round(a.shape[1] * (merc(y1) - merc(y0)) / (x1 - x0))
ys = np.linspace(merc(y1), merc(y0), H)
lat = np.degrees(2 * np.arctan(np.exp(np.radians(ys))) - np.pi / 2)
row = (y1 - lat) * k + 2 - .5
r0 = np.clip(np.floor(row).astype(int), 0, a.shape[0] - 2)
f = (row - r0)[:, None]
b = a[r0] * (1 - f) + a[r0 + 1] * f
flat = np.median(b)
d = b - flat
alpha = np.clip(np.where(d < 0, -d * 2.0, d * 4.0), 0, 190)
alpha[alpha < 7] = 0
# fade out towards the edge of the picture, so that no seam shows where it ends
rows, cols = np.indices(alpha.shape)
rim = np.minimum.reduce([rows, alpha.shape[0] - 1 - rows, cols, alpha.shape[1] - 1 - cols])
alpha = alpha * np.clip(rim / 40, 0, 1)
rgba = np.dstack([np.where(d < 0, 0, 255)] * 3 + [alpha]).astype("uint8")
Image.fromarray(rgba, "RGBA").save(os.path.join(OUT, "relief.webp"), quality=40, alpha_quality=45, method=6)
print(len(land), "land rings,", sum(len(r) // 2 for r in land), "points;", len(rivers), "rivers; relief", W, H, "flat", flat)
