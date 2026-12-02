// Lighting sync: translate one global scene into each device's standard `lighting.*` settings.
import type {
  LightingPlanItem, LightingScene, LightingSyncResult, SceneEffect
} from '../../../shared/app-features';
import type { DeviceSummary, SettingDescriptor, SettingValue, SetResult } from '../../../shared/types';

const ALIASES: Record<SceneEffect, string[]> = {
  off: ['off', 'none', 'disabled', 'dark'],
  static: ['static', 'solid', 'fixed', 'steady', 'color', 'colour'],
  breathing: ['breathing', 'breathe', 'pulse', 'pulsing'],
  spectrum: ['spectrum', 'cycle', 'rainbow', 'colorcycle', 'spectrum_cycle', 'spectrumcycle'],
  wave: ['wave', 'waves']
};

const norm = (s: string | number) => String(s).toLowerCase().replace(/[\s_-]+/g, '');

/** Option value of `d` that best matches the scene effect, or undefined. */
export function matchEffect(d: SettingDescriptor, effect: SceneEffect): string | number | undefined {
  const wanted = ALIASES[effect].map(norm);
  for (const o of d.options ?? []) if (wanted.includes(norm(o.value)) || wanted.includes(norm(o.label))) return o.value;
  return undefined;
}

const scale = (v: number, from: [number, number], d: SettingDescriptor): number => {
  const lo = d.min ?? from[0];
  const hi = d.max ?? from[1];
  const step = d.step ?? 1;
  const x = lo + ((v - from[0]) / (from[1] - from[0])) * (hi - lo);
  return Math.min(hi, Math.max(lo, Math.round(x / step) * step));
};

/** What the scene would change on one device. Pure; only touches keys the device really exposes. */
export function planDevice(dev: Pick<DeviceSummary, 'id' | 'name' | 'descriptors'>, scene: LightingScene): LightingPlanItem {
  const by = new Map(dev.descriptors.filter((d) => d.key.startsWith('lighting.')).map((d) => [d.key, d]));
  const settings: Record<string, SettingValue> = {};
  const skipped: string[] = [];
  if (!by.size) return { deviceId: dev.id, name: dev.name, settings, skipped, unsupported: true };

  const eff = by.get('lighting.effect');
  if (eff) {
    const v = matchEffect(eff, scene.effect);
    if (v !== undefined) settings['lighting.effect'] = v;
    else skipped.push(`lighting.effect (no "${scene.effect}" mode)`);
  }
  const off = scene.effect === 'off';
  const c1 = by.get('lighting.color') ?? by.get('lighting.color1');
  if (c1 && !off) settings[c1.key] = scene.color1;
  const c2 = by.get('lighting.color2');
  if (c2 && c2 !== c1 && !off) settings[c2.key] = scene.color2;
  const zones = by.get('lighting.zones');
  if (zones?.zones && !off) settings['lighting.zones'] = { zones: Object.fromEntries(zones.zones.zones.map((z) => [z.id, scene.color1])) };
  const br = by.get('lighting.brightness');
  if (br) settings['lighting.brightness'] = scale(off && !eff ? 0 : scene.brightness, [0, 100], br);
  const sp = by.get('lighting.speed');
  if (sp && !off) settings['lighting.speed'] = scale(scene.speed, [1, 10], sp);
  // No explicit off mode: dim to zero brightness instead.
  if (off && eff && !('lighting.effect' in settings) && br) { settings['lighting.brightness'] = scale(0, [0, 100], br); }
  if (!Object.keys(settings).length) skipped.push('nothing applicable');
  return { deviceId: dev.id, name: dev.name, settings, skipped, unsupported: false };
}

export interface LightingTarget {
  list(): DeviceSummary[];
  /** DeviceManager.set: applies the experimental/vendor-write gating itself. */
  set(id: string, key: string, value: SettingValue): Promise<SetResult>;
}

export function planAll(devices: DeviceSummary[], scene: LightingScene): LightingPlanItem[] {
  return devices.filter((d) => d.status.connected || d.mock).map((d) => planDevice(d, scene));
}

/** Apply the scene to every connected device through the standard setting path. */
export async function syncScene(target: LightingTarget, scene: LightingScene): Promise<LightingSyncResult[]> {
  const out: LightingSyncResult[] = [];
  for (const item of planAll(target.list(), scene)) {
    const r: LightingSyncResult = { deviceId: item.deviceId, name: item.name, ok: true, sent: [], deferred: [], errors: [], unsupported: item.unsupported };
    for (const [key, value] of Object.entries(item.settings)) {
      try {
        const res = await target.set(item.deviceId, key, value);
        if (!res.ok) { r.ok = false; r.errors.push(`${key}: ${res.error ?? 'failed'}`); } else if (res.deferred) r.deferred.push(key); else r.sent.push(key);
      } catch (e) { r.ok = false; r.errors.push(`${key}: ${(e as Error).message}`); }
    }
    out.push(r);
  }
  return out;
}
