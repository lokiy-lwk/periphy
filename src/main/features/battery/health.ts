// Battery alerts: threshold evaluation with hysteresis, one alert per discharge cycle, per-device
// enable and snooze. The core is a pure reducer over (sample, config, state); the centre class only
// stores per-device config/state so the main process can call it from the device-change listener.
export type BatteryAlertKind = 'low' | 'critical';

export interface BatteryHealthConfig {
  /** Per-device master switch. */
  enabled: boolean;
  /** Low-battery threshold in %. 0 disables low alerts. */
  low: number;
  /** Critical threshold in %. 0 disables critical alerts; always kept below `low`. */
  critical: number;
  /** Percentage points above a threshold before that alert re-arms. */
  hysteresis: number;
  /** Epoch ms until which alerts are suppressed; null = not snoozed. */
  snoozeUntil: number | null;
}

export interface BatteryHealthSample {
  deviceId: string;
  level: number | null;
  charging: boolean | null;
  /** Epoch ms of the observation. */
  at: number;
}

export interface BatteryAlert {
  deviceId: string;
  kind: BatteryAlertKind;
  level: number;
  threshold: number;
  at: number;
}

export interface BatteryHealthState {
  /** Low alert already fired in the current discharge cycle. */
  lowShown: boolean;
  /** Critical alert already fired in the current discharge cycle. */
  criticalShown: boolean;
  lastLevel: number | null;
  lastCharging: boolean | null;
  lastAt: number | null;
}

export interface BatteryHealthResult { alert: BatteryAlert | null; state: BatteryHealthState }

export const DEFAULT_BATTERY_HEALTH_CONFIG: Readonly<BatteryHealthConfig> = Object.freeze({
  enabled: true, low: 20, critical: 10, hysteresis: 5, snoozeUntil: null
});

export const INITIAL_BATTERY_HEALTH_STATE: Readonly<BatteryHealthState> = Object.freeze({
  lowShown: false, criticalShown: false, lastLevel: null, lastCharging: null, lastAt: null
});

function clampPct(n: number): number { return Math.max(0, Math.min(100, Math.round(n))); }

/** Coerce user/community-provided values into usable thresholds. Critical is always below low. */
export function sanitizeBatteryHealthConfig(input: Partial<BatteryHealthConfig> = {}): BatteryHealthConfig {
  const def = DEFAULT_BATTERY_HEALTH_CONFIG;
  const low = typeof input.low === 'number' && Number.isFinite(input.low) ? clampPct(input.low) : def.low;
  const rawCritical = typeof input.critical === 'number' && Number.isFinite(input.critical) ? clampPct(input.critical) : def.critical;
  const critical = rawCritical >= low && low > 0 ? low - 1 : rawCritical >= low ? 0 : rawCritical;
  const rawHysteresis = typeof input.hysteresis === 'number' && Number.isFinite(input.hysteresis) ? input.hysteresis : def.hysteresis;
  const hysteresis = Math.max(0, Math.min(50, Math.round(rawHysteresis)));
  const snoozeUntil = typeof input.snoozeUntil === 'number' && Number.isFinite(input.snoozeUntil) ? input.snoozeUntil : null;
  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : def.enabled,
    low, critical, hysteresis, snoozeUntil
  };
}

/**
 * Pure evaluation: same sample + config + state always produce the same result; the input state is
 * never mutated. Rules:
 * - charging (true) starts a new cycle and re-arms both alerts;
 * - rising above `threshold + hysteresis` re-arms that alert;
 * - each alert fires at most once per discharge cycle;
 * - a critical alert subsumes the low alert for the cycle (critical takes precedence);
 * - while snoozed no alert fires, but snoozing does not mark the alert as shown, so it fires once
 *   after the snooze expires if the level is still low;
 * - null/non-finite levels never alert and never reset cycle state.
 */
export function evaluateBatteryHealth(
  sample: BatteryHealthSample,
  config: Partial<BatteryHealthConfig> = {},
  state: Readonly<BatteryHealthState> = INITIAL_BATTERY_HEALTH_STATE,
  now: number = sample.at
): BatteryHealthResult {
  const cfg = sanitizeBatteryHealthConfig(config);
  const level = typeof sample.level === 'number' && Number.isFinite(sample.level) ? clampPct(sample.level) : null;
  const charging = sample.charging === true ? true : sample.charging === false ? false : null;
  const next: BatteryHealthState = { ...state, lastLevel: level, lastCharging: charging, lastAt: now };

  if (!cfg.enabled || level === null) return { alert: null, state: next };

  if (charging === true) {
    next.lowShown = false;
    next.criticalShown = false;
    return { alert: null, state: next };
  }

  if (cfg.low > 0 && level >= cfg.low + cfg.hysteresis) next.lowShown = false;
  if (cfg.critical > 0 && level >= cfg.critical + cfg.hysteresis) next.criticalShown = false;

  if (cfg.snoozeUntil !== null && now < cfg.snoozeUntil) return { alert: null, state: next };

  if (cfg.critical > 0 && level <= cfg.critical && !next.criticalShown) {
    next.criticalShown = true;
    next.lowShown = true;
    return { alert: { deviceId: sample.deviceId, kind: 'critical', level, threshold: cfg.critical, at: now }, state: next };
  }
  if (cfg.low > 0 && level <= cfg.low && !next.lowShown) {
    next.lowShown = true;
    return { alert: { deviceId: sample.deviceId, kind: 'low', level, threshold: cfg.low, at: now }, state: next };
  }
  return { alert: null, state: next };
}

/** Per-device configuration and cycle state for the main-process device listener. */
export class BatteryHealthCenter {
  private readonly defaults: BatteryHealthConfig;
  private configs = new Map<string, BatteryHealthConfig>();
  private states = new Map<string, BatteryHealthState>();

  constructor(defaults: Partial<BatteryHealthConfig> = {}) {
    this.defaults = sanitizeBatteryHealthConfig(defaults);
  }

  configFor(deviceId: string): BatteryHealthConfig {
    const own = this.configs.get(deviceId);
    return own ? { ...own } : { ...this.defaults };
  }

  /** Merge a patch into one device's config (also how enable/disable and snooze-clear work). */
  configure(deviceId: string, patch: Partial<BatteryHealthConfig>): BatteryHealthConfig {
    const next = sanitizeBatteryHealthConfig({ ...this.configFor(deviceId), ...patch });
    this.configs.set(deviceId, next);
    return { ...next };
  }

  /** Snooze alerts for `durationMs`; 0 or a non-finite value clears the snooze. Returns the deadline. */
  snooze(deviceId: string, durationMs: number, now: number = Date.now()): number | null {
    const until = Number.isFinite(durationMs) && durationMs > 0 ? now + durationMs : null;
    this.configure(deviceId, { snoozeUntil: until });
    return until;
  }

  stateFor(deviceId: string): BatteryHealthState {
    return { ...(this.states.get(deviceId) ?? INITIAL_BATTERY_HEALTH_STATE) };
  }

  /** Evaluate one observation; returns the alert to show, if any. */
  evaluate(sample: BatteryHealthSample, now: number = sample.at): BatteryAlert | null {
    const result = evaluateBatteryHealth(sample, this.configFor(sample.deviceId), this.states.get(sample.deviceId) ?? INITIAL_BATTERY_HEALTH_STATE, now);
    this.states.set(sample.deviceId, result.state);
    return result.alert;
  }

  /** Forget cycle state (optionally for a single device). Configs are kept. */
  reset(deviceId?: string): void {
    if (deviceId === undefined) this.states.clear();
    else this.states.delete(deviceId);
  }
}
