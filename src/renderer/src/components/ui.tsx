// Small accessible building blocks shared by every page.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './icons';

export function Switch({ checked, onChange, label, disabled, id }: {
  checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; id?: string;
}) {
  return (
    <button
      type="button" role="switch" id={id} aria-checked={checked} aria-label={label} disabled={disabled}
      className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}
    >
      <span className="switch-knob" />
    </button>
  );
}

const fmtNum = (n: number, step: number) => (step < 1 ? n.toFixed(String(step).split('.')[1]?.length ?? 1) : String(Math.round(n)));

/**
 * Hardware-style fader. The readout follows the thumb while dragging (`onInput`);
 * the final value is reported once (`onCommit`) on release or keyboard change.
 */
export function Slider({ value, min, max, step = 1, label, unit, onInput, onCommit, disabled, lowLabel, highLabel, adornment, describedBy, icon }: {
  value: number; min: number; max: number; step?: number; label: string; unit?: string;
  onInput?: (v: number) => void; onCommit: (v: number) => void; disabled?: boolean; lowLabel?: string; highLabel?: string;
  adornment?: ReactNode; describedBy?: string; icon?: ReactNode;
}) {
  const [v, setV] = useState(value);
  const held = useRef(false);
  useEffect(() => { if (!held.current) setV(value); }, [value]);
  const pct = max > min ? ((v - min) / (max - min)) * 100 : 0;
  const id = useId();
  const commit = (n: number) => { if (n !== value) onCommit(n); };
  const steps = Math.round((max - min) / step);
  const ticks = steps > 0 && steps <= 20 ? steps + 1 : 11;
  return (
    <div className={`fader ${disabled ? 'is-disabled' : ''}`}>
      <div className="fader-head">
        {icon && <span className="row-icon">{icon}</span>}
        <label htmlFor={id} className="ctl-label">{label}</label>
        {adornment}
        <output htmlFor={id} className="fader-out num">{fmtNum(v, step)}<span className="unit">{unit ?? ''}</span></output>
      </div>
      <div className="fader-body">
        <input
          id={id} type="range" min={min} max={max} step={step} value={v} disabled={disabled} aria-describedby={describedBy}
          style={{ ['--fill' as string]: `${pct}%` }}
          onPointerDown={() => { held.current = true; }}
          onChange={(e) => { const n = Number(e.target.value); setV(n); onInput?.(n); if (!held.current) commit(n); }}
          onPointerUp={(e) => { held.current = false; commit(Number((e.target as HTMLInputElement).value)); }}
          onBlur={() => { held.current = false; }}
        />
        <div className="fader-ticks" aria-hidden="true">
          {Array.from({ length: ticks }, (_, i) => <span key={i} className={i === 0 || i === ticks - 1 ? 'end' : ''} />)}
        </div>
        <div className="fader-scale" aria-hidden="true">
          <span>{lowLabel ?? `${min}${unit ?? ''}`}</span>
          <span>{highLabel ?? `${max}${unit ?? ''}`}</span>
        </div>
      </div>
    </div>
  );
}

export function Select<T extends string | number>({ value, options, onChange, label, disabled, hideLabel, compact }: {
  value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; label: string; disabled?: boolean; hideLabel?: boolean; compact?: boolean;
}) {
  const id = useId();
  return (
    <div className={`select-field ${compact ? 'compact' : ''}`}>
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'ctl-label'}>{label}</label>
      <div className="select-wrap">
        <select id={id} value={String(value)} disabled={disabled} onChange={(e) => {
          const o = options.find((x) => String(x.value) === e.target.value);
          if (o) onChange(o.value);
        }}>
          {options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
        </select>
        <Icon name="chevron" size={14} className="select-caret" />
      </div>
    </div>
  );
}

/** A titled group of controls. No box: groups are separated by space and hairlines. */
export function Section({ title, aside, children, className, lead, icon, id: anchorId }: {
  title: string; aside?: ReactNode; children: ReactNode; className?: string; lead?: ReactNode; icon?: IconName; id?: string;
}) {
  const autoId = useId();
  const id = anchorId ?? autoId;
  return (
    <section className={`group ${className ?? ''}`} id={id} aria-labelledby={`${id}-title`}>
      <header className="group-head">
        <div className="group-title">
          <span className={`group-icon ${icon ? '' : 'is-empty'}`} aria-hidden="true">{icon && <Icon name={icon} size={16} />}</span>
          <h2 id={`${id}-title`}>{title}</h2>
          {aside && <div className="group-aside">{aside}</div>}
        </div>
        {lead && <p className="group-lead">{lead}</p>}
      </header>
      <div className="group-body">{children}</div>
    </section>
  );
}

/** Page title block: icon tile, title, lead and optional header actions. */
export function PageHeader({ icon, title, lead, aside, eyebrow }: {
  icon?: IconName; title: string; lead?: ReactNode; aside?: ReactNode; eyebrow?: string;
}) {
  return (
    <header className="page-head">
      <div className="page-head-text">
        {eyebrow && <p className="page-kicker">{eyebrow}</p>}
        <div className="page-head-row">
          {icon && <span className="page-head-icon"><Icon name={icon} size={22} /></span>}
          <div className="page-head-copy">
            <h1>{title}</h1>
            {lead && <p className="lead">{lead}</p>}
          </div>
        </div>
      </div>
      {aside && <div className="page-head-aside">{aside}</div>}
    </header>
  );
}

/** Full-width empty / loading / error panel used when a page has no content to show yet. */
export function StatePanel({ tone = 'neutral', icon = 'info', title, body, actions, live = true }: {
  tone?: 'neutral' | 'loading' | 'danger' | 'warn'; icon?: IconName; title: string; body?: ReactNode; actions?: ReactNode; live?: boolean;
}) {
  return (
    <div className={`state state-${tone}`} role={tone === 'danger' ? 'alert' : undefined} aria-live={live && tone === 'loading' ? 'polite' : undefined}>
      <span className={`state-icon ${tone === 'loading' ? 'spin' : ''}`}><Icon name={icon} size={22} /></span>
      <h2>{title}</h2>
      {body && <p>{body}</p>}
      {actions && <div className="state-actions">{actions}</div>}
    </div>
  );
}

/** Quiet inline status marker (no pill). */
export function Badge({ kind, children, title }: { kind: 'exp' | 'stub' | 'sim' | 'ok' | 'warn' | 'neutral' | 'danger'; children: ReactNode; title?: string }) {
  const icon: IconName | null = kind === 'exp' ? 'flask' : kind === 'stub' ? 'lock' : null;
  return (
    <span className={`tag tag-${kind}`} title={title}>
      {icon ? <Icon name={icon} size={12} /> : (kind === 'ok' || kind === 'danger' || kind === 'warn') ? null : <span className="tag-dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

export function Callout({ tone, icon, children }: { tone: 'info' | 'warn' | 'danger'; icon?: IconName; children: ReactNode }) {
  return (
    <div className={`note note-${tone}`} role={tone === 'danger' ? 'alert' : undefined}>
      <Icon name={icon ?? (tone === 'info' ? 'info' : 'warn')} size={15} className="note-icon" />
      <div className="note-text">{children}</div>
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label, variant = 'tabs' }: {
  value: T; options: Array<{ value: T; label: ReactNode }>; onChange: (v: T) => void; label: string; variant?: 'tabs' | 'pill';
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const move = (dir: number) => {
    const i = options.findIndex((o) => o.value === value);
    const n = (i + dir + options.length) % options.length;
    onChange(options[n].value);
    refs.current[n]?.focus();
  };
  return (
    <div className={variant === 'tabs' ? 'tabs' : 'segmented'} role="tablist" aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') { e.preventDefault(); move(1); }
        if (e.key === 'ArrowLeft') { e.preventDefault(); move(-1); }
      }}>
      {options.map((o, i) => (
        <button key={o.value} type="button" role="tab" aria-selected={o.value === value} tabIndex={o.value === value ? 0 : -1}
          ref={(el) => { refs.current[i] = el; }}
          className={o.value === value ? 'active' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function IconButton({ icon, label, onClick, disabled, className, size = 16, ...rest }: {
  icon: IconName; label: string; onClick?: () => void; disabled?: boolean; className?: string; size?: number;
} & Record<`aria-${string}`, string | boolean | undefined>) {
  return (
    <button type="button" className={`icon-btn ${className ?? ''}`} aria-label={label} title={label} onClick={onClick} disabled={disabled} {...rest}>
      <Icon name={icon} size={size} />
    </button>
  );
}

/* ------------------------------ rotary knob ------------------------------ */

const SWEEP = 270;
const START = 135; // degrees, measured clockwise from +x (SVG)

function polar(cx: number, cy: number, r: number, deg: number) {
  const a = (deg * Math.PI) / 180;
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
}
function arc(cx: number, cy: number, r: number, from: number, to: number) {
  if (Math.abs(to - from) < 0.01) return '';
  const a = polar(cx, cy, r, from), b = polar(cx, cy, r, to);
  const large = Math.abs(to - from) > 180 ? 1 : 0;
  const sweep = to > from ? 1 : 0;
  return `M${a.x.toFixed(2)},${a.y.toFixed(2)}A${r},${r} 0 ${large} ${sweep} ${b.x.toFixed(2)},${b.y.toFixed(2)}`;
}

/**
 * Rotary control. Drag vertically (Shift for fine), or use the arrow keys / Page Up / Page Down /
 * Home / End. `log` maps the travel logarithmically (frequency, Q). `onChange` fires continuously.
 */
export function Knob({ label, value, min, max, log, step, bipolar, disabled, color, valueText, onChange, size = 52, labelledBy }: {
  label: string; value: number; min: number; max: number; log?: boolean; step: number; bipolar?: boolean; disabled?: boolean;
  color?: string; valueText: string; onChange: (v: number) => void; size?: number; labelledBy?: string;
}) {
  const toT = (v: number) => (log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min));
  const fromT = (t: number) => { const c = Math.min(1, Math.max(0, t)); return log ? min * Math.pow(max / min, c) : min + c * (max - min); };
  const t = Math.min(1, Math.max(0, toT(value)));
  const drag = useRef<{ y: number; t: number } | null>(null);
  const c = size / 2, r = size / 2 - 4;
  const angle = START + t * SWEEP;
  const zeroT = bipolar ? toT(0) : 0;
  const zeroA = START + zeroT * SWEEP;
  const p1 = polar(c, c, r - 15, angle), p2 = polar(c, c, r - 8.5, angle);
  const nudge = (dt: number) => onChange(fromT(t + dt));

  return (
    <div
      className={`knob ${disabled ? 'is-disabled' : ''}`} role="slider" tabIndex={disabled ? -1 : 0}
      aria-label={labelledBy ? undefined : label} aria-labelledby={labelledBy} aria-valuemin={min} aria-valuemax={max} aria-valuenow={+value.toFixed(3)}
      aria-valuetext={valueText} aria-disabled={disabled || undefined}
      style={{ ['--knob' as string]: color ?? 'var(--accent)', width: size, height: size }}
      onPointerDown={(e) => {
        if (disabled || e.button !== 0) return;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        (e.currentTarget as HTMLElement).focus();
        drag.current = { y: e.clientY, t };
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const range = e.shiftKey ? 900 : 220;
        const nt = drag.current.t + (drag.current.y - e.clientY) / range;
        onChange(fromT(nt));
      }}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      onDoubleClick={() => { if (!disabled && bipolar) onChange(0); }}
      onKeyDown={(e) => {
        if (disabled) return;
        const fine = e.shiftKey;
        const lin = (n: number) => onChange(value + n * step);
        const unit = log ? (fine ? 0.005 : 0.025) : 0;
        let handled = true;
        switch (e.key) {
          case 'ArrowUp': case 'ArrowRight': if (log) nudge(unit); else lin(fine ? 1 : 2); break;
          case 'ArrowDown': case 'ArrowLeft': if (log) nudge(-unit); else lin(fine ? -1 : -2); break;
          case 'PageUp': nudge(0.1); break;
          case 'PageDown': nudge(-0.1); break;
          case 'Home': onChange(min); break;
          case 'End': onChange(max); break;
          default: handled = false;
        }
        if (handled) e.preventDefault();
      }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <path d={arc(c, c, r, START, START + SWEEP)} className="knob-track" />
        <path d={arc(c, c, r, Math.min(zeroA, angle), Math.max(zeroA, angle))} className="knob-value" />
        <circle cx={c} cy={c} r={r - 6} className="knob-cap" />
        <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} className="knob-pointer" />
      </svg>
    </div>
  );
}
