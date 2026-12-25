// Map geometry, free of the DOM so that the tests can check courses against the coastline.
export type XY = [number, number];
export type Box = [number, number, number, number]; // x0, y0, x1, y1

const LON0 = 10.5, UNIT = 100; // the plane: 100 px to a degree of longitude at zoom 1
const merc = (lat: number) => (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI;
const TOP = merc(42.6);

/** Mercator, in plane pixels. */
export const project = ([lon, lat]: XY): XY => [(lon - LON0) * UNIT, (TOP - merc(lat)) * UNIT];
export const lonOf = (x: number) => x / UNIT + LON0;
export const box = (w: number, s: number, e: number, n: number): Box => [...project([w, n]), ...project([e, s])] as Box;

/** land.json: rings of coordinates in thousandths of a degree, each relative to the last. */
export function unpack(ring: number[], q: number): XY[] {
  const out: XY[] = [];
  for (let i = 0, x = 0, y = 0; i < ring.length; i += 2) {
    x += ring[i]; y += ring[i + 1];
    out.push([x / q, y / q]);
  }
  return out;
}

/** A smooth course through the given points (cubic Hermite), in plane coordinates. */
export function course(path: XY[]): XY[] {
  const p = path.map(project), out: XY[] = [];
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i - 1] ?? p[i], b = p[i], c = p[i + 1], d = p[i + 2] ?? c;
    // no more swing than the shorter neighbouring leg allows, so a sharp turn does not loop
    const leg = (u: XY, v: XY) => Math.hypot(v[0] - u[0], v[1] - u[1]);
    const bend = (u: XY, v: XY, w: XY): XY => {
      const l = leg(u, w) || 1, m = Math.min(leg(u, v) || leg(v, w), leg(v, w) || leg(u, v), leg(b, c)) * 0.9;
      return [((w[0] - u[0]) / l) * m, ((w[1] - u[1]) / l) * m];
    };
    const m1 = bend(a, b, c), m2 = bend(b, c, d);
    const steps = Math.max(1, Math.min(14, Math.round(leg(b, c) / 4)));
    for (let s = 0; s < steps; s++) {
      const t = s / steps, f = (j: 0 | 1) =>
        (2 * t ** 3 - 3 * t * t + 1) * b[j] + (t ** 3 - 2 * t * t + t) * m1[j] + (-2 * t ** 3 + 3 * t * t) * c[j] + (t ** 3 - t * t) * m2[j];
      out.push([f(0), f(1)]);
    }
  }
  out.push(p[p.length - 1]);
  return out;
}
