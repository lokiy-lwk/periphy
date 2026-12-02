// SinoWealth mouse configuration report (pure encode/decode, no I/O).
//
// Layout facts come from libratbag's driver-sinowealth.c (MIT), re-expressed here; no code copied.
// Confirmed on a 258a:0036 "Wired Gaming Mouse" (PMW3360): reading, and writing the polling rate.
//
//   [0]  report id 0x04          [1]  command 0x11 (GET_CONFIG)
//   [3]  0 when read; configSize - 8 when written
//   [9]  sensor id               [10] low nibble: report rate, high nibble: flags (0x8 = X/Y independent DPI)
//   [11] low nibble: enabled DPI stage count, high nibble: active stage (1-based, counting enabled stages only)
//   [12] disabled-slot bitmask (bit set = slot disabled)
//   [13] 8 DPI slots: one byte each, or x/y byte pairs (16 bytes) when X/Y independent
//   [129] lift-off distance: never written (libratbag: "Do NOT overwrite it")
//
// Click debounce is a separate 6-byte command report (id 0x05, opcode 0x1a): SET sends
// `05 1a <ms/2> 00 00 00`; GET sends `05 1a 00 00 00 00` and replies `05 1a <raw> ..` with raw 2..8 = 4..16 ms.

export const SINO = {
  reportConfig: 0x04,
  reportCmd: 0x05,
  cmdGetConfig: 0x11,
  cmdDebounce: 0x1a,
  /** Bytes of the config feature report including the report id. */
  configReportSize: 520,
  /** Bytes of the command feature report including the report id. */
  cmdSize: 6,
  /** Smallest / largest real config data size libratbag accepts (123..167 bytes). */
  configSizeMin: 123,
  configSizeMax: 167,
  /** A config is only usable when every byte this file reads or writes exists (lighting colour 1 ends at 128). */
  minConfigBytes: 130,
  slots: 8,
  dpiStep: 100,
  dpiMin: 100,
  debounceMin: 4,
  debounceMax: 16
} as const;

const OFF = { cmd: 1, write: 3, sensor: 9, rate: 10, stages: 11, disabled: 12, dpis: 13 } as const;
const XY_INDEPENDENT = 0x80;

export interface SensorInfo { name: string; maxDpi: number; /** raw = dpi/100 - 1 (true) or dpi/100 (false) */ minusOne: boolean }
export const SENSORS: Record<number, SensorInfo> = {
  0x06: { name: 'PMW3360', maxDpi: 12000, minusOne: true },
  0x08: { name: 'PMW3212', maxDpi: 7200, minusOne: false },
  0x0e: { name: 'PMW3327', maxDpi: 10200, minusOne: true },
  0x0f: { name: 'PMW3389', maxDpi: 16000, minusOne: false }
};

export const REPORT_RATES: Record<number, number> = { 1: 125, 2: 250, 3: 500, 4: 1000 };
export const RATE_LIST = [125, 250, 500, 1000];

export interface SinoConfig {
  sensorId: number;
  sensor: SensorInfo | null;
  /** Hz, or null when the raw value is unknown. */
  pollingRate: number | null;
  xyIndependent: boolean;
  /** DPI of each enabled slot, in slot order (what the DPI button cycles through). */
  stages: number[];
  /** 0-based index into `stages`. */
  active: number;
}

export function rawToDpi(raw: number, s: SensorInfo): number { return (raw + (s.minusOne ? 1 : 0)) * 100; }
export function dpiToRaw(dpi: number, s: SensorInfo): number {
  const clamped = clampDpi(dpi, s);
  return clamped / 100 - (s.minusOne ? 1 : 0);
}
export function clampDpi(dpi: number, s: SensorInfo): number {
  const n = Number.isFinite(dpi) ? dpi : SINO.dpiMin;
  return Math.min(s.maxDpi, Math.max(SINO.dpiMin, Math.round(n / SINO.dpiStep) * SINO.dpiStep));
}

/** Throws unless `buf` looks like a config reply (report id, command echo, sane stage fields). */
export function parseConfig(buf: Uint8Array): SinoConfig {
  if (buf.length < SINO.minConfigBytes) throw new Error(`config reply too short (${buf.length} bytes; need at least ${SINO.minConfigBytes})`);
  if (buf[0] !== SINO.reportConfig || buf[OFF.cmd] !== SINO.cmdGetConfig) {
    throw new Error(`unexpected config reply ${hex(buf.subarray(0, 4))} (expected 04 11 ..)`);
  }
  const sensorId = buf[OFF.sensor];
  const sensor = SENSORS[sensorId] ?? null;
  const pollingRate = REPORT_RATES[buf[OFF.rate] & 0x0f] ?? null;
  const xyIndependent = (buf[OFF.rate] & XY_INDEPENDENT) !== 0;
  const disabled = buf[OFF.disabled];
  if ((disabled & 0xff) === 0xff) throw new Error('config reply says every DPI slot is disabled');
  const stages: number[] = [];
  for (let i = 0; i < SINO.slots; i++) {
    if (disabled & (1 << i)) continue;
    const raw = buf[OFF.dpis + (xyIndependent ? i * 2 : i)];
    stages.push(sensor ? rawToDpi(raw, sensor) : raw * 100);
  }
  const activeRaw = buf[OFF.stages] >> 4;
  const active = stages.length ? Math.min(Math.max(activeRaw - 1, 0), stages.length - 1) : 0;
  return { sensorId, sensor, pollingRate, xyIndependent, stages, active };
}

export interface ConfigChange {
  pollingRate?: number;
  stages?: number[];
  active?: number;
  lighting?: Partial<SinoLighting>;
}

/**
 * Build the 520-byte write for `change`, starting from the last config read (`current`).
 * Every byte not named in the layout above is copied unchanged.
 */
export function encodeConfig(current: Uint8Array, change: ConfigChange, configSize: number, colorOrder: ColorOrder = 'rgb'): Uint8Array {
  if (current.length < SINO.configReportSize) {
    throw new Error(`config to modify is truncated (${current.length} bytes; a GET_FEATURE reply must be ${SINO.configReportSize})`);
  }
  if (!Number.isInteger(configSize) || configSize < SINO.minConfigBytes || configSize > SINO.configSizeMax) {
    throw new Error(`bad config size ${configSize} (expected ${SINO.minConfigBytes}-${SINO.configSizeMax})`);
  }
  const cfg = parseConfig(current);
  const out = new Uint8Array(SINO.configReportSize);
  out.set(current.subarray(0, SINO.configReportSize));
  out[OFF.write] = (configSize - 8) & 0xff;
  if (change.pollingRate !== undefined) {
    const raw = Number(Object.entries(REPORT_RATES).find(([, hz]) => hz === change.pollingRate)?.[0]);
    if (!raw) throw new Error(`unsupported polling rate ${change.pollingRate} Hz (supported: ${RATE_LIST.join(', ')})`);
    out[OFF.rate] = (out[OFF.rate] & 0xf0) | raw;
  }
  if (change.stages !== undefined || change.active !== undefined) {
    if (!cfg.sensor) throw new Error(`unknown sensor id 0x${cfg.sensorId.toString(16)}; DPI encoding is not known`);
    const stages = change.stages ?? cfg.stages;
    if (stages.length < 1 || stages.length > SINO.slots) throw new Error(`need 1 to ${SINO.slots} DPI stages`);
    const wanted = change.active ?? cfg.active;
    const active = Math.min(Math.max(Number.isFinite(wanted) ? Math.trunc(wanted) : cfg.active, 0), stages.length - 1);
    stages.forEach((dpi, i) => {
      const raw = dpiToRaw(dpi, cfg.sensor!);
      if (raw < 0 || raw > 0xff) throw new Error(`DPI ${dpi} does not fit one byte on the ${cfg.sensor!.name}`);
      if (cfg.xyIndependent) { out[OFF.dpis + i * 2] = raw; out[OFF.dpis + i * 2 + 1] = raw; }
      else out[OFF.dpis + i] = raw;
    });
    // Enabled slots are 0..n-1; the slots after them keep their old values but are disabled.
    out[OFF.disabled] = ~((1 << stages.length) - 1) & 0xff;
    out[OFF.stages] = ((active + 1) << 4) | stages.length;
  }
  if (change.lighting) applyLighting(out, change.lighting, colorOrder);
  return out;
}

/* ---------- lighting ---------- */
// Effect byte at 53; each effect has a "mode" byte (low nibble speed 1-3, high nibble brightness 0-4).
// Colours are stored RGB or RBG depending on the device (258a:0036: RBG, checked on hardware: writing
// 00 ff 00 as the static colour lit the mouse blue).

export type ColorOrder = 'rgb' | 'rbg';
export const LIGHT = {
  effect: 53,
  singleColor: 57,
  breathing7Count: 61,
  breathing7Color: 62,
  raveColor: 117,
  breathing1Color: 126
} as const;

/** Periphy effect value -> device effect id and the offset of its mode byte. */
export const SINO_EFFECTS = {
  off: { id: 0x00, mode: null },
  spectrum: { id: 0x01, mode: 54 },   // "Glorious mode" rainbow
  static: { id: 0x02, mode: 56 },
  breathing7: { id: 0x03, mode: 60 }, // breathing through the seven colours at 62..82
  tail: { id: 0x04, mode: 83 },
  breathingRgb: { id: 0x05, mode: 84 },
  rave: { id: 0x07, mode: 116 },      // two colours at 117..122
  wave: { id: 0x09, mode: 124 },
  breathing: { id: 0x0a, mode: 125 }, // single-colour breathing
  // Not offered by the Glorious Model O/O- vendor build (Cfg.ini LedOpt*), but some SinoWealth
  // clones store it; keep it parseable and out of SINO_EFFECT_LIST so the UI does not advertise it.
  random: { id: 0x08, mode: 123 }
} as const;
export type SinoEffect = keyof typeof SINO_EFFECTS;
/** Effects offered in the UI for the 258a:0036/0033 boards (vendor-confirmed ids only). */
export const SINO_EFFECT_LIST: SinoEffect[] = ['off', 'spectrum', 'static', 'breathing7', 'breathingRgb', 'tail', 'breathing', 'rave', 'wave'];
export const SINO_EFFECT_LABELS: Record<SinoEffect, string> = {
  off: 'Off', spectrum: 'Spectrum cycling', static: 'Static', breathing: 'Breathing', breathing7: 'Breathing (7 colours)',
  breathingRgb: 'Breathing (rainbow)', tail: 'Tail', rave: 'Rave', wave: 'Wave', random: 'Random'
};

/** Config offset of the colour each effect uses (the vendor stores one colour per effect). */
const COLOR_OFFSET: Record<SinoEffect, number> = {
  off: LIGHT.singleColor,
  spectrum: LIGHT.singleColor,
  static: LIGHT.singleColor,
  tail: LIGHT.singleColor,
  breathingRgb: LIGHT.singleColor,
  wave: LIGHT.singleColor,
  random: LIGHT.singleColor,
  breathing7: LIGHT.breathing7Color,
  rave: LIGHT.raveColor,
  breathing: LIGHT.breathing1Color
};

export interface SinoLighting { effect: SinoEffect | null; color: string; brightness: number; speed: number }

function readColor(buf: Uint8Array, off: number, order: ColorOrder): string {
  const [r, b2, b3] = [buf[off], buf[off + 1], buf[off + 2]];
  const [g, b] = order === 'rbg' ? [b3, b2] : [b2, b3];
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

function writeColor(out: Uint8Array, off: number, hexColor: string, order: ColorOrder): void {
  const m = /^#?([0-9a-f]{6})$/i.exec(hexColor.trim());
  if (!m) throw new Error(`bad colour "${hexColor}"`);
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 0xff, g = (n >> 8) & 0xff, b = n & 0xff;
  out.set(order === 'rbg' ? [r, b, g] : [r, g, b], off);
}

const nibbleToPercent = (n: number) => Math.min(100, n * 25);
const percentToNibble = (p: number) => Math.min(4, Math.max(0, Math.round((Number.isFinite(p) ? p : 100) / 25)));

export function parseLighting(buf: Uint8Array, order: ColorOrder): SinoLighting {
  if (buf.length < SINO.minConfigBytes) throw new Error(`config too short for lighting (${buf.length} bytes)`);
  const id = buf[LIGHT.effect];
  const effect = (Object.entries(SINO_EFFECTS).find(([, e]) => e.id === id)?.[0] ?? null) as SinoEffect | null;
  const modeOff = effect ? SINO_EFFECTS[effect].mode : null;
  const mode = modeOff !== null ? buf[modeOff] : 0x40;
  const colorOff = effect ? COLOR_OFFSET[effect] : LIGHT.singleColor;
  return { effect, color: readColor(buf, colorOff, order), brightness: nibbleToPercent(mode >> 4), speed: Math.min(3, Math.max(1, mode & 0x0f)) };
}

/** Apply a lighting change to a config write built by encodeConfig (mutates `out`). */
export function applyLighting(out: Uint8Array, l: Partial<SinoLighting>, order: ColorOrder): void {
  if (out.length < SINO.minConfigBytes) throw new Error(`config too short for a lighting write (${out.length} bytes)`);
  const cur = parseLighting(out, order);
  const effect = l.effect ?? cur.effect;
  if (!effect || !(effect in SINO_EFFECTS)) throw new Error(`unsupported lighting effect ${String(effect)}`);
  const e = SINO_EFFECTS[effect];
  out[LIGHT.effect] = e.id;
  writeColor(out, COLOR_OFFSET[effect], l.color ?? cur.color, order);
  if (effect === 'breathing7') out[LIGHT.breathing7Count] = 1;
  if (e.mode !== null) {
    const bright = percentToNibble(l.brightness ?? cur.brightness);
    const wanted = l.speed ?? cur.speed;
    const speed = effect === 'static' ? 0 : Math.min(3, Math.max(1, Math.round(Number.isFinite(wanted) ? wanted : cur.speed)));
    out[e.mode] = (bright << 4) | speed;
  }
}

/** Command report setting the click debounce (4-16 ms, even values; value byte = ms / 2). */
export function debounceCommand(ms: number): Uint8Array {
  if (!Number.isFinite(ms)) throw new Error(`bad debounce "${String(ms)}" (expected 4-16 ms)`);
  const clamped = Math.min(SINO.debounceMax, Math.max(SINO.debounceMin, Math.round(ms / 2) * 2));
  return Uint8Array.from([SINO.reportCmd, SINO.cmdDebounce, clamped / 2, 0, 0, 0]);
}

/** Command report asking for the current click debounce (same report id and opcode, zero value). */
export const DEBOUNCE_READ_COMMAND = Uint8Array.from([SINO.reportCmd, SINO.cmdDebounce, 0, 0, 0, 0]);

/** Decode the 6-byte reply to DEBOUNCE_READ_COMMAND: `05 1a <raw> ..`, raw 2-8 = 4-16 ms. */
export function debounceFromReply(reply: Uint8Array): number {
  if (reply.length < 3 || reply[0] !== SINO.reportCmd || reply[1] !== SINO.cmdDebounce) {
    throw new Error(`unexpected debounce reply ${hex(reply.subarray(0, Math.min(3, reply.length)))} (expected 05 1a ..)`);
  }
  const raw = reply[2];
  if (raw < SINO.debounceMin / 2 || raw > SINO.debounceMax / 2) throw new Error(`debounce reply ${raw} is outside 2-8 (4-16 ms)`);
  return raw * 2;
}

export const GET_CONFIG_COMMAND = Uint8Array.from([SINO.reportCmd, SINO.cmdGetConfig, 0, 0, 0, 0]);

export function hex(b: Uint8Array): string { return [...b].map((x) => x.toString(16).padStart(2, '0')).join(' '); }
