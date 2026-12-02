// Controls for the category-specific kinds: dpiStages (mice), colorZones (keyboards), keymap (stub).
// Each sends a complete new value object; main sanitises again.
import { useState } from 'react';
import type { ColorZonesValue, DpiStagesValue, KeymapValue, SettingDescriptor, SettingValue } from '../../../shared/types';
import { isColorZones, isDpiStages, isKeymap } from '../../../shared/categories';
import { fmtNumber, t } from '../i18n';
import { clamp, roundTo } from '../lib/format';
import { Select, Slider } from './ui';
import { PerKeyEditor } from './PerKeyEditor';

const STAGE_COLORS = ['#ff5d5d', '#ffb347', '#3ee0b0', '#4aa8ff', '#c77dff'];

export function DpiStages({ d, value, onChange }: { d: SettingDescriptor; value: SettingValue | undefined; onChange: (v: SettingValue) => void }) {
  const caps = d.dpi ?? { min: 100, max: 26000, step: 50, minStages: 1, maxStages: 5, colors: true };
  const v: DpiStagesValue = isDpiStages(value) ? value : isDpiStages(d.default) ? d.default : { stages: [{ dpi: 800, color: STAGE_COLORS[0] }], active: 0 };
  const [sel, setSel] = useState(clamp(v.active, 0, v.stages.length - 1));
  const i = clamp(sel, 0, v.stages.length - 1);
  const stage = v.stages[i];
  const set = (next: DpiStagesValue) => onChange(next);
  const setStage = (patch: Partial<{ dpi: number; color: string }>) =>
    set({ ...v, stages: v.stages.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const add = () => {
    if (v.stages.length >= caps.maxStages) return;
    const last = v.stages[v.stages.length - 1];
    const dpi = clamp(roundTo((last?.dpi ?? 800) * 2, caps.step), caps.min, caps.max);
    set({ ...v, stages: [...v.stages, { dpi, color: STAGE_COLORS[v.stages.length % STAGE_COLORS.length] }] });
    setSel(v.stages.length);
  };
  const remove = () => {
    if (v.stages.length <= caps.minStages) return;
    const stages = v.stages.filter((_, k) => k !== i);
    const active = v.active > i ? v.active - 1 : v.active === i ? Math.max(0, i - 1) : v.active;
    set({ stages, active: clamp(active, 0, stages.length - 1) });
    setSel(Math.max(0, i - 1));
  };

  return (
    <div className="dpi">
      <div className="dpi-hero">
        <span className="dpi-value num" style={{ color: caps.colors ? stage.color : undefined }}>{fmtNumber(stage.dpi)}</span>
        <span className="dpi-unit">DPI</span>
      </div>
      <div className="dpi-stages" role="radiogroup" aria-label={d.label}>
        {v.stages.map((s, k) => (
          <button key={k} type="button" role="radio" aria-checked={k === i}
            className={`dpi-chip ${k === i ? 'sel' : ''} ${k === v.active ? 'active' : ''}`}
            style={{ ['--chip' as string]: caps.colors ? s.color : 'var(--accent)' }}
            onClick={() => setSel(k)} onDoubleClick={() => set({ ...v, active: k })}>
            <span className="dpi-chip-bar" aria-hidden="true" />
            <span className="dpi-chip-n">{t('dpi.stage', { n: k + 1 })}</span>
            <span className="dpi-chip-v num">{fmtNumber(s.dpi)}</span>
            {k === v.active && <span className="dpi-chip-act">{t('dpi.active')}</span>}
          </button>
        ))}
        {v.stages.length < caps.maxStages && (
          <button type="button" className="dpi-chip add" onClick={add} aria-label={t('dpi.add')}>+</button>
        )}
      </div>
      <Slider label={t('dpi.stage', { n: i + 1 })} unit="DPI" value={stage.dpi} min={caps.min} max={caps.max} step={caps.step}
        onCommit={(n) => setStage({ dpi: clamp(roundTo(n, caps.step), caps.min, caps.max) })} />
      <div className="dpi-actions">
        {caps.colors && (
          <label className="swatch" style={{ ['--swatch' as string]: stage.color }}>
            <input type="color" aria-label={t('dpi.color')} value={stage.color} onChange={(e) => setStage({ color: e.target.value })} />
            <span className="swatch-chip" aria-hidden="true" />
            <span className="swatch-hex num" aria-hidden="true">{stage.color.toUpperCase()}</span>
          </label>
        )}
        <button type="button" className="btn ghost small" disabled={i === v.active} onClick={() => set({ ...v, active: i })}>{t('dpi.active')}</button>
        <button type="button" className="btn ghost small" disabled={v.stages.length <= caps.minStages} onClick={remove}>{t('dpi.remove')}</button>
      </div>
    </div>
  );
}

export function ColorZones({ d, value, onChange }: { d: SettingDescriptor; value: SettingValue | undefined; onChange: (v: SettingValue) => void }) {
  if (d.zones?.layout === 'keys') return <PerKeyEditor d={d} value={value} onChange={onChange} />;
  const zones = d.zones?.zones ?? [];
  const cur: ColorZonesValue = isColorZones(value) ? value : isColorZones(d.default) ? d.default : { zones: {} };
  const colorOf = (id: string) => cur.zones[id] ?? '#ffffff';
  return (
    <div className={`zones ${d.zones?.layout === 'keyboard' ? 'kb' : ''}`} role="group" aria-label={d.label}>
      {zones.map((z) => (
        <label key={z.id} className="zone" style={{ ['--zone' as string]: colorOf(z.id) }}>
          <input type="color" aria-label={z.label} value={colorOf(z.id)}
            onChange={(e) => onChange({ zones: { ...cur.zones, [z.id]: e.target.value } })} />
          <span className="zone-bar" aria-hidden="true" />
          <span className="zone-label">{z.label}</span>
          <span className="zone-hex num">{colorOf(z.id).toUpperCase()}</span>
        </label>
      ))}
    </div>
  );
}

export function Keymap({ d, value, onChange }: { d: SettingDescriptor; value: SettingValue | undefined; onChange: (v: SettingValue) => void }) {
  const caps = d.keymap ?? { inputs: [], actions: [] };
  const cur: KeymapValue = isKeymap(value) ? value : { bindings: [] };
  const actionOf = (input: string) => cur.bindings.find((b) => b.input === input)?.action ?? 'default';
  const setAction = (input: string, action: string) =>
    onChange({ bindings: [...cur.bindings.filter((b) => b.input !== input), ...(action === 'default' ? [] : [{ input, action }])] });
  const actions = caps.actions.some((a) => a.value === 'default') ? caps.actions : [{ value: 'default', label: t('keymap.default') }, ...caps.actions];
  return (
    <div className="keymap">
      <p className="row-desc">{caps.macros ? t('keymap.macrosSoon') : t('keymap.notSent')}</p>
      <ul className="keymap-list">
        {caps.inputs.map((inp) => (
          <li key={String(inp.value)} className="keymap-row">
            <span className="keycap">{inp.label}</span>
            <span className="keymap-arrow" aria-hidden="true">→</span>
            <Select label={String(inp.label)} hideLabel compact value={actionOf(String(inp.value))}
              options={actions.map((a) => ({ value: String(a.value), label: a.label }))}
              onChange={(a) => setAction(String(inp.value), String(a))} />
          </li>
        ))}
      </ul>
    </div>
  );
}
