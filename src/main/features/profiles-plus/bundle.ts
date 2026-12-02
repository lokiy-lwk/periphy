// Profile import/export as `.periphy-profile.json` (pure functions; file dialogs live in ../index.ts).
import { PROFILE_BUNDLE_FORMAT, type ProfileBundle } from '../../../shared/app-features';
import type { Profile, SettingValue } from '../../../shared/types';

export const BUNDLE_EXT = '.periphy-profile.json';
const MAX_BYTES = 2 * 1024 * 1024;

export function toBundle(p: Profile, rules: string[] = []): ProfileBundle {
  return {
    format: PROFILE_BUNDLE_FORMAT, version: 1, exportedAt: Date.now(),
    profile: { name: p.name, model: p.model, settings: structuredClone(p.settings) },
    ...(rules.length ? { rules } : {})
  };
}

export function safeFileName(name: string): string {
  return (name.replace(/[^\p{L}\p{N}._ -]+/gu, '_').trim().slice(0, 60) || 'profile') + BUNDLE_EXT;
}

function plainValue(v: unknown, depth = 0): boolean {
  if (depth > 6) return false;
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v === 'boolean' || typeof v === 'string') return true;
  if (Array.isArray(v)) return v.length <= 512 && v.every((x) => plainValue(x, depth + 1));
  if (v && typeof v === 'object') return Object.entries(v).every(([k, x]) => k !== '__proto__' && plainValue(x, depth + 1));
  return false;
}

/** Parse and validate a bundle. Throws an Error with a short message when invalid. */
export function parseBundle(text: string): ProfileBundle {
  if (text.length > MAX_BYTES) throw new Error('file too large');
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('not valid JSON'); }
  const b = raw as Partial<ProfileBundle> | null;
  if (!b || b.format !== PROFILE_BUNDLE_FORMAT) throw new Error('not a Periphy profile');
  if (b.version !== 1) throw new Error(`unsupported version ${String(b.version)}`);
  const p = b.profile;
  if (!p || typeof p.name !== 'string' || typeof p.model !== 'string' || !/^[\w.-]{1,80}$/.test(p.model)) throw new Error('missing name or model');
  if (!p.settings || typeof p.settings !== 'object' || Array.isArray(p.settings)) throw new Error('missing settings');
  const settings: Record<string, SettingValue> = {};
  for (const [k, v] of Object.entries(p.settings)) {
    if (k === '__proto__' || !plainValue(v)) throw new Error(`invalid value for ${k.slice(0, 40)}`);
    settings[k] = v as SettingValue;
  }
  const rules = Array.isArray(b.rules)
    ? b.rules.filter((r): r is string => typeof r === 'string' && /^[^\\/:*?"<>|]{1,100}$/.test(r)).map((r) => r.toLowerCase())
    : undefined;
  return {
    format: PROFILE_BUNDLE_FORMAT, version: 1, exportedAt: Number(b.exportedAt) || 0,
    profile: { name: p.name.slice(0, 50), model: p.model, settings }, ...(rules?.length ? { rules } : {})
  };
}
