// HID++ 1.0 register framing and command builders for legacy Logitech mice and keyboards (vendor 0x046d).
//
// Facts come from Solaar (GPL-2.0-or-later, code reuse allowed) — lib/logitech_receiver/hidpp10.py,
// hidpp10_constants.py, base.py and settings_templates.py — and libratbag (MIT) — src/driver-hidpp10.c,
// src/hidpp10.c, data/devices/*.device. See devices/logitech/<pack>/README.md for the per-register evidence table.
//
// This file is pure: no I/O, no timers. The driver (drivers/logitech-hidpp10-driver.ts) owns the transport.
//
// Framing (Solaar base.py `write`, hidpp10.py `read_register` / `write_register`):
//   request, short report 0x10, 7 bytes: [0x10, device, request hi, request lo, p0, p1, p2]
//     read  request id = 0x8100 | register  (a long register 0x2xx keeps its high byte: 0x83xx)
//     write request id = 0x8000 | register
//   reply: the same request id is echoed in bytes 2-3, then up to three register bytes.
//   error: [0x10, device, 0x8f, request hi, request lo, error code] (Solaar base.py).
//
// SAFETY: only the registers below are encoded, and only MOUSE_DPI (0x63) is ever writable. That register holds
// a sensitivity code (0x81..0x8E -> 100..1400 DPI); writing it cannot brick a device. Notification flags,
// receiver pairing / connection registers, onboard-profile memory, firmware update and reset are not exposed:
// this module has no builder for them at all.
import { clampDpi, FRAME_SHORT, REPORT_SHORT, type HidppFrame } from './hidpp';

/** Request ids used by HID++ 1.0 register access (Solaar hidpp10.read_register / write_register). */
export const REQUEST_READ = 0x8100;
export const REQUEST_WRITE = 0x8000;
/** Registers may be short (0x00-0xff) or long (0x100-0x2ff); the value is masked into the request id. */
export const MAX_REGISTER = 0x2ff;
export const REGISTER_PAYLOAD = 3;

/** HID++ 1.0 error reply marker in byte 2, and the error code table (Solaar hidpp10_constants.ErrorCode). */
export const ERROR_MARKER = 0x8f;
export const HIDPP10_ERRORS: Record<number, string> = {
  0x01: 'invalid sub-command',
  0x02: 'invalid address',
  0x03: 'invalid value',
  0x04: 'connection request failed',
  0x05: 'too many devices',
  0x06: 'already exists',
  0x07: 'busy',
  0x08: 'unknown device',
  0x09: 'resource error',
  0x0a: 'request unavailable',
  0x0b: 'unsupported parameter value',
  0x0c: 'wrong PIN code'
};

/** Registers with a documented meaning used here (Solaar hidpp10_constants.Registers). */
export const REGISTERS = {
  BATTERY_STATUS: 0x07,
  BATTERY_CHARGE: 0x0d,
  MOUSE_DPI: 0x63,
  FIRMWARE: 0xf1
} as const;

/**
 * The only register this driver may write. Solaar's RegisterDpi writes one byte in 0x81..0x8E to register 0x63
 * (settings_templates.py). Everything else this module knows is read-only.
 */
export const WRITABLE_REGISTERS: readonly number[] = [REGISTERS.MOUSE_DPI];

function assertByte(name: string, v: number, max = 0xff): void {
  if (!Number.isInteger(v) || v < 0 || v > max) throw new Error(`HID++ ${name} out of range: ${v}`);
}

function requestFrame(devIndex: number, requestId: number): Uint8Array {
  const out = new Uint8Array(FRAME_SHORT);
  out[0] = REPORT_SHORT;
  out[1] = devIndex;
  out[2] = (requestId >> 8) & 0xff;
  out[3] = requestId & 0xff;
  return out;
}

/** Read one register: [0x10, device, 0x81|reg hi, reg lo, params...]. Never a write. */
export function registerRead(devIndex: number, register: number, params: ArrayLike<number> = []): Uint8Array {
  assertByte('device index', devIndex);
  assertByte('register', register, MAX_REGISTER);
  if (params.length > REGISTER_PAYLOAD) throw new Error(`HID++ register read carries at most ${REGISTER_PAYLOAD} parameter bytes`);
  const out = requestFrame(devIndex, REQUEST_READ | register);
  for (let i = 0; i < params.length; i++) out[4 + i] = params[i] & 0xff;
  return out;
}

/**
 * Write one register: [0x10, device, 0x80|reg hi, reg lo, params...]. Refuses every register except the ones in
 * WRITABLE_REGISTERS, so a bad caller cannot reach notification, pairing, profile, firmware or reset registers.
 */
export function registerWrite(devIndex: number, register: number, params: ArrayLike<number>): Uint8Array {
  assertByte('device index', devIndex);
  assertByte('register', register, MAX_REGISTER);
  if (!WRITABLE_REGISTERS.includes(register)) throw new Error(`HID++ 1.0 register 0x${register.toString(16)} is read-only or undocumented: refusing to write it`);
  if (!params.length) throw new Error('HID++ register write needs at least one value byte');
  if (params.length > REGISTER_PAYLOAD) throw new Error(`HID++ register write carries at most ${REGISTER_PAYLOAD} value bytes`);
  const out = requestFrame(devIndex, REQUEST_WRITE | register);
  for (let i = 0; i < params.length; i++) out[4 + i] = params[i] & 0xff;
  return out;
}

/** Error code of a HID++ 1.0 error reply (byte 2 == 0x8f), or null for a normal reply. */
export function registerErrorFromReply(f: HidppFrame): number | null {
  return f.featureIndex === ERROR_MARKER ? (f.params[1] ?? null) : null;
}

/* ------------------------------------------------------------------------------------- */
/* Battery: register 0x07 BATTERY_STATUS and register 0x0D BATTERY_CHARGE                 */
/* ------------------------------------------------------------------------------------- */
export interface BatteryReading10 { percent: number | null; charging: boolean | null; state: string }

/**
 * Solaar hidpp10.parse_battery_status, register 0x07: reply [level, charging, 0].
 * Level 7 full (90 %), 5 good (50 %), 3 low (20 %), 1 critical (5 %), anything else empty (0 %).
 * Charging byte 0x00 = discharging, bits 0x21 = recharging, bits 0x22 = charge complete.
 * A charging notification without a level reports no percentage.
 */
export function batteryStatusReading10(params: ArrayLike<number>): BatteryReading10 {
  const level = params[0] ?? 0;
  const chargingByte = params[1] ?? 0;
  let percent: number | null =
    level === 7 ? 90 : level === 5 ? 50 : level === 3 ? 20 : level === 1 ? 5 : 0;
  if ((chargingByte & 0x03) !== 0 && level === 0) percent = null;
  let charging: boolean | null;
  let state: string;
  if (chargingByte === 0x00) { charging = false; state = 'discharging'; }
  else if ((chargingByte & 0x21) === 0x21) { charging = true; state = 'recharging'; }
  else if ((chargingByte & 0x22) === 0x22) { charging = false; state = 'charge complete'; }
  else { charging = null; state = `status 0x${chargingByte.toString(16).padStart(2, '0')}`; }
  return { percent, charging, state };
}

/**
 * Solaar hidpp10.parse_battery_status, register 0x0D: reply [charge %, next %, status].
 * The status is the high nibble: 0x30 discharging, 0x50 recharging, 0x90 full. A charge above 100 is ignored.
 */
export function batteryChargeReading10(params: ArrayLike<number>): BatteryReading10 {
  const raw = params[0] ?? 0;
  const code = (params[2] ?? 0) & 0xf0;
  const percent = raw <= 100 ? raw : null;
  let charging: boolean | null;
  let state: string;
  if (code === 0x30) { charging = false; state = 'discharging'; }
  else if (code === 0x50) { charging = true; state = 'recharging'; }
  else if (code === 0x90) { charging = false; state = 'charge complete'; }
  else { charging = null; state = `status 0x${code.toString(16).padStart(2, '0')}`; }
  return { percent, charging, state };
}

/* ------------------------------------------------------------------------------------- */
/* DPI: register 0x63 MOUSE_DPI                                                          */
/* ------------------------------------------------------------------------------------- */
/**
 * Solaar RegisterDpi: the write is one byte, a choice in 0x81..0x8E that means (value - 0x80) * 100 DPI.
 * That is the whole range the register documents; it is not the sensor maximum of a gaming mouse.
 */
export const DPI_MIN = 100;
export const DPI_MAX = 1400;
export const DPI_STEP = 100;

/** Decode the register byte; null when it is outside the documented choice range. */
export function dpiFromRegisterValue(raw: number): number | null {
  if (!Number.isInteger(raw) || raw < 0x81 || raw > 0x8e) return null;
  return (raw - 0x80) * 100;
}

/** Clamp a requested DPI to 100..1400 in steps of 100 and encode it as the register byte. */
export function encodeDpiRegister(dpi: number): number {
  return 0x80 + clampDpi(dpi, DPI_MIN, DPI_MAX, DPI_STEP) / DPI_STEP;
}

/* ------------------------------------------------------------------------------------- */
/* Firmware: register 0xF1 (read only)                                                   */
/* ------------------------------------------------------------------------------------- */
/**
 * Solaar hidpp10.get_firmware: sub-register 0x01 gives [echo, major, minor]; sub-register 0x02 gives the build
 * bytes. Only these two read-only sub-registers are decoded. There is no firmware update, bootloader or reset
 * path anywhere in this module.
 */
export function firmwareVersionFromReply(params: ArrayLike<number>, build = false): string | null {
  const hi = params[1];
  const lo = params[2];
  if (hi === undefined || lo === undefined) return null;
  const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, '0');
  return build ? `B${hex2(hi)}${hex2(lo)}` : `${hex2(hi)}.${hex2(lo)}`;
}

