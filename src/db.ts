import type { BarDesign } from './geom/types';
import type { M4, V3 } from './geom/vec';

export type CaseStatus = 'active' | 'archived' | 'trash';

export interface CaseDoc {
  id: string;
  label: string;
  patient: string;
  created: number;
  updated: number;
  status: CaseStatus;
  fileName: string;
  fileSize: number;
  jawName?: string;
  /** Step reached, 1 to 6. */
  step: number;
  matrix: M4 | null;
  oriented: boolean;
  marks: V3[];
  bars: BarDesign[];
  active: string;
  picture?: string;
}

/** IndexedDB with a plain in-memory stand-in for browsers that block it. */
let dbp: Promise<IDBDatabase | null> | null = null;
const mem = { cases: new Map<string, unknown>(), files: new Map<string, unknown>() };
type Store = keyof typeof mem;
export let remembers = true;

function open() {
  dbp ??= new Promise((ok) => {
    const fail = () => {
      remembers = false;
      ok(null);
    };
    try {
      const r = indexedDB.open('bardesign', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('cases');
        r.result.createObjectStore('files');
      };
      r.onsuccess = () => ok(r.result);
      r.onerror = fail;
      r.onblocked = fail;
    } catch {
      fail();
    }
  });
  return dbp;
}

async function run<T>(store: Store, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>, alt: () => T): Promise<T> {
  const db = await open();
  if (!db) return alt();
  return new Promise((ok, no) => {
    const tx = db.transaction(store, mode);
    const r = f(tx.objectStore(store));
    tx.oncomplete = () => ok(r.result);
    tx.onerror = tx.onabort = () => no(tx.error ?? new Error('Could not save in this browser. It may be out of space.'));
  });
}

export const db = {
  cases: () => run<CaseDoc[]>('cases', 'readonly', (s) => s.getAll(), () => [...mem.cases.values()] as CaseDoc[]),
  putCase: (c: CaseDoc) =>
    run('cases', 'readwrite', (s) => s.put(c, c.id), () => (mem.cases.set(c.id, structuredClone(c)), c.id)),
  putFile: (key: string, bytes: ArrayBuffer) =>
    run('files', 'readwrite', (s) => s.put(bytes, key), () => (mem.files.set(key, bytes), key)),
  file: (key: string) =>
    run<ArrayBuffer | undefined>('files', 'readonly', (s) => s.get(key), () => mem.files.get(key) as ArrayBuffer | undefined),
  async remove(id: string) {
    await run('cases', 'readwrite', (s) => s.delete(id), () => void mem.cases.delete(id));
    for (const k of [`${id}:part`, `${id}:jaw`]) await run('files', 'readwrite', (s) => s.delete(k), () => void mem.files.delete(k));
  },
};
