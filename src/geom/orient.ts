import type { Manifold } from 'manifold-3d';
import { solidToTri } from './kernel';
import { Surface, transformTri } from './surface';
import type { Tri } from './types';
import {
  add, applyM4, cross, dot, eigen3, frameMatrix, identity, mul, mulM4, norm, sub, type M4, type V3,
} from './vec';

/** Area-weighted centroid and covariance of a surface. */
function moments(t: Tri) {
  const { pos, idx } = t;
  let w = 0;
  const c: V3 = [0, 0, 0];
  const m = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const acc: { p: V3; a: number }[] = [];
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, d = idx[i + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[d] - pos[a], vy = pos[d + 1] - pos[a + 1], vz = pos[d + 2] - pos[a + 2];
    const ar = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    const p: V3 = [0, 1, 2].map((k) => (pos[a + k] + pos[b + k] + pos[d + k]) / 3) as V3;
    acc.push({ p, a: ar });
    w += ar;
    for (let k = 0; k < 3; k++) c[k] += p[k] * ar;
  }
  for (let k = 0; k < 3; k++) c[k] /= w;
  for (const { p, a } of acc) {
    const d = sub(p, c);
    for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) m[r][s] += (a * d[r] * d[s]) / w;
  }
  return { c, m };
}

/** Mean curvature of the height map seen along z: tooth sides are far bumpier than tissue sides. */
function bumpiness(s: Surface, fromTop: boolean): number {
  const h = 0.7;
  const nx = Math.ceil((s.max[0] - s.min[0]) / h);
  const ny = Math.ceil((s.max[1] - s.min[1]) / h);
  const z = new Float32Array(nx * ny).fill(NaN);
  const d: V3 = fromTop ? [0, 0, -1] : [0, 0, 1];
  const z0 = fromTop ? s.max[2] + 1 : s.min[2] - 1;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const hit = s.cast([s.min[0] + (i + 0.5) * h, s.min[1] + (j + 0.5) * h, z0], d);
      if (hit) z[j * nx + i] = hit.p[2];
    }
  let sum = 0;
  let n = 0;
  for (let j = 1; j < ny - 1; j++)
    for (let i = 1; i < nx - 1; i++) {
      const k = j * nx + i;
      const l = z[k - 1] + z[k + 1] + z[k - nx] + z[k + nx] - 4 * z[k];
      if (Number.isFinite(l)) {
        sum += Math.min(Math.abs(l), 1.5);
        n++;
      }
    }
  return n ? sum / n : 0;
}

/** Yaw so the arch opens towards -y and sits centred over the origin. */
function centreAndYaw(t: Tri, m: M4): M4 {
  const w = transformTri(m, t);
  const { c } = moments(w);
  const s = { min: [Infinity, Infinity], max: [-Infinity, -Infinity] };
  // Hull centroid minus surface centroid points into the open side of the arch.
  const hull: [number, number][] = [];
  for (let a = 0; a < 72; a++) {
    const dx = Math.cos((a * Math.PI) / 36);
    const dy = Math.sin((a * Math.PI) / 36);
    let best = -Infinity;
    let p: [number, number] = [0, 0];
    for (let i = 0; i < w.pos.length; i += 9) {
      const v = w.pos[i] * dx + w.pos[i + 1] * dy;
      if (v > best) {
        best = v;
        p = [w.pos[i], w.pos[i + 1]];
      }
    }
    hull.push(p);
  }
  let area = 0, hx = 0, hy = 0;
  for (let i = 0; i < hull.length; i++) {
    const [x0, y0] = hull[i];
    const [x1, y1] = hull[(i + 1) % hull.length];
    const k = x0 * y1 - x1 * y0;
    area += k;
    hx += (x0 + x1) * k;
    hy += (y0 + y1) * k;
  }
  hx /= 3 * area;
  hy /= 3 * area;
  const front = norm([c[0] - hx, c[1] - hy, 0]);
  const yaw = frameMatrix(cross(front, [0, 0, 1]), front, [0, 0, 1], [0, 0, 0]);
  const y = transformTri(yaw, w);
  let zTop = -Infinity;
  for (let i = 0; i < y.pos.length; i += 3) {
    s.min[0] = Math.min(s.min[0], y.pos[i]);
    s.max[0] = Math.max(s.max[0], y.pos[i]);
    s.min[1] = Math.min(s.min[1], y.pos[i + 1]);
    s.max[1] = Math.max(s.max[1], y.pos[i + 1]);
    zTop = Math.max(zTop, y.pos[i + 2]);
  }
  const shift = identity();
  shift[12] = -(s.min[0] + s.max[0]) / 2;
  shift[13] = -(s.min[1] + s.max[1]) / 2;
  shift[14] = -zTop;
  return mulM4(shift, mulM4(yaw, m));
}

/**
 * Level the arch: thin axis up, bumpy side up, then the plane the teeth would rest on
 * if the arch were laid on a table.
 */
export function levelAutomatically(tri: Tri, solid: Manifold): M4 {
  const { c, m } = moments(tri);
  const e = eigen3(m);
  let up = norm(e.vectors[0]);
  const frame = (n: V3): M4 => {
    const x = norm(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n));
    return frameMatrix(x, cross(n, x), n, c);
  };
  const probe = new Surface(transformTri(frame(up), tri));
  if (bumpiness(probe, false) > bumpiness(probe, true)) up = mul(up, -1);

  const hull = solidToTri(solid.hull());
  let best: { n: V3; score: number } | null = null;
  for (let f = 0; f < hull.idx.length; f += 3) {
    const g = (k: number): V3 => {
      const i = hull.idx[f + k] * 3;
      return [hull.pos[i], hull.pos[i + 1], hull.pos[i + 2]];
    };
    const [a, b, d] = [g(0), g(1), g(2)];
    const n = norm(cross(sub(b, a), sub(d, a)));
    if (dot(n, up) < 0.9) continue;
    // The resting facet is the one the centroid projects into.
    const p = add(c, mul(n, dot(sub(a, c), n)));
    const e0 = dot(cross(sub(b, a), sub(p, a)), n);
    const e1 = dot(cross(sub(d, b), sub(p, b)), n);
    const e2 = dot(cross(sub(a, d), sub(p, d)), n);
    const score = Math.min(e0, e1, e2);
    if (score >= -1e-6 && (!best || dot(n, up) > dot(best.n, up))) best = { n, score };
  }
  return centreAndYaw(tri, frame(best ? best.n : up));
}

/** Put the plane through three or more marked cusp tips level, teeth up. Points are in the current frame. */
export function alignToPoints(tri: Tri, current: M4, points: V3[]): M4 {
  const c = points.reduce<V3>((a, p) => add(a, mul(p, 1 / points.length)), [0, 0, 0]);
  const m = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (const p of points) {
    const d = sub(p, c);
    for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) m[r][s] += d[r] * d[s];
  }
  let n = norm(eigen3(m).vectors[0]);
  if (n[2] < 0) n = mul(n, -1);
  const x = norm(cross([0, 1, 0], n));
  return centreAndYaw(tri, mulM4(frameMatrix(x, cross(n, x), n, c), current));
}

/** Turn the arch over, keeping the front in front. */
export function flip(tri: Tri, current: M4): M4 {
  const r = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1];
  return centreAndYaw(tri, mulM4(r, current));
}

/** Starting view for a new file: centred, not yet levelled. */
export function centred(tri: Tri): M4 {
  let lo: V3 = [Infinity, Infinity, Infinity];
  let hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tri.pos.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], tri.pos[i + k]);
      hi[k] = Math.max(hi[k], tri.pos[i + k]);
    }
  const m = identity();
  for (let k = 0; k < 3; k++) m[12 + k] = -(lo[k] + hi[k]) / 2;
  return m;
}

/** Move bar geometry when the orientation changes after it was drawn. */
export const remap = (m: M4, p: V3): V3 => applyM4(m, p);
