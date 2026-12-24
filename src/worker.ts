/// <reference lib="webworker" />
import type { Manifold } from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { cutAll } from './geom/cut';
import { parseMesh, writeSTL } from './geom/files';
import { initKernel, toSolid } from './geom/kernel';
import { proposeMargin } from './geom/margin';
import { alignToPoints, centred, flip, levelAutomatically } from './geom/orient';
import { build, makePlan, preview, proposeForm, type Plan } from './geom/separator';
import { findSupports, supportAt } from './geom/supports';
import { shade, Surface, transformTri } from './geom/surface';
import type { BarDesign, LoadInfo, Tri } from './geom/types';
import { applyM4, invertRigid, type M4, type V3 } from './geom/vec';

let raw: Tri | null = null;
let rawSolid: Manifold | null = null;
let M: M4 | null = null;
let surface: Surface | null = null;
let solid: Manifold | null = null;
let plans = new Map<string, { key: string; plan: Plan }>();

const ready = fetch(new URL(wasmUrl, import.meta.url))
  .then((r) => r.arrayBuffer())
  .then((b) => initKernel(new Uint8Array(b)));

const need = <T,>(v: T | null): T => {
  if (v === null) throw new Error('No case is open.');
  return v;
};

function planFor(bar: BarDesign): Plan {
  const key = JSON.stringify(bar.margin);
  const hit = plans.get(bar.id);
  if (hit?.key === key) return hit.plan;
  const plan = makePlan(need(surface), bar);
  plans.set(bar.id, { key, plan });
  return plan;
}

type Progress = (label: string, f: number) => void;

const ops = {
  async load(a: { bytes: ArrayBuffer; name: string }, progress: Progress) {
    progress('Reading the file', 0.1);
    const parsed = parseMesh(a.bytes, a.name);
    progress('Checking the mesh', 0.4);
    rawSolid?.delete();
    solid?.delete();
    solid = null;
    surface = null;
    M = null;
    plans = new Map();
    const r = toSolid(parsed);
    raw = r.tri;
    rawSolid = r.solid;
    progress('Preparing the view', 0.8);
    return { info: r.info satisfies LoadInfo, tri: raw, shaded: shade(raw, 45), centred: centred(raw) };
  },
  async context(a: { bytes: ArrayBuffer; name: string }) {
    return shade(parseMesh(a.bytes, a.name), 60);
  },
  async level() {
    return levelAutomatically(need(raw), need(rawSolid));
  },
  async align(a: { matrix: M4; points: V3[] }) {
    return alignToPoints(need(raw), a.matrix, a.points);
  },
  async flip(a: { matrix: M4 }) {
    return flip(need(raw), a.matrix);
  },
  /** Fix the working frame. Everything after this is measured in it. */
  async pose(a: { matrix: M4 }) {
    if (M && a.matrix.every((v, i) => v === M![i])) return;
    M = a.matrix;
    surface = new Surface(transformTri(M, need(raw)));
    solid?.delete();
    solid = need(rawSolid).transform(M as never);
    plans = new Map();
  },
  async findSupports(_: null, progress: Progress) {
    return findSupports(need(surface), (f) => progress('Searching for screw channels', f));
  },
  async supportAt(a: { p: V3; kind: 'implant' | 'tooth' }) {
    return supportAt(need(surface), a.p, a.kind);
  },
  async proposeMargin(a: { bar: BarDesign; inset: number }) {
    const p = proposeMargin(need(surface), a.bar.supports, a.inset);
    if (p.length < 4) throw new Error('No tissue side was found. Check the orientation: teeth should face up.');
    return p;
  },
  async proposeForm(a: { bar: BarDesign }) {
    return proposeForm(need(surface), a.bar, planFor(a.bar));
  },
  async separator(a: { bar: BarDesign }) {
    return preview(build(need(surface), a.bar, planFor(a.bar), 'preview'));
  },
  async cut(a: { bars: BarDesign[] }, progress: Progress) {
    const r = cutAll(need(solid), need(surface), a.bars, planFor, progress);

    return r.result;
  },
  /** STL of one part, by default where the original file had it. */
  async stl(a: { pos: Float32Array; title: string; frame: 'scan' | 'working'; matrix: M4 }) {
    let pos = a.pos;
    if (a.frame === 'scan') {
      const inv = invertRigid(a.matrix);
      pos = new Float32Array(a.pos.length);
      for (let i = 0; i < pos.length; i += 3) {
        const p = applyM4(inv, [a.pos[i], a.pos[i + 1], a.pos[i + 2]]);
        pos[i] = p[0];
        pos[i + 1] = p[1];
        pos[i + 2] = p[2];
      }
    }
    return writeSTL(pos, a.title);
  },
};
export type Ops = typeof ops;

/** Buffers worth moving instead of copying: results the worker does not keep. */
const buffers = (v: unknown, out: Transferable[] = [], keep: unknown = raw): Transferable[] => {
  if (v === keep) return out;
  if (v instanceof ArrayBuffer) out.push(v);
  else if (ArrayBuffer.isView(v)) out.push(v.buffer as ArrayBuffer);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) buffers(x, out, keep);
  return out;
};

let queue: Promise<unknown> = ready;
self.onmessage = (e: MessageEvent<{ id: number; op: keyof Ops; args: never }>) => {
  const { id, op, args } = e.data;
  queue = queue.then(async () => {
    try {
      await ready;
      const value = await (ops[op] as (a: never, p: Progress) => Promise<unknown>)(args, (label, f) =>
        self.postMessage({ id, label, f }),
      );
      self.postMessage({ id, value }, [...new Set(buffers(value))]);
    } catch (err) {
      self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
    }
  });
};
