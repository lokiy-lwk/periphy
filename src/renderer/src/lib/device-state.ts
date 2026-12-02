// Pure helpers that turn a DeviceSummary into what the UI shows:
// battery glyph step, status text, mic state and whether writes are held back.
import type { AppSettings, DeviceStatus, DeviceSummary, SettingDescriptor } from '../../../shared/types';
import { t } from '../i18n';

export type BatteryTone = 'ok' | 'mid' | 'low' | 'charging' | 'charged' | 'alert' | 'unknown';

export interface BatteryView {
  /** 0..10 filled segments, or null when the glyph shows an alert instead. */
  step: number | null;
  tone: BatteryTone;
  text: string;
  charging: boolean;
}

/** Discharging: <=5 -> 0, <=10 -> 1, <=20 -> 2 ... <=100 -> 10. */
export function dischargeStep(level: number): number {
  if (level <= 5) return 0;
  return Math.min(10, Math.ceil(level / 10));
}

/** Charging: <10 -> 0, <20 -> 1 ... <100 -> 9, 100 -> 10. */
export function chargeStep(level: number): number {
  return Math.max(0, Math.min(10, Math.floor(level / 10)));
}

function isCharged(s: DeviceStatus): boolean {
  const raw = s.extra.chargeState ?? s.extra.charging;
  if (typeof raw === 'string' && /charged|not_charging|full/i.test(raw)) return true;
  return !!s.charging && (s.battery ?? 0) >= 100;
}

export function batteryView(s: DeviceStatus): BatteryView {
  if (!s.connected) {
    return { step: null, tone: s.connection === 'offline' ? 'alert' : 'unknown', text: s.connection === 'offline' ? t('dev.reconnect') : t('dev.statusUnknown'), charging: false };
  }
  if (s.battery === null) return { step: null, tone: 'unknown', text: t('dev.batteryUnknown'), charging: false };
  const level = Math.round(s.battery);
  const pct = level <= 100 ? `${level}% ` : '';
  if (isCharged(s)) return { step: 10, tone: 'charged', text: `${pct}${t('dev.charged')}`, charging: true };
  if (s.charging) return { step: chargeStep(level), tone: 'charging', text: `${pct}${t('dev.charging')}`, charging: true };
  const step = dischargeStep(level);
  return { step, tone: level <= 15 ? 'low' : level <= 35 ? 'mid' : 'ok', text: `${pct}${t('dev.remaining')}`, charging: false };
}

export function connectionLabel(d: DeviceSummary): string {
  if (!d.status.connected) return d.status.connection === 'offline' ? t('dev.reconnect') : t('dev.conn.receiver');
  switch (d.status.connection) {
    case 'usb': return 'USB';
    case 'wireless': return t('dev.conn.wireless');
    case 'bluetooth': return t('dev.conn.bluetooth');
    default: return t('dev.conn.connected');
  }
}

export type MicState = 'removed' | 'muted' | 'live' | null;

const truthy = (v: unknown): boolean | null => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') return /^(1|true|yes|on|connected|attached|enabled)$/i.test(v) ? true : /^(0|false|no|off|disconnected|removed|detached|disabled|muted)$/i.test(v) ? false : null;
  return null;
};

/** Mic status from driver extras. Null when the driver does not report it. */
export function micState(d: DeviceSummary): MicState {
  if (!d.status.connected) return null;
  const x = d.status.extra;
  const jack = truthy(x.micJackConnected ?? x.micAttached ?? x.micConnected);
  if (jack === false) return 'removed';
  const muted = truthy(x.micMuted ?? x.micMute);
  const enabled = truthy(x.micEnabled);
  if (muted === true || enabled === false) return 'muted';
  if (muted === false || enabled === true) return 'live';
  return null;
}

/** True when this descriptor's writes are held back until Experimental mode is on. */
export function isHeldBack(d: SettingDescriptor, device: DeviceSummary, settings: AppSettings): boolean {
  return !!d.experimental && !d.stubbed && !device.mock && !settings.experimental;
}

export const deviceDisplayName = (d: DeviceSummary) => d.name.replace(/\s*\(simulated\)\s*$/i, '');
