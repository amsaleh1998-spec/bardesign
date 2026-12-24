import { Check as Tick, ChevronLeft, ChevronRight, Download, Eraser, FlipVertical2, Paintbrush, Plus, Scissors, Sparkles, Trash2 } from 'lucide-react';
import { useState, type ReactNode, type RefObject } from 'react';
import type { BarDesign } from '../geom/types';
import { dist, mad, norm, sub, type V3 } from '../geom/vec';
import {
  activeBar, addBar, alignMarks, blocked, clearDabs, clearMargin, clearMarks, confirmOrientation, cutNow, download, flipOver, goto,
  levelAuto, pickBar, proposeFormNow, proposeMarginLine, removeBar, removePoint, removeSupport, renameBar, searchSupports,
  selectSupport, setForm, setRefine, setView, STEPS, undoMark, updateSupport, useStore, type BrushKind, type RefineTab,
} from '../store';
import type { Viewer } from '../viewer/Viewer';
import { Check, Choice, fmt, Slider, Stepper } from './controls';

export interface PanelProps {
  viewer: RefObject<Viewer | null>;
}

const useBar = () => useStore(activeBar)!;

function Foot({ back, next, children }: { back?: number; next?: number; children?: ReactNode }) {
  const s = useStore();
  const why = next ? blocked(s, next) : null;
  return (
    <div className="nav">
      {back && (
        <button type="button" className="ghost" onClick={() => goto(back)}>
          <ChevronLeft size={18} /> {STEPS[back - 1]}
        </button>
      )}
      {children}
      {next && (
        <button type="button" className="main" disabled={!!why} title={why ?? undefined} onClick={() => goto(next)}>
          {STEPS[next - 1]} <ChevronRight size={18} />
        </button>
      )}
    </div>
  );
}

function Bars() {
  const doc = useStore((s) => s.doc)!;
  const seps = useStore((s) => s.seps);
  const [naming, setNaming] = useState(false);
  const [sure, setSure] = useState(false);
  const state = (b: BarDesign) => (seps[b.id] ? 'built' : b.margin.closed ? 'closed' : 'open');
  const words = { built: 'separator built', closed: 'margin line closed', open: 'margin line open' };
  const bar = doc.bars.find((b) => b.id === doc.active)!;
  return (
    <div className="bars">
      {naming ? (
        <input
          id="bar-name"
          aria-label="Bar name"
          autoFocus
          value={bar.name}
          onChange={(e) => renameBar(e.target.value)}
          onBlur={() => setNaming(false)}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && setNaming(false)}
        />
      ) : (
        doc.bars.map((b) => (
          <button
            key={b.id}
            type="button"
            className={`pick ${state(b)}`}
            aria-pressed={b.id === doc.active}
            title={`${b.name}: ${words[state(b)]}`}
            onClick={() => pickBar(b.id)}
          >
            {b.name || 'Unnamed'}
          </button>
        ))
      )}
      <span className="grow" />
      <button type="button" className="text" onClick={addBar}>
        <Plus size={16} /> Add bar
      </button>
      <button type="button" className="text" onClick={() => setNaming(true)}>
        Rename
      </button>
      {doc.bars.length > 1 &&
        (sure ? (
          <button type="button" className="text danger" onBlur={() => setSure(false)} onClick={() => (setSure(false), removeBar())}>
            Delete it
          </button>
        ) : (
          <button type="button" className="text" aria-label={`Delete ${bar.name}`} onClick={() => setSure(true)}>
            <Trash2 size={16} />
          </button>
        ))}
    </div>
  );
}

// ---------------------------------------------------------------- 1

export function OrientationPanel() {
  const doc = useStore((s) => s.doc)!;
  const info = useStore((s) => s.part)!.info;
  return (
    <div className="body">
      <p>Level the arch on its biting surface, teeth up.</p>
      <button type="button" className={doc.oriented ? 'ghost wide' : 'soft wide'} onClick={() => void levelAuto()}>
        <Sparkles size={18} /> Level automatically
      </button>
      <div className="row">
        <button type="button" className="ghost grow" disabled={doc.marks.length < 3} onClick={() => void alignMarks()}>
          Align to {doc.marks.length < 3 ? `points, ${doc.marks.length} of 3` : `${doc.marks.length} points`}
        </button>
        <button type="button" className="ghost" onClick={() => void flipOver()}>
          <FlipVertical2 size={18} /> Turn over
        </button>
      </div>
      {doc.marks.length > 0 ? (
        <div className="row">
          <button type="button" className="text" onClick={undoMark}>
            Remove last point
          </button>
          <button type="button" className="text" onClick={clearMarks}>
            Clear points
          </button>
        </div>
      ) : (
        <p className="hint">To level by hand, click three or more cusp tips.</p>
      )}
      <dl>
        <dt>Size</dt>
        <dd>{info.size.map((v) => v.toFixed(0)).join(' × ')} mm</dd>
        <dt>Mesh</dt>
        <dd>
          {info.triangles.toLocaleString()} triangles, {info.watertight ? 'closed' : info.repaired}
        </dd>
      </dl>
      {info.note && <p className="note">{info.note}</p>}
      {Math.max(...info.size) < 25 || Math.max(...info.size) > 160 ? (
        <p className="note">This is an unusual size for an arch. Check that the file is in millimetres.</p>
      ) : null}
      <div className="nav">
        <button type="button" className="main wide" onClick={confirmOrientation}>
          <Tick size={18} /> Use this orientation
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 2

/** Lean of a support, split into front-back and side-side degrees. */
function lean(base: V3, top: V3) {
  const d = norm(sub(top, base));
  return { x: (Math.atan2(d[0], d[2]) * 180) / Math.PI, y: (Math.atan2(d[1], d[2]) * 180) / Math.PI };
}
function withLean(base: V3, top: V3, x: number, y: number): V3 {
  const L = dist(base, top);
  return mad(base, norm([Math.tan((x * Math.PI) / 180), Math.tan((y * Math.PI) / 180), 1]), L);
}

export function SupportsPanel() {
  const bar = useBar();
  const mode = useStore((s) => s.supportMode);
  const selected = useStore((s) => s.selected);
  const xray = useStore((s) => s.view.xray);
  const sel = bar.supports.find((q) => q.id === selected);
  const count = (k: string) => bar.supports.filter((q) => q.kind === k).length;
  const setMode = (m: 'implant' | 'tooth') => useStore.setState({ supportMode: mode === m ? null : m, selected: null });
  return (
    <div className="body">
      <p>Mark what the bar stands on.</p>
      <Bars />
      <button type="button" className={bar.supports.length ? 'ghost wide' : 'soft wide'} onClick={() => void searchSupports()}>
        <Sparkles size={18} /> Search all supports
      </button>
      <div className="row even">
        <button type="button" className="ghost" aria-pressed={mode === 'implant'} onClick={() => setMode('implant')}>
          <Plus size={16} /> Implant
        </button>
        <button type="button" className="ghost" aria-pressed={mode === 'tooth'} onClick={() => setMode('tooth')}>
          <Plus size={16} /> Tooth
        </button>
      </div>
      {mode && (
        <p className="hint">
          {mode === 'implant' ? 'Click inside a screw channel opening to add a support.' : 'Click the middle of a prepared tooth on the tissue side.'}
        </p>
      )}
      <p className="count">
        {count('implant')} on implants, {count('tooth')} on teeth
      </p>
      {bar.supports.length > 0 && (
        <ul className="supports">
          {bar.supports.map((q, i) => (
            <li key={q.id}>
              <button type="button" aria-pressed={q.id === selected} onClick={() => selectSupport(q.id === selected ? null : q.id)}>
                <b>{String(i + 1).padStart(2, '0')}</b>
                <span>{q.kind === 'tooth' ? 'Tooth' : q.found ? 'Channel found' : 'Placed by hand'}</span>
                <span>
                  {q.kind === 'implant' ? `Ø ${(q.channelRadius * 2).toFixed(1)}, ` : ''}
                  {((Math.acos(Math.min(1, norm(sub(q.top, q.base))[2])) * 180) / Math.PI).toFixed(0)}°
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {sel && (
        <div className="group">
          <Stepper id="s-base" label="Platform width" unit="mm" step={0.1} min={2} max={12} value={sel.baseRadius * 2} onChange={(v) => updateSupport(sel.id, { baseRadius: v / 2 }, 'base')} />
          {sel.kind === 'implant' && (
            <>
              <Stepper id="s-chan" label="Channel width" unit="mm" step={0.1} min={1} max={5} value={sel.channelRadius * 2} onChange={(v) => updateSupport(sel.id, { channelRadius: v / 2 }, 'chan')} />
              <Stepper id="s-seat" label="Screw seat" unit="mm" step={0.1} min={0} max={8} value={sel.seat} onChange={(v) => updateSupport(sel.id, { seat: v }, 'seat')} />
            </>
          )}
          <Stepper id="s-lx" label="Lean sideways" unit="°" step={1} min={-45} max={45} value={lean(sel.base, sel.top).x} onChange={(v) => updateSupport(sel.id, { top: withLean(sel.base, sel.top, v, lean(sel.base, sel.top).y) }, 'lx')} />
          <Stepper id="s-ly" label="Lean forward" unit="°" step={1} min={-45} max={45} value={lean(sel.base, sel.top).y} onChange={(v) => updateSupport(sel.id, { top: withLean(sel.base, sel.top, lean(sel.base, sel.top).x, v) }, 'ly')} />
          <button type="button" className="text danger" onClick={() => removeSupport(sel.id)}>
            <Trash2 size={16} /> Remove this support
          </button>
        </div>
      )}
      <Check id="xray" label="See through the teeth" checked={xray} onChange={(v) => setView({ xray: v })} />
      <Foot back={1} next={3} />
    </div>
  );
}

// ---------------------------------------------------------------- 3

export function MarginPanel() {
  const { margin } = useBar();
  const mode = useStore((s) => s.marginMode);
  const point = useStore((s) => s.point);
  const n = margin.points.length;
  return (
    <div className="body">
      <p>Draw a closed loop on the tissue side. Inside it becomes the bar.</p>
      <Bars />
      <button type="button" className={margin.closed ? 'ghost wide' : 'soft wide'} onClick={() => void proposeMarginLine()}>
        <Sparkles size={18} /> Propose line
      </button>
      <Choice
        label="How to draw"
        value={mode}
        options={[
          { id: 'points', name: 'Points' },
          { id: 'draw', name: 'Freehand' },
        ]}
        onChange={(v) => useStore.setState({ marginMode: v })}
      />
      <p className="hint">
        {margin.closed
          ? mode === 'draw'
            ? 'Drag from the line, back to the line, to redraw that stretch.'
            : 'Drag a point to move it. Click the line to add one. Right-click a point to remove it.'
          : mode === 'draw'
            ? 'Drag along the tissue side. Turn the view by dragging outside the arch.'
            : n >= 4
              ? 'Keep going, or click the first point to close the loop.'
              : 'Click the tissue side to place points.'}
      </p>
      <p className="count">
        {n ? `${margin.closed ? 'Closed loop' : 'Open line'}, ${n} points` : 'No line yet'}
      </p>
      {n > 0 && (
        <div className="row">
          <button type="button" className="text" disabled={point === null || !margin.points[point]} onClick={() => point !== null && removePoint(point)}>
            <Eraser size={16} /> Remove point
          </button>
          <button type="button" className="text" onClick={clearMargin}>
            <Trash2 size={16} /> Clear line
          </button>
        </div>
      )}
      <Foot back={2} next={4} />
    </div>
  );
}

// ---------------------------------------------------------------- 4

/** Cross-section of one edge of the bar, to scale, drawn from the real numbers. */
function Section({ bar, step }: { bar: BarDesign; step: number }) {
  const f = bar.form;
  const L = Math.max(0.15, bar.refine.shoulder + f.narrow);
  const k = 230 / 5.4;
  const X = (v: number) => 62 + v * k;
  const Y = (v: number) => 138 - v * Math.min(k, 112 / Math.max(f.height, 1));
  const tan = Math.tan((f.topTaper * Math.PI) / 180);
  const top = Math.min(4.6, L + tan * (f.height - step));
  const r = Math.min(bar.refine.edgeRadius, f.height / 3);
  const wall = `M${X(0)} ${Y(0)}Q${X(0)} ${Y(step)} ${X(Math.min(step, L / 2))} ${Y(step)}L${X(L)} ${Y(step)}L${X(top - tan * r)} ${Y(f.height - r)}Q${X(top)} ${Y(f.height)} ${X(top + r)} ${Y(f.height)}H292`;
  return (
    <svg className="section" viewBox="0 0 300 172" role="img" aria-label={`Edge of the bar: shoulder ${step.toFixed(2)} mm high and ${L.toFixed(1)} mm wide, bar ${f.height.toFixed(1)} mm high`}>
      <path d={`M${X(0)} ${Y(0)}L22 112Q6 90 8 8H292V172H${X(0)}z`} className="tooth" />
      <path d={`${wall}V172H${X(0)}z`} className="metal" />
      <path d={wall} className="cut" />
      <circle cx={X(0)} cy={Y(0)} r="4.500" />
      <text x={X(0) - 10} y={Y(0) + 16} textAnchor="end">
        Margin
      </text>
      <text x={X(0) + 2} y={Y(step) - 9} textAnchor="end">
        {step.toFixed(2)}
      </text>
      <text x="284" y={(Y(0) + Y(f.height)) / 2 + 4} textAnchor="end">
        {f.height.toFixed(1)} mm
      </text>
    </svg>
  );
}

function Status() {
  const bar = useBar();
  const sep = useStore((s) => s.seps[bar.id]);
  const busy = useStore((s) => s.sepBusy);
  const err = useStore((s) => s.sepError);
  if (err) return <p className="note bad" role="alert">{err}</p>;
  if (!sep) return <p className="note">{busy ? 'Building the separator…' : 'No separator yet.'}</p>;
  const i = sep.info;
  return (
    <div className={`checks${busy ? ' stale' : ''}`} aria-busy={busy}>
      <dl>
        <dt>Thinnest over the bar</dt>
        <dd className={i.minThickness < 0.8 ? 'warn' : ''}>{i.perforated > 0.002 ? 'comes through' : `${i.minThickness.toFixed(1)} mm`}</dd>
      </dl>
      {i.thin > 0.01 && i.perforated <= 0.002 && (
        <p className="note">{Math.round(i.thin * 100)}% of the bar has under 0.8 mm of tooth material over it, marked yellow.</p>
      )}
      {i.warnings.map((w) => (
        <p key={w} className="note bad">
          {w}
        </p>
      ))}
    </div>
  );
}

export function FormPanel() {
  const bar = useBar();
  const f = bar.form;
  const sep = useStore((s) => s.seps[bar.id]);
  const view = useStore((s) => s.view);
  const capped = sep && f.finishStep > sep.info.maxStep + 0.004;
  return (
    <div className="body">
      <Bars />
      <Choice
        label="Rough form"
        value={f.rough}
        options={[
          { id: 'classic', name: 'Classic' },
          { id: 'rail', name: 'Rail' },
        ]}
        onChange={(rough) => setForm({ rough })}
      />
      <p className="hint">
        {f.rough === 'classic' ? 'Follows the margin line all the way up.' : 'A narrow rail along the arch, with a post at each support.'}
      </p>
      <button type="button" className="soft wide" onClick={() => void proposeFormNow()}>
        <Sparkles size={18} /> Propose form
      </button>
      <Status />
      <div className="group">
        <Stepper id="f-h" label="Height" unit="mm" step={0.1} min={1} max={12} value={f.height} onChange={(height) => setForm({ height })} />
        {f.rough === 'rail' && (
          <Stepper id="f-rw" label="Rail width" unit="mm" step={0.1} min={1.5} max={8} value={f.railWidth} onChange={(railWidth) => setForm({ railWidth })} />
        )}
        <Stepper id="f-t" label="Top taper" unit="°" step={1} min={0} max={20} value={f.topTaper} onChange={(topTaper) => setForm({ topTaper })} />
        <Stepper id="f-n" label="Narrow sides" unit="mm" step={0.1} min={0} max={3} value={f.narrow} onChange={(narrow) => setForm({ narrow })} />
        <Stepper id="f-s" label="Finish step" unit="mm" step={0.05} min={0.05} max={1} value={f.finishStep} onChange={(finishStep) => setForm({ finishStep })} />
      </div>
      {capped && <p className="note">The shoulder carries a step of {sep.info.maxStep.toFixed(2)} mm at most, so it stops there. Narrow the sides for more.</p>}
      <Section bar={bar} step={sep ? Math.min(f.finishStep, sep.info.maxStep) : f.finishStep} />
      <div className="group">
        <Stepper id="f-tx" label="Tilt top front" unit="°" step={1} min={-15} max={15} value={f.tiltX} onChange={(tiltX) => setForm({ tiltX })} />
        <Stepper id="f-ty" label="Tilt top sideways" unit="°" step={1} min={-15} max={15} value={f.tiltY} onChange={(tiltY) => setForm({ tiltY })} />
        <Stepper id="f-mx" label="Move top sideways" unit="mm" step={0.1} min={-3} max={3} value={f.moveX} onChange={(moveX) => setForm({ moveX })} />
        <Stepper id="f-my" label="Move top forward" unit="mm" step={0.1} min={-3} max={3} value={f.moveY} onChange={(moveY) => setForm({ moveY })} />
      </div>
      <Check id="v-part" label="Show the arch around the bar" checked={view.part} onChange={(part) => setView({ part })} />
      <Foot back={3} next={5} />
    </div>
  );
}

// ---------------------------------------------------------------- 5

function Brush({ kinds, note }: { kinds: { id: BrushKind; name: string }[]; note: string }) {
  const bar = useBar();
  const brush = useStore((s) => s.brush);
  const ids = kinds.map((k) => k.id);
  const n = bar.dabs.filter((d) => ids.includes(d.kind)).length;
  const on = brush && ids.includes(brush.kind) ? brush : null;
  const start = { size: 2, amount: 0.15 };
  return (
    <div className="group">
      <div className="row even">
        {kinds.map((k) => (
          <button
            key={k.id}
            type="button"
            className="ghost"
            aria-pressed={on?.kind === k.id}
            onClick={() => useStore.setState({ brush: on?.kind === k.id ? null : { ...start, ...brush, kind: k.id } })}
          >
            <Paintbrush size={16} /> {k.name}
          </button>
        ))}
      </div>
      {on && (
        <>
          <p className="hint">{note}</p>
          <Slider id="b-size" label="Brush size" unit="mm" step={0.1} min={0.6} max={6} value={on.size} onChange={(size) => useStore.setState({ brush: { ...on, size } })} />
          {(on.kind === 'add' || on.kind === 'remove') && (
            <Slider id="b-amount" label="Amount per stroke" unit="mm" step={0.05} min={0.05} max={0.5} value={on.amount} onChange={(amount) => useStore.setState({ brush: { ...on, amount } })} />
          )}
        </>
      )}
      {n > 0 && (
        <button type="button" className="text" onClick={() => clearDabs(ids)}>
          <Eraser size={16} /> Clear brushwork
        </button>
      )}
    </div>
  );
}

const TABS: { id: RefineTab; name: string }[] = [
  { id: 'shape', name: 'Shape' },
  { id: 'cement', name: 'Cement' },
  { id: 'retention', name: 'Retention' },
  { id: 'undercuts', name: 'Undercuts' },
];

export function RefinePanel({ viewer }: PanelProps) {
  const bar = useBar();
  const r = bar.refine;
  const tab = useStore((s) => s.refineTab);
  const sep = useStore((s) => s.seps[bar.id]);
  const busy = useStore((s) => s.sepBusy);
  const bars = useStore((s) => s.doc!.bars);
  const err = useStore((s) => s.sepError);
  const caught = sep?.info.undercutArea ?? 0;
  const clear = caught < 2;
  return (
    <div className="body">
      <Bars />
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} onClick={() => useStore.setState({ refineTab: t.id, brush: null })}>
            {t.name}
          </button>
        ))}
      </div>
      {tab === 'shape' && (
        <>
          <div className="group">
            <Slider id="r-e" label="Edge rounding" unit="mm" step={0.05} min={0.05} max={1.5} value={r.edgeRadius} onChange={(edgeRadius) => setRefine({ edgeRadius })} />
            <Slider id="r-s" label="Shoulder width" unit="mm" step={0.05} min={0.2} max={1.5} value={r.shoulder} onChange={(shoulder) => setRefine({ shoulder })} />
          </div>
          <Brush
            kinds={[
              { id: 'add', name: 'Add' },
              { id: 'remove', name: 'Remove' },
            ]}
            note="Drag on the bar to build it up or take it down. The margin stays put."
          />
          <Check id="r-re" label="Drill the screw channels again after cutting" checked={r.recutChannels} onChange={(recutChannels) => setRefine({ recutChannels })} />
          <p className="hint">Needed only for supports placed where the file has no channel.</p>
        </>
      )}
      {tab === 'cement' && (
        <div className="group">
          <Slider id="r-g" label="Cement gap" unit="mm" step={0.01} min={0} max={0.2} value={r.cementGap} onChange={(cementGap) => setRefine({ cementGap })} />
          <Slider id="r-c" label="Starts above the margin" unit="mm" step={0.1} min={0} max={3} value={r.cementStart} onChange={(cementStart) => setRefine({ cementStart })} />
          <p className="hint">The gap opens the teeth, not the bar. Below its start the two parts touch and seal.</p>
        </div>
      )}
      {tab === 'retention' && (
        <>
          <Choice
            label="Retention"
            value={r.retention}
            options={[
              { id: 'none', name: 'None' },
              { id: 'grooves', name: 'Grooves' },
              { id: 'cells', name: 'Cells' },
            ]}
            onChange={(retention) => {
              setRefine({ retention });
              useStore.setState({ brush: null });
            }}
          />
          <p className="hint">
            {r.retention === 'none'
              ? 'Pick a pattern to key the cement to the bar. It shows at once.'
              : r.retention === 'grooves'
                ? 'Rounded grooves around the walls, following the margin.'
                : 'A fine net of engraved lines over the top and walls.'}
          </p>
          {r.retention === 'grooves' && (
            <div className="group">
              <Slider id="g-n" label="Number of grooves" step={1} min={1} max={8} value={r.grooveCount} onChange={(grooveCount) => setRefine({ grooveCount })} />
              <Slider id="g-w" label="Groove width" unit="mm" step={0.05} min={0.2} max={1.2} value={r.grooveWidth} onChange={(grooveWidth) => setRefine({ grooveWidth, grooveDepth: Math.min(r.grooveDepth, grooveWidth / 2) })} />
              <Slider id="g-d" label="Groove depth" unit="mm" step={0.05} min={0.05} max={0.6} value={r.grooveDepth} onChange={(d) => setRefine({ grooveDepth: Math.min(d, r.grooveWidth / 2) })} />
              <p className="hint">A groove is at most half as deep as it is wide.</p>
            </div>
          )}
          {r.retention === 'cells' && (
            <div className="group">
              <Slider id="c-s" label="Cell size" unit="mm" step={0.1} min={0.8} max={4} value={r.cellSize} onChange={(cellSize) => setRefine({ cellSize })} />
              <Slider id="c-l" label="Line width" unit="mm" step={0.05} min={0.2} max={0.8} value={r.cellLine} onChange={(cellLine) => setRefine({ cellLine })} />
              <Slider id="c-d" label="Line depth" unit="mm" step={0.05} min={0.05} max={0.4} value={r.cellDepth} onChange={(cellDepth) => setRefine({ cellDepth })} />
            </div>
          )}
          {r.retention !== 'none' && (
            <>
              <Choice
                label="Where"
                value={r.retentionArea}
                options={[
                  { id: 'whole', name: 'Whole bar' },
                  { id: 'painted', name: 'Painted area' },
                ]}
                onChange={(retentionArea) => {
                  setRefine({ retentionArea });
                  useStore.setState({ brush: retentionArea === 'painted' ? { kind: 'pattern', size: 2, amount: 0 } : null });
                }}
              />
              <Brush
                kinds={r.retentionArea === 'painted' ? [{ id: 'pattern', name: 'Paint' }, { id: 'plain', name: 'Leave plain' }] : [{ id: 'plain', name: 'Leave places plain' }]}
                note="Drag over the bar to paint."
              />
            </>
          )}
        </>
      )}
      {tab === 'undercuts' && (
        <>
          <p className={clear ? 'ok' : 'note under'}>
            {!sep ? 'Checking…' : clear ? 'No undercuts. The teeth lift straight off.' : `${caught.toFixed(0)} mm² would catch when lifting the teeth off, marked blue.`}
          </p>
          <p className="count">
            {r.direction ? 'Direction taken from your view' : 'Automatic direction'}
            {sep ? `, ${sep.info.directionTilt.toFixed(0)}° from upright` : ''}
          </p>
          <div className="row even">
            <button type="button" className="ghost" aria-pressed={!r.direction} onClick={() => setRefine({ direction: null })}>
              Automatic
            </button>
            <button
              type="button"
              className="ghost"
              aria-pressed={!!r.direction}
              onClick={() => {
                const d = viewer.current?.viewDirection();
                if (!d || d[2] < 0.5) useStore.setState({ error: 'Look at the bar from the teeth side first, then use the view.' });
                else setRefine({ direction: d });
              }}
            >
              Use current view
            </button>
          </div>
          <Check id="u-f" label="Fill undercuts" checked={r.fillUndercuts} onChange={(fillUndercuts) => setRefine({ fillUndercuts })} />
        </>
      )}
      {tab !== 'undercuts' && !clear && <p className="note under">{caught.toFixed(0)} mm² of undercut. See Undercuts.</p>}
      {err && <p className="note bad">{err}</p>}
      <button type="button" className="main wide" disabled={!sep || busy} onClick={() => void cutNow()}>
        <Scissors size={18} /> {busy ? 'Updating the preview…' : bars.filter((b) => b.margin.closed).length > 1 ? 'Cut all bars' : 'Cut'}
      </button>
      <Foot back={4} />
    </div>
  );
}

// ---------------------------------------------------------------- 6

export function ResultPanel() {
  const result = useStore((s) => s.result);
  const v = useStore((s) => s.view);
  const jaw = useStore((s) => s.jaw);
  const [frame, setFrame] = useState<'scan' | 'working'>('scan');
  if (!result) return null;
  const { report } = result;
  return (
    <div className="body">
      <p>
        {result.bars.length > 1 ? `${result.bars.length} bars` : 'The bar'} and the superstructure are ready to save.
      </p>
      {report.warnings.map((w) => (
        <p key={w} className="note bad">
          {w}
        </p>
      ))}
      <div className="save">
        {result.bars.map((b) => (
          <button key={b.barId} type="button" className="main" onClick={() => void download(b.barId, frame)}>
            <Download size={18} /> {b.name} STL
          </button>
        ))}
        <button type="button" className="main" onClick={() => void download('superstructure', frame)}>
          <Download size={18} /> Teeth STL
        </button>
      </div>
      <Choice
        label="Position of the files"
        value={frame}
        options={[
          { id: 'scan', name: 'As uploaded' },
          { id: 'working', name: 'Levelled' },
        ]}
        onChange={setFrame}
      />
      <div className="group">
        <Check id="v-b" label="Show the bar" checked={v.bar} onChange={(bar) => setView({ bar })} />
        <Check id="v-c" label="Show the teeth" checked={v.cap} onChange={(cap) => setView({ cap })} />
        {jaw && <Check id="v-j" label="Show the jaw scan" checked={v.jaw} onChange={(j) => setView({ jaw: j })} />}
        <Slider id="v-o" label="Teeth opacity" unit="%" step={5} min={5} max={100} value={Math.round(v.capOpacity * 100)} onChange={(o) => setView({ capOpacity: o / 100 })} />
        <Slider id="v-l" label="Lift the teeth off" unit="mm" step={0.5} min={0} max={25} value={v.lift} onChange={(lift) => setView({ lift })} />
      </div>
      {report.bars.map((b) => (
        <dl key={b.barId}>
          {report.bars.length > 1 && <dt className="full">{b.name}</dt>}
          <dt>Thinnest section</dt>
          <dd>{b.minSection.toFixed(1)} mm²</dd>
          <dt>Free ends, right and left</dt>
          <dd>{b.cantilevers.map((c) => fmt(c, 0.1)).join(' and ')} mm</dd>
          <dt>Length</dt>
          <dd>{b.length.toFixed(0)} mm</dd>
          <dt>Volume</dt>
          <dd>{(b.volume / 1000).toFixed(2)} cm³</dd>
        </dl>
      ))}
      <Foot back={5} />
    </div>
  );
}
