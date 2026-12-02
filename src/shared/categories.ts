// Device category constants and value guards shared by main and renderer.
// See CATEGORIES.md for the full contract.
import type { ColorZonesValue, DeviceCategory, DeviceImageKey, DpiStagesValue, EqState, KeymapValue, SettingValue } from './types';

export const CATEGORY_ORDER: readonly DeviceCategory[] = ['headset', 'mouse', 'keyboard', 'microphone', 'controller', 'lighting'];

export const CATEGORY_LABELS: Record<DeviceCategory, string> = {
  headset: 'Headset', mouse: 'Mouse', keyboard: 'Keyboard', microphone: 'Microphone', controller: 'Controller', lighting: 'Lighting'
};

export const CATEGORY_LABELS_PLURAL: Record<DeviceCategory, string> = {
  headset: 'Headsets', mouse: 'Mice', keyboard: 'Keyboards', microphone: 'Microphones', controller: 'Controllers', lighting: 'Lighting'
};

/** Recommended section order per category. Unlisted groups follow in first-seen order. */
export const CATEGORY_GROUPS: Record<DeviceCategory, readonly string[]> = {
  headset: ['Audio', 'Equalizer', 'Microphone', 'Power', 'Haptics', 'Lighting', 'Wireless'],
  mouse: ['Performance', 'Buttons', 'Lighting', 'Power'],
  keyboard: ['Lighting', 'Keys', 'Performance', 'Power'],
  microphone: ['Input', 'Filters', 'Lighting'],
  controller: ['Lighting', 'Haptics', 'Power'],
  lighting: ['Lighting']
};

export const DEFAULT_IMAGE_KEY: Record<DeviceCategory, DeviceImageKey> = {
  headset: 'headset-over-ear', mouse: 'mouse', keyboard: 'keyboard-full', microphone: 'mic-usb', controller: 'gamepad', lighting: 'generic'
};

export const POLLING_RATES = [125, 250, 500, 1000, 2000, 4000, 8000] as const;

export function isDeviceCategory(v: unknown): v is DeviceCategory {
  return typeof v === 'string' && (CATEGORY_ORDER as readonly string[]).includes(v);
}

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function isEqState(v: SettingValue | unknown): v is EqState {
  return obj(v) && Array.isArray(v.bands);
}

export function isDpiStages(v: SettingValue | unknown): v is DpiStagesValue {
  return obj(v) && Array.isArray(v.stages) && typeof v.active === 'number';
}

/**
 * DPI shown in the app: the stage list being edited (profile/draft) with the stage the mouse says is active.
 * Mice switch stages with their DPI button; drivers report that as a device-side 'dpi' value. The reported
 * active DPI is matched by value (same index first), so profile stages stay as edited. When the device's
 * DPI is not one of the draft stages, the draft is shown unchanged.
 */
export function liveDpi(draft: SettingValue | undefined, device: SettingValue | undefined): SettingValue | undefined {
  if (!isDpiStages(device)) return draft;
  if (!isDpiStages(draft)) return device;
  const dpi = device.stages[device.active]?.dpi;
  if (dpi === undefined) return draft;
  const idx = draft.stages[device.active]?.dpi === dpi ? device.active : draft.stages.findIndex((s) => s.dpi === dpi);
  return idx >= 0 && idx !== draft.active ? { ...draft, active: idx } : draft;
}

export function isColorZones(v: SettingValue | unknown): v is ColorZonesValue {
  return obj(v) && obj(v.zones);
}

export function isKeymap(v: SettingValue | unknown): v is KeymapValue {
  return obj(v) && Array.isArray(v.bindings);
}

/** Sort group names by the category's recommended order; unknown groups keep their relative order. */
export function orderGroups(category: DeviceCategory, groups: string[]): string[] {
  const pref = CATEGORY_GROUPS[category] ?? [];
  const rank = (g: string) => { const i = pref.indexOf(g); return i < 0 ? pref.length : i; };
  return [...new Set(groups)].map((g, i) => ({ g, i })).sort((a, b) => rank(a.g) - rank(b.g) || a.i - b.i).map((x) => x.g);
}
