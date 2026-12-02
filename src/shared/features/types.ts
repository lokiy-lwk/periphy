// Per-device feature templates: types. See docs/FEATURES.md and src/shared/CATEGORIES.md.
import type { DeviceCategory, SettingDescriptor } from '../types';

/** How a device pack opts in: device.json -> "features": [{ "id": "mouse.dpi", "params": { "max": 26000 } }]. */
export interface FeatureRef {
  id: string;
  params?: Record<string, unknown>;
}

/** What a template parameter looks like (also drives validation). */
export type ParamSpec =
  | { type: 'number'; min?: number; max?: number; integer?: boolean; doc: string }
  | { type: 'boolean'; doc: string }
  | { type: 'string'; doc: string }
  | { type: 'color'; doc: string }
  | { type: 'enum'; values: readonly string[]; doc: string }
  /** [{value,label?}] or bare values; at least one entry. */
  | { type: 'options'; doc: string }
  | { type: 'numberList'; min?: number; max?: number; doc: string }
  /** [{id,label}] */
  | { type: 'zones'; doc: string }
  /** [{dpi,color}] */
  | { type: 'stages'; doc: string };

export type ParamSpecs = Record<string, ParamSpec>;
export type Params = Record<string, unknown>;

export interface FeatureContext {
  category: DeviceCategory;
}

/** Fields an `overrides` entry may patch on one expanded descriptor (keyed by the template's standard key). */
export const OVERRIDE_FIELDS = [
  'key', 'label', 'description', 'group', 'order', 'default', 'experimental', 'stubbed', 'hidden', 'scope',
  'min', 'max', 'step', 'unit', 'options', 'noLiveDeploy', 'confirmOnSave'
] as const;
export type OverrideField = (typeof OVERRIDE_FIELDS)[number];

export interface FeatureTemplate {
  /** "<area>.<name>", e.g. headset.sidetone, mouse.dpi, lighting.rgb, power.autoOff, status.battery. */
  id: string;
  /** Section of docs/FEATURES.md. */
  area: 'headset' | 'mouse' | 'keyboard' | 'microphone' | 'lighting' | 'power' | 'status' | 'device';
  /** Categories that may declare it ('any' = every category). */
  categories: readonly DeviceCategory[] | 'any';
  /** i18n key prefix: `feat.<id>` (label) and `feat.<id>.desc`. Sub-settings use `feat.<id>.<sub>`. */
  params: ParamSpecs;
  /** Standard setting keys this template produces (before any rename), for documentation and validation. */
  keys: readonly string[];
  /** Short English name used in docs. */
  title: string;
  /** Build the descriptors from validated, defaulted params. */
  build(p: Params, ctx: FeatureContext): SettingDescriptor[];
}

export interface FeatureProblem { id: string; message: string }
