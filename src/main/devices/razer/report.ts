// Razer 90-byte HID feature report ("razer-90byte" family): framing and command builders. Pure, no I/O.
//
// Facts, re-expressed (no code copied):
//   * framing, checksum, status codes, Chroma class 0x0F layouts, effect and region ids: static analysis of
//     Razer Synapse 4.0.896 (background-manager JS) for interoperability, cross-checked with OpenRazer's
//     razercommon.h (GPL-2.0, facts only);
//   * DPI (0x04/0x05), DPI stage list (0x04/0x06, 0x04/0x86), polling rate (0x00/0x05, 0x00/0x85) and the
//     HyperPolling bitmap (0x00/0x40, 0x00/0xc0): OpenRazer razerchromacommon.c / razermouse_driver.c
//     (GPL-2.0-or-later, facts only);
//   * battery level (0x07/0x80) and charging (0x07/0x84): OpenRazer razerchromacommon.c (facts only).
//   * "standard matrix" effects and frames (class 0x03, ids 0x0A/0x0B/0x02/0x03/0x83), used by Blade/Book
//     laptops and older keyboards: OpenRazer razerchromacommon.c standard-matrix functions and
//     razerkbd_driver.c case tables (GPL-2.0-or-later, facts only); cross-checked against OpenRGB's
//     RazerDevices.cpp (matrix type, rows/columns, transaction id; facts only).
//     None of these are confirmed on hardware yet; the driver keeps them behind Experimental mode.
//   * lift-off distance (class 0x0B): razerqdhid's cmd_sensor-en.md and freenapse's Synapse 4 analysis
//     (MIT, facts only). OpenRazer documents no debounce or angle-snapping command, so neither is built here.
//     Class 0x0B is also not in OpenRazer; the lift-off write is marked inferred in the packs.
//
//   [0] status  [1] transaction id  [2..3] remaining packets  [4] protocol type  [5] data size
//   [6] command class  [7] command id (bit 7 = get)  [8..87] arguments  [88] XOR of bytes 2..87  [89] 0

export const REPORT_SIZE = 90;
export const ARGS_MAX = 80;

/** Argument 0 of most commands: store in the device's persistent memory (1) or only apply now (0). */
export const VARSTORE = 0x01;
export const NOSTORE = 0x00;

export const STATUS = { new: 0, busy: 1, ok: 2, failure: 3, timeout: 4, unsupported: 5 } as const;
export type StatusName = keyof typeof STATUS;

/** Region (LED id) byte used by the Chroma commands. */
export const REGION = {
  all: 0, scrollWheel: 1, dpi: 2, battery: 3, logo: 4, backlight: 5, underglow: 10, sideStripe: 11,
  rightSide: 16, leftSide: 17, alternateLogo: 18, power: 19, mouseMat: 22, mouse: 23, knob: 36
} as const;
export type RegionName = keyof typeof REGION;

export const EFFECT = { off: 0, static: 1, breathing: 2, spectrum: 3, wave: 4, reactive: 5, ripple: 6, starlight: 7, custom: 8 } as const;

export interface RazerCommand { cls: number; id: number; args: number[]; /** data size; defaults to args.length */ size?: number }

export function checksum(r: Uint8Array): number {
  let x = 0;
  for (let i = 2; i < 88; i++) x ^= r[i];
  return x;
}

export function buildReport(transactionId: number, c: RazerCommand): Uint8Array {
  if (c.args.length > ARGS_MAX) throw new Error(`razer: ${c.args.length} argument bytes (max ${ARGS_MAX})`);
  const r = new Uint8Array(REPORT_SIZE);
  r[1] = transactionId & 0xff;
  r[5] = (c.size ?? c.args.length) & 0xff;
  r[6] = c.cls & 0xff;
  r[7] = c.id & 0xff;
  c.args.forEach((b, i) => { r[8 + i] = b & 0xff; });
  r[88] = checksum(r);
  return r;
}

export interface RazerReply { status: StatusName | 'unknown'; transactionId: number; cls: number; id: number; size: number; args: Uint8Array; checksumOk: boolean }

/** Decode a 90-byte reply (strip a leading report-id byte before calling when the OS adds one). */
export function parseReply(r: Uint8Array): RazerReply {
  if (r.length < REPORT_SIZE) throw new Error(`razer: reply has ${r.length} bytes, expected ${REPORT_SIZE}`);
  const status = (Object.entries(STATUS).find(([, v]) => v === r[0])?.[0] ?? 'unknown') as RazerReply['status'];
  return { status, transactionId: r[1], cls: r[6], id: r[7], size: r[5], args: r.subarray(8, 88), checksumOk: checksum(r) === r[88] };
}

/** True when `reply` answers `req` (same class and id; Synapse also matches the transaction id). */
export function answers(req: Uint8Array, reply: RazerReply): boolean {
  return reply.cls === req[6] && reply.id === req[7] && reply.transactionId === req[1];
}

/* ---------- commands ---------- */

const clampByte = (n: number) => Math.min(255, Math.max(0, Math.round(Number.isFinite(n) ? n : 0)));
export type Rgb = [number, number, number];

export function hexToRgb(hex: string): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`razer: bad colour "${hex}"`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/** OpenRazer pads the shorter effect payloads to 6 data bytes; keep that size. */
function effect(region: number, effectId: number, rest: number[], store: number): RazerCommand {
  const args = [store, region, effectId, ...rest];
  return { cls: 0x0f, id: 0x02, args, size: Math.max(6, args.length) };
}

export type ChromaEffect =
  | { kind: 'off' }
  | { kind: 'static'; color: Rgb }
  | { kind: 'breathing'; colors: Rgb[] /* 0 = random, 1 or 2 colours */ }
  | { kind: 'spectrum' }
  | { kind: 'wave'; direction: 1 | 2; speed?: number }
  | { kind: 'reactive'; color: Rgb; speed: 1 | 2 | 3 | 4 };

/** Class 0x0F id 0x02 "set Chroma effect" for one region. */
export function setEffect(region: number, e: ChromaEffect, store = VARSTORE): RazerCommand {
  switch (e.kind) {
    case 'off': return effect(region, EFFECT.off, [], store);
    case 'static': return effect(region, EFFECT.static, [0, 0, 1, ...e.color.map(clampByte)], store);
    case 'breathing': {
      const cols = e.colors.slice(0, 2);
      const type = cols.length === 0 ? 3 : cols.length; // 1 single, 2 dual, 3 random
      return effect(region, EFFECT.breathing, [type, 0, cols.length, ...cols.flat().map(clampByte)], store);
    }
    case 'spectrum': return effect(region, EFFECT.spectrum, [], store);
    case 'wave': return effect(region, EFFECT.wave, [e.direction, clampByte(e.speed ?? 0x28)], store);
    case 'reactive': return effect(region, EFFECT.reactive, [0, e.speed, 1, ...e.color.map(clampByte)], store);
  }
}

/* ---------- standard matrix (class 0x03), used by Blade/Book laptops and older boards ---------- */

/**
 * LED ids used by the class 0x03 "standard" LED commands. Facts from OpenRazer razercommon.h.
 * The standard matrix effects address the whole backlight implicitly; brightness and the single-LED
 * effect/state commands need an explicit LED id.
 */
export const STANDARD_LED = { backlight: 0x05, logo: 0x04 } as const;

/**
 * Effect ids of the standard matrix family (class 0x03, id 0x0A). These are NOT the class 0x0F
 * extended-matrix ids: e.g. extended calls static 0x01 and spectrum 0x03, standard calls static 0x06
 * and spectrum 0x04. Facts from OpenRazer razercommon.h `razer_matrix_effect_id`.
 */
export const STANDARD_EFFECT = {
  off: 0x00, wave: 0x01, reactive: 0x02, breathing: 0x03, spectrum: 0x04, custom: 0x05, static: 0x06
} as const;

/** OpenRazer pads standard breathing payloads to 8 data bytes; keep that size. */
function standardEffectArgs(effectId: number, rest: number[], size: number): RazerCommand {
  const args = [effectId, ...rest];
  while (args.length < size) args.push(0);
  return { cls: 0x03, id: 0x0a, args, size };
}

/**
 * Class 0x03 id 0x0A "set standard matrix effect":
 *   off        [00]                                      size 1
 *   static     [06, r, g, b]                             size 4
 *   breathing  [03, type, r1, g1, b1, r2, g2, b2]        size 8 (type 1 single, 2 dual, 3 random)
 *   spectrum   [04]                                      size 1
 *   wave       [01, direction 1-2]                       size 2
 *   reactive   [02, speed 1-4, r, g, b]                  size 5
 * Facts from OpenRazer razerchromacommon.c standard-matrix builders (facts only).
 */
export function setStandardEffect(e: ChromaEffect): RazerCommand {
  switch (e.kind) {
    case 'off': return standardEffectArgs(STANDARD_EFFECT.off, [], 0x01);
    case 'static': return standardEffectArgs(STANDARD_EFFECT.static, e.color.map(clampByte), 0x04);
    case 'breathing': {
      const cols = e.colors.slice(0, 2);
      const type = cols.length === 0 ? 3 : cols.length;
      return standardEffectArgs(STANDARD_EFFECT.breathing, [type, ...cols.flat().map(clampByte)], 0x08);
    }
    case 'spectrum': return standardEffectArgs(STANDARD_EFFECT.spectrum, [], 0x01);
    case 'wave': return standardEffectArgs(STANDARD_EFFECT.wave, [Math.min(2, Math.max(1, Math.round(e.direction)))], 0x02);
    case 'reactive': return standardEffectArgs(STANDARD_EFFECT.reactive, [Math.min(4, Math.max(1, Math.round(e.speed))), ...e.color.map(clampByte)], 0x05);
  }
}

/** Standard-matrix switch to the custom frame just uploaded: class 0x03 id 0x0A, effect 5, frame id arg. */
export const SHOW_STANDARD_CUSTOM_FRAME: RazerCommand = { cls: 0x03, id: 0x0a, args: [STANDARD_EFFECT.custom, NOSTORE], size: 0x02 };

/** Class 0x03 id 0x0B: one row of a standard-matrix frame (inclusive columns, at most 22 LEDs). */
export function setStandardFrameRow(row: number, start: number, colors: Rgb[]): RazerCommand {
  if (colors.length < 1 || colors.length > 22) throw new Error('razer: a standard frame row carries 1 to 22 colours');
  const end = start + colors.length - 1;
  return { cls: 0x03, id: 0x0b, args: [0xff, row, start, end, ...colors.flat().map(clampByte)], size: 0x46 };
}

/** Class 0x03 id 0x03: LED brightness 0-255 on the standard family. */
export function setStandardBrightness(percent: number, led = STANDARD_LED.backlight, store = VARSTORE): RazerCommand {
  const raw = Math.floor(Math.min(100, Math.max(0, percent)) / 100 * 255);
  return { cls: 0x03, id: 0x03, args: [store, led, raw], size: 0x03 };
}
export function getStandardBrightness(led = STANDARD_LED.backlight, store = VARSTORE): RazerCommand {
  return { cls: 0x03, id: 0x83, args: [store, led], size: 0x03 };
}
export function standardBrightnessFromReply(reply: RazerReply): number {
  return Math.ceil((reply.args[2] ?? 0) / 255 * 100);
}

/** Class 0x03 id 0x82: effect state of a single LED (classic effect id in args[2]). Read-only. */
export function getStandardLedEffect(led = STANDARD_LED.backlight, store = VARSTORE): RazerCommand {
  return { cls: 0x03, id: 0x82, args: [store, led], size: 0x03 };
}
export function standardLedEffectFromReply(reply: RazerReply): number {
  return reply.args[2] ?? 0;
}

/** Class 0x0F id 0x04: brightness 0-100 % (sent as 0-255). */
export function setBrightness(region: number, percent: number, store = VARSTORE): RazerCommand {
  const raw = Math.floor(Math.min(100, Math.max(0, percent)) / 100 * 255);
  return { cls: 0x0f, id: 0x04, args: [store, region, raw] };
}

export function getBrightness(region: number, store = VARSTORE): RazerCommand {
  return { cls: 0x0f, id: 0x84, args: [store, region, 0] };
}

export function brightnessFromReply(reply: RazerReply): number {
  return Math.ceil(reply.args[2] / 255 * 100);
}

/** Class 0x00 id 0x81: firmware version (reply args[0].args[1]). Read-only probe. */
export const GET_FIRMWARE: RazerCommand = { cls: 0x00, id: 0x81, args: [0, 0] };

/** Class 0x00 id 0x05: polling rate 125/500/1000 Hz (OpenRazer; HyperPolling devices use another command). */
export const POLLING_CODES: Record<number, number> = { 1000: 0x01, 500: 0x02, 125: 0x08 };
export function setPollingRate(hz: number): RazerCommand {
  const code = POLLING_CODES[hz];
  if (!code) throw new Error(`razer: unsupported polling rate ${hz} Hz`);
  return { cls: 0x00, id: 0x05, args: [code] };
}
export const GET_POLLING: RazerCommand = { cls: 0x00, id: 0x85, args: [0] };
export function pollingFromReply(reply: RazerReply): number | null {
  const e = Object.entries(POLLING_CODES).find(([, c]) => c === reply.args[0]);
  return e ? Number(e[0]) : null;
}

/**
 * HyperPolling devices (Viper 8K, DeathAdder V4 Pro, Viper V4 Pro, Viper V3 Pro wireless, ...) use a
 * bitmap-style command instead: class 0x00 id 0x40 carries the code in arg[1]. OpenRazer sends the
 * frame twice, once with arg[0] = 0x00 and once with 0x01; the configured transaction id is used for
 * both. Facts from OpenRazer razerchromacommon.c / razermouse_driver.c (GPL-2.0-or-later, facts only).
 */
export const POLLING2_CODES: Record<number, number> = { 8000: 0x01, 4000: 0x02, 2000: 0x04, 1000: 0x08, 500: 0x10, 250: 0x20, 125: 0x40 };
export function setPollingRate2(hz: number, argument = 0x00): RazerCommand {
  const code = POLLING2_CODES[hz];
  if (!code) throw new Error(`razer: unsupported hyper-polling rate ${hz} Hz`);
  return { cls: 0x00, id: 0x40, args: [clampByte(argument) & 0x01, code], size: 2 };
}
export const GET_POLLING2: RazerCommand = { cls: 0x00, id: 0xc0, args: [0], size: 1 };
/** The extended reply carries the code in arg[1] (the basic reply uses arg[0]). */
export function polling2FromReply(reply: RazerReply): number | null {
  const e = Object.entries(POLLING2_CODES).find(([, c]) => c === reply.args[1]);
  return e ? Number(e[0]) : null;
}

/** Class 0x04 id 0x05: current DPI (x and y, big-endian 16-bit). */
export function setDpi(x: number, y = x, store = VARSTORE, maxDpi = 30000): RazerCommand {
  const c = (n: number) => Math.min(maxDpi, Math.max(100, Math.round(n)));
  const dx = c(x), dy = c(y);
  return { cls: 0x04, id: 0x05, args: [store, dx >> 8, dx & 0xff, dy >> 8, dy & 0xff, 0, 0] };
}
export const GET_DPI: RazerCommand = { cls: 0x04, id: 0x85, args: [NOSTORE, 0, 0, 0, 0, 0, 0] };
export function dpiFromReply(reply: RazerReply): { x: number; y: number } {
  const a = reply.args;
  return { x: (a[1] << 8) | a[2], y: (a[3] << 8) | a[4] };
}

/**
 * Class 0x04 id 0x06: the whole DPI stage list (1-5 stages, each carried as stage index + X/Y DPI).
 * `active` is 0-based here; the wire format is 1-based. Fixed data size 0x26, as OpenRazer sends it.
 * Facts from OpenRazer razerchromacommon.c `razer_chroma_misc_set_dpi_stages` (GPL-2.0-or-later).
 */
export const MAX_DPI_STAGES = 5;
export function setDpiStages(stages: Array<{ dpi: number; y?: number }>, active = 0, store = VARSTORE, maxDpi = 30000): RazerCommand {
  if (stages.length < 1 || stages.length > MAX_DPI_STAGES) throw new Error(`razer: ${stages.length} DPI stages (1-${MAX_DPI_STAGES})`);
  const clamp = (n: number) => Math.min(maxDpi, Math.max(100, Math.round(Number.isFinite(n) ? n : 100)));
  const idx = Math.min(stages.length - 1, Math.max(0, Math.round(Number.isFinite(active) ? active : 0)));
  const args = [store & 0xff, idx + 1, stages.length];
  stages.forEach((s, i) => {
    const x = clamp(s.dpi), y = clamp(s.y ?? s.dpi);
    args.push(i, x >> 8, x & 0xff, y >> 8, y & 0xff, 0, 0);
  });
  return { cls: 0x04, id: 0x06, args, size: 0x26 };
}
export const GET_DPI_STAGES: RazerCommand = { cls: 0x04, id: 0x86, args: [VARSTORE], size: 0x26 };
/** Decode the stage list reply: args[1] active (1-based), args[2] count, then 7 bytes per stage. */
export function dpiStagesFromReply(reply: RazerReply): { stages: Array<{ dpi: number; y: number }>; active: number } {
  const a = reply.args;
  const count = Math.min(MAX_DPI_STAGES, a[2] ?? 0);
  const stages: Array<{ dpi: number; y: number }> = [];
  for (let i = 0; i < count; i++) {
    const at = 3 + i * 7;
    const x = (a[at + 1] << 8) | a[at + 2];
    const y = (a[at + 3] << 8) | a[at + 4];
    if (x > 0) stages.push({ dpi: x, y: y > 0 ? y : x });
  }
  return { stages, active: Math.min(Math.max(0, (a[1] || 1) - 1), Math.max(0, stages.length - 1)) };
}

/* ---------- battery (class 0x07) ---------- */

/**
 * Read-only battery probes, used by wireless mice and keyboards that declare status.battery.
 * Class 0x07 id 0x80: level in args[0] is unused on modern mice, args[1] scales 0-255 to 0-100 %.
 * Class 0x07 id 0x84: charging flag in args[1]. Facts from OpenRazer razerchromacommon.c (facts only).
 */
export const GET_BATTERY: RazerCommand = { cls: 0x07, id: 0x80, args: [0, 0], size: 2 };
export const GET_CHARGING: RazerCommand = { cls: 0x07, id: 0x84, args: [0, 0], size: 2 };
export function batteryFromReply(reply: RazerReply): number {
  return Math.min(100, Math.max(0, Math.round((reply.args[1] ?? 0) / 255 * 100)));
}
export function chargingFromReply(reply: RazerReply): boolean {
  return (reply.args[1] ?? 0) !== 0;
}

/* ---------- sensor / lift-off (class 0x0B) ---------- */

/**
 * Class 0x0B "sensor" commands, from the razerqdhid protocol notes (docs/cmd_sensor-en.md) and freenapse's
 * Synapse 4 analysis (src/sensor.rs): every command starts with arg0 = 0 (apply now) and arg1 = the sensor id.
 * 0x04 is the Avago/PixArt proximity sensor used by the Focus Pro family.
 *
 *   0x0B/0x03 setSensorState [0, 4, 0 fixed distance | 1 calibration]
 *   0x0B/0x0B setLiftOff     [0, 4, mode, height]  mode 1 = symmetric fixed distance, height 0-2 = 1-3 mm
 *   0x0B/0x8B getLiftOff     [0, 4] -> mode at args[2], height at args[3]
 *
 * The read is documented; the write was verified on the Viper V3 Pro (freenapse) and is marked inferred in
 * the packs. It is not in OpenRazer, so it stays behind the Experimental + Razer write gates.
 */
export const SENSOR_ID = 0x04;
/** Values for the state byte of setSensorState. */
export const SENSOR_STATE = { fixedDistance: 0x00, calibration: 0x01 } as const;
/** The only lift-off modes this module encodes: symmetric fixed 1/2/3 mm. */
export const LIFT_OFF_MM = [1, 2, 3] as const;

export function setSensorState(state: number, store = NOSTORE): RazerCommand {
  return { cls: 0x0b, id: 0x03, args: [store & 0xff, SENSOR_ID, clampByte(state) & 0x01], size: 0x03 };
}

export function setLiftOff(mm: number, store = NOSTORE): RazerCommand {
  if (!LIFT_OFF_MM.includes(mm as (typeof LIFT_OFF_MM)[number])) throw new Error(`razer: lift-off distance must be 1, 2 or 3 mm (got ${mm})`);
  return { cls: 0x0b, id: 0x0b, args: [store & 0xff, SENSOR_ID, 0x01, mm - 1], size: 0x04 };
}

export const GET_LIFT_OFF: RazerCommand = { cls: 0x0b, id: 0x8b, args: [NOSTORE, SENSOR_ID], size: 0x02 };
/** Decode a getLiftOff reply: mode 1 (symmetric fixed) -> 1-3 mm; other modes have no mm equivalent. */
export function liftOffFromReply(reply: RazerReply): number | null {
  const mode = reply.args[2] ?? 0;
  const height = reply.args[3] ?? 0;
  if (mode !== 0x01 || height > 2) return null;
  return height + 1;
}

/** Commands this module will never build: device-mode switches other than normal, firmware/bootloader. */
export function isForbidden(c: RazerCommand): boolean {
  if (c.cls === 0x00 && c.id === 0x04) return true; // set device mode (bootloader/driver modes)
  return false;
}

/* ---------- per-key (custom frame) ---------- */

/** Class 0x0F id 0x03: one row of the LED matrix (columns start..end inclusive, at most 25 LEDs). */
export function setFrameRow(row: number, start: number, colors: Rgb[]): RazerCommand {
  if (colors.length < 1 || colors.length > 25) throw new Error('razer: a frame row carries 1 to 25 colours');
  const end = start + colors.length - 1;
  return { cls: 0x0f, id: 0x03, args: [0, 0, row, start, end, ...colors.flat().map(clampByte)] };
}

/** Switch the board to the custom frame just uploaded (effect 8, not stored). */
export const SHOW_CUSTOM_FRAME: RazerCommand = { cls: 0x0f, id: 0x02, args: [NOSTORE, 0, EFFECT.custom], size: 0x0c };

/**
 * Key id (see renderer art/keyboard-layout.ts) -> [row, column] on Razer's standard 6x22 keyboard matrix
 * (column 0 holds macro keys on some boards). TKL boards (6x18) use the same columns without the numpad.
 * Facts from OpenRazer's matrix layouts, re-expressed; not yet confirmed on hardware.
 */
export const RAZER_KEY_MATRIX: Record<string, [number, number]> = (() => {
  const m: Record<string, [number, number]> = {};
  const row = (r: number, start: number, ids: string[]) => ids.forEach((id, i) => { if (id) m[id] = [r, start + i]; });
  m.esc = [0, 1];
  row(0, 3, ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12', 'prtsc', 'scrlk', 'pause']);
  row(1, 1, ['grave', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'minus', 'equal', 'backspace', 'ins', 'home', 'pgup', 'numlock', 'numslash', 'numstar', 'numminus']);
  row(2, 1, ['tab', 'q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', 'lbracket', 'rbracket', 'backslash', 'del', 'end', 'pgdn', 'num7', 'num8', 'num9', 'numplus']);
  row(3, 1, ['caps', 'a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'semicolon', 'quote']);
  m.enter = [3, 14];
  row(3, 18, ['num4', 'num5', 'num6']);
  m.lshift = [4, 1];
  row(4, 3, ['z', 'x', 'c', 'v', 'b', 'n', 'm', 'comma', 'period', 'slash']);
  m.rshift = [4, 14]; m.up = [4, 16];
  row(4, 18, ['num1', 'num2', 'num3', 'numenter']);
  row(5, 1, ['lctrl', 'lwin', 'lalt']);
  m.space = [5, 7];
  row(5, 11, ['ralt', 'fn', 'menu', 'rctrl', 'left', 'down', 'right']);
  m.num0 = [5, 19]; m.numdot = [5, 20];
  return m;
})();

/** Matrix command family a pack uses: the Chroma class 0x0F family or the class 0x03 standard family. */
export type MatrixFamily = 'extended' | 'standard';

/**
 * Key map of the 6x16 laptop keyboard used by class 0x03 boards. OpenRGB builds it from its 75% ANSI
 * base (keyboard_zone_main + keyboard_zone_fn_row) and the Razer device overlays
 * `razer_laptop_common_layout` and `razer_laptop_with_spacebar_layout`; the latter is the same map with
 * the spacebar LED at row 5, column 7. Every row starts at column 1; column 15 is the last LED.
 * Facts re-expressed; not yet confirmed on hardware.
 */
export type LaptopLayout = 'common' | 'spacebar';

function laptopRows(lines: Array<Array<string | null>>): Record<string, [number, number]> {
  const m: Record<string, [number, number]> = {};
  lines.forEach((line, r) => line.forEach((id, c) => { if (id) m[id] = [r, c]; }));
  return m;
}

const LAPTOP_ROWS: Array<Array<string | null>> = [
  [null, 'esc', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12', 'del', 'power'],
  [null, 'grave', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'minus', 'equal', null, 'backspace'],
  [null, 'tab', 'q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', 'lbracket', 'rbracket', null, 'backslash'],
  [null, 'caps', 'a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'semicolon', 'quote', null, null, 'enter'],
  [null, 'lshift', null, 'z', 'x', 'c', 'v', 'b', 'n', 'm', 'comma', 'period', 'slash', null, null, 'rshift'],
  [null, 'lctrl', 'fn', 'lwin', null, 'lalt', null, null, null, 'ralt', null, 'rctrl', 'left', 'up', 'right', 'down']
];

export const RAZER_LAPTOP_KEY_MATRIX_COMMON = laptopRows(LAPTOP_ROWS);
export const RAZER_LAPTOP_KEY_MATRIX_SPACEBAR = laptopRows(LAPTOP_ROWS.map((line, r) =>
  r === 5 ? line.map((id, c) => (c === 7 ? 'space' : id)) : line));

export function laptopKeyMatrix(layout: LaptopLayout): Record<string, [number, number]> {
  return layout === 'common' ? RAZER_LAPTOP_KEY_MATRIX_COMMON : RAZER_LAPTOP_KEY_MATRIX_SPACEBAR;
}

/** First and last mapped column of each row, so a frame only carries the LED range that exists. */
function rowSpans(matrix: Record<string, [number, number]>, rows: number, cols: number): Array<[number, number]> {
  const spans: Array<[number, number]> = Array.from({ length: rows }, () => [cols, -1]);
  for (const [, [r, c]] of Object.entries(matrix)) {
    if (r >= rows || c >= cols) continue;
    if (c < spans[r][0]) spans[r][0] = c;
    if (c > spans[r][1]) spans[r][1] = c;
  }
  return spans.map(([start, end]) => (end < 0 ? [0, cols - 1] : [start, end]));
}

/**
 * One frame per matrix row for a per-key colour map, then the "show custom frame" effect.
 * Keys without a colour get `fill`; keys outside the matrix are ignored. Each frame carries only the
 * column range that row actually uses. Standard (class 0x03) boards have one confirmed key map: the
 * 6x16 laptop layout; other standard matrix sizes have no confirmed key-to-LED map and are rejected.
 */
export function perKeyCommands(colors: Record<string, string>, fill: string, rows: number, cols: number, family: MatrixFamily = 'extended', laptopLayout: LaptopLayout = 'spacebar'): RazerCommand[] {
  if (family === 'standard' && (rows !== 6 || cols !== 16)) {
    throw new Error(`razer: no confirmed per-key layout for a ${rows}x${cols} standard matrix (the 6x16 laptop layout is the only one)`);
  }
  const matrix = family === 'standard' ? laptopKeyMatrix(laptopLayout) : RAZER_KEY_MATRIX;
  const fillRgb = hexToRgb(fill);
  const grid: Rgb[][] = Array.from({ length: rows }, () => Array.from({ length: cols }, () => [...fillRgb] as Rgb));
  for (const [id, [r, c]] of Object.entries(matrix)) {
    if (r >= rows || c >= cols) continue;
    const hex = colors[id];
    if (hex) grid[r][c] = hexToRgb(hex);
  }
  const frame = family === 'standard' ? setStandardFrameRow : setFrameRow;
  const spans = rowSpans(matrix, rows, cols);
  return [
    ...grid.map((line, r) => frame(r, spans[r][0], line.slice(spans[r][0], spans[r][1] + 1))),
    family === 'standard' ? SHOW_STANDARD_CUSTOM_FRAME : SHOW_CUSTOM_FRAME
  ];
}
