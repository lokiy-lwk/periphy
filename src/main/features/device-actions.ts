// Quick actions shared by the tray menu and the action hotkeys. Every hardware write goes through
// the manager's `set()` (same preview path as the device page); nothing here talks to HID directly.
import type { DeviceSummary, SetResult, SettingValue } from '../../shared/types';

const MUTE_KEY = 'input.mute';
const LIGHTING_EFFECT_KEY = 'lighting.effect';

export interface DeviceWriter {
  get(id: string): DeviceSummary | null;
  set(id: string, key: string, value: SettingValue): Promise<SetResult>;
}

/** Current microphone mute state, or null when the device has no mute control. */
export function muteState(d: DeviceSummary): boolean | null {
  if (!d.descriptors.some((x) => x.key === MUTE_KEY)) return null;
  // Live device state (mic button on the headset) wins over the last value sent from the app.
  const live = d.status.extra.micMuted;
  if (typeof live === 'boolean') return live;
  const value = d.settings[MUTE_KEY];
  if (typeof value === 'boolean') return value;
  const fallback = d.descriptors.find((x) => x.key === MUTE_KEY)?.default;
  return typeof fallback === 'boolean' ? fallback : false;
}

/** True when lighting is on, false when off, null when the device exposes no on/off effect. */
export function lightingState(d: DeviceSummary): boolean | null {
  const desc = d.descriptors.find((x) => x.key === LIGHTING_EFFECT_KEY);
  if (!desc) return null;
  const value = d.settings[LIGHTING_EFFECT_KEY];
  if (typeof value === 'string') return value !== 'off';
  return String(desc.default) !== 'off';
}

/** Effect to restore when switching lighting back on (first non-off option, else "static"). */
function lightingOnEffect(d: DeviceSummary): string {
  const desc = d.descriptors.find((x) => x.key === LIGHTING_EFFECT_KEY);
  const option = desc?.options?.find((o) => String(o.value) !== 'off' && String(o.value) !== '');
  return option ? String(option.value) : 'static';
}

export async function toggleMute(w: DeviceWriter, id: string): Promise<SetResult> {
  const d = w.get(id);
  const muted = d ? muteState(d) : null;
  if (!d || muted === null) return { ok: false, error: 'no mute control' };
  return w.set(id, MUTE_KEY, !muted);
}

export async function toggleLighting(w: DeviceWriter, id: string): Promise<SetResult> {
  const d = w.get(id);
  const on = d ? lightingState(d) : null;
  if (!d || on === null) return { ok: false, error: 'no lighting effect' };
  return w.set(id, LIGHTING_EFFECT_KEY, on ? 'off' : lightingOnEffect(d));
}

/** The device the tray and hotkeys act on: a connected device, preferring real hardware over simulations. */
export function primaryDevice(devices: DeviceSummary[]): DeviceSummary | undefined {
  const connected = devices.filter((d) => d.status.connected);
  return connected.find((d) => !d.mock) ?? connected[0];
}
