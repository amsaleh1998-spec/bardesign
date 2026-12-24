import Module, { type Manifold, type ManifoldToplevel } from 'manifold-3d';
import { Surface, weld } from './surface';
import type { LoadInfo, Tri } from './types';
import type { V3 } from './vec';

let api: ManifoldToplevel | null = null;

export async function initKernel(wasmBinary?: Uint8Array): Promise<ManifoldToplevel> {
  if (!api) {
    api = await Module((wasmBinary ? { wasmBinary } : undefined) as never);
    api.setup();
  }
  return api;
}
export const kernel = () => {
  if (!api) throw new Error('Geometry kernel is not loaded.');
  return api;
};

export function solidToTri(m: Manifold): Tri {
  const mesh = m.getMesh();
  const np = mesh.numProp;
  if (np === 3) return { pos: new Float32Array(mesh.vertProperties), idx: new Uint32Array(mesh.triVerts) };
  const n = mesh.vertProperties.length / np;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = mesh.vertProperties[i * np + k];
  return { pos, idx: new Uint32Array(mesh.triVerts) };
}

function tryBuild(tri: Tri): Manifold | null {
  const { Manifold, Mesh } = kernel();
  try {
    const mesh = new Mesh({ numProp: 3, vertProperties: tri.pos, triVerts: tri.idx });
    mesh.merge();
    const m = new Manifold(mesh);
    if (m.isEmpty()) return null;
    if (m.volume() >= 0) return m;
    m.delete();
    const idx = tri.idx.slice();
    for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]];
    const flipped = new Mesh({ numProp: 3, vertProperties: tri.pos, triVerts: idx });
    flipped.merge();
    return new Manifold(flipped);
  } catch {
    return null;
  }
}

/** Drop faces on over-used edges and close the holes that are left with fans. */
export function patchHoles(tri: Tri): Tri {
  const nv = tri.pos.length / 3;
  const nt = tri.idx.length / 3;
  const used = new Set<number>();
  const keep: number[] = [];
  const key = (a: number, b: number) => a * nv + b;
  for (let f = 0; f < nt; f++) {
    const a = tri.idx[f * 3], b = tri.idx[f * 3 + 1], c = tri.idx[f * 3 + 2];
    const e = [key(a, b), key(b, c), key(c, a)];
    if (e.some((k) => used.has(k))) continue;
    e.forEach((k) => used.add(k));
    keep.push(a, b, c);
  }
  const next = new Map<number, number[]>();
  for (const k of used) {
    const a = Math.floor(k / nv);
    const b = k % nv;
    if (!used.has(key(b, a))) {
      const l = next.get(b);
      if (l) l.push(a);
      else next.set(b, [a]);
    }
  }
  const pos = Array.from(tri.pos);
  for (const start of [...next.keys()]) {
    while (next.get(start)?.length) {
      const loop = [start];
      const at = new Map([[start, 0]]);
      let v = start;
      for (;;) {
        const l = next.get(v);
        if (!l?.length) break;
        v = l.pop()!;
        const seen = at.get(v);
        if (seen !== undefined) {
          const ring = loop.splice(seen);
          for (const r of ring) at.delete(r);
          if (ring.length === 3) keep.push(ring[0], ring[1], ring[2]);
          else if (ring.length > 3) {
            const c = pos.length / 3;
            const m = [0, 0, 0];
            for (const r of ring) for (let k = 0; k < 3; k++) m[k] += pos[r * 3 + k] / ring.length;
            pos.push(...m);
            for (let i = 0; i < ring.length; i++) keep.push(ring[i], ring[(i + 1) % ring.length], c);
          }
          if (v === start) break;
        }
        at.set(v, loop.length);
        loop.push(v);
      }
    }
  }
  return { pos: new Float32Array(pos), idx: new Uint32Array(keep) };
}

/** Rebuild a broken mesh as a clean solid by sampling its signed distance. */
export function rebuild(tri: Tri, edge: number): Manifold | null {
  const { Manifold } = kernel();
  const s = new Surface(tri);
  const pad = 1.2;
  const min = s.min.map((v) => v - pad) as V3;
  const max = s.max.map((v) => v + pad) as V3;
  const h = Math.max(0.6, edge * 2);
  const nx = Math.ceil((max[0] - min[0]) / h) + 3;
  const ny = Math.ceil((max[1] - min[1]) / h) + 3;
  const nz = Math.ceil((max[2] - min[2]) / h) + 3;
  const cache = new Float32Array(nx * ny * nz).fill(NaN);
  const exact = (p: V3) => s.closest(p).d * (s.inside(p) ? 1 : -1);
  const sdf = (p: V3) => {
    const i = Math.max(0, Math.min(nx - 1, Math.round((p[0] - min[0]) / h)));
    const j = Math.max(0, Math.min(ny - 1, Math.round((p[1] - min[1]) / h)));
    const k = Math.max(0, Math.min(nz - 1, Math.round((p[2] - min[2]) / h)));
    const c = (k * ny + j) * nx + i;
    const node: V3 = [min[0] + i * h, min[1] + j * h, min[2] + k * h];
    let d = cache[c];
    if (Number.isNaN(d)) d = cache[c] = exact(node);
    const off = Math.hypot(p[0] - node[0], p[1] - node[1], p[2] - node[2]);
    return Math.abs(d) > off ? d : exact(p);
  };
  try {
    const m = Manifold.levelSet(sdf, { min, max }, edge);
    return m.isEmpty() ? null : m;
  } catch {
    return null;
  }
}

/** Turn any scan mesh into a closed solid, saying what it took. */
export function toSolid(tri: Tri): { solid: Manifold; tri: Tri; info: LoadInfo } {
  const s = new Surface(tri);
  const size = s.max.map((v, i) => v - s.min[i]) as V3;
  const info: LoadInfo = {
    triangles: tri.idx.length / 3,
    size,
    watertight: true,
    repaired: 'none',
    note: '',
  };
  let solid = tryBuild(tri);
  if (solid) return { solid, tri, info };
  info.watertight = false;
  const patched = patchHoles(weld(tri.pos, tri.idx, 2e-3));
  const vol = signedVolume(patched);
  solid = tryBuild(patched);
  // A patch that only bridges a wide-open shell gives a solid with almost no volume.
  if (solid && Math.abs(vol) > 1) {
    info.repaired = 'patched';
    info.note = 'Small holes in the mesh were closed.';
    return { solid, tri: patched, info };
  }
  solid = rebuild(tri, Math.max(0.3, Math.max(...size) / 260));
  if (solid) {
    info.repaired = 'rebuilt';
    info.note = 'The mesh was not a closed solid, so its surface was rebuilt at 0.3 mm. Fine detail is softened.';
    return { solid, tri: solidToTri(solid), info };
  }
  throw new Error('This mesh is too damaged to turn into a solid. Export it again as a closed mesh.');
}

export function signedVolume(t: Tri): number {
  let v = 0;
  const { pos: p, idx } = t;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    v +=
      p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) -
      p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) +
      p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}
