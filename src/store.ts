import { create } from 'zustand';
import { db, remembers, type CaseDoc, type CaseStatus } from './db';
import { Cancelled, engine } from './engine';
import { strokeToPoints } from './geom/margin';
import { Surface } from './geom/surface';
import {
  newBar, uid, type BarDesign, type CutResult, type Dab, type Form, type LoadInfo, type Refine, type SeparatorResult,
  type ShadedMesh, type Support, type SupportKind, type Tri,
} from './geom/types';
import { applyM4, dist, invertRigid, mulM4, transformPositions, type M4, type V3 } from './geom/vec';
import { saveFile } from './save';

export const STEPS = ['Orientation', 'Supports', 'Margin line', 'Form', 'Refine', 'Result'] as const;
export type RefineTab = 'shape' | 'cement' | 'retention' | 'undercuts';
export type BrushKind = Dab['kind'];

export interface Part {
  tri: Tri;
  shaded: ShadedMesh;
  info: LoadInfo;
}

interface Busy {
  label: string;
  f: number;
  cancel: boolean;
}

interface View {
  part: boolean;
  xray: boolean;
  separator: boolean;
  bar: boolean;
  cap: boolean;
  capOpacity: number;
  lift: number;
  jaw: boolean;
}

interface History {
  past: { bars: BarDesign[]; active: string }[];
  future: { bars: BarDesign[]; active: string }[];
}

export interface State {
  cases: CaseDoc[];
  loaded: boolean;
  doc: CaseDoc | null;
  part: Part | null;
  jaw: ShadedMesh | null;
  /** Part surface in the working frame, for picking on the main thread. */
  surface: Surface | null;
  busy: Busy | null;
  error: string | null;
  seps: Record<string, SeparatorResult>;
  sepBusy: boolean;
  sepError: string | null;
  result: CutResult | null;
  history: History;
  supportMode: SupportKind | null;
  selected: string | null;
  marginMode: 'draw' | 'points';
  point: number | null;
  refineTab: RefineTab;
  brush: { kind: BrushKind; size: number; amount: number } | null;
  view: View;
  panel: boolean;
}

const startView: View = {
  part: true, xray: false, separator: true, bar: true, cap: true, capOpacity: 0.35, lift: 0, jaw: false,
};

const blank = {
  part: null, jaw: null, surface: null, seps: {}, sepBusy: false, sepError: null, result: null,
  history: { past: [], future: [] }, supportMode: null, selected: null, marginMode: 'points' as const, point: null,
  refineTab: 'shape' as const, brush: null, view: startView, error: null, busy: null, panel: true,
};

export const useStore = create<State>(() => ({ cases: [], loaded: false, doc: null, ...blank }));
const set = useStore.setState;
const get = useStore.getState;

export const activeBar = (s: State): BarDesign | null => s.doc?.bars.find((b) => b.id === s.doc!.active) ?? null;

// ---------------------------------------------------------------- persistence

let saveTimer = 0;
function save(doc: CaseDoc, now = false) {
  clearTimeout(saveTimer);
  const go = () =>
    db.putCase(doc).catch((e) => set({ error: e instanceof Error ? e.message : 'Could not save this case.' }));
  if (now) return go();
  saveTimer = window.setTimeout(go, 400);
}

function patch(p: Partial<CaseDoc>) {
  const d = get().doc;
  if (!d) return;
  const doc = { ...d, ...p, updated: Date.now() };
  set((s) => ({ doc, cases: s.cases.map((c) => (c.id === doc.id ? doc : c)) }));
  save(doc);
}

const remember = (id: string | null) => {
  try {
    if (id) sessionStorage.setItem('bardesign.open', id);
    else sessionStorage.removeItem('bardesign.open');
  } catch {
    /* a private window */
  }
};

export async function boot() {
  try {
    const cases = await db.cases();
    set({ cases: cases.sort((a, b) => b.updated - a.updated), loaded: true });
    let id: string | null = null;
    try {
      id = sessionStorage.getItem('bardesign.open');
    } catch {
      /* a private window */
    }
    if (id && cases.some((c) => c.id === id && c.status !== 'trash')) await openCase(id);
  } catch (e) {
    set({ loaded: true, error: msg(e) });
  }
}

const msg = (e: unknown) => (e instanceof Error ? e.message : ((e as { message?: string })?.message ?? String(e)));

/** Run one slow job with progress on screen. Resolves to null when it fails or is cancelled. */
async function job<T>(label: string, f: (p: (l: string, x: number) => void) => Promise<T>, cancel = false): Promise<T | null> {
  set({ busy: { label, f: 0, cancel }, error: null });
  try {
    return await f((l, x) => set({ busy: { label: l, f: x, cancel } }));
  } catch (e) {
    if (!(e instanceof Cancelled)) set({ error: msg(e) });
    return null;
  } finally {
    set({ busy: null });
  }
}

export const dismissError = () => set({ error: null });

// ---------------------------------------------------------------- cases

export interface NewCase {
  label: string;
  patient: string;
  part: File;
  jaw?: File | null;
}

export async function createCase(n: NewCase, openIt = true) {
  const id = uid();
  const bar = newBar(1);
  const doc: CaseDoc = {
    id, label: n.label || n.part.name.replace(/\.[^.]+$/, ''), patient: n.patient, created: Date.now(), updated: Date.now(),
    status: 'active', fileName: n.part.name, fileSize: n.part.size, jawName: n.jaw?.name, step: 1, matrix: null,
    oriented: false, marks: [], bars: [bar], active: bar.id,
  };
  try {
    await db.putFile(`${id}:part`, await n.part.arrayBuffer());
    if (n.jaw) await db.putFile(`${id}:jaw`, await n.jaw.arrayBuffer());
    await db.putCase(doc);
    set((s) => ({ cases: [doc, ...s.cases] }));
    if (openIt) await openCase(id);
  } catch (e) {
    set({ error: msg(e) });
  }
}

export async function openDemo() {
  const file = await job('Fetching the demo arch', async (p) => {
    const r = await fetch('./demo.json');
    if (!r.ok || !r.body) throw new Error('The demo file could not be loaded.');
    const text = new TextDecoder();
    const rd = r.body.getReader();
    let json = '';
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      json += text.decode(value, { stream: true });
      p(`Fetching the demo arch, ${(json.length / 1e6).toFixed(1)} MB`, Math.min(0.95, json.length / 3.5e6));
    }
    const packed = Uint8Array.from(atob((JSON.parse(json) as { gzip: string }).gzip), (c) => c.charCodeAt(0));
    const stl = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    return new File([stl], 'demo-all-on-4.stl');
  });
  if (file) await createCase({ label: 'Demo: All-on-4 hybrid', patient: '', part: file });
}

let opening = 0;
export async function openCase(id: string) {
  const doc = get().cases.find((c) => c.id === id);
  if (!doc) return;
  const turn = ++opening;
  remember(id);
  set({ doc, ...blank });
  await job('Opening the case', async (p) => {
    const bytes = await db.file(`${id}:part`);
    if (!bytes) throw new Error('The scan of this case is no longer stored in this browser.');
    const r = await engine.call('load', { bytes, name: doc.fileName }, p);
    if (turn !== opening) return;
    const part: Part = { tri: r.tri, shaded: r.shaded, info: r.info };
    const matrix = doc.matrix ?? r.centred;
    set({ part });
    await pose(matrix);
    patch({ matrix });
    if (doc.jawName) {
      const jb = await db.file(`${id}:jaw`);
      if (jb) set({ jaw: await engine.call('context', { bytes: jb, name: doc.jawName }) });
    }
    // Results are rebuilt rather than stored: they follow from the design.
    if (doc.step > 5) patch({ step: 5 });
  });
  if (turn === opening && get().part) refreshSeparators();
}

async function pose(matrix: M4) {
  const { part } = get();
  if (!part) return;
  set({ surface: new Surface({ pos: transformPositions(matrix, part.tri.pos), idx: part.tri.idx }) });
  await engine.call('pose', { matrix });
}

/** After a cancel the worker is empty; put the open case back in it. */
async function reload() {
  const { doc } = get();
  if (!doc?.matrix) return;
  const bytes = await db.file(`${doc.id}:part`);
  if (!bytes) return;
  await engine.call('load', { bytes, name: doc.fileName });
  await engine.call('pose', { matrix: doc.matrix });
}

export async function cancel() {
  engine.stop();
  // Let the stopped job clear its own progress first.
  await new Promise((r) => setTimeout(r));
  await job('Getting ready again', reload);
}

export function closeCase(picture?: string) {
  if (picture) patch({ picture });
  const d = get().doc;
  if (d) save(d, true);
  opening++;
  remember(null);
  engine.stop();
  set((s) => ({ doc: null, ...blank, cases: [...s.cases].sort((a, b) => b.updated - a.updated) }));
}

export async function setStatus(id: string, status: CaseStatus) {
  const c = get().cases.find((q) => q.id === id);
  if (!c) return;
  const next = { ...c, status };
  set((s) => ({ cases: s.cases.map((q) => (q.id === id ? next : q)) }));
  await db.putCase(next).catch((e) => set({ error: msg(e) }));
}

export async function deleteForever(id: string) {
  await db.remove(id).catch((e) => set({ error: msg(e) }));
  set((s) => ({ cases: s.cases.filter((c) => c.id !== id) }));
}

export const renameCase = (label: string) => patch({ label });
export const isRemembered = () => remembers;

// ---------------------------------------------------------------- editing with undo

let lastEdit = { key: '', at: 0 };

/** Change the bars. Repeated edits with the same key within a second undo as one. */
function edit(f: (bars: BarDesign[], active: string) => { bars: BarDesign[]; active?: string }, key = '') {
  const { doc, history } = get();
  if (!doc) return;
  const r = f(doc.bars, doc.active);
  const now = Date.now();
  const merge = key !== '' && key === lastEdit.key && now - lastEdit.at < 1000;
  lastEdit = { key, at: now };
  if (!merge) set({ history: { past: [...history.past.slice(-60), { bars: doc.bars, active: doc.active }], future: [] } });
  set({ result: null });
  patch({ bars: r.bars, active: r.active ?? doc.active, step: Math.min(doc.step, 5) });
}

const editBar = (f: (b: BarDesign) => BarDesign, key = '') =>
  edit((bars, active) => ({ bars: bars.map((b) => (b.id === active ? f(b) : b)) }), key);

function travel(from: 'past' | 'future', to: 'past' | 'future') {
  const { doc, history } = get();
  const last = history[from].at(-1);
  if (!doc || !last) return;
  set({
    history: { ...history, [from]: history[from].slice(0, -1), [to]: [...history[to], { bars: doc.bars, active: doc.active }] } as History,
    result: null, selected: null, point: null,
  });
  lastEdit.key = '';
  patch({ ...last, step: Math.min(doc.step, 5) });
  leaveUnready();
  refreshSeparators();
}
export const undo = () => travel('past', 'future');
export const redo = () => travel('future', 'past');

// ---------------------------------------------------------------- steps

/** Why a step cannot be opened yet, or null. */
export function blocked(s: State, step: number): string | null {
  const b = activeBar(s);
  if (!s.part) return 'Still loading';
  if (step >= 2 && !s.doc?.oriented) return 'Confirm the orientation first';
  if (step >= 4 && !b?.margin.closed) return 'Close the margin line first';
  if (step >= 5 && (!b || !s.seps[b.id])) return 'Build the separator first';
  if (step >= 6 && !s.result) return 'Cut the bar first';
  return null;
}

export function goto(step: number) {
  const s = get();
  if (blocked(s, step)) return;
  set({ supportMode: step === 2 && !activeBar(s)?.supports.length ? 'implant' : null, selected: null, point: null, brush: null });
  patch({ step });
  if (step >= 4) refreshSeparators();
}

function leaveUnready() {
  const s = get();
  let step = s.doc?.step ?? 1;
  while (step > 1 && blocked(s, step)) step--;
  if (s.doc && step !== s.doc.step) patch({ step });
}

// ---------------------------------------------------------------- orientation

export async function setMatrix(matrix: M4) {
  const { doc } = get();
  if (!doc?.matrix) return;
  const rel = mulM4(matrix, invertRigid(doc.matrix));
  const at = (p: V3) => applyM4(rel, p);
  // Anything already drawn stays where it is on the part.
  const bars = doc.bars.map((b) => ({
    ...b,
    supports: b.supports.map((s) => ({ ...s, base: at(s.base), top: at(s.top) })),
    margin: { ...b.margin, points: b.margin.points.map(at) },
    dabs: b.dabs.map((d) => ({ ...d, p: at(d.p) })),
  }));
  set({ seps: {}, result: null, history: { past: [], future: [] } });
  await pose(matrix);
  patch({ matrix, bars, marks: doc.marks.map(at), oriented: false });
}

export const levelAuto = () =>
  job('Levelling the arch', async () => setMatrix(await engine.call('level', null as never)));

export const flipOver = () =>
  job('Turning it over', async () => setMatrix(await engine.call('flip', { matrix: get().doc!.matrix! })));

export const alignMarks = () =>
  job('Aligning', async () => {
    const d = get().doc!;
    await setMatrix(await engine.call('align', { matrix: d.matrix!, points: d.marks }));
  });

export const addMark = (p: V3) => patch({ marks: [...get().doc!.marks, p] });
export const undoMark = () => patch({ marks: get().doc!.marks.slice(0, -1) });
export const clearMarks = () => patch({ marks: [] });

export function confirmOrientation() {
  patch({ oriented: true });
  goto(2);
}

// ---------------------------------------------------------------- bars

export const pickBar = (id: string) => {
  patch({ active: id });
  set({ selected: null, point: null });
  leaveUnready();
  refreshSeparators();
};
export const addBar = () => {
  const b = newBar((get().doc?.bars.length ?? 0) + 1);
  edit((bars) => ({ bars: [...bars, b], active: b.id }));
  set({ supportMode: 'implant', selected: null });
  if ((get().doc?.step ?? 1) > 2) patch({ step: 2 });
};
export const renameBar = (name: string) => editBar((b) => ({ ...b, name }), 'rename');
export const removeBar = () => {
  edit((bars, active) => {
    const rest = bars.filter((b) => b.id !== active);
    return { bars: rest, active: rest[0].id };
  });
  leaveUnready();
};

// ---------------------------------------------------------------- supports

export async function searchSupports() {
  const found = await job('Searching for screw channels', (p) => engine.call('findSupports', null, p), true);
  if (!found) return;
  const others = get().doc!.bars.filter((b) => b.id !== get().doc!.active).flatMap((b) => b.supports);
  const mine = found.filter((f) => !others.some((o) => dist(o.base, f.base) < 2));
  if (!mine.length) {
    set({ error: 'No open screw channels were found. Add supports by clicking inside a channel.' });
    return;
  }
  editBar((b) => ({ ...b, supports: [...b.supports.filter((s) => s.kind === 'tooth'), ...mine] }));
  set({ supportMode: null, selected: null });
}

export async function addSupport(p: V3) {
  const kind = get().supportMode;
  if (!kind) return;
  try {
    const s = await engine.call('supportAt', { p, kind });
    const bar = activeBar(get());
    if (bar?.supports.some((q) => dist(q.base, s.base) < 1)) {
      set({ error: 'There is already a support here.' });
      return;
    }
    editBar((b) => ({ ...b, supports: [...b.supports, s] }));
    set({ selected: s.id });
  } catch (e) {
    set({ error: msg(e) });
  }
}
export const selectSupport = (id: string | null) => set({ selected: id });
export const updateSupport = (id: string, p: Partial<Support>, key = 'support') =>
  editBar((b) => ({ ...b, supports: b.supports.map((s) => (s.id === id ? { ...s, ...p } : s)) }), key + id);
export const removeSupport = (id: string) => {
  editBar((b) => ({ ...b, supports: b.supports.filter((s) => s.id !== id) }));
  set({ selected: null });
};

// ---------------------------------------------------------------- margin line

export async function proposeMarginLine() {
  const bar = activeBar(get())!;
  const pts = await job('Proposing a margin line', () => engine.call('proposeMargin', { bar, inset: 0.9 }));
  if (pts) editBar((b) => ({ ...b, margin: { points: pts, closed: true } }));
  set({ point: null });
}
export const setMargin = (points: V3[], closed: boolean, key = '') =>
  editBar((b) => ({ ...b, margin: { points, closed } }), key);
export const clearMargin = () => {
  setMargin([], false);
  set({ point: null });
};
export function removePoint(i: number) {
  const m = activeBar(get())!.margin;
  const points = m.points.filter((_, k) => k !== i);
  setMargin(points, m.closed && points.length >= 4);
  set({ point: null });
}

/** Finish a freehand stroke: start a line, extend it, or redraw a stretch of a closed one. */
export function drawStroke(stroke: V3[]) {
  if (stroke.length < 3) return;
  const m = activeBar(get())!.margin;
  const pts = strokeToPoints(stroke);
  const a = pts[0], b = pts[pts.length - 1];
  if (m.closed) {
    const near = (p: V3) => {
      let k = 0;
      m.points.forEach((q, i) => {
        if (dist(q, p) < dist(m.points[k], p)) k = i;
      });
      return k;
    };
    const i = near(a), j = near(b), n = m.points.length;
    if (dist(m.points[i], a) > 4 || dist(m.points[j], b) > 4 || i === j) {
      set({ error: 'Start and end the stroke on the line to redraw that stretch, or clear the line first.' });
      return;
    }
    const fwd = (j - i + n) % n;
    const keep: V3[] = [];
    // Replace the shorter way round.
    if (fwd <= n / 2) for (let k = (j + 1) % n; k !== i; k = (k + 1) % n) keep.push(m.points[k]);
    else for (let k = (i + 1) % n; k !== j; k = (k + 1) % n) keep.push(m.points[k]);
    setMargin(fwd <= n / 2 ? [...pts, ...keep] : [...pts.reverse(), ...keep], true);
    return;
  }
  const all = m.points.length && dist(m.points[m.points.length - 1], a) < 6 ? [...m.points, ...pts.slice(1)] : pts;
  const closes = all.length > 4 && dist(all[0], all[all.length - 1]) < 4;
  setMargin(closes ? all.slice(0, -1) : all, closes);
}

// ---------------------------------------------------------------- form and refine

export const setForm = (p: Partial<Form>) => {
  editBar((b) => ({ ...b, form: { ...b.form, ...p } }), 'form' + Object.keys(p));
  refreshSeparators();
};
export const setRefine = (p: Partial<Refine>) => {
  editBar((b) => ({ ...b, refine: { ...b.refine, ...p } }), 'refine' + Object.keys(p));
  refreshSeparators();
};
export async function proposeFormNow() {
  const bar = activeBar(get())!;
  const form = await job('Measuring the room under the teeth', () => engine.call('proposeForm', { bar }));
  if (form) setForm(form);
}
export const addDabs = (dabs: Dab[]) => {
  if (!dabs.length) return;
  editBar((b) => ({ ...b, dabs: [...b.dabs, ...dabs] }));
  refreshSeparators();
};
export const clearDabs = (kinds: BrushKind[]) => {
  editBar((b) => ({ ...b, dabs: b.dabs.filter((d) => !kinds.includes(d.kind)) }));
  refreshSeparators();
};

/** The separator follows the design: latest request wins, at most one is running. */
let sepTimer = 0;
let sepRunning = false;
const sepKeys = new Map<string, string>();
const keyOf = (b: BarDesign) => JSON.stringify([b.supports, b.margin, b.form, b.refine, b.dabs]);

export function refreshSeparators(wait = 180) {
  clearTimeout(sepTimer);
  sepTimer = window.setTimeout(buildSeparator, wait);
}

async function buildSeparator() {
  const s = get();
  if (!s.doc || s.doc.step < 4 || sepRunning) return;
  const todo = s.doc.bars
    .filter((b) => b.margin.closed && (!s.seps[b.id] || sepKeys.get(b.id) !== keyOf(b)))
    .sort((a, b) => Number(b.id === s.doc!.active) - Number(a.id === s.doc!.active))[0];
  if (!todo) return;
  sepRunning = true;
  set({ sepBusy: true, sepError: null });
  const caseId = s.doc.id;
  let again = true;
  try {
    const r = await engine.call('separator', { bar: todo });
    if (get().doc?.id === caseId) {
      sepKeys.set(todo.id, keyOf(todo));
      set((q) => ({ seps: { ...q.seps, [todo.id]: r } }));
    }
  } catch (e) {
    again = false;
    if (!(e instanceof Cancelled) && get().doc?.id === caseId) {
      const { [todo.id]: _, ...rest } = get().seps;
      set({ seps: rest, sepError: msg(e) });
    }
    // A change made meanwhile deserves its own try.
    const now = get().doc?.bars.find((b) => b.id === todo.id);
    if (now && keyOf(now) !== keyOf(todo)) again = true;
  } finally {
    sepRunning = false;
    set({ sepBusy: false });
  }
  if (again) refreshSeparators(0);
}

export async function cutNow() {
  const { doc } = get();
  if (!doc) return;
  const bars = doc.bars.filter((b) => b.margin.closed);
  const r = await job('Cutting', (p) => engine.call('cut', { bars }, p), true);
  if (!r) return;
  const skipped = doc.bars.filter((b) => !b.margin.closed);
  if (skipped.length) r.report.warnings.push(`${skipped.map((b) => b.name).join(', ')} has no closed margin line and was left out.`);
  set({ result: r, brush: null, view: { ...get().view, bar: true, cap: true, lift: 0 } });
  patch({ step: 6 });
}

const slug = (s: string) => s.trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'case';

export async function download(what: 'superstructure' | string, frame: 'scan' | 'working') {
  const { result, doc } = get();
  if (!result || !doc?.matrix) return;
  const mesh = what === 'superstructure' ? result.superstructure : result.bars.find((b) => b.barId === what)!.mesh;
  const name = what === 'superstructure' ? 'superstructure' : slug(result.bars.find((b) => b.barId === what)!.name);
  await job('Writing the STL', async () => {
    const data = await engine.call('stl', { pos: mesh.pos, title: `${name} (mm)`, frame, matrix: doc.matrix! });
    try {
      await saveFile(`${slug(doc.label)}-${name}.stl`, data);
    } catch (e) {
      if ((e as { code?: string }).code !== 'declined') throw e;
    }
  });
}

export const setView = (p: Partial<View>) => set((s) => ({ view: { ...s.view, ...p } }));
