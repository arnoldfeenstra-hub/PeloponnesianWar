"""Courses by sea: the shortest way over water between two points, kept off the coast.

The quoted sentences name ports, not courses, so what lies between two ports is schematic.
It should still not cross land. Works on a grid cut from public/map/land.json (basemap.py).
"""
import heapq
import json
import math
import os

import numpy as np
from PIL import Image, ImageDraw

W, S, E, N = 11.5, 34.6, 29.5, 41.6
STEP = 0.01
COLS, ROWS = round((E - W) / STEP), round((N - S) / STEP)


def grid():
    d = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "map", "land.json")))
    fine = 5  # drawn finer, so that a strait of two kilometres stays open
    im = Image.new("L", (COLS * fine, ROWS * fine), 0)
    draw = ImageDraw.Draw(im)
    for ring in d["land"]:
        x = y = 0
        pts = []
        for i in range(0, len(ring), 2):
            x, y = x + ring[i], y + ring[i + 1]
            pts.append(((x / d["q"] - W) / STEP * fine, (N - y / d["q"]) / STEP * fine))
        draw.polygon(pts, fill=1)
    land = np.asarray(im).reshape(ROWS, fine, COLS, fine).mean(axis=(1, 3)) > .55
    # price of a cell: open water 1, dearer the closer to land
    price, near = np.ones(land.shape), land.copy()
    for ring_cost in (3.2, 2.2, 1.4, 0.9, 0.6, 0.4, 0.25, 0.12):
        grown = near.copy()
        grown[1:] |= near[:-1]; grown[:-1] |= near[1:]; grown[:, 1:] |= near[:, :-1]; grown[:, :-1] |= near[:, 1:]
        price[grown & ~near] += ring_cost
        near = grown
    price[land] = np.inf
    return price


PRICE = grid()


def cell(p):
    return min(ROWS - 1, max(0, int((N - p[1]) / STEP))), min(COLS - 1, max(0, int((p[0] - W) / STEP)))


def at(c):
    return W + (c[1] + .5) * STEP, N - (c[0] + .5) * STEP


def harbour(p):
    """The nearest cell of water."""
    r, c = cell(p)
    for reach in range(0, 60):
        best = None
        for i in range(max(0, r - reach), min(ROWS, r + reach + 1)):
            for j in range(max(0, c - reach), min(COLS, c + reach + 1)):
                if np.isfinite(PRICE[i, j]):
                    d = math.hypot(i - r, (j - c) * .79)
                    if best is None or d < best[0]:
                        best = (d, (i, j))
        if best and best[0] <= reach:
            return best[1]
    raise SystemExit(f"no water near {p}")


def leg(a, b):
    """A* between two water cells."""
    pad = 230  # enough to go round the Peloponnese
    r0, r1 = max(0, min(a[0], b[0]) - pad), min(ROWS - 1, max(a[0], b[0]) + pad)
    c0, c1 = max(0, min(a[1], b[1]) - pad), min(COLS - 1, max(a[1], b[1]) + pad)
    kx = .79  # a degree of longitude at 38 N, in degrees of latitude
    h = lambda p: math.hypot(p[0] - b[0], (p[1] - b[1]) * kx)
    todo, cost, back = [(h(a), a)], {a: 0.0}, {}
    done = set()
    while todo:
        _, p = heapq.heappop(todo)
        if p == b:
            out = [p]
            while p in back:
                p = back[p]
                out.append(p)
            return out[::-1]
        if p in done:
            continue
        done.add(p)
        for di, dj in ((0, 1), (1, 0), (0, -1), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            q = (p[0] + di, p[1] + dj)
            if not (r0 <= q[0] <= r1 and c0 <= q[1] <= c1) or q in done:
                continue
            v = PRICE[q]
            if v == np.inf:
                continue
            g = cost[p] + math.hypot(di, dj * kx) * v
            if g < cost.get(q, 1e18):
                cost[q] = g
                back[q] = p
                heapq.heappush(todo, (g + h(q), q))
    raise SystemExit(f"no way by sea from {at(a)} to {at(b)}")


def dry(p):
    return not np.isfinite(PRICE[cell(p)])


def clear(p, q):
    n = max(2, int(math.dist(p, q) / STEP * 1.5))
    return not any(dry((p[0] + (q[0] - p[0]) * i / n, p[1] + (q[1] - p[1]) * i / n)) for i in range(n + 1))


def sail(points, coast):
    """points: [(lon, lat), is_stop]; coast: {index: where an inland point meets the sea}. Returns the course and where on it each point lies."""
    path, where = [], []
    for k, (p, is_stop) in enumerate(points):
        if k:
            way = [at(c) for c in leg(harbour(coast.get(k - 1, points[k - 1][0])), harbour(coast.get(k, p)))]
            for _ in range(60):  # round off the grid's corners, as long as that stays on water
                for i in range(1, len(way) - 1):
                    m = tuple((way[i - 1][j] + 2 * way[i][j] + way[i + 1][j]) / 4 for j in (0, 1))
                    if not dry(m):
                        way[i] = m
            keep = [0]
            while keep[-1] < len(way) - 1:  # drop what a straight line over water can replace
                i = keep[-1]
                j = min(len(way) - 1, i + 45)
                while j > i + 1 and not (clear(way[i], way[j]) and max(
                        abs((way[m][0] - way[i][0]) * (way[j][1] - way[i][1]) - (way[m][1] - way[i][1]) * (way[j][0] - way[i][0]))
                        / (math.dist(way[i], way[j]) or 1) for m in range(i + 1, j)) < .012):
                    j -= 1
                keep.append(j)
            path += [[round(way[i][0], 3), round(way[i][1], 3)] for i in keep]
        if is_stop:
            where.append(len(path))
            path.append(list(p))
    return path, where
