import { Archive, ArchiveRestore, Box, FolderOpen, Play, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import { createElement, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { CaseDoc, CaseStatus } from '../db';
import { ACCEPT } from '../geom/files';
import { createCase, deleteForever, isRemembered, openCase, openDemo, setStatus, STEPS, useStore } from '../store';
import bar from '../bar.webp';
import teeth from '../teeth.webp';

const TABS: { id: CaseStatus; name: string; empty: string }[] = [
  { id: 'active', name: 'Active', empty: 'No active cases. Start one from a hybrid or All-on-X file.' },
  { id: 'archived', name: 'Archived', empty: 'Nothing archived yet. Archive a finished case to clear it off the bench.' },
  { id: 'trash', name: 'Trash', empty: 'The trash is empty.' },
];

/** How long the walkthrough video in public/ runs. */
const FILM_LENGTH = '2 min';

/** What happens at each step, for someone who has not opened a case yet. */
const DOES = [
  'Level the arch on its biting plane.',
  'Find the screw channels.',
  'Mark where the bar ends.',
  'Shape the bar, Classic or Rail.',
  'Set the cement gap, retention and undercuts.',
  'Save the bar and the teeth as STL.',
];

const when = (t: number) =>
  new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(t);
export const mb = (n: number) => (n / 1e6 >= 0.1 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.ceil(n / 1e3)} kB`);

export function Home() {
  const cases = useStore((s) => s.cases);
  const loaded = useStore((s) => s.loaded);
  const [tab, setTab] = useState<CaseStatus>('active');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [film, setFilm] = useState(false);
  const many = useRef<HTMLInputElement>(null);
  const here = cases.filter((c) => c.status === tab);
  const list = here.filter((c) => `${c.label} ${c.patient} ${c.fileName}`.toLowerCase().includes(q.trim().toLowerCase()));
  const first = loaded && cases.length === 0;

  return (
    <div className="home">
      <header>
        <h1>BarDesign</h1>
        <p>Split a full-arch hybrid into a milled bar and the teeth that seat on it.</p>
        <div className="row">
          <button type="button" className="main" onClick={() => setAdding(true)}>
            <Plus size={18} /> New case
          </button>
          <button type="button" className="ghost" onClick={() => many.current?.click()}>
            <Upload size={18} /> Upload several
          </button>
          <button type="button" className="ghost" onClick={() => void openDemo()}>
            <Box size={18} /> Open the demo case
          </button>
          {/* Drawn by claude.ai when the app is hosted there; empty elsewhere. */}
          {createElement('claude-share')}
          <input
            ref={many}
            id="many"
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            onChange={async (e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              for (const f of files) await createCase({ label: '', patient: '', part: f }, false);
            }}
          />
        </div>
        <button type="button" className="watch" onClick={() => setFilm(true)}>
          <i aria-hidden="true">
            <Play size={13} fill="currentColor" />
          </i>
          Watch the demo <small>{FILM_LENGTH}</small>
        </button>
        <Arch />
      </header>
      <main>
        <div className="bar">
          <div className="tabs" role="tablist">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} onClick={() => setTab(t.id)}>
                {t.name} <small>{cases.filter((c) => c.status === t.id).length}</small>
              </button>
            ))}
          </div>
          <label className="search" htmlFor="q">
            <Search size={16} />
            <input id="q" type="search" placeholder="Search cases" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        </div>
        {list.length > 0 ? (
          <ul className="cases">
            {list.map((c, i) => (
              <Row key={c.id} c={c} i={i} />
            ))}
          </ul>
        ) : (
          loaded && (
            <p className="empty">
              {here.length ? `No case matches “${q}”.` : first ? 'No cases yet. Add your own scan, or open the demo case to try every step.' : TABS.find((t) => t.id === tab)!.empty}
            </p>
          )
        )}
        {first && (
          <button type="button" className="filmcard" onClick={() => setFilm(true)}>
            <span className="thumb">
              <img src="./walkthrough.jpg" alt="" loading="lazy" />
              <i aria-hidden="true">
                <Play size={18} fill="currentColor" />
              </i>
            </span>
            <span>
              <strong>Watch a whole case, start to finish</strong>
              <span>One scan becomes a bar and its teeth, in six narrated steps and under two minutes.</span>
            </span>
          </button>
        )}
        {first && (
          <ol className="flow" aria-label="The six steps of a case">
            {STEPS.map((n, i) => (
              <li key={n} style={{ '--i': i } as CSSProperties}>
                <b aria-hidden="true">{i + 1}</b>
                <strong>{n}</strong>
                <span>{DOES[i]}</span>
              </li>
            ))}
          </ol>
        )}
        <p className="foot">
          {isRemembered()
            ? 'Cases and scans stay in this browser. Nothing is uploaded, and clearing site data deletes them.'
            : 'This browser blocks storage, so cases are lost when the page closes. Save your STL files before leaving.'}
        </p>
      </main>
      {adding && <NewCaseDialog onClose={() => setAdding(false)} />}
      {film && <Film onClose={() => setFilm(false)} />}
    </div>
  );
}

function Row({ c, i }: { c: CaseDoc; i: number }) {
  const [sure, setSure] = useState(false);
  const canOpen = c.status !== 'trash';
  const text = (
    <>
      {c.picture ? <img src={c.picture} alt="" /> : <span className="nopic"><Box size={26} /></span>}
      <span className="what">
        <strong>{c.label}</strong>
        <span>{[c.patient, c.fileName, mb(c.fileSize)].filter(Boolean).join(', ')}</span>
      </span>
      <span className="where">
        <span>
          <span className="dots" aria-hidden="true">
            {STEPS.map((n, k) => (
              <i key={n} className={k < c.step ? 'on' : undefined} />
            ))}
          </span>
          {STEPS[c.step - 1]}
        </span>
        <span>{when(c.updated)}</span>
      </span>
    </>
  );
  return (
    <li style={{ '--i': Math.min(i, 12) } as CSSProperties}>
      {canOpen ? (
        <button type="button" className="open" onClick={() => void openCase(c.id)}>
          {text}
        </button>
      ) : (
        <div className="open">{text}</div>
      )}
      <span className="acts">
        {c.status === 'active' && (
          <button type="button" title="Archive" aria-label={`Archive ${c.label}`} onClick={() => void setStatus(c.id, 'archived')}>
            <Archive size={18} />
          </button>
        )}
        {c.status !== 'active' && (
          <button type="button" title="Move back to active" aria-label={`Move ${c.label} back to active`} onClick={() => void setStatus(c.id, 'active')}>
            <ArchiveRestore size={18} />
          </button>
        )}
        {c.status !== 'trash' ? (
          <button type="button" title="Move to trash" aria-label={`Move ${c.label} to trash`} onClick={() => void setStatus(c.id, 'trash')}>
            <Trash2 size={18} />
          </button>
        ) : sure ? (
          <button type="button" className="danger" onClick={() => void deleteForever(c.id)} onBlur={() => setSure(false)}>
            Delete forever
          </button>
        ) : (
          <button type="button" title="Delete forever" aria-label={`Delete ${c.label} forever`} onClick={() => setSure(true)}>
            <X size={18} />
          </button>
        )}
      </span>
    </li>
  );
}

function Drop({ id, title, note, file, onFile }: { id: string; title: string; note: string; file: File | null; onFile: (f: File | null) => void }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div
      className={`drop${over ? ' over' : ''}${file ? ' has' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (e.dataTransfer.files[0]) onFile(e.dataTransfer.files[0]);
      }}
    >
      <input ref={input} id={id} type="file" accept={ACCEPT} onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
      <label htmlFor={id}>
        <FolderOpen size={22} />
        <strong>{file ? file.name : title}</strong>
        <span>{file ? mb(file.size) : note}</span>
      </label>
      {file && (
        <button
          type="button"
          className="ghost"
          onClick={() => {
            if (input.current) input.current.value = '';
            onFile(null);
          }}
        >
          Remove
        </button>
      )}
    </div>
  );
}

function NewCaseDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [patient, setPatient] = useState('');
  const [label, setLabel] = useState('');
  const [part, setPart] = useState<File | null>(null);
  const [jaw, setJaw] = useState<File | null>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="nc">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!part) return;
          ref.current?.close();
          void createCase({ patient, label, part, jaw });
        }}
      >
        <h2 id="nc">New case</h2>
        <div className="two">
          <div>
            <label htmlFor="patient">Patient name, optional</label>
            <input id="patient" value={patient} autoComplete="off" onChange={(e) => setPatient(e.target.value)} />
          </div>
          <div>
            <label htmlFor="label">Case label or patient ID</label>
            <input id="label" value={label} autoComplete="off" onChange={(e) => setLabel(e.target.value)} />
          </div>
        </div>
        <Drop id="part" title="Hybrid or All-on-X arch, one file" note="Closed STL, OBJ or PLY mesh, with its screw channels" file={part} onFile={setPart} />
        <Drop id="jaw" title="Jaw scan, optional" note="Shown for reference, in the same position as the hybrid" file={jaw} onFile={setJaw} />
        <div className="row end">
          <button type="button" className="ghost" onClick={() => ref.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="main" disabled={!part}>
            Open in the studio
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** The narrated walkthrough, played over the page. */
function Film({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    // A click on the dimmed page around the video closes it.
    <dialog ref={ref} className="film" aria-label="BarDesign walkthrough" onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()}>
      <video src="./walkthrough.mp4" poster="./walkthrough.jpg" controls autoPlay playsInline>
        <track kind="captions" src="./walkthrough.vtt" srcLang="en" label="English" />
      </video>
      <button type="button" className="icon" aria-label="Close the video" onClick={() => ref.current?.close()}>
        <X size={22} />
      </button>
    </dialog>
  );
}

/** The finished case drawn apart: the teeth float over the bar, and seat on it when pointed at. */
function Arch() {
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = svg.current!;
    const head = el.closest('header')!;
    const teethEl = el.querySelector<SVGElement>('.teeth')!;
    const guides = el.querySelector<SVGElement>('.guides')!;
    let seated = false, y = -44, last = performance.now(), frame = 0;
    const over = (e: Event) => (seated = !!(e.target as Element).closest('.arch, .main'));
    const out = () => (seated = false);
    head.addEventListener('pointerover', over);
    head.addEventListener('pointerleave', out);
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const goal = seated ? 62 : Math.sin(now / 950) * 5 - 5;
      y += (goal - y) * (1 - Math.exp(-Math.min(64, now - last) / (seated ? 90 : 160)));
      last = now;
      teethEl.style.transform = `translateY(${y.toFixed(2)}px)`;
      guides.style.opacity = String(Math.max(0, Math.min(0.85, 0.85 - y / 36)));
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      head.removeEventListener('pointerover', over);
      head.removeEventListener('pointerleave', out);
    };
  }, []);
  return (
    <svg ref={svg} className="arch" viewBox="0 -30 776 577" aria-hidden="true">
      <g className="guides">
        <path d="M132 230V330M384 240V344M636 222V320" />
      </g>
      <image className="metal" href={bar} x="0" y="306" width="776" height="211" />
      <image className="teeth" href={teeth} x="0" y="0" width="776" height="270" />
    </svg>
  );
}
