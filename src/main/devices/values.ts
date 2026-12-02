// Validation and clamping of setting values against their descriptor.
// Used by the simulated devices for every kind, and is the reference behaviour for the
// structured kinds (dpiStages, colorZones, keymap) documented in src/shared/CATEGORIES.md.
import type {
  ColorZonesValue, DpiStagesValue, KeymapValue, SettingDescriptor, SettingValue
} from '../../shared/types';
import { isColorZones, isDpiStages, isKeymap } from '../../shared/categories';

const HEX = /^#[0-9a-f]{6}$/i;

export function normalizeColor(v: unknown, fallback = '#ffffff'): string {
  return typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : fallback;
}

function clampNum(v: number, min?: number, max?: number, step?: number): number {
  let n = Number.isFinite(v) ? v : (min ?? 0);
  if (step && step > 0) n = (min ?? 0) + Math.round((n - (min ?? 0)) / step) * step;
  if (min !== undefined) n = Math.max(min, n);
  if (max !== undefined) n = Math.min(max, n);
  // avoid 0.30000000000000004 from step arithmetic
  return step && step < 1 ? Number(n.toFixed(Math.max(0, -Math.floor(Math.log10(step))))) : n;
}

export function sanitizeDpiStages(d: SettingDescriptor, v: unknown): DpiStagesValue {
  const caps = d.dpi ?? { min: 100, max: 26000, step: 50, minStages: 1, maxStages: 5, colors: true };
  const fallback = isDpiStages(d.default) ? d.default : { stages: [{ dpi: 800, color: '#ffffff' }], active: 0 };
  const src = isDpiStages(v) ? v : fallback;
  let stages = src.stages.slice(0, caps.maxStages).map((s, i) => ({
    dpi: clampNum(Number(s?.dpi), caps.min, caps.max, caps.step),
    color: normalizeColor(s?.color, fallback.stages[i]?.color ?? '#ffffff')
  }));
  while (stages.length < caps.minStages) stages = [...stages, { ...fallback.stages[stages.length] ?? { dpi: caps.min, color: '#ffffff' } }];
  const active = Math.max(0, Math.min(stages.length - 1, Math.trunc(Number(src.active) || 0)));
  return { stages, active };
}

export function sanitizeColorZones(d: SettingDescriptor, v: unknown): ColorZonesValue {
  const ids = (d.zones?.zones ?? []).map((z) => z.id);
  const def = isColorZones(d.default) ? d.default.zones : {};
  const src = isColorZones(v) ? v.zones : def;
  const zones: Record<string, string> = {};
  for (const id of ids) zones[id] = normalizeColor(src[id], normalizeColor(def[id]));
  return { zones };
}

export function sanitizeKeymap(d: SettingDescriptor, v: unknown): KeymapValue {
  const inputs = new Set((d.keymap?.inputs ?? []).map((o) => String(o.value)));
  const actions = new Set((d.keymap?.actions ?? []).map((o) => String(o.value)));
  const src = isKeymap(v) ? v : isKeymap(d.default) ? d.default : { bindings: [] };
  const byInput = new Map<string, string>();
  for (const b of src.bindings) {
    const input = String(b?.input ?? ''), action = String(b?.action ?? '');
    if (inputs.has(input) && actions.has(action)) byInput.set(input, action); // last wins
  }
  return { bindings: [...byInput].map(([input, action]) => ({ input, action })) };
}

/** Coerce `value` into something valid for `d`, or return an error for a wrong type. */
export function sanitizeValue(d: SettingDescriptor, value: SettingValue): { value: SettingValue } | { error: string } {
  switch (d.kind) {
    case 'slider': {
      const n = Number(value);
      if (typeof value === 'object' || Number.isNaN(n)) return { error: `${d.key}: expected a number` };
      return { value: clampNum(n, d.min, d.max, d.step) };
    }
    case 'toggle':
      if (typeof value !== 'boolean') return { error: `${d.key}: expected a boolean` };
      return { value };
    case 'select': {
      const opt = d.options?.find((o) => String(o.value) === String(value));
      if (!opt) return { error: `${d.key}: "${String(value)}" is not an option` };
      return { value: opt.value };
    }
    case 'color':
      if (typeof value !== 'string' || !HEX.test(value)) return { error: `${d.key}: expected #rrggbb` };
      return { value: value.toLowerCase() };
    case 'dpiStages':
      if (!isDpiStages(value)) return { error: `${d.key}: expected { stages, active }` };
      return { value: sanitizeDpiStages(d, value) };
    case 'colorZones':
      if (!isColorZones(value)) return { error: `${d.key}: expected { zones }` };
      return { value: sanitizeColorZones(d, value) };
    case 'keymap':
      if (!isKeymap(value)) return { error: `${d.key}: expected { bindings }` };
      return { value: sanitizeKeymap(d, value) };
    default:
      return { value };
  }
}
