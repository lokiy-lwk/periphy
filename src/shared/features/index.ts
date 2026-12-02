// Feature templates: lookup, parameter validation and expansion into SettingDescriptors.
// Pure functions, no I/O, usable from main, renderer, tests and (bundled) scripts/validate-devices.mjs.
import type { DeviceCategory, SettingDescriptor } from '../types';
import { FEATURE_TEMPLATES, TEXTS } from './templates';
import { OVERRIDE_FIELDS, type FeatureContext, type FeatureProblem, type FeatureRef, type FeatureTemplate, type ParamSpec, type Params } from './types';

export { FEATURE_TEMPLATES } from './templates';
export * from './types';

/** Params every template accepts. */
export const UNIVERSAL_PARAMS: Record<string, { type: string; doc: string }> = {
  overrides: { type: 'overrides', doc: `Per-descriptor patches keyed by the standard key, e.g. { "sidetone": { "key": "mySidetone", "max": 12 } }. Allowed fields: ${OVERRIDE_FIELDS.join(', ')}.` },
  experimental: { type: 'boolean', doc: 'Mark every descriptor of the template experimental (bytes inferred).' },
  stubbed: { type: 'boolean', doc: 'Force "stored only" even when the protocol maps the key.' }
};

const BY_ID = new Map<string, FeatureTemplate>(FEATURE_TEMPLATES.map((t) => [t.id, t]));
export function getTemplate(id: string): FeatureTemplate | undefined { return BY_ID.get(id); }
export function templateIds(): string[] { return FEATURE_TEMPLATES.map((t) => t.id); }
export function isFeatureId(id: unknown): id is string { return typeof id === 'string' && BY_ID.has(id); }

const KEY_RE = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function checkParam(name: string, spec: ParamSpec, v: unknown): string | null {
  switch (spec.type) {
    case 'number':
      if (!finite(v)) return `"${name}" must be a number`;
      if (spec.integer && !Number.isInteger(v)) return `"${name}" must be a whole number`;
      if (spec.min !== undefined && v < spec.min) return `"${name}" must be at least ${spec.min}`;
      if (spec.max !== undefined && v > spec.max) return `"${name}" must be at most ${spec.max}`;
      return null;
    case 'boolean': return typeof v === 'boolean' ? null : `"${name}" must be true or false`;
    case 'string': return typeof v === 'string' ? null : `"${name}" must be a string`;
    case 'color': return typeof v === 'string' && HEX.test(v) ? null : `"${name}" must be a colour like "#ff8800"`;
    case 'enum': return typeof v === 'string' && spec.values.includes(v) ? null : `"${name}" must be one of ${spec.values.join(', ')}`;
    case 'options': {
      if (!Array.isArray(v) || !v.length) return `"${name}" must be a non-empty list`;
      const seen = new Set<string>();
      for (const e of v) {
        const value = isObj(e) ? e.value : e;
        if (typeof value !== 'string' && !finite(value)) return `"${name}" entries must be a value or {value, label}`;
        if (isObj(e) && e.label !== undefined && typeof e.label !== 'string') return `"${name}" entry labels must be strings`;
        if (seen.has(String(value))) return `"${name}" lists "${String(value)}" twice`;
        seen.add(String(value));
      }
      return null;
    }
    case 'numberList':
      if (!Array.isArray(v) || !v.length) return `"${name}" must be a non-empty list of numbers`;
      for (const n of v) {
        if (!finite(n)) return `"${name}" must contain only numbers`;
        if (spec.min !== undefined && n < spec.min) return `"${name}": ${n} is below ${spec.min}`;
        if (spec.max !== undefined && n > spec.max) return `"${name}": ${n} is above ${spec.max}`;
      }
      return null;
    case 'zones': {
      if (!Array.isArray(v) || !v.length) return `"${name}" must be a non-empty list of {id, label}`;
      const ids = new Set<string>();
      for (const z of v) {
        if (!isObj(z) || typeof z.id !== 'string' || !/^[A-Za-z0-9_.-]{1,48}$/.test(z.id) || typeof z.label !== 'string' || !z.label.trim()) return `"${name}" entries need an "id" (letters, digits, _ . -) and a "label"`;
        if (ids.has(z.id)) return `"${name}" repeats zone id "${z.id}"`;
        ids.add(z.id);
      }
      return null;
    }
    case 'stages':
      if (!Array.isArray(v) || !v.length) return `"${name}" must be a non-empty list of {dpi, color}`;
      for (const s of v) if (!isObj(s) || !finite(s.dpi) || s.dpi <= 0 || typeof s.color !== 'string' || !HEX.test(s.color)) return `"${name}" entries need a positive "dpi" and a "#rrggbb" "color"`;
      return null;
  }
}

function checkOverride(t: FeatureTemplate, key: string, patch: unknown, out: string[]): void {
  if (!t.keys.includes(key)) { out.push(`${t.id}: overrides["${key}"] is not a key of this template (${t.keys.join(', ')})`); return; }
  if (!isObj(patch)) { out.push(`${t.id}: overrides["${key}"] must be an object`); return; }
  for (const [f, fv] of Object.entries(patch)) {
    const at = `${t.id}: overrides["${key}"]`;
    if (!(OVERRIDE_FIELDS as readonly string[]).includes(f)) out.push(`${at} has unknown field "${f}" (allowed: ${OVERRIDE_FIELDS.join(', ')})`);
    else if (f === 'key' && (typeof fv !== 'string' || !KEY_RE.test(fv))) out.push(`${at}.key must look like "sidetone" or "lighting.color"`);
    else if (['label', 'description', 'group', 'unit', 'confirmOnSave'].includes(f) && typeof fv !== 'string') out.push(`${at}.${f} must be a string`);
    else if (['order', 'min', 'max', 'step'].includes(f) && !finite(fv)) out.push(`${at}.${f} must be a number`);
    else if (['experimental', 'stubbed', 'hidden', 'noLiveDeploy'].includes(f) && typeof fv !== 'boolean') out.push(`${at}.${f} must be true or false`);
    else if (f === 'scope' && !['profile', 'global', 'device'].includes(fv as string)) out.push(`${at}.scope must be profile, global or device`);
    else if (f === 'options') { const e = checkParam('options', { type: 'options', doc: '' }, fv); if (e) out.push(`${at}: ${e}`); }
  }
  if (finite(patch.min) && finite(patch.max) && patch.min > patch.max) out.push(`${t.id}: overrides["${key}"] has min above max`);
}

/** Validate one device.json feature entry. `category` is optional (checked when given). Returns problems (empty = fine). */
export function validateFeatureRef(ref: unknown, category?: DeviceCategory): string[] {
  if (!isObj(ref)) return ['a feature entry must be {"id": "...", "params": {...}}'];
  const extra = Object.keys(ref).filter((k) => k !== 'id' && k !== 'params');
  if (extra.length) return [`unknown field "${extra[0]}" in a feature entry (allowed: id, params)`];
  if (typeof ref.id !== 'string') return ['a feature entry needs a string "id"'];
  const t = BY_ID.get(ref.id);
  if (!t) return [`unknown feature template "${ref.id}"`];
  const out: string[] = [];
  if (category && t.categories !== 'any' && !t.categories.includes(category)) out.push(`${t.id} is not available for ${category} devices (allowed: ${t.categories.join(', ')})`);
  if (ref.params === undefined) return out;
  if (!isObj(ref.params)) return [...out, `${t.id}: "params" must be an object`];
  for (const [name, v] of Object.entries(ref.params)) {
    if (name === 'overrides') {
      if (!isObj(v)) out.push(`${t.id}: "overrides" must be an object keyed by standard key`);
      else for (const [key, patch] of Object.entries(v)) checkOverride(t, key, patch, out);
      continue;
    }
    if (name === 'experimental' || name === 'stubbed') { if (typeof v !== 'boolean') out.push(`${t.id}: "${name}" must be true or false`); continue; }
    const spec = t.params[name];
    if (!spec) { out.push(`${t.id}: unknown param "${name}" (allowed: ${[...Object.keys(t.params), ...Object.keys(UNIVERSAL_PARAMS)].join(', ')})`); continue; }
    const e = checkParam(name, spec, v);
    if (e) out.push(`${t.id}: ${e}`);
  }
  const p = ref.params as Params;
  for (const [lo, hi] of [['min', 'max'], ['minGain', 'maxGain'], ['minFreq', 'maxFreq'], ['minQ', 'maxQ'], ['minStages', 'maxStages']] as const) {
    if (finite(p[lo]) && finite(p[hi]) && (p[lo] as number) > (p[hi] as number)) out.push(`${t.id}: "${lo}" is above "${hi}"`);
  }
  return out;
}

function applyOverrides(d: SettingDescriptor, patch: Record<string, unknown> | undefined): SettingDescriptor {
  if (!patch) return d;
  const o = { ...d } as unknown as Record<string, unknown>;
  for (const f of OVERRIDE_FIELDS) {
    if (patch[f] === undefined) continue;
    o[f] = patch[f];
    if (f === 'label') delete o.labelKey;
    if (f === 'description') delete o.descriptionKey;
  }
  return o as unknown as SettingDescriptor;
}

export interface ExpandResult { descriptors: SettingDescriptor[]; problems: FeatureProblem[] }

/** Expand one feature entry. Invalid entries yield no descriptors and a problem (never throw). */
export function expandFeature(ref: FeatureRef, ctx: FeatureContext): ExpandResult {
  const errs = validateFeatureRef(ref, ctx.category);
  const t = BY_ID.get(ref.id);
  if (errs.length || !t) return { descriptors: [], problems: errs.map((message) => ({ id: ref.id, message })) };
  const params = ref.params ?? {};
  const overrides = (isObj(params.overrides) ? params.overrides : {}) as Record<string, Record<string, unknown>>;
  const descriptors = t.build(params, ctx).map((d) => {
    const o = applyOverrides(structuredClone(d), overrides[d.key]);
    if (params.experimental === true) o.experimental = true;
    if (params.stubbed === true) o.stubbed = true;
    return o;
  });
  return { descriptors, problems: [] };
}

/** Expand a pack's whole feature list. Duplicate templates and duplicate resulting keys are reported. */
export function expandFeatures(refs: readonly FeatureRef[] | undefined, ctx: FeatureContext): ExpandResult {
  const descriptors: SettingDescriptor[] = [];
  const problems: FeatureProblem[] = [];
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const ref of refs ?? []) {
    if (ids.has(ref.id)) { problems.push({ id: ref.id, message: 'declared twice' }); continue; }
    ids.add(ref.id);
    const r = expandFeature(ref, ctx);
    problems.push(...r.problems);
    for (const d of r.descriptors) {
      if (keys.has(d.key)) { problems.push({ id: ref.id, message: `setting key "${d.key}" is already produced by another feature` }); continue; }
      keys.add(d.key);
      descriptors.push(d);
    }
  }
  return { descriptors, problems };
}

/**
 * Every `feat.*` i18n key a template can emit with its English text (labels and descriptions).
 * Expands each template with its optional sub-settings switched on, for every category it allows.
 */
export function featureTexts(): Record<string, string> {
  const cats: DeviceCategory[] = ['headset', 'mouse', 'keyboard', 'microphone', 'controller', 'lighting'];
  const full: Params = { level: true, mix: true, sensitivity: true, brightness: true, speed: true, intensity: true };
  for (const t of FEATURE_TEMPLATES) {
    for (const category of cats) {
      if (t.categories !== 'any' && !t.categories.includes(category)) continue;
      for (const colors of [0, 1, 2]) t.build({ ...full, colors }, { category });
      t.build({ ...full, options: ['a', 'b'] }, { category });
    }
  }
  return { ...TEXTS };
}

/** Standard setting keys produced by every template, mapped to the first template that owns them. */
export function standardKeys(): Map<string, string> {
  const m = new Map<string, string>();
  for (const t of FEATURE_TEMPLATES) for (const k of t.keys) if (!m.has(k)) m.set(k, t.id);
  return m;
}
