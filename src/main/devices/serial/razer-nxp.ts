// Pure codec for the Razer Kraken V3 Pro serial control channel (USB CDC on MI_04).
// Source: razer-analysis/kraken-v3-pro-protocol.json/.md (observed from Synapse 4 modules,
// NOT verified with a USB capture). No I/O here.
//
// Request (28 bytes): 01 F3 FF 18 <target> <dir> <cmd> <b7..b26 payload> <checksum>
//   checksum = (256 - sum(b7..b26)) & 0xFF   (0 for all-zero payloads)
// Link status request: 01 9A FC 00
// Reply: b0 = 0x04; b7 = target, b8 = dir, b9 = cmd, data from b10. Link: b4 = 0x9A, state in b7.

export const TARGET = { headset: 0x02, dock: 0x04 } as const;
export const DIR = { get: 0x20, set: 0x21 } as const;
export const CMD = {
  firmware: 0x20, serial: 0x21, edition: 0x22, hardwareId: 0x23,
  battery: 0x24, sidetone: 0x25, silence: 0x26, mcu: 0x40
} as const;
export const SUB = {
  bootloader: 0x80, mcuFirmware: 0x81, hapticsSet: 0x8a, hapticsGet: 0x8b,
  chromaSet: 0x8c, chromaGet: 0x8d, brightnessSet: 0x8e, brightnessGet: 0x8f,
  hapticEvent: 0x90, chromaEvent: 0x91
} as const;

export const LINK_STATUS_REQUEST = [0x01, 0x9a, 0xfc, 0x00];
export const FRAME_LEN = 28;

const u8 = (v: number, lo = 0, hi = 255) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(v) ? v : 0)));

/** Build a 28-byte request. `payload` fills b7..b26 (max 20 bytes). */
export function buildFrame(target: number, dir: number, cmd: number, payload: number[] = []): number[] {
  if (payload.length > 20) throw new Error('payload longer than 20 bytes');
  const f = new Array(FRAME_LEN).fill(0);
  f[0] = 0x01; f[1] = 0xf3; f[2] = 0xff; f[3] = 0x18;
  f[4] = target; f[5] = dir; f[6] = cmd;
  payload.forEach((b, i) => { f[7 + i] = u8(b); });
  let sum = 0;
  for (let i = 7; i <= 26; i++) sum += f[i];
  f[27] = (256 - (sum & 0xff)) & 0xff;
  return f;
}

export const get = (cmd: number, target: number = TARGET.headset) => buildFrame(target, DIR.get, cmd);
export const mcuGet = (sub: number) => buildFrame(TARGET.headset, DIR.get, CMD.mcu, [sub]);

/* ---------------- set encoders (all inputs clamped) ---------------- */

/** level 0 = off, 1..5 = step 0..4 (20..100 %). */
export function setSidetone(level: number): number[] {
  const l = u8(level, 0, 5);
  return buildFrame(TARGET.headset, DIR.set, CMD.sidetone, [l > 0 ? 1 : 0, l > 0 ? l - 1 : 0]);
}

/** seconds 0 = disabled; period u16le (the unit is unverified; spec says seconds). */
export function setAutoOff(seconds: number): number[] {
  const s = Math.min(0xffff, Math.max(0, Math.round(seconds)));
  return buildFrame(TARGET.headset, DIR.set, CMD.silence, [s > 0 ? 1 : 0, s & 0xff, (s >> 8) & 0xff]);
}

export function setHaptics(enabled: boolean, intensity: number): number[] {
  return buildFrame(TARGET.headset, DIR.set, CMD.mcu, [SUB.hapticsSet, 0, enabled ? 1 : 0, u8(intensity, 1, 3)]);
}

export const CHROMA_EFFECTS: Record<string, number> = { off: 0, static: 1, breathing: 2, spectrum: 3, audioMeter: 4 };

export function parseHex(color: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

export function setChroma(effect: string, colors: string[], audioMeter = 0): number[] {
  const id = CHROMA_EFFECTS[effect] ?? 0;
  const cols = id === CHROMA_EFFECTS.static ? colors.slice(0, 1) : id === CHROMA_EFFECTS.breathing ? colors.slice(0, 2) : [];
  const rgb = cols.flatMap(parseHex);
  while (rgb.length < 6) rgb.push(0);
  const am = id === CHROMA_EFFECTS.audioMeter ? u8(audioMeter / 0.25) : 0;
  return buildFrame(TARGET.headset, DIR.set, CMD.mcu, [SUB.chromaSet, 0, 0, id, cols.length, ...rgb, am]);
}

/** percent 0..100 -> 0..255 */
export function setBrightness(percent: number): number[] {
  const p = Math.min(100, Math.max(0, percent));
  return buildFrame(TARGET.headset, DIR.set, CMD.mcu, [SUB.brightnessSet, 0, 0, Math.floor((255 * p) / 100)]);
}

/* ---------------- replies ---------------- */

export type Reply =
  | { kind: 'link'; state: number }
  | { kind: 'cmd'; target: number; dir: number; cmd: number; sub: number | null; frame: number[] };

export function parseReply(f: ArrayLike<number>): Reply | null {
  if (f.length < 5 || f[0] !== 0x04) return null;
  if (f[4] === 0x9a) return f.length > 7 ? { kind: 'link', state: f[7] } : null;
  if (f.length < 11) return null;
  const cmd = f[9];
  return { kind: 'cmd', target: f[7], dir: f[8], cmd, sub: cmd === CMD.mcu ? f[10] : null, frame: Array.from(f) };
}

/** Does `r` answer request `req`? */
export function answers(req: number[], r: Reply): boolean {
  if (req[1] === 0x9a) return r.kind === 'link';
  if (r.kind !== 'cmd' || r.cmd !== req[6]) return false;
  return req[6] !== CMD.mcu || r.sub === req[7];
}

export const BATTERY_STATES = ['invalid', 'healthy', 'low', 'critical', 'shutdown', 'charging', 'complete', 'error'];
export const LINK_STATES = ['not connected', 'connected', 'streaming'];

export function decodeBattery(f: number[]) {
  const state = BATTERY_STATES[f[10]] ?? `unknown(${f[10]})`;
  return { state, voltage: (f[11] << 8) | f[12], percent: Math.min(100, f[13]), charging: f[10] === 5, complete: f[10] === 6 };
}

export function decodeSidetone(f: number[]): number {
  return f[10] ? Math.min(5, f[11] + 1) : 0;
}

export function decodeAutoOff(f: number[]): number {
  return f[10] ? f[11] | (f[12] << 8) : 0;
}

export function decodeHaptics(f: number[]) {
  return { enabled: f[13] !== 0, intensity: Math.min(3, Math.max(1, f[14] || 1)) };
}

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;

export function decodeChroma(f: number[]) {
  const name = Object.entries(CHROMA_EFFECTS).find(([, v]) => v === f[14])?.[0] ?? 'off';
  return { effect: name, color1: hex(f[16], f[17], f[18]), color2: hex(f[19], f[20], f[21]) };
}

export function decodeBrightness(f: number[]): number {
  return Math.round((100 * f[14]) / 255);
}

export const decodeVersion3 = (f: number[]) => `${f[10]}.${f[11]}.${f[12]}`;
export const decodeMcuVersion = (f: number[]) => `${f[12]}.${f[13]}.${f[14]}.${f[15]}`;

/**
 * Split a byte stream into frames. Replies look like HCI events (04, code, len, ...),
 * so a frame is len + 3 bytes (inferred). Bytes before a 0x04 start are dropped.
 */
export class FrameSplitter {
  private buf: number[] = [];
  push(chunk: ArrayLike<number>): number[][] {
    for (let i = 0; i < chunk.length; i++) this.buf.push(chunk[i]);
    const out: number[][] = [];
    for (;;) {
      const start = this.buf.indexOf(0x04);
      if (start < 0) { this.buf = []; break; }
      if (start > 0) this.buf.splice(0, start);
      if (this.buf.length < 3) break;
      const len = this.buf[2] + 3;
      if (this.buf.length < len) break;
      out.push(this.buf.splice(0, len));
    }
    if (this.buf.length > 512) this.buf = [];
    return out;
  }
  /** Flush a partial frame (used after a quiet period, like Synapse's one-chunk-per-frame model). */
  flush(): number[] | null {
    const f = this.buf.length >= 5 && this.buf[0] === 0x04 ? this.buf : null;
    this.buf = [];
    return f;
  }
}
