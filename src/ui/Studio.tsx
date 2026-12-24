import { ArrowLeft, Check, ChevronDown, Redo2, Undo2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import {
  activeBar, blocked, cancel, closeCase, goto, redo, removePoint, removeSupport, renameCase, STEPS, undo, useStore,
} from '../store';
import { Viewer, type ViewName } from '../viewer/Viewer';
import { FormPanel, MarginPanel, OrientationPanel, RefinePanel, ResultPanel, SupportsPanel } from './panels';

const PANELS = [OrientationPanel, SupportsPanel, MarginPanel, FormPanel, RefinePanel, ResultPanel];

const HELP = [
  'Everything later is measured along the biting plane, so level it well. Level automatically rests the arch on its cusp tips. If one side sits high, click three or more cusp tips yourself and align to them. Turn it over if the teeth point down.',
  'The search looks for round holes that run right through the arch. Click a number to select a support, then drag its gold ends to move the platform or change the channel angle. Add missing ones by clicking inside a channel.',
  'Inside this line becomes the bar, outside stays with the teeth. Keep it on the tissue side, at least half a millimetre in from the edge, and around every collar. Drag points to move them, click the line to add one, right-click a point to remove it.',
  'Height counts from the average level of the margin line. The shoulder is the ledge where the teeth seat on the bar. Yellow means less than 0.8 mm of tooth material over the bar; red means the bar comes through.',
  'Nothing here needs applying: the preview follows each change, and Cut uses what you see. Blue areas would catch when the teeth are lifted off.',
  'Both files keep the position of the file you uploaded, so they line up with your other scans. Check fit, minimum thickness and connector size against your material before milling.',
];

export function Studio() {
  const doc = useStore((s) => s.doc)!;
  const busy = useStore((s) => s.busy);
  const history = useStore((s) => s.history);
  const panel = useStore((s) => s.panel);
  const part = useStore((s) => s.part);
  const state = useStore();
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const step = doc.step;
  const Panel = PANELS[step - 1];

  useEffect(() => {
    const v = new Viewer(host.current!);
    viewer.current = v;
    (window as unknown as { __viewer?: Viewer }).__viewer = v;
    return () => v.dispose();
  }, []);

  useEffect(() => {
    document.querySelector('nav [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [step]);

  // The white marker slides to the current step.
  const steps = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = steps.current!;
    const place = () => {
      const b = el.querySelector<HTMLElement>('[aria-current]');
      if (!b) return;
      el.style.setProperty('--x', `${b.offsetLeft}px`);
      el.style.setProperty('--w', `${b.offsetWidth}px`);
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    void document.fonts?.ready.then(place);
    const id = requestAnimationFrame(() => el.classList.add('live'));
    return () => {
      ro.disconnect();
      cancelAnimationFrame(id);
    };
  }, [step]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, dialog')) return;
      const s = useStore.getState();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (e.key === 'Escape') useStore.setState({ supportMode: null, selected: null, brush: null, point: null });
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (s.doc?.step === 2 && s.selected) removeSupport(s.selected);
        if (s.doc?.step === 3 && s.point !== null && activeBar(s)?.margin.points[s.point]) removePoint(s.point);
      }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  const views: [ViewName, string][] = [
    ['occlusal', 'Teeth'], ['tissue', 'Tissue'], ['front', 'Front'], ['left', 'Left'], ['right', 'Right'], ['back', 'Back'],
  ];
  return (
    <div className="studio">
      <div className="stage" ref={host} />
      <header>
        <button type="button" className="icon" aria-label="Back to all cases" onClick={() => closeCase(part ? viewer.current?.picture() : undefined)}>
          <ArrowLeft size={20} />
        </button>
        <input id="case-label" className="name" aria-label="Case label" value={doc.label} onChange={(e) => renameCase(e.target.value)} />
        <nav aria-label="Steps" ref={steps}>
          {STEPS.map((n, i) => {
            const why = blocked(state, i + 1);
            return (
              <button key={n} type="button" disabled={!!why || !!busy} title={why ?? undefined} aria-current={step === i + 1 ? 'step' : undefined} onClick={() => goto(i + 1)}>
                <i aria-hidden="true">{i + 1 < step ? <Check size={12} strokeWidth={3} /> : i + 1}</i>
                {n}
              </button>
            );
          })}
        </nav>
        <button type="button" className="icon" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!history.past.length || !!busy} onClick={undo}>
          <Undo2 size={20} />
        </button>
        <button type="button" className="icon" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!history.future.length || !!busy} onClick={redo}>
          <Redo2 size={20} />
        </button>
      </header>
      <div className="views" role="group" aria-label="Look from">
        {views.map(([id, name]) => (
          <button key={id} type="button" onClick={() => viewer.current?.look(id)}>
            {name}
          </button>
        ))}
      </div>
      <aside className={panel ? '' : 'shut'} aria-label={STEPS[step - 1]}>
        <div className="head">
          <h2>{STEPS[step - 1]}</h2>
          <span>Step {step} of 6</span>
          <button type="button" className="icon" aria-expanded={panel} aria-label={panel ? 'Hide the panel' : 'Show the panel'} onClick={() => useStore.setState({ panel: !panel })}>
            <ChevronDown size={20} />
          </button>
        </div>
        {panel && busy && (
          <div className="busy" role="status">
            <p>{busy.label}</p>
            <progress max={1} value={busy.f || undefined} />
            {busy.cancel && (
              <button type="button" className="ghost" onClick={() => void cancel()}>
                Cancel
              </button>
            )}
          </div>
        )}
        {panel && !busy && part && (
          <>
            <Panel viewer={viewer} />
            <details className="help" key={step}>
              <summary>Help with this step</summary>
              <p>{HELP[step - 1]}</p>
            </details>
          </>
        )}
        {panel && !busy && !part && <p className="body">This case could not be opened. Go back and add the file again.</p>}
      </aside>
    </div>
  );
}
