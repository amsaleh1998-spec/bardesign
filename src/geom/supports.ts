import { Surface } from './surface';
import { uid, type Support } from './types';
import { add, basis, clamp, dist, dot, eigen3, len, mad, median, mul, norm, sub, type V3 } from './vec';

interface Probe {
  centre: V3;
  radius: number;
  coverage: number;
  spread: number;
}

/** Look around perpendicular to the axis: how much of a round wall is there, and where is its middle? */
function ring(s: Surface, p: V3, axis: V3, reach = 4.2, n = 20): Probe {
  const [u, v] = basis(axis);
  let c = p;
  let out: Probe = { centre: p, radius: 0, coverage: 0, spread: 1 };
  for (let pass = 0; pass < 2; pass++) {
    const r: number[] = [];
    const q: V3[] = [];
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      const d = add(mul(u, Math.cos(a)), mul(v, Math.sin(a)));
      const h = s.cast(c, d, 0, reach);
      // Inside a hole the wall faces us.
      if (h && dot(h.n, d) < -0.35) {
        r.push(h.t);
        q.push(h.p);
      }
    }
    if (q.length < 5) return { ...out, coverage: q.length / n };
    const fit = circle(q, c, u, v);
    const rs = q.map((x) => dist(x, fit.c));
    const m = median(rs);
    const sd = Math.sqrt(rs.reduce((k, x) => k + (x - m) ** 2, 0) / rs.length);
    out = { centre: fit.c, radius: m, coverage: q.length / n, spread: sd / m };
    c = fit.c;
  }
  return out;
}

function circle(q: V3[], o: V3, u: V3, v: V3): { c: V3; r: number } {
  // Least squares circle in the (u, v) plane.
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
  const n = q.length;
  for (const p of q) {
    const d = sub(p, o);
    const x = dot(d, u);
    const y = dot(d, v);
    const z = x * x + y * y;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z;
  }
  const a11 = sxx - (sx * sx) / n, a12 = sxy - (sx * sy) / n, a22 = syy - (sy * sy) / n;
  const b1 = (sxz - (sx * sz) / n) / 2, b2 = (syz - (sy * sz) / n) / 2;
  const det = a11 * a22 - a12 * a12;
  if (Math.abs(det) < 1e-9) return { c: o, r: 0 };
  const cx = (b1 * a22 - b2 * a12) / det;
  const cy = (b2 * a11 - b1 * a12) / det;
  const l = Math.hypot(cx, cy);
  const k = l > 1.5 ? 1.5 / l : 1;
  return { c: add(o, add(mul(u, cx * k), mul(v, cy * k))), r: Math.sqrt(sz / n) };
}

const STEP = 0.35;

/** Walk a channel both ways from a seed, straightening the axis as we go. */
function trace(s: Surface, seed: V3, axis0: V3): { axis: V3; stations: Probe[] } | null {
  let axis = axis0[2] < 0 ? mul(axis0, -1) : axis0;
  let start = seed;
  let stations: Probe[] = [];
  for (let pass = 0; pass < 3; pass++) {
    const first = ring(s, start, axis);
    if (first.coverage < 0.7 || first.spread > 0.25) return null;
    const walk = (dir: number) => {
      const got: Probe[] = [];
      let p = first.centre;
      let miss = 0;
      for (let i = 0; i < 90; i++) {
        p = mad(p, axis, dir * STEP);
        const r = ring(s, p, axis);
        const drift = dist(r.centre, p);
        if (r.coverage >= 0.6 && r.spread < 0.3 && drift < 0.55) {
          got.push(r);
          p = mad(p, sub(r.centre, p), 0.5);
          miss = 0;
        } else if (++miss > 2) break;
      }
      return got;
    };
    stations = [...walk(-1).reverse(), first, ...walk(1)];
    if (stations.length < 6) return null;
    const c = mul(stations.reduce<V3>((a, r) => add(a, r.centre), [0, 0, 0]), 1 / stations.length);
    const m = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    for (const r of stations) {
      const d = sub(r.centre, c);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i][j] += d[i] * d[j];
    }
    axis = norm(eigen3(m).vectors[2]);
    if (axis[2] < 0) axis = mul(axis, -1);
    start = c;
  }
  return { axis, stations };
}

function toSupport(s: Surface, axis: V3, stations: Probe[]): Support {
  const c = mul(stations.reduce<V3>((a, r) => add(a, r.centre), [0, 0, 0]), 1 / stations.length);
  const along = stations.map((r) => dot(sub(r.centre, c), axis));
  const lo = Math.min(...along) - STEP / 2;
  const hi = Math.max(...along) + STEP / 2;
  const base = mad(c, axis, lo);
  const n = stations.length;
  const channelRadius = clamp(median(stations.slice(Math.floor(n / 2)).map((r) => r.radius)), 0.6, 2.5);
  const mouth = median(stations.slice(0, Math.max(3, Math.floor(n / 8))).map((r) => r.radius));
  let seat = 0;
  if (mouth > channelRadius * 1.25) {
    const mid = (mouth + channelRadius) / 2;
    const k = stations.findIndex((r) => r.radius < mid);
    seat = k > 0 ? along[k] - lo : 1.5;
  } else seat = Math.min(2, (hi - lo) * 0.25);
  // Outer wall of the collar, just above its rim.
  const [u, v] = basis(axis);
  const outer: number[] = [];
  const o = mad(base, axis, 0.45);
  for (let i = 0; i < 24; i++) {
    const a = (Math.PI * i) / 12;
    const d = add(mul(u, Math.cos(a)), mul(v, Math.sin(a)));
    const wall = s.cast(o, d, 0, 4.5);
    if (!wall) continue;
    const exit = s.cast(o, d, wall.t + 0.05, 7);
    if (exit) outer.push(exit.t);
  }
  const baseRadius = clamp(outer.length > 8 ? median(outer) : mouth + 0.8, mouth + 0.3, mouth + 2);
  return {
    id: uid(), kind: 'implant', base, top: mad(c, axis, hi), baseRadius, channelRadius, seat, found: true,
  };
}

/** A real channel leaves the part at both ends; a pocket or an embrasure does not. */
function opensBothWays(s: Surface, sup: Support): boolean {
  const axis = norm(sub(sup.top, sup.base));
  const clear = (p: V3, d: V3) => {
    const h = s.cast(p, d, 0.05, 6);
    return !h;
  };
  return clear(sup.base, mul(axis, -1)) && clear(sup.top, axis);
}

/** Distance between two channel axes, measured near the middle of the first. */
function sameChannel(a: Support, b: Support) {
  const ax = norm(sub(b.top, b.base));
  const gap = (p: V3) => {
    const d = sub(p, b.base);
    return len(sub(d, mul(ax, dot(d, ax))));
  };
  return gap(a.base) < 2 || gap(mul(add(a.base, a.top), 0.5)) < 1.5;
}

/**
 * Find screw channels. Every wall triangle votes for the middle of the hole it faces;
 * dense spots are traced along their axis and kept if they are round, long and open.
 */
export function findSupports(s: Surface, onProgress?: (f: number) => void): Support[] {
  const nt = s.triCount;
  const stride = Math.max(1, Math.floor(nt / 90000));
  const vox = 0.8;
  const grid = new Map<string, { w: number; p: V3; m: number[][] }>();
  for (let f = 0; f < nt; f += stride) {
    const { n, area } = s.faceNormal(f);
    if (Math.abs(n[2]) > 0.7 || area < 1e-7) continue;
    const [a, b, c] = s.corners(f);
    const p: V3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    const h = s.cast(mad(p, n, 0.01), n, 0.8, 7);
    if (!h || dot(h.n, n) > -0.85) continue;
    const q = mad(p, n, h.t / 2);
    const k = `${Math.floor(q[0] / vox)},${Math.floor(q[1] / vox)},${Math.floor(q[2] / vox)}`;
    let g = grid.get(k);
    if (!g) grid.set(k, (g = { w: 0, p: [0, 0, 0], m: [[0, 0, 0], [0, 0, 0], [0, 0, 0]] }));
    // Favour narrow holes: big gaps collect more wall area for the same shape.
    const w = area / h.t;
    g.w += w;
    for (let i = 0; i < 3; i++) {
      g.p[i] += q[i] * w;
      for (let j = 0; j < 3; j++) g.m[i][j] += n[i] * n[j] * w;
    }
  }
  onProgress?.(0.3);
  const peaks = [...grid.values()].sort((a, b) => b.w - a.w).slice(0, 700);
  const found: Support[] = [];
  peaks.forEach((g, i) => {
    if (i % 50 === 0) onProgress?.(0.3 + (0.7 * i) / peaks.length);
    const e = eigen3(g.m);
    // Round wall: normals spread over a plane, and that plane is roughly horizontal.
    if (e.values[1] < 0.22 * e.values[2] || e.values[0] > 0.35 * e.values[2]) return;
    const axis = norm(e.vectors[0]);
    if (Math.abs(axis[2]) < 0.72) return;
    const p = mul(g.p, 1 / g.w);
    if (found.some((f) => nearAxis(f, p) < 1.6)) return;
    const t = trace(s, p, axis);
    if (!t || Math.abs(t.axis[2]) < 0.72) return;
    const sup = toSupport(s, t.axis, t.stations);
    if (dist(sup.base, sup.top) < 3.5 || !opensBothWays(s, sup)) return;
    if (!found.some((f) => sameChannel(sup, f))) found.push(sup);
  });
  onProgress?.(1);
  return order(found);
}

const nearAxis = (f: Support, p: V3) => {
  const ax = norm(sub(f.top, f.base));
  const d = sub(p, f.base);
  return len(sub(d, mul(ax, dot(d, ax))));
};

/** Number supports round the arch, from the patient's right to left. */
export function order(list: Support[]): Support[] {
  const key = (q: Support) => Math.atan2(q.base[0], q.base[1] + 30);
  return [...list].sort((a, b) => key(a) - key(b));
}

/** Add a support from one click: snap to a channel if there is one, else stand one up there. */
export function supportAt(s: Surface, p: V3, kind: 'implant' | 'tooth'): Support {
  if (kind === 'implant') {
    for (const lift of [0.6, 1.2, 2, 3])
      for (const dir of [1, -1]) {
        for (const off of OFFS) {
          const q: V3 = [p[0] + off[0], p[1] + off[1], p[2] + lift * dir];
          const t = trace(s, q, [0, 0, 1]);
          if (!t || Math.abs(t.axis[2]) < 0.6) continue;
          const sup = toSupport(s, t.axis, t.stations);
          if (dist(sup.base, sup.top) >= 3 && nearAxis(sup, p) < sup.baseRadius + 0.6) return sup;
        }
      }
  }
  const up = s.cast([p[0], p[1], s.max[2] + 1], [0, 0, -1]);
  const dn = s.cast([p[0], p[1], s.min[2] - 1], [0, 0, 1]);
  const base: V3 = [p[0], p[1], dn ? dn.p[2] : p[2]];
  const top: V3 = [p[0], p[1], up ? up.p[2] : p[2] + 10];
  if (top[2] - base[2] < 3) top[2] = base[2] + 8;
  return kind === 'implant'
    ? { id: uid(), kind, base, top, baseRadius: 2.6, channelRadius: 1.2, seat: 1.5, found: false }
    : { id: uid(), kind, base, top, baseRadius: 3.2, channelRadius: 0, seat: 0, found: false };
}
const OFFS: [number, number][] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]];
