// HID++ 2.0 framing and command builders for Logitech mice and keyboards (vendor 0x046d).
//
// Facts (report layouts, feature ids, parameter encodings) come from Solaar (GPL-2.0-or-later, code reuse
// allowed) — lib/logitech_receiver/{base,hidpp20,hidpp20_constants,settings_templates,rgb_power,special_keys}.py —
// and libratbag (MIT) — src/hidpp20.c, src/hidpp20.h. 0x8081 per-key lighting follows Solaar's PerKeyLighting
// setting and rgb_power.py (bitmap fn 0, packed fn 1, range fn 5, single-value fn 6, FrameEnd fn 7); the key
// zone ids are Solaar special_keys.KEYCODES, already used by devices/logitech/g815/driver.js.
//
// This file is pure: no I/O, no timers. The driver (drivers/logitech-hidpp-driver.ts) owns the transport.
//
// Sensor settings: 0x2202 exposes both DPI axes and an optional LOW/MEDIUM/HIGH lift-off level, so per-axis
// DPI and LOD are encoded here. Angle snapping is not implemented: Solaar defines the feature id 0x2230 but
// neither Solaar nor libratbag documents its function/parameter bytes. Debounce is not implemented: neither
// project defines a HID++ debounce feature.
//
// Framing (Solaar base.py SHORT_MESSAGE_SIZE = 7, _LONG_MESSAGE_SIZE = 20; libratbag hidpp20.c):
//   short report, report id 0x10, 7 bytes: [0x10, device index, feature index, function << 4 | swId,
//                                          p0, p1, p2]
//   long  report, report id 0x11, 20 bytes: same first 4 bytes, then p0..p15
//   Both directions use the same layout. A reply echoes the device index and carries the same feature index and
//   function << 4 | swId. A HID++ error reply puts feature index 0xff in the third byte, echoes the requested
//   feature index in the fourth, and carries [requested fnSw, error code] in the first two parameter bytes
//   (Solaar base.py, libratbag hidpp20_request_command_allow_error).
//   Soft device index 0xff addresses the receiver itself. Feature function numbers are 0-15 (the low nibble of the
//   byte). The swId in the low nibble of a request is only an identifier; the draft specification says 0 for
//   notifications sent by the device.
//
/* SAFETY: this module only encodes the features listed in FEATURES below. None of them updates device code, and
   no reboot or reset function is exposed. A reply carrying HID++ error 0x0b means the feature is absent; it is
   never treated as a hint to switch modes. */
import type { DpiStagesValue } from '../../../shared/types';

export const LOGITECH_VID = 0x046d;
export const REPORT_SHORT = 0x10;
export const REPORT_LONG = 0x11;
/** Parameter bytes: short report (7 bytes) = id + device + feature + fnSw + 3 params; long (20 bytes) = ... + 16 params. */
export const PAYLOAD_SHORT = 3;
export const PAYLOAD_LONG = 16;
/** Frame length including the report-id byte: 4 header bytes + parameters. */
export const FRAME_SHORT = PAYLOAD_SHORT + 4;
export const FRAME_LONG = PAYLOAD_LONG + 4;
export const SW_ID = 0x00;
/** Soft device index of the Lightspeed receiver itself. */
export const RECEIVER_INDEX = 0xff;
/** Highest wired soft device index accepted by the packs (options.deviceIndex). */
export const MAX_DEVICE_INDEX = 6;

export interface HidppFrame {
  reportId: number;
  devIndex: number;
  featureIndex: number;
  /** function << 4 | soft id */
  fnSw: number;
  /** 3 parameter bytes (short report) or 16 (long report), always zero-padded. */
  params: Uint8Array;
}

export function functionOf(fnSw: number): number { return (fnSw >> 4) & 0x0f; }
export function swIdOf(fnSw: number): number { return fnSw & 0x0f; }

function assertByte(name: string, v: number, max = 0xff): void {
  if (!Number.isInteger(v) || v < 0 || v > max) throw new Error(`HID++ ${name} out of range: ${v}`);
}

/** Encode a request frame. 3 parameters go in a 7-byte short report (0x10), more in a 20-byte long report (0x11). */
export function frame(devIndex: number, featureIndex: number, fn: number, params: ArrayLike<number> = []): Uint8Array {
  assertByte('device index', devIndex);
  assertByte('feature index', featureIndex);
  assertByte('function number', fn, 0x0f);
  if (params.length > PAYLOAD_LONG) throw new Error(`HID++ report carries at most ${PAYLOAD_LONG} parameter bytes (got ${params.length})`);
  const long = params.length > PAYLOAD_SHORT;
  const out = new Uint8Array(long ? FRAME_LONG : FRAME_SHORT);
  out[0] = long ? REPORT_LONG : REPORT_SHORT;
  out[1] = devIndex;
  out[2] = featureIndex;
  out[3] = (fn << 4) | SW_ID;
  for (let i = 0; i < params.length; i++) out[4 + i] = params[i] & 0xff;
  return out;
}

/** Decode a notification or reply. Accepts either report length; returns null for reports that are not HID++ 2.0. */
export function parseFrame(bytes: ArrayLike<number>): HidppFrame | null {
  if (bytes.length < FRAME_SHORT) return null;
  const reportId = bytes[0];
  if (reportId !== REPORT_SHORT && reportId !== REPORT_LONG) return null;
  const len = reportId === REPORT_SHORT ? FRAME_SHORT : FRAME_LONG;
  if (bytes.length < len) return null;
  return { reportId, devIndex: bytes[1], featureIndex: bytes[2], fnSw: bytes[3], params: Uint8Array.from({ length: len - 4 }, (_, i) => bytes[4 + i]) };
}

/**
 * HID++ 1.0 register read, used only to enumerate devices paired to Bolt/Unifying receivers (Solaar
 * hidpp10.read_register: request id 0x8100 | register, receiver soft index 0xff). The receiver answers a
 * normal register reply, or a HID++ 1.0 error with third byte 0x8f. This reads receiver pairing information;
 * it never writes a register, never pairs/unpairs and has no firmware or reset path.
 */
export function registerRead(register: number, params: ArrayLike<number> = []): Uint8Array {
  assertByte('register', register, 0x2ff);
  if (params.length > PAYLOAD_SHORT) throw new Error(`HID++ register read carries at most ${PAYLOAD_SHORT} parameter bytes`);
  const id = 0x8100 | register;
  const out = new Uint8Array(FRAME_SHORT);
  out[0] = REPORT_SHORT;
  out[1] = RECEIVER_INDEX;
  out[2] = id >> 8;
  out[3] = id & 0xff;
  for (let i = 0; i < params.length; i++) out[4 + i] = params[i] & 0xff;
  return out;
}

/* Feature ids, Solaar hidpp20_constants.py (RESET included for the refusal check only). */
export const FEATURES = {
  ROOT: 0x0000,
  FEATURE_SET: 0x0001,
  DEVICE_FW_VERSION: 0x0003,
  DEVICE_NAME: 0x0005,
  DEVICE_FRIENDLY_NAME: 0x0007,
  RESET: 0x0020,
  BATTERY_STATUS: 0x1000,
  BATTERY_VOLTAGE: 0x1001,
  UNIFIED_BATTERY: 0x1004,
  ADJUSTABLE_DPI: 0x2201,
  EXTENDED_ADJUSTABLE_DPI: 0x2202,
  BRIGHTNESS_CONTROL: 0x8040,
  REPORT_RATE: 0x8060,
  EXTENDED_REPORT_RATE: 0x8061,
  COLOR_LED_EFFECTS: 0x8070,
  RGB_EFFECTS: 0x8071,
  PER_KEY_LIGHTING_V2: 0x8081
} as const;
export type FeatureId = (typeof FEATURES)[keyof typeof FEATURES];
/** Feature id -> short name used in logs and errors. */
export const FEATURE_NAMES: Record<number, string> = Object.fromEntries(Object.entries(FEATURES).map(([k, v]) => [v, k]));

export const FORBIDDEN_FEATURES: readonly number[] = [FEATURES.RESET];
/** True for RESET (0x0020) and the 0x00c0-0x00ff range. Never used to send. */
export function isForbiddenFeature(id: number): boolean {
  return id === FEATURES.RESET || (id >= 0x00c0 && id <= 0x00ff);
}
/** Features this module has a builder for. Anything else is never looked up. */
export function isSupportedFeature(id: number): boolean { return Object.values(FEATURES).includes(id as FeatureId); }

/* ------------------------------------------------------------------------------------- */
/* Feature discovery (root 0x0000)                                                        */
/* ------------------------------------------------------------------------------------- */
/** Root fn 0 getFeature: params = the 16-bit feature id (big-endian). */
export function getFeature(featureId: number): Uint8Array {
  assertByte('feature id', featureId, 0xffff);
  return frame(RECEIVER_INDEX, FEATURES.ROOT, 0, [featureId >> 8, featureId & 0xff]);
}
/** Reply of getFeature: params[0] = feature index (0 = absent), params[1] = feature type, params[2] = version. */
export function featureIndexFromReply(f: HidppFrame): number { return f.params[0]; }
/** Hidden / obsolete feature bits in params[1] of a getFeature reply (Solaar FeatureFlag). */
export function isHiddenFeature(f: HidppFrame): boolean { return (f.params[1] & 0x20) !== 0; }

/** Feature set (0x0001) fn 0 getCount -> params[0]; fn 1 getFeatureId(index) -> 16-bit id (big-endian). */
export function featureCountFromReply(f: HidppFrame): number { return f.params[0]; }
export function featureSetGetId(index: number): Uint8Array { assertByte('feature set index', index); return frame(RECEIVER_INDEX, 0x01, 1, [index]); }

/** HID++ error codes (libratbag hidpp20.h, Solaar exceptions.py). */
export const HIDPP_ERRORS: Record<number, string> = {
  0x00: 'no error', 0x01: 'unknown', 0x02: 'invalid argument', 0x03: 'out of range', 0x04: 'hardware error',
  0x05: 'device busy', 0x06: 'invalid feature index', 0x07: 'invalid function', 0x08: 'invalid function arguments',
  0x09: 'device unreachable', 0x0a: 'unknown', 0x0b: 'feature not supported'
};
export const ERROR_BUSY = 0x05;
/**
 * An error reply is [report id, dev, feature index 0xFF, requested feature index, requested fnSw, error].
 * Solaar base.py (`reply_data[:1] == b"\xff"` and the request id echoed after it) and libratbag
 * hidpp20_request_command_allow_error (`sub_id == 0xff`, address = feature index, parameters[0] = fnSw)
 * agree. Returns null for a normal reply.
 */
export function errorFromReply(f: HidppFrame): number | null {
  return f.featureIndex === 0xff && f.params.length > 1 ? f.params[1] : null;
}
/* ------------------------------------------------------------------------------------- */
/* Battery: 0x1000 BATTERY_STATUS, 0x1001 BATTERY_VOLTAGE, 0x1004 UNIFIED_BATTERY          */
/* ------------------------------------------------------------------------------------- */
export interface BatteryReading { percent: number; charging: boolean | null; state: string }

/** Solaar BatteryStatus / ChargeLevel ordering for the status byte of 0x1000 and 0x1004. */
export const BATTERY_STATES = ['discharging', 'recharging', 'charge complete', 'slow recharge', 'invalid battery', 'thermal error', 'charging fault', 'charging (fault)'] as const;

/** 0x1000 fn 0: reply [discharge level %, next level %, battery status]. Level 0 means "not measured". */
export function batteryStatusReading(f: HidppFrame): BatteryReading {
  const level = f.params[0];
  const code = f.params.length > 2 ? f.params[2] : 0xff;
  let charging: boolean | null = null;
  if (code === 0 || code === 2) charging = false;
  else if (code === 1 || code === 3) charging = true;
  return { percent: level > 100 ? -1 : level, charging, state: BATTERY_STATES[code] ?? `status ${code}` };
}

/** 0x1001 fn 0: reply [voltage mV (big-endian), flags]. Bit 7 = recharging, bit 3 = fast, bit 4 = slow, bit 5 = critical. */
export function batteryVoltageReading(f: HidppFrame): { voltageMv: number; charging: boolean | null; flags: number } {
  const hi = f.params[0];
  const lo = f.params[1];
  const flags = f.params[2];
  const charging = (flags & 0x80) !== 0;
  return { voltageMv: (hi << 8) + lo, charging, flags };
}

/**
 * Voltage -> percent, after Solaar's estimate_battery_level_percentage (single Li-poly cell, table with linear
 * interpolation between the measured points). Returns null outside 3.0-4.3 V, where the table says nothing.
 */
const VOLTAGE_PERCENT: ReadonlyArray<readonly [number, number]> = [
  [4186, 100], [4067, 90], [3989, 80], [3922, 70], [3859, 60], [3811, 50], [3778, 40],
  [3751, 30], [3717, 20], [3671, 10], [3646, 5], [3579, 2], [3500, 0]
];
export function estimatePercentFromVoltage(mV: number): number | null {
  if (!Number.isFinite(mV) || mV < 3000 || mV > 4300) return null;
  if (mV >= VOLTAGE_PERCENT[0][0]) return 100;
  for (let i = 1; i < VOLTAGE_PERCENT.length; i++) {
    const [hiMv, hiPct] = VOLTAGE_PERCENT[i - 1];
    const [loMv, loPct] = VOLTAGE_PERCENT[i];
    if (mV >= loMv) return Math.round(loPct + ((mV - loMv) / (hiMv - loMv)) * (hiPct - loPct));
  }
  return 0;
}

/**
 * 0x1004 fn 1 getStatus: reply [battery level %, level band, charging status, ...]. The level band is 0 empty,
 * 1 critical, 2 low, 4 good, 8 full; an empty raw level falls back to the band. The third byte is the same
 * BatteryStatus enum as 0x1000 (0 discharging ... 7 charging fault), so it also tells the charging state.
 * fn 3 getStatusTime carries the charging bit and the minutes until full/empty.
 */
export const UNIFIED_BATTERY_LEVELS: Record<number, number> = { 0: 0, 1: 5, 2: 20, 4: 55, 8: 100 };
export function unifiedBatteryStatus(f: HidppFrame): BatteryReading {
  const raw = f.params[0];
  const band = f.params[1];
  const code = f.params.length > 2 ? f.params[2] : 0xff;
  const approx = UNIFIED_BATTERY_LEVELS[band];
  const percent = raw > 0 && raw <= 100 ? raw : approx ?? -1;
  let charging: boolean | null = null;
  if (code === 0) charging = false;
  else if (code === 2) charging = false;
  else if (code === 1 || code === 3) charging = true;
  return { percent, charging, state: BATTERY_STATES[code] ?? 'unknown' };
}
/** fn 3 getStatusTime: flags bit 0 = charging; the following bytes are minutes until full or empty (0xffff = n/a). */
export function unifiedBatteryTime(f: HidppFrame): { charging: boolean | null; minutesUntilFull: number | null; minutesUntilEmpty: number | null } {
  const charging = (f.params[0] & 0x01) !== 0;
  const raw = (f.params[1] << 8) | f.params[2];
  if (raw === 0xffff) return { charging, minutesUntilFull: null, minutesUntilEmpty: null };
  return charging ? { charging, minutesUntilFull: raw, minutesUntilEmpty: null } : { charging, minutesUntilFull: null, minutesUntilEmpty: raw };
}

/* ------------------------------------------------------------------------------------- */
/* DPI: 0x2201 ADJUSTABLE_DPI and 0x2202 EXTENDED_ADJUSTABLE_DPI                          */
/* ------------------------------------------------------------------------------------- */
export interface DpiInfo { min: number; max: number; step: number }
/**
 * DPI list encoding (Solaar produce_dpi_list, same in both features): big-endian 16-bit values until 0x0000.
 * A value whose top three bits are 111 starts a run: step = value & 0x1FFF, followed by a 16-bit end value.
 */
export function parseDpiList(params: ArrayLike<number>, offset: number): { first: number; last: number; step: number } | null {
  const bytes = Array.from(params).slice(offset);
  let first = 0;
  let last = 0;
  let step = 1;
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const v = (bytes[i] << 8) | bytes[i + 1];
    if (v === 0) break;
    if (v >> 13 === 0b111) {
      const s = v & 0x1fff;
      const end = i + 3 < bytes.length ? (bytes[i + 2] << 8) | bytes[i + 3] : 0;
      if (!s || end <= last) break;
      step = s;
      if (!first) first = last + s;
      last = end;
      i += 2;
    } else {
      if (!first) { first = v; step = 1; }
      last = v;
    }
  }
  return first > 0 && last >= first ? { first, last, step } : null;
}
/**
 * 0x2201 fn 1 getSensorDpiList(sensor): reply = 1 sensor byte, then the DPI list (Solaar: ignore 1 byte).
 * 0x2202 fn 2 getSensorDpiList(sensor, direction): reply = direction, DPI count, then the list (ignore 3 bytes).
 */
export function dpiRangeFromList(f: HidppFrame, extended: boolean): DpiInfo | null {
  const r = parseDpiList(f.params, extended ? 3 : 1);
  return r ? { min: r.first, max: r.last, step: r.step } : null;
}
/**
 * 0x2201 fn 2 getSensorDpi: reply [sensor, X (big-endian), default X, ...]. libratbag
 * hidpp20_adjustable_dpi_get_dpi reads the sensor echo at [0] and the two values after it. A zero X means
 * "use the default", so the default value is returned instead.
 */
export function classicDpiFromReply(f: HidppFrame): number {
  const x = (f.params[1] << 8) | f.params[2];
  const dflt = (f.params[3] << 8) | f.params[4];
  return x || dflt;
}
/** 0x2202 fn 5: current X/Y DPI and lift-off distance. LOD 0 = low, 1 = medium, 2 = high (Solaar). */
export interface ExtendedDpiState { x: number; y: number; lod: number }
/**
 * 0x2202 fn 5 getSensorDpi: reply [sensor, X hi,lo, default X hi,lo, Y hi,lo, default Y hi,lo, LOD]
 * (Solaar ExtendedAdjustableDpi validate_read: [1:3] or [3:5] for X, [5:7] or [7:9] for Y, [9] for LOD).
 * A zero current value means "use the device default", so the default value is returned instead.
 */
export function extendedDpiState(f: HidppFrame): ExtendedDpiState {
  const x = (f.params[1] << 8) | f.params[2];
  const dfltX = (f.params[3] << 8) | f.params[4];
  const y = (f.params[5] << 8) | f.params[6];
  const dfltY = (f.params[7] << 8) | f.params[8];
  const lod = f.params[9] ?? 0;
  return { x: x || dfltX, y: y || dfltY, lod: Math.min(2, Math.max(0, lod)) };
}
/** X axis only, kept for callers that expose a single DPI value. */
export function extendedDpiFromReply(f: HidppFrame): number { return extendedDpiState(f).x; }
/**
 * 0x2202 fn 1 getSensorDpiListCapabilities(sensor): params[2] bit 0 = the device reports a Y axis, bit 1 = it
 * reports a lift-off distance (Solaar ExtendedAdjustableDpi validator_class.build).
 */
export function extendedDpiCaps(f: HidppFrame): { y: boolean; lod: boolean } {
  return { y: (f.params[2] & 0x01) !== 0, lod: (f.params[2] & 0x02) !== 0 };
}

/** Clamp a requested DPI to [min, max], the step, and the 16-bit protocol field. Never throws. */
export function clampDpi(dpi: number, min: number, max: number, step = 1): number {
  const upper = max > 0 ? Math.min(max, 65535) : 25600;
  const lower = Math.min(min > 0 ? min : 100, upper);
  if (!Number.isFinite(dpi)) return lower;
  const s = step >= 1 ? Math.floor(step) : 1;
  let v = Math.round(dpi / s) * s;
  if (v < lower) v = lower;
  if (v > upper) v = upper;
  return v;
}

/**
 * 0x2202 fn 6 setSensorDpi: [sensor, X hi,lo, Y hi,lo, LOD] in a long report (Solaar
 * ExtendedAdjustableDpi.prepare_write writes X, then Y when the device reports it, else 0, then LOD
 * when the device reports it, else 0). Each axis is clamped to the 16-bit protocol field and LOD to 0-2.
 */
export function setExtendedDpi(x: number, y = x, lod = 0): Uint8Array {
  const vx = clampDpi(x, 1, 0xffff);
  const vy = clampDpi(y, 1, 0xffff);
  const l = Math.min(2, Math.max(0, Math.round(Number.isFinite(lod) ? lod : 0)));
  return frame(1, 0, 6, [0, vx >> 8, vx & 0xff, vy >> 8, vy & 0xff, l]);
}

/**
 * 0x2201 fn 3 setSensorDpi: [sensor 0, X 16-bit] in a short report (libratbag writes one 16-bit value; Solaar
 * AdjustableDpi prepare_write is "\x00" + X). 0x2202 fn 6 goes through setExtendedDpi above; `yDpi` defaults
 * to `dpi`, and `lod` is ignored on 0x2201.
 */
export function setDpi(classic: boolean, dpi: number, lod = 0, yDpi = dpi): Uint8Array {
  if (classic) {
    const v = clampDpi(dpi, 1, 0xffff);
    return frame(1, 0, 3, [0, v >> 8, v & 0xff]);
  }
  return setExtendedDpi(dpi, yDpi, lod);
}

/* ------------------------------------------------------------------------------------- */
/* Report rate: 0x8060 REPORT_RATE and 0x8061 EXTENDED_REPORT_RATE                        */
/* ------------------------------------------------------------------------------------- */
/** 0x8060 supported periods in ms, by bit: bit 0 = 1 ms ... bit 7 = 8 ms (Solaar / libratbag). */
/**
 * Frequency of each 0x8060 period bit (bit 0 = 1 ms ... bit 7 = 8 ms). Periods that are not a whole number of
 * hertz (bits 2, 5, 6: 1/3, 1/6, 1/7 ms) are null: a polling rate is always a whole frequency.
 */
export const CLASSIC_RATE_HZ = [1000, 500, null, 250, 200, null, null, 125] as const;
export function classicReportRates(f: HidppFrame): number[] {
  const mask = f.params[0];
  const out: number[] = [];
  for (let bit = 0; bit < CLASSIC_RATE_HZ.length; bit++) {
    const hz = CLASSIC_RATE_HZ[bit];
    if (hz !== null && (mask & (1 << bit)) !== 0) out.push(hz);
  }
  return out;
}
/** 0x8060 fn 1 getReportRate -> period in ms (0 = not set / default). */
export function classicReportRateFromReply(f: HidppFrame): number { const ms = f.params[0]; return ms > 0 && ms <= 8 ? Math.round(1000 / ms) : 0; }
export function setClassicReportRate(ms: number): Uint8Array {
  const m = Math.min(8, Math.max(1, Math.round(ms)));
  return frame(1, 0, 2, [m]);
}

/** 0x8061 rates by bit (Solaar ExtendedReportRate): 0 = 8 ms, 1 = 4 ms, 2 = 2 ms, 3 = 1 ms, 4 = 500 us, 5 = 250 us, 6 = 125 us. */
export const EXTENDED_RATES_MS = [8, 4, 2, 1, 0.5, 0.25, 0.125] as const;
export function extendedReportRates(f: HidppFrame): number[] {
  const flags = (f.params[0] << 8) | f.params[1];
  return EXTENDED_RATES_MS.flatMap((ms, i) => (flags & (1 << i) ? [Math.round(1000 / ms)] : []));
}
/** 0x8061 fn 2 getReportRate -> the index into EXTENDED_RATES_MS. */
export function extendedReportRateFromReply(f: HidppFrame): number { const i = f.params[0]; return i < EXTENDED_RATES_MS.length ? Math.round(1000 / EXTENDED_RATES_MS[i]) : 0; }
export function setExtendedReportRate(hz: number): Uint8Array {
  const i = EXTENDED_RATES_MS.findIndex((ms) => Math.round(1000 / ms) === Math.round(hz));
  if (i < 0) throw new Error(`${hz} Hz is not an extended report rate (${EXTENDED_RATES_MS.map((ms) => Math.round(1000 / ms)).join(', ')})`);
  return frame(1, 0, 3, [i]);
}

/* ------------------------------------------------------------------------------------- */
/* Lighting: 0x8070 COLOR_LED_EFFECTS (Solaar LEDZoneSetting, libratbag set_zone_effect)  */
/* ------------------------------------------------------------------------------------- */
export const COLOR_EFFECTS = ['off', 'static', 'breathing', 'spectrum', 'wave'] as const;
export type ColorEffect = (typeof COLOR_EFFECTS)[number];
/** libratbag enum hidpp20_led_mode. */
export const LED_MODE: Record<ColorEffect, number> = { off: 0x00, static: 0x01, spectrum: 0x03, wave: 0x04, breathing: 0x0a };

/**
 * fn 0 getInfo -> [num zone, num zone effect, ...]. fn 1 getZoneInfo(zone, persistency 0xff, ...) ->
 * [zone, persistency, then zone info: location 16-bit, num effects]. fn 2 getZoneEffectList(zone) -> one entry
 * per effect slot: [mode, ..., period, waveform, intensity, ...] (libratbag internal_led is 11 bytes).
 * fn 3 setZoneEffect(zone, ...11 effect bytes..., persistency) in a long report; persistency 0 = RAM only,
 * 1 = RAM and flash. This module only ever writes RAM (persistency 0).
 * fn 0xE0 getBrightness: fast-zone RGB clusters only. fn 0x30 setBrightness.
 */
export function colorZoneCount(f: HidppFrame): number { return f.params[0]; }
export function colorEffectsCount(f: HidppFrame): number { return f.params[1]; }
/** fn 1 reply: the zone record starts after the persistency byte (Solaar LEDZoneInfo offset 1). */
export function zoneEffectCount(f: HidppFrame): number { return f.params[3]; }
/**
 * Encode one zone-effect record (libratbag struct hidpp20_internal_led, 11 bytes):
 * fixed: [mode, R, G, B, effect, 0 x6]; breathing: [mode, R, G, B, period hi, period lo, waveform, intensity, 0 x3];
 * cycle/wave: [mode, 0 x5, period hi, period lo, intensity, 0 x2]; off: [0, 0 x10].
 */
export function ledRecord(effect: ColorEffect, rgb: [number, number, number], periodMs = 2000, intensity = 100): Uint8Array {
  const out = new Uint8Array(11);
  out[0] = LED_MODE[effect];
  const p = Math.min(0xffff, Math.max(0, Math.round(periodMs)));
  const i = intensity >= 100 ? 0 : Math.min(100, Math.max(1, Math.round(intensity)));
  if (effect === 'static' || effect === 'breathing') { out[1] = rgb[0]; out[2] = rgb[1]; out[3] = rgb[2]; }
  if (effect === 'breathing') { out[4] = p >> 8; out[5] = p & 0xff; out[6] = 0x00; out[7] = i; }
  if (effect === 'spectrum' || effect === 'wave') { out[6] = p >> 8; out[7] = p & 0xff; out[8] = i; }
  return out;
}
/** fn 3 setZoneEffect: long report [zone, ...11 record bytes, persistency 0]. */
export function setZoneEffect(zone: number, record: Uint8Array): Uint8Array {
  assertByte('lighting zone', zone);
  if (record.length !== 11) throw new Error('HID++ zone-effect record must be 11 bytes');
  return frame(1, 0, 3, [zone, ...record, 0]);
}
/** fn 8 (0x80) setLEDControl: 1 = host controls the zones, 0 = release them to the firmware (Solaar LEDControl). */
export function setLedControl(host: boolean): Uint8Array {
  return frame(1, 0, 8, [host ? 0x01 : 0x00]);
}

/* ------------------------------------------------------------------------------------- */
/* Brightness: 0x8040 BRIGHTNESS_CONTROL (Solaar BrightnessControl)                       */
/* ------------------------------------------------------------------------------------- */
export interface BrightnessInfo { min: number; max: number }
/**
 * fn 0 getInfo -> [max 16-bit big-endian, steps and flags, caps, min 16-bit big-endian, ...]. caps bit 2 means
 * the device also has an on/off switch; the driver only uses the range. A zero or inverted range is rejected.
 */
export function brightnessInfoFromReply(f: HidppFrame): BrightnessInfo | null {
  const max = (f.params[0] << 8) | f.params[1];
  const min = (f.params[4] << 8) | f.params[5];
  if (max <= 0 || min > max) return null;
  return { min, max };
}
/** fn 1 (0x10) getBrightness -> brightness level 16-bit big-endian. */
export function brightnessLevelFromReply(f: HidppFrame): number { return (f.params[0] << 8) | f.params[1]; }
/** fn 2 (0x20) setBrightness(level 16-bit big-endian), clamped to [min, max]. */
export function setBrightnessLevel(level: number, min: number, max: number): Uint8Array {
  const lo = Math.max(0, Math.min(min, max));
  const hi = Math.max(lo, Math.min(0xffff, max));
  const v = Math.min(hi, Math.max(lo, Math.round(Number.isFinite(level) ? level : lo)));
  return frame(1, 0, 2, [v >> 8, v & 0xff]);
}

/* ------------------------------------------------------------------------------------- */
/* Lighting: 0x8071 RGB_EFFECTS (libratbag get_info / Solaar RGBControl, rgb_power)       */
/* ------------------------------------------------------------------------------------- */
/**
 * fn 0 getInfo(cluster, effect, 0x00) -> [cluster, effect, cluster count, nv caps 16-bit, ext caps 16-bit]
 * (libratbag hidpp20_rgb_effects_get_device_info).
 */
export function rgbClusterCount(f: HidppFrame): number { return f.params[2]; }
/** fn 5 getSWControl -> params[0] echo of the sub-function, params[1] mode (0 = device, 3 = host). */
export function rgbHostControl(f: HidppFrame): boolean { return f.params[1] === 0x03; }
/**
 * fn 5 setSWControl: [sub-function 1, mode, flags]. Mode 3 = host control, 0 = release to the device. The effect
 * flag (0x01) goes with mode 0; the NvConfig/power flags with mode 3 (Solaar rgb_power SW_ACTIVE / SW_RELEASE).
 */
export function setRgbSwControl(mode: 0 | 3): Uint8Array {
  return frame(1, 0, 5, [0x01, mode, mode === 3 ? 0x04 : 0x00]);
}
/**
 * fn 1 setEffect(cluster, ...11 effect bytes..., persistency) in a long report (Solaar RGBEffectSetting writes
 * prefix=cluster + LEDEffectSetting (ID + 10 parameter bytes) + suffix 0x01). The per-slot effect parameter
 * order is the device's; only the static colour (ID 0x01, R G B) is encoded here.
 */
export function setRgbStaticEffect(cluster: number, effectSlot: number, rgb: [number, number, number]): Uint8Array {
  assertByte('lighting cluster', cluster);
  assertByte('effect slot', effectSlot);
  return frame(1, 0, 1, [cluster, effectSlot, rgb[0] & 0xff, rgb[1] & 0xff, rgb[2] & 0xff, 0, 0, 0, 0, 0, 0, 0, 0x01]);
}

/* ------------------------------------------------------------------------------------- */
/* Per-key lighting: 0x8081 PER_KEY_LIGHTING_V2 (Solaar PerKeyLighting)                   */
/* ------------------------------------------------------------------------------------- */
// Solaar's PerKeyLighting setting (settings_templates.py) and rgb_power.py, cross-checked with OpenLogi's
// 0x8081 reference (static analysis of Options+ 2.8, itself checked against Solaar), show the protocol used here:
//   fn 0 (0x00) getInfo: params [0x00, page, 0x00] -> reply params[2..15] are a 112-bit presence bitmap
//     (14 bytes, low bit first). Pages 0, 1 and 2 cover zone ids 0-111, 112-223 and 224-255, so the three
//     replies concatenate at 14-byte boundaries and bit i of the result marks zone id i. Of the 255 zone ids,
//     0x00 and 0xff are the setter end-of-list sentinels, so only 1..254 are paintable.
//   fn 1 (0x10) setRgbZones: up to four (zone id, R, G, B) records in one 16-byte long report; a 0x00 or 0xff
//     zone id ends the list (unused slots are zero).
//   fn 5 (0x50) setRgbZonesRange: up to three [first zone, last zone, R, G, B] ranges in one long report.
//   fn 6 (0x60) setRgbZonesSingleValue: [R, G, B, up to 13 zone ids] for one colour over many zones.
//   fn 7 (0x70) frameEnd: a long report of [persistence 0 = RAM, current frame u16, frames till next change u16]
//     followed by zero padding; it commits/shows the staged frame. Functions 1-7 all travel as long reports.
// There is no per-key read-back (0x8081 has no GetIndividualRgbZones), so this module never claims to read
// the painted colours. Brightness and effects stay with the confirmed features above: 0x8040
// BRIGHTNESS_CONTROL, 0x8070/0x8071.
export type Rgb = [number, number, number];
export const PER_KEY_MAX_ZONE = 254;
/** One presence page is 112 bits = 14 bytes (OpenLogi fn 0 "zone presence bitmap", Solaar reads reply[2:]). */
export const PER_KEY_BITMAP_BYTES = 14;
export const PER_KEY_BITMAP_CHUNKS = 3;
/** fn 6 takes the three colour bytes plus the remaining 13 parameter bytes as zone ids. */
export const PER_KEY_SINGLE_VALUE_ZONES = 13;
/** fn 1 takes (zone id + RGB) records, four of which fill the 16-byte parameter block. */
export const PER_KEY_PACKED_ZONES = 4;

const clampByte = (v: number): number => Math.min(0xff, Math.max(0, Math.round(Number.isFinite(v) ? v : 0)));
function assertZone(zone: number): void {
  if (!Number.isInteger(zone) || zone < 1 || zone > PER_KEY_MAX_ZONE) throw new Error(`HID++ per-key zone out of range: ${zone}`);
}
/** Clamp a colour to 0-255 per channel. */
export function clampRgb(rgb: ArrayLike<number>): Rgb { return [clampByte(rgb[0] ?? 0), clampByte(rgb[1] ?? 0), clampByte(rgb[2] ?? 0)]; }
/** Scale a colour by a 0-100 brightness percentage (rounded, clamped). */
export function scaleRgb(rgb: Rgb, percent: number): Rgb {
  const k = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 100)) / 100;
  return [Math.round(rgb[0] * k), Math.round(rgb[1] * k), Math.round(rgb[2] * k)];
}

/**
 * fn 0 getInfo parameters: [0x00, page, 0x00]. OpenLogi sends the three-byte payload, Solaar sends the first
 * two bytes; both put the page in byte 1, so a page in byte 2 would silently read page 0 three times.
 */
export function perKeyBitmapParams(page: number): number[] {
  assertByte('per-key bitmap page', page, PER_KEY_BITMAP_CHUNKS - 1);
  return [0x00, page, 0x00];
}
/** Reply to fn 0: the two-byte response prefix is followed by the 14-byte page bitmap. */
export function perKeyBitmapChunk(f: HidppFrame): Uint8Array {
  if (f.params.length < 2 + PER_KEY_BITMAP_BYTES) throw new Error(`HID++ per-key bitmap reply is too short (${f.params.length} parameter bytes)`);
  return f.params.slice(2, 2 + PER_KEY_BITMAP_BYTES);
}
/** Zone ids marked in the concatenated 14-byte pages (bit i of the whole bitmap is zone id i). */
export function perKeyZoneIds(bitmap: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let zone = 1; zone <= PER_KEY_MAX_ZONE; zone++) {
    const byte = bitmap[zone >> 3];
    if (byte !== undefined && ((byte >> (zone & 7)) & 1) === 1) out.push(zone);
  }
  return out;
}

/** fn 1 packed records, at most four per report. */
export function perKeyPacked(entries: ReadonlyArray<{ zone: number; rgb: Rgb }>): Uint8Array {
  if (entries.length < 1 || entries.length > PER_KEY_PACKED_ZONES) throw new Error(`HID++ per-key packed write takes 1-${PER_KEY_PACKED_ZONES} zones (got ${entries.length})`);
  const params: number[] = [];
  for (const e of entries) { assertZone(e.zone); const c = clampRgb(e.rgb); params.push(e.zone, ...c); }
  return frame(1, 0, 1, params);
}
/** fn 5 range write: [first, last, R, G, B]. */
export function perKeyRange(first: number, last: number, rgb: Rgb): Uint8Array {
  assertZone(first); assertZone(last);
  if (first > last) throw new Error(`HID++ per-key range ${first}..${last} is inverted`);
  return frame(1, 0, 5, [first, last, ...clampRgb(rgb)]);
}
/** fn 6 one colour for many zones, at most 13 ids per report. */
export function perKeySingleValue(rgb: Rgb, zones: readonly number[]): Uint8Array {
  if (zones.length < 1 || zones.length > PER_KEY_SINGLE_VALUE_ZONES) throw new Error(`HID++ per-key single-value write takes 1-${PER_KEY_SINGLE_VALUE_ZONES} zones (got ${zones.length})`);
  for (const z of zones) assertZone(z);
  return frame(1, 0, 6, [...clampRgb(rgb), ...zones]);
}
/**
 * fn 7 frameEnd: a long report of 16 parameter bytes. Byte 0 is persistence 0 (RAM only), bytes 1-2 the current
 * frame number and 3-4 the frames until the next change; both counters are zero for a one-shot update, and the
 * remaining bytes are padding. Sending fewer than four bytes would make this a short (0x10) report, which the
 * feature does not take.
 */
const PER_KEY_FRAME_END_PARAMS: readonly number[] = Object.freeze(new Array<number>(PAYLOAD_LONG).fill(0));
export function perKeyFrameEnd(): Uint8Array { return frame(1, 0, 7, PER_KEY_FRAME_END_PARAMS); }

export interface PerKeyCommand { fn: number; params: number[] }

/**
 * Turn a complete zone -> colour map into the smallest confirmed command sequence: contiguous same-colour runs
 * become one fn 5 range write; other colours use fn 6 (up to 13 ids) when more than four zones share a colour,
 * else fn 1 (four records per report). Always ends with the fn 7 FrameEnd. The caller sends every command and
 * must treat the frame as uncommitted if any of them fails (Solaar suppresses FrameEnd on a partial failure).
 */
export function planPerKeyFrame(colors: ReadonlyMap<number, Rgb>): PerKeyCommand[] {
  const entries = [...colors.entries()]
    .map(([zone, rgb]) => ({ zone, rgb: clampRgb(rgb) }))
    .sort((a, b) => a.zone - b.zone);
  for (const e of entries) assertZone(e.zone);
  const same = (a: Rgb, b: Rgb): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  const commands: PerKeyCommand[] = [];
  const used = new Set<number>();
  // Contiguous runs of one colour are cheaper as a range update.
  for (let i = 0; i < entries.length;) {
    let j = i;
    while (j + 1 < entries.length && entries[j + 1].zone === entries[j].zone + 1 && same(entries[j + 1].rgb, entries[i].rgb)) j++;
    if (j > i) {
      commands.push({ fn: 5, params: [entries[i].zone, entries[j].zone, ...entries[i].rgb] });
      for (let k = i; k <= j; k++) used.add(k);
      i = j + 1;
    } else i++;
  }
  // Everything else, grouped by colour.
  const groups = new Map<string, Array<{ zone: number; rgb: Rgb }>>();
  entries.forEach((e, i) => {
    if (used.has(i)) return;
    const key = e.rgb.join(',');
    const list = groups.get(key) ?? [];
    list.push(e);
    groups.set(key, list);
  });
  for (const list of groups.values()) {
    const rgb = list[0].rgb;
    let rem = list;
    if (rem.length > PER_KEY_PACKED_ZONES) {
      while (rem.length) {
        const batch = rem.slice(0, PER_KEY_SINGLE_VALUE_ZONES);
        commands.push({ fn: 6, params: [...rgb, ...batch.map((e) => e.zone)] });
        rem = rem.slice(PER_KEY_SINGLE_VALUE_ZONES);
      }
    } else {
      for (let i = 0; i < rem.length; i += PER_KEY_PACKED_ZONES) {
        commands.push({ fn: 1, params: rem.slice(i, i + PER_KEY_PACKED_ZONES).flatMap((e) => [e.zone, ...e.rgb]) });
      }
    }
  }
  commands.push({ fn: 7, params: [...PER_KEY_FRAME_END_PARAMS] });
  return commands;
}

/**
 * Periphy key id -> Logitech per-key zone id. Zone ids are the keyboard usage code minus 3 over 0x04-0x65
 * (A = 1 ... Z = 26, 1 = 27 ... 0 = 36, F1-F12 = 55-66, Pause = 69, the numpad 80-96), the usage minus 0x78
 * for the modifiers (left Ctrl 104 ... right Windows 111), and Solaar special_keys.KEYCODES for the rest
 * (media 153/155-158, G-keys 180-184, logo 210). Solaar's table labels 69 "PASTE"; the usage rule and the
 * G915 X LS bitmap (zones 1-111 plus the specials) make it the top-row Pause key. Unknown ids are not
 * paintable and are skipped by the driver. Already used by devices/logitech/g815/driver.js.
 */
export const LOGITECH_KEY_ZONES: Readonly<Record<string, number>> = Object.freeze({
  a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8, i: 9, j: 10, k: 11, l: 12, m: 13,
  n: 14, o: 15, p: 16, q: 17, r: 18, s: 19, t: 20, u: 21, v: 22, w: 23, x: 24, y: 25, z: 26,
  '1': 27, '2': 28, '3': 29, '4': 30, '5': 31, '6': 32, '7': 33, '8': 34, '9': 35, '0': 36,
  enter: 37, esc: 38, backspace: 39, tab: 40, space: 41, minus: 42, equal: 43, lbracket: 44, rbracket: 45, backslash: 46,
  semicolon: 48, quote: 49, grave: 50, comma: 51, period: 52, slash: 53, caps: 54,
  f1: 55, f2: 56, f3: 57, f4: 58, f5: 59, f6: 60, f7: 61, f8: 62, f9: 63, f10: 64, f11: 65, f12: 66,
  prtsc: 67, scrlk: 68, pause: 69, ins: 70, home: 71, pgup: 72, del: 73, end: 74, pgdn: 75,
  right: 76, left: 77, down: 78, up: 79,
  numlock: 80, numslash: 81, numstar: 82, numminus: 83, numplus: 84, numenter: 85,
  num1: 86, num2: 87, num3: 88, num4: 89, num5: 90, num6: 91, num7: 92, num8: 93, num9: 94, num0: 95, numdot: 96,
  menu: 98, lctrl: 104, lshift: 105, lalt: 106, lwin: 107, rctrl: 108, rshift: 109, ralt: 110, rwin: 111,
  g1: 180, g2: 181, g3: 182, g4: 183, g5: 184, mediamute: 156, medianext: 157, mediaprev: 158, logo: 210
});
export function perKeyZoneForKey(key: string): number | null { return LOGITECH_KEY_ZONES[key] ?? null; }

/* ------------------------------------------------------------------------------------- */
/* Device info: firmware 0x0003 (read only), names 0x0005 and 0x0007 (read only)           */
/* ------------------------------------------------------------------------------------- */
/** 0x0003 fn 0 getEntityCount -> params[0]. */
export function firmwareEntityCount(f: HidppFrame): number { return f.params[0]; }
/**
 * 0x0003 fn 1 getEntityInfo(index) -> [level, name 3 bytes, major, minor, build 16-bit, reserved, extras...]
 * (Solaar Hidpp20.get_firmware: level = byte & 0x0F; "!3sBBH" over bytes 1..7; extras from byte 9).
 * Level 0 = main firmware, 1 = another firmware layer, 2 = hardware. Read only: no function here writes.
 */
export interface FirmwareEntity { level: number; name: string; version: string; kind: 'firmware' | 'other' | 'hardware' }
export function firmwareEntityFromReply(f: HidppFrame): FirmwareEntity {
  const level = f.params[0] & 0x0f;
  const name = String.fromCharCode(...f.params.slice(1, 4)).replace(/[\u0000-\u001f]/g, '').trim();
  const major = f.params[4];
  const minor = f.params[5];
  const build = (f.params[6] << 8) | f.params[7];
  const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, '0');
  let version = `${hex2(major)}.${hex2(minor)}`;
  if (build) version += `.B${build.toString(16).toUpperCase().padStart(4, '0')}`;
  const kind = level === 0 || level === 1 ? 'firmware' : level === 2 ? 'hardware' : 'other';
  return { level, name, version, kind };
}
/** 0x0005 fn 0 getCount -> params[0] name bytes. */
export function deviceNameCount(f: HidppFrame): number { return Math.min(0xff, f.params[0]); }
/** 0x0005 fn 1 getDeviceName(offset) -> UTF-8 bytes starting at params[0]. */
export function deviceNameChunk(f: HidppFrame): Uint8Array { return f.params.slice(0, 3); }
/** 0x0007 fn 0 getCount -> params[0] name bytes. */
export function friendlyNameCount(f: HidppFrame): number { return Math.min(0xff, f.params[0]); }
/** 0x0007 fn 1 getFriendlyName(offset) -> params[0] echoes the offset, the UTF-8 bytes start at params[1]. */
export function friendlyNameChunk(f: HidppFrame): Uint8Array { return f.params.slice(1); }
/** Decode a complete name (all chunks) and drop NUL padding and control bytes. */
export function decodeNameBytes(bytes: ArrayLike<number>): string {
  const arr = Array.from(bytes);
  const end = arr.indexOf(0);
  const slice = end >= 0 ? arr.slice(0, end) : arr;
  return Buffer.from(slice).toString('utf8').replace(/[\u0000-\u001f]/g, '').trim();
}
/** Convenience: decode one 0x0005 reply chunk (kept for callers that only read a short name). */
export function deviceNameFromReply(f: HidppFrame): string { return decodeNameBytes(deviceNameChunk(f)); }

/* ------------------------------------------------------------------------------------- */
/* DPI stage values                                                                       */
/* ------------------------------------------------------------------------------------- */
/** HID++ stores exactly one DPI, so a multi-stage value is collapsed to the active stage. */
export function activeDpi(v: DpiStagesValue): number {
  const s = v.stages[Math.min(Math.max(0, v.active), v.stages.length - 1)];
  return s?.dpi ?? 0;
}
