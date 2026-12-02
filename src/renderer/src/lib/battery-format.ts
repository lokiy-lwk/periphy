// Battery settings/stat helpers shared by the settings page and the battery centre.
import type { BatteryDeviceConfig, BatteryStats } from '../../../shared/app-features';

export type BatteryLang = 'fr' | 'en';

/** Mirrors the main-process defaults (src/main/features/battery/health.ts). */
export const DEFAULT_BATTERY_HEALTH: Readonly<BatteryDeviceConfig> = Object.freeze({
  enabled: true, low: 20, critical: 10, hysteresis: 5, snoozeUntil: null
});

export function effectiveBatteryConfig(
  devices: Readonly<Record<string, BatteryDeviceConfig>> | undefined,
  deviceId: string
): BatteryDeviceConfig {
  const own = devices?.[deviceId];
  return own ? { ...DEFAULT_BATTERY_HEALTH, ...own } : { ...DEFAULT_BATTERY_HEALTH };
}

const clampPct = (n: number): number => Math.max(0, Math.min(100, Math.round(n)));

/** Same coercion as the main process: integers, critical always below low. */
export function sanitizeBatteryConfig(input: Partial<BatteryDeviceConfig>, base: BatteryDeviceConfig = DEFAULT_BATTERY_HEALTH): BatteryDeviceConfig {
  const low = typeof input.low === 'number' && Number.isFinite(input.low) ? clampPct(input.low) : base.low;
  const rawCritical = typeof input.critical === 'number' && Number.isFinite(input.critical) ? clampPct(input.critical) : base.critical;
  const critical = rawCritical >= low && low > 0 ? low - 1 : rawCritical >= low ? 0 : rawCritical;
  const rawHysteresis = typeof input.hysteresis === 'number' && Number.isFinite(input.hysteresis) ? input.hysteresis : base.hysteresis;
  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : base.enabled,
    low,
    critical,
    hysteresis: Math.max(0, Math.min(50, Math.round(rawHysteresis))),
    snoozeUntil: typeof input.snoozeUntil === 'number' && Number.isFinite(input.snoozeUntil) ? input.snoozeUntil : null
  };
}

/** Merge one device's patch into the persisted map and keep every other device intact. */
export function batteryConfigPatch(
  devices: Readonly<Record<string, BatteryDeviceConfig>>,
  deviceId: string,
  patch: Partial<BatteryDeviceConfig>
): Record<string, BatteryDeviceConfig> {
  return { ...devices, [deviceId]: sanitizeBatteryConfig({ ...effectiveBatteryConfig(devices, deviceId), ...patch }) };
}

/** "1 h 25" (localized units are identical; kept explicit for future locales). */
export function formatMinutes(minutes: number | null | undefined, _lang: BatteryLang = 'en'): string | null {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes) || minutes < 0) return null;
  const total = Math.round(minutes);
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return `${hours} h ${String(rest).padStart(2, '0')}`;
}

/** "%/h" discharge rate, null when unknown. */
export function formatDischarge(rate: number | null | undefined): string | null {
  if (rate === null || rate === undefined || !Number.isFinite(rate) || rate <= 0) return null;
  return `${rate.toFixed(rate < 10 ? 1 : 0)} %/h`;
}

/** One-line summary used on cards: time to empty, else discharge rate, else sample count. */
export function estimateLabel(stats: BatteryStats | null | undefined, lang: BatteryLang = 'en'): string | null {
  if (!stats) return null;
  const empty = formatMinutes(stats.timeToEmptyMin, lang);
  if (empty) return empty;
  return formatDischarge(stats.dischargePerHour);
}
