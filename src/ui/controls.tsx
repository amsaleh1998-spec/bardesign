import { Minus, Plus } from 'lucide-react';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';

const round = (v: number, step: number) => {
  const d = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  return Number(v.toFixed(d));
};
export const fmt = (v: number, step: number) => v.toFixed(step >= 1 ? 0 : step >= 0.1 ? 1 : 2).replace(/^-(0(\.0+)?)$/, '$1');

function NumberBox({ id, label, value, step, min, max, onChange }: NumProps) {
  const [text, setText] = useState(fmt(value, step));
  useEffect(() => setText(fmt(value, step)), [value, step]);
  const commit = () => {
    const v = Number(text.replace(',', '.'));
    if (Number.isFinite(v) && text.trim()) onChange(round(Math.min(max, Math.max(min, v)), step / 10 > 0.005 ? step / 10 : step));
    else setText(fmt(value, step));
  };
  return (
    <input
      id={id}
      aria-label={label}
      inputMode="decimal"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          onChange(round(Math.min(max, Math.max(min, value + (e.key === 'ArrowUp' ? step : -step))), step));
        }
      }}
    />
  );
}

interface NumProps {
  id: string;
  label: string;
  value: number;
  step: number;
  min: number;
  max: number;
  unit?: string;
  onChange: (v: number) => void;
}

/** A value with minus and plus, for fine changes. */
export function Stepper(p: NumProps) {
  const go = (d: number) => p.onChange(round(Math.min(p.max, Math.max(p.min, p.value + d * p.step)), p.step));
  return (
    <div className="stepper">
      <label htmlFor={p.id}>{p.label}</label>
      <span className="num">
        <NumberBox {...p} />
        <i>{p.unit}</i>
      </span>
      <button type="button" aria-label={`${p.label}: less`} disabled={p.value <= p.min + 1e-9} onClick={() => go(-1)}>
        <Minus size={16} />
      </button>
      <button type="button" aria-label={`${p.label}: more`} disabled={p.value >= p.max - 1e-9} onClick={() => go(1)}>
        <Plus size={16} />
      </button>
    </div>
  );
}

/** A value on a track, for feeling out a range. */
export function Slider(p: NumProps) {
  return (
    <div className="slider" style={{ '--p': `${((p.value - p.min) / (p.max - p.min || 1)) * 100}%` } as CSSProperties}>
      <label htmlFor={p.id + '-n'}>{p.label}</label>
      <span className="num">
        <NumberBox {...p} id={p.id + '-n'} />
        <i>{p.unit}</i>
      </span>
      <input
        id={p.id}
        type="range"
        aria-label={p.label}
        min={p.min}
        max={p.max}
        step={p.step}
        value={p.value}
        onChange={(e) => p.onChange(Number(e.target.value))}
      />
    </div>
  );
}

export function Choice<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: { id: T; name: ReactNode }[];
  onChange: (v: T) => void;
}) {
  return (
    <div
      className="choice"
      role="radiogroup"
      aria-label={label}
      style={{ '--n': options.length, '--i': Math.max(0, options.findIndex((o) => o.id === value)) } as CSSProperties}
    >
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value} onClick={() => onChange(o.id)}>
          {o.name}
        </button>
      ))}
    </div>
  );
}

export function Check({ id, label, checked, onChange, disabled }: {
  id: string;
  label: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="check" htmlFor={id}>
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}
