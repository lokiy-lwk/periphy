// Optional per-product 3D shape parameters (device.json -> "model"). Pure data, shared by the pack loader
// (main) and the 3D renderer. Unknown or invalid params are dropped so a bad pack never breaks the UI.
import type { DeviceCategory, Model3D } from './types';

type Spec = { type: 'number'; min: number; max: number } | { type: 'boolean' } | { type: 'enum'; values: string[] };
const num = (min: number, max: number): Spec => ({ type: 'number', min, max });
const bool: Spec = { type: 'boolean' };
const en = (...values: string[]): Spec => ({ type: 'enum', values });

/** Allowed params per category. `file`, `license` and `author` are allowed everywhere. */
export const MODEL3D_PARAMS: Record<DeviceCategory, Record<string, Spec>> = {
  mouse: { style: en('classic', 'ergo', 'ambi', 'honeycomb', 'mmo', 'fingertip'), length: num(8, 16), width: num(2.2, 4.4), height: num(2, 5), humpPosition: num(0, 1), ambidextrous: bool, sideButtons: num(0, 4), underglow: bool },
  keyboard: { size: en('60', '65', '75', 'tkl', 'full'), macroKeys: num(0, 6), mediaKeys: bool, lowProfile: bool, wristRest: bool, caseColor: en('black', 'white', 'grey', 'silver') },
  headset: { style: en('classic', 'gaming'), cups: en('round', 'oval'), rings: bool, mic: en('boom', 'none') },
  microphone: {},
  controller: {},
  lighting: {}
};

/** Keep only valid params for the category. Returns the cleaned model and human-readable problems. */
export function sanitizeModel3d(raw: unknown, category: DeviceCategory): { model: Model3D | undefined; problems: string[] } {
  const problems: string[] = [];
  if (raw === undefined || raw === null) return { model: undefined, problems };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { model: undefined, problems: ['"model" must be an object'] };
  const out: Model3D = {};
  const specs = MODEL3D_PARAMS[category] ?? {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k === 'file') {
      if (typeof v === 'string' && /^[A-Za-z0-9._-]+\.(glb|gltf)$/.test(v) && !v.includes('..')) out.file = v; else problems.push('model.file must be a plain file name ending in .glb or .gltf');
      continue;
    }
    if (k === 'license' || k === 'author') {
      if (typeof v === 'string') out[k] = v.slice(0, 200); else problems.push(`model.${k} must be a string`);
      continue;
    }
    const s = specs[k];
    if (!s) { problems.push(`model.${k} is not a ${category} parameter (ignored)`); continue; }
    if (s.type === 'number' && typeof v === 'number' && Number.isFinite(v)) out[k] = Math.min(s.max, Math.max(s.min, v));
    else if (s.type === 'boolean' && typeof v === 'boolean') out[k] = v;
    else if (s.type === 'enum' && typeof v === 'string' && s.values.includes(v)) out[k] = v;
    else problems.push(`model.${k} has an invalid value (ignored)`);
  }
  if (out.file && !out.license) problems.push('model.file needs a "license" (and "author") so the model can be redistributed');
  return { model: Object.keys(out).length ? out : undefined, problems };
}
