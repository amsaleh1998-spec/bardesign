import type { Manifold } from 'manifold-3d';
import { kernel } from './kernel';
import { marginOnSurface, pointInLoop, selfCrosses } from './margin';
import { shade, type Surface } from './surface';
import type { BarDesign, Dab, Form, SeparatorInfo, SeparatorResult, Tri } from './types';
import { clamp, dist, dot, mad, mul, norm, quantile, smoothstep, sub, type V3 } from './vec';

const RAD = Math.PI / 180;
const THIN = 0.8;
/** Steepest a shoulder may rise across its width. */
const STEP_PER_WIDTH = 0.47;

const smin = (a: number, b: number, k: number) => {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);

/** Plan-view maps of one margin loop. Costly to make, so cached while only the form changes. */
export interface Plan {
  loop: V3[];
  x0: number;
  y0: number;
  h: number;
  nx: number;
  ny: number;
  /** Distance to the margin, positive inside. */
  d: Float32Array;
  /** Height of the nearest margin point. */
  zm: Float32Array;
  /** Distance to the centreline. */
  dc: Float32Array;
  centre: V3[];
  zMin: number;
  zMax: number;
  zRef: number;
  cx: number;
  cy: number;
}

export function makePlan(s: Surface, bar: BarDesign): Plan {
  if (!bar.margin.closed || bar.margin.points.length < 4) throw new Error('Close the margin line first.');
  const loop = marginOnSurface(s, bar.margin.points, true, 0.35).map((q) => q.p);
  if (selfCrosses(loop)) throw new Error('The margin line crosses itself. Move the points apart, then build again.');
  const n = loop.length;
  // The height the shoulder follows ignores the fine ripple of a scan.
  const zs = loop.map((_, i) => {
    let z = 0;
    for (let k = -4; k <= 4; k++) z += loop[(i + k + n) % n][2];
    return z / 9;
  });
  const h = 0.16;
  const pad = 3;
  const xs = loop.map((p) => p[0]);
  const ys = loop.map((p) => p[1]);
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
  const nx = Math.ceil((Math.max(...xs) + pad - x0) / h) + 1;
  const ny = Math.ceil((Math.max(...ys) + pad - y0) / h) + 1;
  const d = new Float32Array(nx * ny);
  const zm = new Float32Array(nx * ny);
  const ax = new Float64Array(n), ay = new Float64Array(n), ex = new Float64Array(n), ey = new Float64Array(n), il = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = loop[i], b = loop[(i + 1) % n];
    ax[i] = a[0]; ay[i] = a[1]; ex[i] = b[0] - a[0]; ey[i] = b[1] - a[1];
    il[i] = 1 / Math.max(1e-12, ex[i] ** 2 + ey[i] ** 2);
  }
  const segMax = Math.max(...il.map((v) => 1 / Math.sqrt(v)));
  for (let j = 0; j < ny; j++) {
    const y = y0 + j * h;
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * h;
      let best = Infinity, z = 0;
      for (let u = 0; u < n; ) {
        // Segments are visited in order; far ones let us jump ahead along the loop.
        const k = u;
        const px = x - ax[k], py = y - ay[k];
        let t = (px * ex[k] + py * ey[k]) * il[k];
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = px - t * ex[k], qy = py - t * ey[k];
        const q = qx * qx + qy * qy;
        if (q < best) {
          best = q;
          z = zs[k] + (zs[(k + 1) % n] - zs[k]) * t;
        }
        const slack = Math.sqrt(q) - Math.sqrt(best);
        u += Math.max(1, Math.floor(slack / segMax) - 1);
      }
      const c = j * nx + i;
      d[c] = Math.sqrt(best) * (pointInLoop(loop, x, y) ? 1 : -1);
      zm[c] = z;
    }
  }
  const zRef = zs.reduce((a, b) => a + b, 0) / n;
  const plan: Plan = {
    loop, x0, y0, h, nx, ny, d, zm, dc: new Float32Array(0), centre: [],
    zMin: Math.min(...zs), zMax: Math.max(...zs), zRef,
    cx: xs.reduce((a, b) => a + b, 0) / n, cy: ys.reduce((a, b) => a + b, 0) / n,
  };
  plan.centre = centreline(plan);
  plan.dc = new Float32Array(nx * ny).fill(99);
  // Distance to the centreline, only needed near it.
  const R = Math.ceil(7 / h);
  for (let q = 0; q < plan.centre.length; q++) {
    const p = plan.centre[q], p2 = plan.centre[q + 1] ?? p;
    const vx = p2[0] - p[0], vy = p2[1] - p[1];
    const vl = vx * vx + vy * vy || 1;
    const ci = Math.round((p[0] - x0) / h), cj = Math.round((p[1] - y0) / h);
    for (let j = Math.max(0, cj - R); j <= Math.min(ny - 1, cj + R); j++)
      for (let i = Math.max(0, ci - R); i <= Math.min(nx - 1, ci + R); i++) {
        const wx = x0 + i * h - p[0], wy = y0 + j * h - p[1];
        const t = clamp((wx * vx + wy * vy) / vl, 0, 1);
        const r = Math.hypot(wx - t * vx, wy - t * vy);
        const c = j * nx + i;
        if (r < plan.dc[c]) plan.dc[c] = r;
      }
  }
  return plan;
}

/** Middle of the band, end to end: the longest route through it, drawn to where it is widest. */
function centreline(pl: Plan): V3[] {
  const st = 3;
  const nx = Math.floor((pl.nx - 1) / st) + 1;
  const ny = Math.floor((pl.ny - 1) / st) + 1;
  const h = pl.h * st;
  const dd = new Float32Array(nx * ny);
  let seed = 0, dm = 0;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const v = pl.d[j * st * pl.nx + i * st];
      dd[j * nx + i] = v;
      if (v > dm) (dm = v), (seed = j * nx + i);
    }
  const run = (from: number, centred: boolean) => {
    const cost = new Float64Array(nx * ny).fill(Infinity);
    const prev = new Int32Array(nx * ny).fill(-1);
    const heap: [number, number][] = [[0, from]];
    cost[from] = 0;
    let last = from;
    while (heap.length) {
      const top = heap[0];
      const end = heap.pop()!;
      if (heap.length) {
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= heap.length) break;
          if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
          if (heap[c][0] >= end[0]) break;
          heap[i] = heap[c];
          i = c;
        }
        heap[i] = end;
      }
      const [c0, c] = top;
      if (c0 > cost[c]) continue;
      last = c;
      const x = c % nx, y = (c / nx) | 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const X = x + dx, Y = y + dy;
          if (X < 0 || Y < 0 || X >= nx || Y >= ny) continue;
          const q = Y * nx + X;
          if (dd[q] <= 0) continue;
          const w = centred ? 1 + 6 * (dm / Math.max(dd[q], 0.1)) ** 2 : 1;
          const k = c0 + Math.hypot(dx, dy) * w;
          if (k < cost[q]) {
            cost[q] = k;
            prev[q] = c;
            heap.push([k, q]);
            let i = heap.length - 1;
            while (i > 0) {
              const p = (i - 1) >> 1;
              if (heap[p][0] <= heap[i][0]) break;
              [heap[p], heap[i]] = [heap[i], heap[p]];
              i = p;
            }
          }
        }
    }
    return { last, prev };
  };
  const a = run(seed, false).last;
  const b = run(a, false).last;
  const { prev } = run(a, true);
  let path: V3[] = [];
  for (let c = b; c >= 0; c = prev[c]) path.push([pl.x0 + (c % nx) * h, pl.y0 + ((c / nx) | 0) * h, 0]);
  for (let k = 0; k < 25; k++)
    path = path.map((p, i) =>
      i === 0 || i === path.length - 1
        ? p
        : [(path[i - 1][0] + 2 * p[0] + path[i + 1][0]) / 4, (path[i - 1][1] + 2 * p[1] + path[i + 1][1]) / 4, 0],
    );
  if (path.length > 1 && path[0][0] > path[path.length - 1][0]) path.reverse();
  return path;
}

/** The separator as an implicit solid: positive inside the bar. */
export class Field {
  readonly L: number;
  readonly step: number;
  readonly maxStep: number;
  readonly tan: number;
  private rail: boolean;
  private tx: number;
  private ty: number;
  private bins = new Map<number, Dab[]>();
  private fill: V3 | null = null;
  private axes: { b: V3; a: V3; r: number }[];
  zLow: number;

  constructor(readonly pl: Plan, readonly bar: BarDesign) {
    const f = bar.form;
    this.L = Math.max(0.15, bar.refine.shoulder + f.narrow);
    const low = f.height - (pl.zMax - pl.zRef);
    this.maxStep = Math.max(0.05, Math.min(this.L * STEP_PER_WIDTH, low * 0.5));
    this.step = Math.min(f.finishStep, this.maxStep);
    this.tan = Math.tan(f.topTaper * RAD);
    this.rail = f.rough === 'rail';
    this.tx = Math.tan(f.tiltX * RAD);
    this.ty = Math.tan(f.tiltY * RAD);
    this.zLow = pl.zMin - 0.5;
    this.axes = bar.supports.map((s) => ({ b: s.base, a: norm(sub(s.top, s.base)), r: s.baseRadius }));
    for (const q of bar.dabs) {
      if (q.kind !== 'add' && q.kind !== 'remove') continue;
      const R = Math.ceil(q.r / 2);
      const ci = Math.floor(q.p[0] / 2), cj = Math.floor(q.p[1] / 2);
      for (let i = ci - R; i <= ci + R; i++)
        for (let j = cj - R; j <= cj + R; j++) {
          const k = i * 4096 + j;
          const l = this.bins.get(k);
          if (l) l.push(q);
          else this.bins.set(k, [q]);
        }
    }
  }

  setFill(dir: V3 | null) {
    this.fill = dir;
  }

  sample(G: Float32Array, x: number, y: number): number {
    const p = this.pl;
    let fx = (x - p.x0) / p.h, fy = (y - p.y0) / p.h;
    fx = fx < 0 ? 0 : fx > p.nx - 1.001 ? p.nx - 1.001 : fx;
    fy = fy < 0 ? 0 : fy > p.ny - 1.001 ? p.ny - 1.001 : fy;
    const i = fx | 0, j = fy | 0;
    const a = fx - i, b = fy - j;
    const k = j * p.nx + i;
    return (G[k] * (1 - a) + G[k + 1] * a) * (1 - b) + (G[k + p.nx] * (1 - a) + G[k + p.nx + 1] * a) * b;
  }

  topZ(x: number, y: number) {
    return this.pl.zRef + this.bar.form.height + this.tx * (y - this.pl.cy) + this.ty * (x - this.pl.cx);
  }

  /**
   * Plan distance to the nearest support, minus its platform radius. A tilted axis sweeps
   * sideways as it climbs; covering the sweep above z keeps posts free of undercuts.
   */
  private post(x: number, y: number, z: number): number {
    const top = this.pl.zRef + this.bar.form.height;
    let m = 1e9;
    for (const s of this.axes) {
      const k0 = (Math.min(z, top) - s.b[2]) / s.a[2], k1 = (top - s.b[2]) / s.a[2];
      const px = x - s.b[0] - s.a[0] * k0, py = y - s.b[1] - s.a[1] * k0;
      const ex = s.a[0] * (k1 - k0), ey = s.a[1] * (k1 - k0);
      const l = ex * ex + ey * ey;
      const t = l > 1e-12 ? clamp((px * ex + py * ey) / l, 0, 1) : 0;
      const r = Math.hypot(px - t * ex, py - t * ey) - s.r;
      if (r < m) m = r;
    }
    return m;
  }

  private raw(x: number, y: number, z: number): number {
    const p = this.pl;
    const d0 = this.sample(p.d, x, y);
    const t0 = z - this.sample(p.zm, x, y);
    // Foot: everything under the shoulder, rounded into it.
    const A = smin(d0, this.step - t0, this.step);
    // Upper body: walls set in by the shoulder, optionally leaning.
    const f = this.bar.form;
    let X = x, Y = y;
    if (f.moveX || f.moveY) {
      const s = clamp((z - p.zRef - this.step) / f.height, 0, 1);
      X -= f.moveX * s;
      Y -= f.moveY * s;
    }
    const up = Math.max(0, z - this.sample(p.zm, X, Y) - this.step);
    let B = this.sample(p.d, X, Y) - this.L - up * this.tan;
    if (this.rail) {
      const bar = f.railWidth / 2 - this.sample(p.dc, X, Y) - up * this.tan;
      const posts = 0.4 - this.post(x, y, z);
      B = smin(B, smax(bar, posts, 1.2), 0.4);
    }
    let v = smax(A, B, 0.45);
    v = smin(v, this.topZ(x, y) - z, Math.max(0.02, this.bar.refine.edgeRadius * 1.6));
    if (this.bins.size) {
      const l = this.bins.get(Math.floor(x / 2) * 4096 + Math.floor(y / 2));
      if (l) {
        const keep = smoothstep(this.step, this.step + 0.4, t0);
        if (keep > 0)
          for (const q of l) {
            const r = Math.hypot(x - q.p[0], y - q.p[1], z - q.p[2]) / q.r;
            if (r < 1) v += (q.kind === 'add' ? 1 : -1) * (q.amount ?? 0.15) * (1 - r * r) ** 2 * keep;
          }
      }
    }
    return v;
  }

  at(x: number, y: number, z: number): number {
    let v = this.raw(x, y, z);
    if (this.fill) {
      const t = z - this.sample(this.pl.zm, x, y);
      if (t > 0) {
        const [ux, uy, uz] = this.fill;
        // Fill below every overhang along the pull direction...
        const H = this.topZ(x, y) - z;
        if (v < 0) for (let s = 0.1; s < H + 0.2; s += 0.1) v = Math.max(v, this.raw(x + ux * s, y + uy * s, z + uz * s));
        // ...and trim what leans out past the margin, since nothing can be filled there.
        const wall = this.sample(this.pl.d, x - (ux / uz) * t, y - (uy / uz) * t);
        v = Math.min(v, wall);
      }
    }
    return Math.min(v, z - this.zLow);
  }

  /** Height above the margin next to this point. */
  rise(x: number, y: number, z: number) {
    return z - this.sample(this.pl.zm, x, y);
  }
}

interface Shell {
  /** Smooth surface. */
  tri: Tri;
  nor: Float32Array;
  /** Index of the first vertex-space flag: true for the skirt that hangs below the margin. */
  skirt: Uint8Array;
}

/** Rough closed mesh of the field. */
function level(F: Field, edge: number): Manifold {
  const { Manifold } = kernel();
  const p = F.pl;
  const zTop = Math.max(...p.loop.map((q) => F.topZ(q[0], q[1])), F.topZ(p.cx, p.cy)) + 1.5;
  let m: Manifold;
  m = Manifold.levelSet((q) => F.at(q[0], q[1], q[2]), {
    min: [p.x0 + 1, p.y0 + 1, F.zLow - 0.4],
    max: [p.x0 + p.h * p.nx - 1, p.y0 + p.h * p.ny - 1, zTop],
  }, edge);
  if (m.isEmpty()) throw new Error('This form leaves nothing to build. Raise the height or narrow the sides less.');
  // Stray islands appear where the band pinches out.
  const parts = m.decompose();
  if (parts.length > 1) m = parts.sort((a, b) => b.volume() - a.volume())[0];
  return m;
}

/** Refine a rough mesh and pull every vertex onto the exact surface. */
function finish(F: Field, rough: Manifold, edge: number, target: number, zBottom: number): Shell {
  const m = target < edge ? rough.refineToLength(target) : rough;
  const g = m.getMesh();
  const pos = new Float32Array(g.vertProperties);
  const idx = new Uint32Array(g.triVerts);
  if (m !== rough) m.delete();
  const n = pos.length / 3;
  const nor = new Float32Array(n * 3);
  const skirt = new Uint8Array(n);
  const e = 0.03;
  for (let i = 0; i < n; i++) {
    let x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    if (z < F.zLow + 0.18) {
      skirt[i] = 1;
      pos[i * 3 + 2] = zBottom;
      nor[i * 3 + 2] = -1;
      continue;
    }
    let gx = 0, gy = 0, gz = 1;
    for (let k = 0; k < 3; k++) {
      const v = F.at(x, y, z);
      gx = (F.at(x + e, y, z) - F.at(x - e, y, z)) / (2 * e);
      gy = (F.at(x, y + e, z) - F.at(x, y - e, z)) / (2 * e);
      gz = (F.at(x, y, z + e) - F.at(x, y, z - e)) / (2 * e);
      const g2 = Math.max(gx * gx + gy * gy + gz * gz, 0.09);
      const s = clamp(-v / g2, -0.12, 0.12);
      if (Math.abs(v) < 5e-4) break;
      x += gx * s;
      y += gy * s;
      z += gz * s;
    }
    const l = -(Math.hypot(gx, gy, gz) || 1);
    pos[i * 3] = x;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = z;
    nor[i * 3] = gx / l;
    nor[i * 3 + 1] = gy / l;
    nor[i * 3 + 2] = gz / l;
  }
  return { tri: { pos, idx }, nor, skirt };
}

const hash = (x: number, y: number, z: number, k: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(k + 1, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const SEEDS = new Float64Array(375);

/** Distance to the nearest wall between cells of a jittered lattice (3D Voronoi). */
export function cellEdge(x: number, y: number, z: number, size: number): number {
  const px = x / size, py = y / size, pz = z / size;
  const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
  let best = Infinity, bx = 0, by = 0, bz = 0;
  const S = SEEDS;
  let n = 0;
  const reach = (o: number, p: number) => (o < 0 ? p - o - 0.88 : o > 0 ? o + 0.12 - p : 0);
  for (let c = -2; c <= 2; c++) {
    const rz = Math.max(0, reach(c, pz - iz));
    for (let b = -2; b <= 2; b++) {
      const ry = Math.max(0, reach(b, py - iy));
      for (let a = -2; a <= 2; a++) {
        const rx = Math.max(0, reach(a, px - ix));
        // Walls are only drawn close to the surface point, so seeds far away never decide.
        if (rx * rx + ry * ry + rz * rz > 1.7) continue;
        const X = ix + a, Y = iy + b, Z = iz + c;
        const qx = X + 0.12 + 0.76 * hash(X, Y, Z, 0) - px;
        const qy = Y + 0.12 + 0.76 * hash(X, Y, Z, 1) - py;
        const qz = Z + 0.12 + 0.76 * hash(X, Y, Z, 2) - pz;
        const q = qx * qx + qy * qy + qz * qz;
        S[n++] = qx;
        S[n++] = qy;
        S[n++] = qz;
        if (q < best) (best = q), (bx = qx), (by = qy), (bz = qz);
      }
    }
  }
  let e = Infinity;
  for (let i = 0; i < n; i += 3) {
    const dx = S[i] - bx, dy = S[i + 1] - by, dz = S[i + 2] - bz;
    const l = dx * dx + dy * dy + dz * dz;
    if (l < 1e-9) continue;
    e = Math.min(e, (0.5 * ((S[i] + bx) * dx + (S[i + 1] + by) * dy + (S[i + 2] + bz) * dz)) / Math.sqrt(l));
  }
  return e * size;
}

/** How deep the retention pattern bites at a surface point. */
function carve(F: Field, x: number, y: number, z: number, nz: number, pins: { b: V3; a: V3; r: number }[]): number {
  const r = F.bar.refine;
  if (r.retention === 'none') return 0;
  const zl = F.pl && F.sample(F.pl.zm, x, y) + F.step;
  let m = smoothstep(0.28, 0.5, z - zl);
  if (m <= 0) return 0;
  for (const s of pins) {
    const w: V3 = [x - s.b[0], y - s.b[1], z - s.b[2]];
    const k = dot(w, s.a);
    m *= smoothstep(s.r + 0.35, s.r + 0.6, Math.sqrt(Math.max(0, dot(w, w) - k * k)));
  }
  if (r.retentionArea === 'painted') m *= painted(F.bar.dabs, 'pattern', x, y, z);
  m *= 1 - painted(F.bar.dabs, 'plain', x, y, z);
  if (m <= 0) return 0;
  if (r.retention === 'grooves') {
    const wall = smoothstep(0.35, 0.6, 1 - Math.abs(nz));
    if (wall <= 0) return 0;
    const H = F.topZ(x, y) - zl;
    const w = r.grooveWidth;
    let c = 0;
    for (let k = 1; k <= r.grooveCount; k++) {
      const q = Math.abs(z - zl - 0.25 - ((H - 0.25) * k) / (r.grooveCount + 1));
      if (q < w / 2) c = Math.max(c, Math.sqrt(1 - ((2 * q) / w) ** 2));
    }
    return Math.min(r.grooveDepth, w / 2) * c * wall * m;
  }
  const q = cellEdge(x, y, z, r.cellSize) / (r.cellLine / 2);
  return q < 1 ? r.cellDepth * (1 - q * q) * m : 0;
}

function painted(dabs: Dab[], kind: Dab['kind'], x: number, y: number, z: number): number {
  let m = 0;
  for (const q of dabs)
    if (q.kind === kind) {
      const d = Math.hypot(x - q.p[0], y - q.p[1], z - q.p[2]);
      if (d < q.r) m = Math.max(m, 1 - smoothstep(q.r - 0.2, q.r, d));
    }
  return m;
}

export interface Built {
  /** Surface that cuts the bar: carries the retention pattern. */
  bar: Tri;
  /** Surface that cuts the superstructure: opened by the cement gap. */
  cap: Tri;
  tags: Uint8Array;
  info: SeparatorInfo;
  field: Field;
}

function faceFrame(t: Tri, f: number): { c: V3; n: V3; a: number } {
  const { pos: p, idx } = t;
  const i = idx[f * 3] * 3, j = idx[f * 3 + 1] * 3, k = idx[f * 3 + 2] * 3;
  const ux = p[j] - p[i], uy = p[j + 1] - p[i + 1], uz = p[j + 2] - p[i + 2];
  const vx = p[k] - p[i], vy = p[k + 1] - p[i + 1], vz = p[k + 2] - p[i + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1e-30;
  return {
    c: [(p[i] + p[j] + p[k]) / 3, (p[i + 1] + p[j + 1] + p[k + 1]) / 3, (p[i + 2] + p[j + 2] + p[k + 2]) / 3],
    n: [nx / l, ny / l, nz / l],
    a: l / 2,
  };
}

const CATCH = Math.sin(2 * RAD);

function pullDirection(sh: Shell, F: Field): V3 {
  const N: { n: V3; a: number }[] = [];
  const nf = sh.tri.idx.length / 3;
  for (let f = 0; f < nf; f++) {
    const { c, n, a } = faceFrame(sh.tri, f);
    if (F.rise(...c) > F.step + 0.1) N.push({ n, a });
  }
  const area = (d: V3) => N.reduce((s, q) => s + (dot(q.n, d) < -CATCH ? q.a : 0), 0);
  let best: V3 = [0, 0, 1];
  let score = area(best);
  if (score < 0.5) return best;
  for (const tilt of [3, 6, 9, 12, 16, 20])
    for (let k = 0; k < 12; k++) {
      const a = (k * Math.PI) / 6;
      const d: V3 = [Math.sin(tilt * RAD) * Math.cos(a), Math.sin(tilt * RAD) * Math.sin(a), Math.cos(tilt * RAD)];
      const s = area(d) + tilt * 0.1;
      if (s < score) (score = s), (best = d);
    }
  return best;
}

export function build(s: Surface, bar: BarDesign, plan: Plan, quality: 'preview' | 'final'): Built {
  const F = new Field(plan, bar);
  const r = bar.refine;
  const zBottom = s.min[2] - 2;
  const fine = r.retention === 'grooves' ? r.grooveWidth / 2.8 : r.retention === 'cells' ? r.cellLine / 2.6 : 0.4;
  const target = quality === 'final' ? clamp(fine, 0.11, 0.3) : clamp(fine, 0.17, 0.4);
  const edge = quality === 'final' ? 0.3 : 0.4;

  let dir: V3 = r.direction ?? [0, 0, 1];
  if (r.fillUndercuts) {
    if (!r.direction) dir = pullDirection(finish(F, level(F, 0.6), 0.6, 1, zBottom), F);
    F.setFill(dir);
  }
  const rough = level(F, edge);
  const sh = finish(F, rough, edge, target, zBottom);
  if (!r.direction && !r.fillUndercuts) dir = pullDirection(sh, F);

  const { pos, idx } = sh.tri;
  const nv = pos.length / 3;
  const nf = idx.length / 3;
  const cut = pos.slice();
  const pins = bar.supports
    .filter((q) => q.kind === 'implant')
    .map((q) => ({ b: q.base, a: norm(sub(q.top, q.base)), r: q.channelRadius }));
  for (let i = 0; i < nv; i++) {
    if (sh.skirt[i]) continue;
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    const nx = sh.nor[i * 3], ny = sh.nor[i * 3 + 1], nz = sh.nor[i * 3 + 2];
    const t = F.rise(x, y, z);
    if (t < 0) continue;
    const c = carve(F, x, y, z, nz, pins);
    if (c) {
      cut[i * 3] -= nx * c;
      cut[i * 3 + 1] -= ny * c;
      cut[i * 3 + 2] -= nz * c;
    }
  }
  // The cap side is smooth, so it does not need the density the pattern asks for.
  const smooth = quality === 'final' && target < 0.2 ? finish(F, rough, edge, 0.22, zBottom) : sh;
  rough.delete();
  const cap = smooth.tri.pos.slice();
  for (let i = 0; i < cap.length / 3; i++) {
    if (smooth.skirt[i]) continue;
    const x = cap[i * 3], y = cap[i * 3 + 1], z = cap[i * 3 + 2];
    const t = F.rise(x, y, z);
    if (t < 0) continue;
    const along = clamp(F.sample(plan.d, x, y), 0, F.L) + Math.max(0, t - F.step);
    const g = r.cementGap * smoothstep(r.cementStart - 0.15, r.cementStart + 0.35, along);
    for (let k = 0; k < 3; k++) cap[i * 3 + k] += smooth.nor[i * 3 + k] * g;
  }

  // Tags, undercuts and wall thickness are read off the smooth surface.
  const tags = new Uint8Array(nf);
  const depth = new Map<string, number>();
  const probe = (c: V3, n: V3): number => {
    const k = `${Math.round(c[0] / 0.5)},${Math.round(c[1] / 0.5)},${Math.round(c[2] / 0.5)},${Math.round(n[0])},${Math.round(n[1])},${Math.round(n[2])}`;
    let v = depth.get(k);
    if (v === undefined) {
      const h = s.cast(mad(c, n, 0.01), n);
      v = h && dot(h.n, n) > 0 ? h.t : -1;
      depth.set(k, v);
    }
    return v;
  };
  let area = 0, under = 0, open = 0, thin = 0;
  const thick: number[] = [];
  for (let f = 0; f < nf; f++) {
    const { c, n, a } = faceFrame(sh.tri, f);
    const t = F.rise(...c);
    if (t < 0.02 || sh.skirt[idx[f * 3]]) {
      tags[f] = 5;
      continue;
    }
    if (t <= F.step + 0.02) {
      tags[f] = 1;
      continue;
    }
    area += a;
    const nearPin = pins.some((q) => {
      const w = sub(c, q.b);
      const k = dot(w, q.a);
      return Math.sqrt(Math.max(0, dot(w, w) - k * k)) < q.r + 0.7;
    });
    if (!nearPin) {
      const v = probe(c, n);
      if (v < 0) {
        open += a;
        tags[f] = 4;
      } else {
        if (f % 7 === 0) thick.push(v);
        if (v < THIN) {
          thin += a;
          tags[f] = 3;
        }
      }
    }
    if (dot(n, dir) < -CATCH) {
      under += a;
      tags[f] = 2;
    }
  }
  const warnings: string[] = [];
  if (open / area > 0.002) warnings.push('The bar comes through the teeth where it is marked red. Lower it or narrow the sides.');
  const low = Math.min(...plan.loop.map((q, i) => (i % 3 ? Infinity : F.topZ(q[0], q[1]) - q[2])));
  if (low < 1) warnings.push(`The bar is only ${Math.max(0, low).toFixed(1)} mm high at its lowest place.`);
  if (!bar.supports.length) warnings.push('No supports are marked for this bar, so any screw channel through it counts as a hole.');
  for (const [i, q] of bar.supports.entries())
    if (!pointInLoop(plan.loop, q.base[0], q.base[1]))
      warnings.push(`Support ${String(i + 1).padStart(2, '0')} is outside the margin line.`);
  return {
    bar: { pos: cut, idx },
    cap: { pos: cap, idx: smooth.tri.idx },
    tags,
    field: F,
    info: {
      maxStep: F.maxStep,
      stepUsed: F.step,
      minThickness: thick.length ? quantile(thick, 0.05) : 0,
      perforated: area ? open / area : 0,
      thin: area ? thin / area : 0,
      area,
      undercutArea: under,
      direction: dir,
      directionTilt: Math.acos(clamp(dir[2], -1, 1)) / RAD,
      topZ: plan.zRef + bar.form.height,
      warnings,
    },
  };
}

export function preview(b: Built, quality: 'preview' | 'final' = 'preview'): SeparatorResult {
  // The skirt under the margin is only there to cut with, so it is not shown.
  // A narrow band of it stays, trimmed level with the margin, to show where the line runs.
  const BAND = -0.35;
  const keep: number[] = [];
  const tag: number[] = [];
  const pos = b.bar.pos.slice();
  const low = new Uint8Array(pos.length / 3);
  for (let i = 0; i < low.length; i++) {
    const r = b.field.rise(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    if (r > BAND) continue;
    low[i] = 1;
    pos[i * 3 + 2] += BAND - r;
  }
  const nf = b.bar.idx.length / 3;
  for (let f = 0; f < nf; f++) {
    if (low[b.bar.idx[f * 3]] && low[b.bar.idx[f * 3 + 1]] && low[b.bar.idx[f * 3 + 2]]) continue;
    keep.push(b.bar.idx[f * 3], b.bar.idx[f * 3 + 1], b.bar.idx[f * 3 + 2]);
    tag.push(b.tags[f]);
  }
  const m = shade({ pos, idx: new Uint32Array(keep) }, quality === 'final' ? 40 : 50);
  const t = new Uint8Array(tag.length * 3);
  for (let i = 0; i < t.length; i++) t[i] = tag[(i / 3) | 0];
  return { mesh: { ...m, tag: t }, info: b.info };
}

/** Pick a height, inset and taper that leave the superstructure enough material. */
export function proposeForm(s: Surface, bar: BarDesign, pl: Plan): Form {
  const F = new Field(pl, { ...bar, form: { ...bar.form, narrow: 0, topTaper: 0, tiltX: 0, tiltY: 0, moveX: 0, moveY: 0 } });
  const L = bar.refine.shoulder;
  const pins = bar.supports.map((q) => ({ b: q.base, a: norm(sub(q.top, q.base)), r: q.channelRadius + 1 }));
  const nearPin = (p: V3) =>
    pins.some((q) => {
      const w = sub(p, q.b);
      const k = dot(w, q.a);
      return Math.sqrt(Math.max(0, dot(w, w) - k * k)) < q.r;
    });
  const roof: number[] = [];
  for (let j = 0; j < pl.ny; j += 6)
    for (let i = 0; i < pl.nx; i += 6) {
      if (pl.d[j * pl.nx + i] < L + 0.4) continue;
      const x = pl.x0 + i * pl.h, y = pl.y0 + j * pl.h;
      const h = s.cast([x, y, s.max[2] + 1], [0, 0, -1]);
      if (h && !nearPin([x, y, pl.zRef + 3])) roof.push(h.p[2]);
    }
  const room = quantile(roof, 0.04) - 1.5 - pl.zRef;
  const floor = pl.zMax - pl.zRef + 1.2;
  const height = Math.round(clamp(room, Math.max(2, floor), 4.5) * 10) / 10;
  // Inward normals of the loop, in plan.
  const n = pl.loop.length;
  const N: { p: V3; n: V3 }[] = [];
  for (let i = 0; i < n; i += 3) {
    const p = pl.loop[i];
    const e = 0.2;
    const g: V3 = [
      F.sample(pl.d, p[0] + e, p[1]) - F.sample(pl.d, p[0] - e, p[1]),
      F.sample(pl.d, p[0], p[1] + e) - F.sample(pl.d, p[0], p[1] - e),
      0,
    ];
    if (Math.hypot(g[0], g[1]) > 1e-4) N.push({ p, n: norm(g) });
  }
  const mid = quantile(pl.centre.slice(6, -6).map((p) => F.sample(pl.d, p[0], p[1])), 0.05) || 3;
  let best = { narrow: 0, taper: 0, score: -Infinity };
  for (const taper of [0, 2, 4, 6])
    for (let narrow = 0; narrow <= 1.501; narrow += 0.1) {
      const tan = Math.tan(taper * RAD);
      // Keep at least 2.5 mm of bar across the top.
      if (mid - L - narrow - tan * height < 1.25 && narrow + taper > 0) continue;
      const w: number[] = [];
      for (const q of N)
        for (const f of [0.35, 0.7, 0.95]) {
          const up = f * height;
          const p = mad([q.p[0], q.p[1], q.p[2] + up], q.n, L + narrow + tan * up);
          if (nearPin(p) || p[2] > pl.zRef + height) continue;
          const h = s.cast(p, mul(q.n, -1));
          w.push(h && dot(h.n, q.n) < 0 ? h.t : 0);
        }
      const have = Math.min(quantile(w, 0.05), 0.9);
      const score = have - narrow * 0.12 - taper * 0.012;
      if (score > best.score) best = { narrow: Math.round(narrow * 10) / 10, taper, score };
    }
  return { ...bar.form, height, narrow: best.narrow, topTaper: best.taper, tiltX: 0, tiltY: 0, moveX: 0, moveY: 0, finishStep: 0.2 };
}

/** Bar length from the last support to each end of the bar. */
export function cantilevers(pl: Plan, bar: BarDesign): { length: number; ends: [number, number] } {
  const c = pl.centre;
  const s = [0];
  for (let i = 1; i < c.length; i++) s.push(s[i - 1] + dist(c[i], c[i - 1]));
  const total = s[s.length - 1] ?? 0;
  const at = bar.supports.map((q) => {
    let b = 0, bd = Infinity;
    c.forEach((p, i) => {
      const d = Math.hypot(p[0] - q.base[0], p[1] - q.base[1]);
      if (d < bd) (bd = d), (b = s[i]);
    });
    return b;
  });
  if (!at.length) return { length: total, ends: [0, 0] };
  return { length: total, ends: [Math.min(...at), total - Math.max(...at)] };
}
