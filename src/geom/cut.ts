import type { Manifold } from 'manifold-3d';
import { kernel, solidToTri } from './kernel';
import { build, cantilevers, type Plan } from './separator';
import { shade, type Surface } from './surface';
import type { BarDesign, BarReport, CutResult, Tri } from './types';
import { cross, norm, sub, type V3 } from './vec';

function solid(t: Tri): Manifold {
  const { Manifold, Mesh } = kernel();
  return new Manifold(new Mesh({ numProp: 3, vertProperties: t.pos, triVerts: t.idx }));
}

/** Keep the real pieces of a cut, drop crumbs under 1 mm³. */
function clean(m: Manifold): { solid: Manifold; pieces: number } {
  const { Manifold } = kernel();
  const parts = m.decompose();
  if (parts.length <= 1) return { solid: m, pieces: parts.length };
  const big = parts.filter((p) => p.volume() > 1);
  return { solid: big.length === 1 ? big[0] : Manifold.union(big), pieces: big.length };
}

/** Area of the bar cut across its length, at stations along the centreline. */
function sections(t: Tri, pl: Plan): { min: number; at: V3 | null } {
  const c = pl.centre;
  const { pos: p, idx } = t;
  let min = Infinity;
  let at: V3 | null = null;
  for (let i = 8; i < c.length - 8; i += 4) {
    const o: V3 = [c[i][0], c[i][1], pl.zRef];
    const n = norm(sub(c[Math.min(c.length - 1, i + 3)], c[Math.max(0, i - 3)]));
    const u = cross([0, 0, 1], n);
    let A = 0;
    for (let f = 0; f < idx.length; f += 3) {
      const q: number[] = [];
      const e: number[] = [];
      let near = true;
      // Most triangles are nowhere near this plane: reject on the first corner.
      const j0 = idx[f] * 3;
      if (Math.abs((p[j0] - o[0]) * n[0] + (p[j0 + 1] - o[1]) * n[1]) > 6) continue;
      for (let k = 0; k < 3; k++) {
        const j = idx[f + k] * 3;
        const x = p[j] - o[0], y = p[j + 1] - o[1];
        if (x * x + y * y > 81) {
          near = false;
          break;
        }
        q.push(x * u[0] + y * u[1], p[j + 2] - o[2]);
        e.push(x * n[0] + y * n[1] + 1e-7);
      }
      if (!near) continue;
      const pos = (e[0] > 0 ? 1 : 0) + (e[1] > 0 ? 1 : 0) + (e[2] > 0 ? 1 : 0);
      if (pos === 0 || pos === 3) continue;
      // Segment where the triangle meets the plane, ordered so the solid is on one side.
      let a: number[] | null = null, b: number[] | null = null;
      for (let k = 0; k < 3; k++) {
        const j = (k + 1) % 3;
        if (e[k] > 0 === e[j] > 0) continue;
        const s = e[k] / (e[k] - e[j]);
        const r = [q[k * 2] + (q[j * 2] - q[k * 2]) * s, q[k * 2 + 1] + (q[j * 2 + 1] - q[k * 2 + 1]) * s];
        if (e[k] > 0) a = r;
        else b = r;
      }
      if (a && b) A += (a[0] * b[1] - a[1] * b[0]) / 2;
    }
    A = Math.abs(A);
    if (A > 0.05 && A < min) (min = A), (at = o);
  }
  return { min: Number.isFinite(min) ? min : 0, at };
}

export interface CutSolids {
  bars: Tri[];
  superstructure: Tri;
}

/** One cut: the part splits into the bars and the superstructure that sits on them. */
export function cutAll(
  hybrid: Manifold,
  surface: Surface,
  bars: BarDesign[],
  planFor: (b: BarDesign) => Plan,
  progress: (label: string, f: number) => void,
): { result: CutResult; solids: CutSolids } {
  const { Manifold } = kernel();
  let sup = hybrid;
  const out: CutResult['bars'] = [];
  const tris: Tri[] = [];
  const reports: BarReport[] = [];
  const warnings: string[] = [];
  bars.forEach((bar, i) => {
    const at = (f: number) => (i + f) / (bars.length + 0.4);
    progress(`Building ${bar.name}`, at(0));
    const plan = planFor(bar);
    const b = build(surface, bar, plan, 'final');
    const tag = bars.length > 1 ? `${bar.name}: ` : '';
    warnings.push(...b.info.warnings.map((w) => tag + w));
    progress(`Cutting ${bar.name}`, at(0.45));
    let part = hybrid.intersect(solid(b.bar));
    progress('Cutting the superstructure', at(0.7));
    sup = sup.subtract(solid(b.cap));
    if (bar.refine.recutChannels)
      for (const s of bar.supports) {
        if (s.kind !== 'implant') continue;
        const ax = norm(sub(s.top, s.base));
        const L = Math.hypot(...sub(s.top, s.base));
        const x = norm(cross(Math.abs(ax[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0], ax));
        const y = cross(ax, x);
        const o: V3 = [s.base[0] + ax[0] * s.seat, s.base[1] + ax[1] * s.seat, s.base[2] + ax[2] * s.seat];
        const drill = Manifold.cylinder(L - s.seat + 4, s.channelRadius, s.channelRadius, 64).transform([
          x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, ax[0], ax[1], ax[2], 0, o[0], o[1], o[2], 1,
        ]);
        part = part.subtract(drill);
        sup = sup.subtract(drill);
      }
    const c = clean(part);
    if (c.solid.isEmpty()) throw new Error(`${bar.name} came out empty. Check its margin line and height.`);
    if (c.pieces > 1) warnings.push(`${bar.name} came out in ${c.pieces} pieces.`);
    const t = solidToTri(c.solid);
    tris.push(t);
    out.push({ barId: bar.id, name: bar.name, mesh: shade(t) });
    const sec = sections(t, plan);
    const can = cantilevers(plan, bar);
    reports.push({
      barId: bar.id, name: bar.name, volume: c.solid.volume(), length: can.length,
      minSection: sec.min, minSectionAt: sec.at, cantilevers: can.ends, pieces: c.pieces,
    });
  });
  progress('Finishing', 0.95);
  const c = clean(sup);
  if (c.solid.isEmpty()) throw new Error('Nothing is left of the superstructure. Lower the bar or pull the margin in.');
  if (c.pieces > 1) warnings.push(`The superstructure came out in ${c.pieces} pieces: the bar cuts right through it.`);
  const st = solidToTri(c.solid);
  return {
    result: { bars: out, superstructure: shade(st), report: { bars: reports, superVolume: c.solid.volume(), superPieces: c.pieces, warnings } },
    solids: { bars: tris, superstructure: st },
  };
}
