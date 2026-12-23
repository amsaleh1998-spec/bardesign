import type { Surface } from './surface';
import type { Support } from './types';
import { clamp, dist, type V2, type V3 } from './vec';

const INF = 1e12;

/** Exact squared distance transform of a binary mask: distance to the nearest `on` cell. */
function edt(on: Uint8Array, nx: number, ny: number): Float32Array {
  const g = new Float64Array(nx * ny);
  for (let i = 0; i < g.length; i++) g[i] = on[i] ? 0 : INF;
  const pass = (n: number, get: (i: number) => number, set: (i: number, v: number) => void) => {
    const f = new Float64Array(n);
    for (let i = 0; i < n; i++) f[i] = get(i);
    const v = new Int32Array(n);
    const z = new Float64Array(n + 1);
    let k = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      v[++k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      set(q, (q - v[k]) ** 2 + f[v[k]]);
    }
  };
  for (let x = 0; x < nx; x++) pass(ny, (i) => g[i * nx + x], (i, v) => (g[i * nx + x] = v));
  for (let y = 0; y < ny; y++) pass(nx, (i) => g[y * nx + i], (i, v) => (g[y * nx + i] = v));
  const out = new Float32Array(nx * ny);
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(Math.min(g[i], INF));
  return out;
}

const not = (m: Uint8Array) => m.map((v) => (v ? 0 : 1)) as Uint8Array;
const dilate = (m: Uint8Array, r: number, nx: number, ny: number) => edt(m, nx, ny).map((d) => (d <= r ? 1 : 0)) as unknown as Float32Array;
const toMask = (f: ArrayLike<number>) => Uint8Array.from(f as number[], (v) => (v ? 1 : 0));
const grow = (m: Uint8Array, r: number, nx: number, ny: number) => toMask(dilate(m, r, nx, ny));
const erode = (m: Uint8Array, r: number, nx: number, ny: number) => not(grow(not(m), r, nx, ny));

/** Label 4-connected regions; keep the biggest one. */
function largest(m: Uint8Array, nx: number, ny: number): Uint8Array {
  const lab = new Int32Array(m.length);
  let best = 0, bestN = 0, id = 0;
  const st: number[] = [];
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || lab[s]) continue;
    id++;
    let n = 0;
    st.push(s);
    lab[s] = id;
    while (st.length) {
      const c = st.pop()!;
      n++;
      const x = c % nx, y = (c / nx) | 0;
      if (x > 0 && m[c - 1] && !lab[c - 1]) (lab[c - 1] = id), st.push(c - 1);
      if (x < nx - 1 && m[c + 1] && !lab[c + 1]) (lab[c + 1] = id), st.push(c + 1);
      if (y > 0 && m[c - nx] && !lab[c - nx]) (lab[c - nx] = id), st.push(c - nx);
      if (y < ny - 1 && m[c + nx] && !lab[c + nx]) (lab[c + nx] = id), st.push(c + nx);
    }
    if (n > bestN) (bestN = n), (best = id);
  }
  return Uint8Array.from(lab, (v) => (v === best && best ? 1 : 0));
}

/** Fill holes: everything the outside cannot reach. */
function fill(m: Uint8Array, nx: number, ny: number): Uint8Array {
  const out = new Uint8Array(m.length);
  const st: number[] = [];
  const push = (c: number) => {
    if (!m[c] && !out[c]) (out[c] = 1), st.push(c);
  };
  for (let x = 0; x < nx; x++) push(x), push((ny - 1) * nx + x);
  for (let y = 0; y < ny; y++) push(y * nx), push(y * nx + nx - 1);
  while (st.length) {
    const c = st.pop()!;
    const x = c % nx, y = (c / nx) | 0;
    if (x > 0) push(c - 1);
    if (x < nx - 1) push(c + 1);
    if (y > 0) push(c - nx);
    if (y < ny - 1) push(c + nx);
  }
  return not(out);
}

/** Longest zero contour of a field, by marching squares. */
function contour(f: Float32Array, nx: number, ny: number): V2[] {
  const next = new Map<number, number>();
  const pt = new Map<number, V2>();
  const eh = (x: number, y: number) => (y * nx + x) * 2;
  const ev = (x: number, y: number) => (y * nx + x) * 2 + 1;
  const val = (x: number, y: number) => f[y * nx + x];
  const cut = (id: number, x0: number, y0: number, x1: number, y1: number) => {
    if (pt.has(id)) return id;
    const a = val(x0, y0), b = val(x1, y1);
    const t = a / (a - b);
    pt.set(id, [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]);
    return id;
  };
  for (let y = 0; y < ny - 1; y++)
    for (let x = 0; x < nx - 1; x++) {
      const c =
        (val(x, y) > 0 ? 1 : 0) | (val(x + 1, y) > 0 ? 2 : 0) | (val(x + 1, y + 1) > 0 ? 4 : 0) | (val(x, y + 1) > 0 ? 8 : 0);
      if (c === 0 || c === 15) continue;
      const B = () => cut(eh(x, y), x, y, x + 1, y);
      const T = () => cut(eh(x, y + 1), x, y + 1, x + 1, y + 1);
      const L = () => cut(ev(x, y), x, y, x, y + 1);
      const R = () => cut(ev(x + 1, y), x + 1, y, x + 1, y + 1);
      const link = (a: number, b: number) => next.set(a, b);
      // Inside stays on the left, so loops run counter-clockwise.
      switch (c) {
        case 1: link(B(), L()); break;
        case 2: link(R(), B()); break;
        case 3: link(R(), L()); break;
        case 4: link(T(), R()); break;
        case 5: link(B(), L()); link(T(), R()); break;
        case 6: link(T(), B()); break;
        case 7: link(T(), L()); break;
        case 8: link(L(), T()); break;
        case 9: link(B(), T()); break;
        case 10: link(R(), B()); link(L(), T()); break;
        case 11: link(R(), T()); break;
        case 12: link(L(), R()); break;
        case 13: link(B(), R()); break;
        case 14: link(L(), B()); break;
      }
    }
  let best: V2[] = [];
  let bestL = 0;
  const seen = new Set<number>();
  for (const s of next.keys()) {
    if (seen.has(s)) continue;
    const loop: V2[] = [];
    let l = 0;
    let k: number | undefined = s;
    while (k !== undefined && !seen.has(k)) {
      seen.add(k);
      const p: V2 = pt.get(k)!;
      if (loop.length) l += Math.hypot(p[0] - loop[loop.length - 1][0], p[1] - loop[loop.length - 1][1]);
      loop.push(p);
      k = next.get(k);
    }
    if (l > bestL) (bestL = l), (best = loop);
  }
  return best;
}

/** Shortest set of points that keeps a closed loop within `tol`, never further apart than `gap`. */
function thin(loop: V2[], tol: number, gap: number): V2[] {
  const n = loop.length;
  const keep = new Uint8Array(n);
  const rec = (a: number, b: number) => {
    let far = -1, fd = tol;
    let L = 0;
    const p = loop[a % n], q = loop[b % n];
    const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1e-9;
    for (let i = a + 1; i < b; i++) {
      const r = loop[i % n], s = loop[(i - 1) % n];
      L += Math.hypot(r[0] - s[0], r[1] - s[1]);
      const d = Math.abs((r[0] - p[0]) * dy - (r[1] - p[1]) * dx) / l;
      if (d > fd) (fd = d), (far = i);
    }
    if (far < 0 && L > gap && b - a > 1) far = (a + b) >> 1;
    if (far < 0) return;
    keep[far % n] = 1;
    rec(a, far);
    rec(far, b);
  };
  keep[0] = 1;
  keep[n >> 1] = 1;
  rec(0, n >> 1);
  rec(n >> 1, n);
  return loop.filter((_, i) => keep[i]);
}

/** Drop a plan-view point onto the tissue side of the part. */
export function onTissue(s: Surface, x: number, y: number): V3 | null {
  const h = s.cast([x, y, s.min[2] - 2], [0, 0, 1]);
  return h ? h.p : null;
}

/**
 * Propose the margin: the tissue side seen from below, trimmed where it starts to climb,
 * pulled in from the flange, and pushed out where a collar needs room.
 */
export function proposeMargin(s: Surface, supports: Support[], inset = 0.9): V3[] {
  const h = 0.25;
  const pad = 4;
  const x0 = s.min[0] - pad * h, y0 = s.min[1] - pad * h;
  const nx = Math.ceil((s.max[0] - s.min[0]) / h) + 2 * pad;
  const ny = Math.ceil((s.max[1] - s.min[1]) / h) + 2 * pad;
  const N = nx * ny;
  const any = new Uint8Array(N);
  const flat = new Uint8Array(N);
  const z = new Float32Array(N).fill(1e6);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const hit = s.cast([x0 + i * h, y0 + j * h, s.min[2] - 2], [0, 0, 1]);
      if (!hit || hit.n[2] > 0) continue;
      const k = j * nx + i;
      any[k] = 1;
      z[k] = hit.p[2];
      if (hit.n[2] < -0.45) flat[k] = 1;
    }
  // Lowest tissue within 4 mm, by a separable minimum filter.
  const w = Math.round(4 / h);
  const row = new Float32Array(N);
  const low = new Float32Array(N);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      let m = 1e6;
      for (let q = Math.max(0, i - w); q <= Math.min(nx - 1, i + w); q++) m = Math.min(m, z[j * nx + q]);
      row[j * nx + i] = m;
    }
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      let m = 1e6;
      for (let q = Math.max(0, j - w); q <= Math.min(ny - 1, j + w); q++) m = Math.min(m, row[q * nx + i]);
      low[j * nx + i] = m;
    }
  const whole = fill(any, nx, ny);
  let m: Uint8Array = new Uint8Array(N);
  for (let k = 0; k < N; k++) m[k] = flat[k] && z[k] < low[k] + 4.2 ? 1 : 0;
  // Collars have upright walls: treat their footprint as tissue.
  const disc = (into: Uint8Array, p: V3, r: number) => {
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++)
        if (Math.hypot(x0 + i * h - p[0], y0 + j * h - p[1]) <= r) into[j * nx + i] = 1;
  };
  for (const p of supports) disc(m, p.base, p.baseRadius + 0.3);
  m = grow(m, 0.6 / h, nx, ny);
  m = erode(fill(m, nx, ny), 0.6 / h, nx, ny);
  // Open: lose slivers under tooth overhangs.
  m = grow(erode(m, 1.3 / h, nx, ny), 1.3 / h, nx, ny);
  m = largest(m, nx, ny);
  let core: Uint8Array = erode(m, inset / h, nx, ny);
  for (const p of supports) disc(core, p.base, p.baseRadius + 0.7);
  // Close the waists between collar bulges and the band, then stay on the part.
  core = erode(grow(core, 2.5 / h, nx, ny), 2.5 / h, nx, ny);
  const limit = erode(whole, 0.35 / h, nx, ny);
  core = core.map((v, k) => (v && limit[k] ? 1 : 0));
  core = fill(largest(core, nx, ny), nx, ny);
  if (!core.some(Boolean)) return [];
  // Smooth through a blurred signed distance.
  const inside = edt(not(core), nx, ny);
  const outside = edt(core, nx, ny);
  let sd = inside.map((v, k) => clamp(v, 0, 12) - clamp(outside[k], 0, 12) + (core[k] ? -0.5 : 0.5));
  for (let pass = 0; pass < 6; pass++) {
    const o = sd.slice();
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const k = j * nx + i;
        o[k] =
          (4 * sd[k] + 2 * (sd[k - 1] + sd[k + 1] + sd[k - nx] + sd[k + nx]) +
            sd[k - nx - 1] + sd[k - nx + 1] + sd[k + nx - 1] + sd[k + nx + 1]) / 16;
      }
    sd = o;
  }
  const loop = contour(sd, nx, ny).map(([x, y]) => [x0 + x * h, y0 + y * h] as V2);
  if (loop.length < 8) return [];
  const pts: V3[] = [];
  for (const [x, y] of thin(loop, 0.22, 5.5)) {
    const p = onTissue(s, x, y);
    if (p) pts.push(p);
  }
  return pts;
}

/** Centripetal Catmull-Rom through the control points. */
export function spline(points: V3[], closed: boolean, step = 0.5): { p: V3; seg: number }[] {
  const n = points.length;
  if (n < 2) return points.map((p) => ({ p, seg: 0 }));
  if (n === 2) {
    const m = Math.max(1, Math.ceil(dist(points[0], points[1]) / step));
    return Array.from({ length: m + 1 }, (_, i) => ({
      p: points[0].map((v, k) => v + ((points[1][k] - v) * i) / m) as V3,
      seg: 0,
    }));
  }
  const at = (i: number): V3 => {
    if (closed) return points[((i % n) + n) % n];
    if (i < 0) return points[0].map((v, k) => 2 * v - points[1][k]) as V3;
    if (i >= n) return points[n - 1].map((v, k) => 2 * v - points[n - 2][k]) as V3;
    return points[i];
  };
  const out: { p: V3; seg: number }[] = [];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const k = (p: V3, q: V3) => Math.max(1e-4, Math.sqrt(dist(p, q)));
    const t0 = 0, t1 = t0 + k(a, b), t2 = t1 + k(b, c), t3 = t2 + k(c, d);
    const m = Math.max(1, Math.ceil(dist(b, c) / step));
    for (let j = 0; j < m; j++) {
      const t = t1 + ((t2 - t1) * j) / m;
      const p = [0, 1, 2].map((q) => {
        const a1 = ((t1 - t) * a[q] + (t - t0) * b[q]) / (t1 - t0);
        const a2 = ((t2 - t) * b[q] + (t - t1) * c[q]) / (t2 - t1);
        const a3 = ((t3 - t) * c[q] + (t - t2) * d[q]) / (t3 - t2);
        const b1 = ((t2 - t) * a1 + (t - t0) * a2) / (t2 - t0);
        const b2 = ((t3 - t) * a2 + (t - t1) * a3) / (t3 - t1);
        return ((t2 - t) * b1 + (t - t1) * b2) / (t2 - t1);
      }) as V3;
      out.push({ p, seg: i });
    }
  }
  if (!closed) out.push({ p: points[n - 1], seg: segs - 1 });
  return out;
}

/** The margin as it lies on the part. */
export function marginOnSurface(s: Surface, points: V3[], closed: boolean, step = 0.5): { p: V3; seg: number }[] {
  return spline(points, closed, step).map((q) => {
    const c = s.closest(q.p);
    return { p: c.d < 3 ? c.p : q.p, seg: q.seg };
  });
}

/** Turn a freehand stroke into control points. */
export function strokeToPoints(stroke: V3[], tol = 0.25, gap = 5): V3[] {
  if (stroke.length < 3) return stroke;
  const out = [stroke[0]];
  const rec = (a: number, b: number) => {
    let far = -1, fd = tol, L = 0;
    for (let i = a + 1; i < b; i++) {
      L += dist(stroke[i], stroke[i - 1]);
      const p = stroke[a], q = stroke[b], r = stroke[i];
      const l = dist(p, q) || 1e-9;
      const t = clamp(((r[0] - p[0]) * (q[0] - p[0]) + (r[1] - p[1]) * (q[1] - p[1]) + (r[2] - p[2]) * (q[2] - p[2])) / (l * l), 0, 1);
      const d = Math.hypot(p[0] + (q[0] - p[0]) * t - r[0], p[1] + (q[1] - p[1]) * t - r[1], p[2] + (q[2] - p[2]) * t - r[2]);
      if (d > fd) (fd = d), (far = i);
    }
    if (far < 0 && L > gap && b - a > 1) far = (a + b) >> 1;
    if (far < 0) {
      out.push(stroke[b]);
      return;
    }
    rec(a, far);
    rec(far, b);
  };
  rec(0, stroke.length - 1);
  return out;
}

/** Does the plan view of a closed loop cross itself? */
export function selfCrosses(loop: V3[]): boolean {
  const n = loop.length;
  const o = (a: V3, b: V3, c: V3) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < n; i++) {
    const a = loop[i], b = loop[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = loop[j], d = loop[(j + 1) % n];
      if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0])) continue;
      if (o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0) return true;
    }
  }
  return false;
}

export function pointInLoop(loop: ArrayLike<V3 | V2>, x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i], b = loop[j];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
