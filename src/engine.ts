import type { Ops } from './worker';

type Args<K extends keyof Ops> = Parameters<Ops[K]>[0];
type Out<K extends keyof Ops> = Awaited<ReturnType<Ops[K]>>;

export class Cancelled extends Error {}

interface Job {
  ok: (v: never) => void;
  no: (e: Error) => void;
  progress?: (label: string, f: number) => void;
}

/** Talks to the geometry worker. Cancelling restarts it, since a cut cannot be interrupted midway. */
class Engine {
  private worker: Worker | null = null;
  private jobs = new Map<number, Job>();
  private next = 1;

  private start(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      const m = e.data as { id: number; value?: never; error?: string; label?: string; f?: number };
      const job = this.jobs.get(m.id);
      if (!job) return;
      if (m.label !== undefined) return job.progress?.(m.label, m.f ?? 0);
      this.jobs.delete(m.id);
      if (m.error !== undefined) job.no(new Error(m.error));
      else job.ok(m.value as never);
    };
    w.onerror = (e) => this.stop(new Error(e.message || 'The geometry engine could not start in this browser.'));
    this.worker = w;
    return w;
  }

  call<K extends keyof Ops>(op: K, args: Args<K>, progress?: Job['progress']): Promise<Out<K>> {
    const w = this.start();
    const id = this.next++;
    return new Promise((ok, no) => {
      this.jobs.set(id, { ok: ok as never, no, progress });
      w.postMessage({ id, op, args });
    });
  }

  stop(reason: Error = new Cancelled('Cancelled')) {
    this.worker?.terminate();
    this.worker = null;
    const jobs = [...this.jobs.values()];
    this.jobs.clear();
    jobs.forEach((j) => j.no(reason));
  }
}
export const engine = new Engine();
