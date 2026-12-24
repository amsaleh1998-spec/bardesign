import { kernel, solidToTri } from './kernel';
import type { Tri } from './types';
import { clamp, frameMatrix, invertRigid, norm, cross, transformPositions, type V2, type V3 } from './vec';

const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
/** |x| with a rounded tip. */
const soft = (x: number, r: number) => Math.sqrt(x * x + r * r) - r;
const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);

/** Implants of the demo arch, by position along the arch, with their tilt. */
export const SAMPLE_IMPLANTS: { u: number; tilt: V2 }[] = [
  { u: -36, tilt: [0.1, 0.3] },
  { u: -15.5, tilt: [0, -0.04] },
  { u: 15.5, tilt: [0.03, -0.02] },
  { u: 36, tilt: [-0.1, 0.3] },
];

const TEETH: { w: number; bl: number; h: number; kind: 'incisor' | 'canine' | 'premolar' | 'molar' }[] = [
  { w: 8.5, bl: 6.6, h: 9.6, kind: 'incisor' },
  { w: 6.7, bl: 6, h: 9.1, kind: 'incisor' },
  { w: 7.6, bl: 7.4, h: 9.9, kind: 'canine' },
  { w: 7, bl: 8.4, h: 9.1, kind: 'premolar' },
  { w: 6.9, bl: 8.6, h: 8.9, kind: 'premolar' },
  { w: 10.2, bl: 10, h: 8.7, kind: 'molar' },
  { w: 9.6, bl: 9.6, h: 8.4, kind: 'molar' },
];

/** Arch centreline with arc length measured from the midline. */
function arch() {
  const pts: { p: V2; t: V2; u: number }[] = [];
  const f = (a: number): V2 => {
    // A squarish ellipse, open at the back.
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [25.5 * Math.sign(s) * Math.abs(s) ** 0.92, 44 * c - 26];
  };
  const N = 700;
  let u = 0;
  let prev = f(-1.72);
  for (let i = 0; i <= N; i++) {
    const p = f(-1.72 + (3.44 * i) / N);
    u += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    pts.push({ p, t: [0, 0], u });
    prev = p;
  }
  const mid = u / 2;
  pts.forEach((q, i) => {
    q.u -= mid;
    const a = pts[Math.max(0, i - 2)].p;
    const b = pts[Math.min(N, i + 2)].p;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    q.t = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  });
  return pts;
}

/**
 * A made-up All-on-4 hybrid: fourteen teeth on a tissue block, four screw channels with
 * collars. Used as the demo case and as the test fixture.
 */
export function sampleHybrid(edge = 0.34): Tri {
  const { Manifold } = kernel();
  const A = arch();
  const at = (u: number) => {
    let lo = 0;
    let hi = A.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (A[m].u < u) lo = m;
      else hi = m;
    }
    return A[lo];
  };
  // Unrolled coordinates of a grid over the arch: u along it, v towards the lips.
  const h = 0.5;
  const x0 = -36, y0 = -45, nx = 145, ny = 145;
  const U = new Float32Array(nx * ny);
  const V = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * h;
      const y = y0 + j * h;
      let best = Infinity;
      let q = A[0];
      for (const a of A) {
        const d = (a.p[0] - x) ** 2 + (a.p[1] - y) ** 2;
        if (d < best) {
          best = d;
          q = a;
        }
      }
      const dx = x - q.p[0];
      const dy = y - q.p[1];
      U[j * nx + i] = q.u + dx * q.t[0] + dy * q.t[1];
      V[j * nx + i] = -dx * q.t[1] + dy * q.t[0];
    }
  const uv = (x: number, y: number): V2 => {
    const fx = clamp((x - x0) / h, 0, nx - 1.001);
    const fy = clamp((y - y0) / h, 0, ny - 1.001);
    const i = Math.floor(fx), j = Math.floor(fy);
    const a = fx - i, b = fy - j;
    const k = j * nx + i;
    const mix = (G: Float32Array) =>
      G[k] * (1 - a) * (1 - b) + G[k + 1] * a * (1 - b) + G[k + nx] * (1 - a) * b + G[k + nx + 1] * a * b;
    return [mix(U), mix(V)];
  };

  const teeth: { u: number; w: number; bl: number; h: number; kind: string }[] = [];
  for (const side of [-1, 1]) {
    let u = 0;
    for (const t of TEETH) {
      teeth.push({ u: side * (u + t.w / 2), ...t });
      u += t.w;
    }
  }
  const NECK = -9.4;
  const BASE = -15.2;
  const channels = SAMPLE_IMPLANTS.map((s) => {
    const q = at(s.u);
    const base: V3 = [q.p[0], q.p[1], BASE - 1.7];
    const d = norm([q.t[0] * s.tilt[0] - q.t[1] * s.tilt[1] * -0.2, q.t[1] * s.tilt[0] + s.tilt[1], 1]);
    return { base, d };
  });

  const tooth = (t: (typeof teeth)[0], u: number, v: number, z: number) => {
    const du = Math.abs(u - t.u);
    const top = NECK + t.h;
    const f = clamp((z - NECK) / t.h, -0.3, 1.1);
    let hw = t.w / 2 + 0.12 - 0.75 * (1 - f) ** 2 * (f < 1 ? 1 : 0);
    let hb = t.bl / 2;
    let v0 = v - 0.6;
    let roof = top;
    const s = u - t.u;
    if (t.kind === 'incisor') {
      hb = (t.bl / 2) * (1 - 0.68 * clamp(f, 0, 1));
      v0 = v - 0.6 - 1.5 * f;
    } else if (t.kind === 'canine') {
      hb = (t.bl / 2) * (1 - 0.5 * clamp(f, 0, 1));
      v0 = v - 0.6 - 1 * f;
      roof = top - 0.42 * soft(du, 1);
    } else {
      hb = (t.bl / 2) * (1 - 0.16 * clamp(f, 0, 1));
      const nm = t.kind === 'molar' ? 2 : 1;
      const cu = soft(nm === 2 ? soft(s, 0.8) - t.w / 4 : s, 1.1);
      const cb = soft(soft(v0, 0.5) - t.bl / 4.2, 0.9);
      roof = top - 0.33 * cu - 0.55 * cb;
      if (nm === 2) roof -= 0.45 * Math.exp(-((s / 0.7) ** 2));
    }
    hw = Math.max(hw, 1);
    // Rounded box in plan, capped by the roof surface.
    const r = Math.min(hw, hb) * 0.82;
    const qx = du - hw + r;
    const qy = Math.abs(v0) - hb + r;
    const plan = r - Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - Math.min(Math.max(qx, qy), 0);
    return smin(smin(plan, (roof - z) * 0.85, 1), z - (NECK - 2.5), 0.4);
  };

  const sdf = (p: V3) => {
    const [x, y, z] = p;
    const [u, v] = uv(x, y);
    // Tissue block with a slightly hollow underside and rounded flanges.
    const end = 57.5;
    const bw = 4.7 + 1.1 * clamp((z - BASE) / 5, 0, 1) - 0.4 * clamp((Math.abs(u) - 45) / 12, 0, 1);
    const wav = 0.5 * Math.sin(u * 0.11 + 0.6) + 0.35 * Math.sin(u * 0.23);
    const under = BASE + wav + 0.35 * (1 - ((v - 0.3) / 4) ** 2);
    const side = bw - Math.abs(v - 0.3);
    let gum = smin(side, end - Math.abs(u), 5);
    gum = smin(gum, z - under, 1.8);
    gum = smin(gum, NECK + 1.4 - z, 2.4);
    let t = -1e3;
    for (const q of teeth) if (Math.abs(u - q.u) < 9) t = smax(t, tooth(q, u, v, z), 0.35);
    let d = smax(gum, t, 0.7);
    let hole = -1e3;
    for (const c of channels) {
      const w: V3 = [x - c.base[0], y - c.base[1], z - c.base[2]];
      const s = w[0] * c.d[0] + w[1] * c.d[1] + w[2] * c.d[2];
      const r = Math.sqrt(Math.max(0, w[0] ** 2 + w[1] ** 2 + w[2] ** 2 - s * s));
      if (r > 6) continue;
      d = smax(d, smin(3.1 - r, Math.min(s, 6 - s), 0.5), 1.1);
      if (s < 1.2 && r < 4.6) d = Math.min(d, s < 0 ? s : 1e3);
      const bore = s < 1.9 ? 2.35 : 1.25;
      hole = Math.max(hole, bore - r);
    }
    return smin(d, -hole, 0.3);
  };
  const solid = Manifold.levelSet(sdf, { min: [-35, -44, BASE - 3], max: [35, 26, 2] }, edge, 0, 0.01);
  const piece = solid.decompose().sort((a, b) => b.volume() - a.volume())[0];
  const t = solidToTri(piece.simplify(0.012));
  // Park it at an angle, the way a scanner would hand it over.
  const z = norm([0.16, -0.22, 1]);
  const x = norm(cross([0.35, 1, 0], z));
  const M = invertRigid(frameMatrix(x, cross(z, x), z, [6, -9, 4]));
  return { pos: transformPositions(M, t.pos), idx: t.idx };
}
