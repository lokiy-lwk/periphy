// Script driver plugins: the contract between a device pack's driver.js and Periphy.
// Authors get the same types as sdk/periphy-driver.d.ts (keep both in step; a test checks the hook names).
import type { DeviceStatus, SettingOption, SettingValue } from '../../../shared/types';

/** Which HID collection the plugin talks to. Only vendor-defined pages (0xFF00-0xFFFF) can be opened. */
export interface PluginTransport {
  usagePage: number;
  usage?: number;
  /** USB interface number, used as a tiebreaker. */
  interface?: number;
  /** Vendor pages that must never be opened (e.g. a firmware-update collection). */
  denyUsagePages?: number[];
}

/** A setting the plugin adds on top of the feature templates listed in device.json "features". */
export interface PluginSetting {
  key: string;
  label: string;
  kind: 'slider' | 'toggle' | 'select' | 'color' | 'readonly';
  group?: string;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: SettingOption[];
  default: SettingValue;
  description?: string;
  order?: number;
  /** 'device': live device state, sent at once and never stored in profiles. Default 'profile'. */
  scope?: 'profile' | 'device';
}

export interface PluginAction {
  id: string;
  label: string;
  group?: string;
  description?: string;
  /** Text of a confirmation dialog shown before running it. */
  confirm?: string;
}

export interface PluginDefinition {
  transport: PluginTransport;
  settings?: PluginSetting[];
  actions?: PluginAction[];
  /** Call read() this often while connected (ms, >= 250). 0 or absent: only on connect and on status polls. */
  pollMs?: number;
  connect?(dev: PluginDevice): unknown;
  read?(dev: PluginDevice): unknown;
  apply?(dev: PluginDevice, key: string, value: SettingValue, all: Record<string, SettingValue>): unknown;
  action?(dev: PluginDevice, id: string): unknown;
  onReport?(dev: PluginDevice, report: Uint8Array): unknown;
  disconnect?(dev: PluginDevice): unknown;
}

export const PLUGIN_HOOKS = ['connect', 'read', 'apply', 'action', 'onReport', 'disconnect'] as const;

export interface PluginHid {
  /** Output report. bytes[0] is the report id (0 when the device uses none). */
  write(bytes: number[] | Uint8Array): Promise<void>;
  /** SET_FEATURE. bytes[0] is the report id. */
  sendFeature(bytes: number[] | Uint8Array): Promise<void>;
  /** GET_FEATURE of `length` bytes (including the report id). */
  getFeature(reportId: number, length: number): Promise<Uint8Array>;
  /** Write an output (or feature) report, then resolve with the first input report that `match` accepts. */
  request(bytes: number[] | Uint8Array, opts?: { match?: number[] | ((r: Uint8Array) => boolean); timeoutMs?: number; feature?: boolean }): Promise<Uint8Array | null>;
}

export interface PluginDevice {
  readonly vendorId: number;
  readonly productId: number;
  readonly name: string;
  /** True when Experimental mode is on. Writes from apply()/action() are refused without it (unless the pack is verified). */
  readonly experimental: boolean;
  readonly hid: PluginHid;
  emit: {
    setting(key: string, value: SettingValue): void;
    status(patch: Partial<Pick<DeviceStatus, 'connected' | 'connection' | 'battery' | 'charging'>> & { extra?: DeviceStatus['extra'] }): void;
    button(name: string, value?: unknown): void;
  };
  log(...parts: unknown[]): void;
  sleep(ms: number): Promise<void>;
  /** Small key/value memory for this device, kept while the app runs. */
  store: { get(key: string): unknown; set(key: string, value: unknown): void };
  util: PluginUtil;
}

export interface PluginUtil {
  hex(bytes: ArrayLike<number>): string;
  bytes(length: number, fill?: number): number[];
  clamp(n: number, min: number, max: number): number;
  u16le(n: number): number[];
  u16be(n: number): number[];
  s16le(n: number): number[];
  readU16le(b: ArrayLike<number>, at: number): number;
  readU16be(b: ArrayLike<number>, at: number): number;
  rgb(hex: string): [number, number, number];
  toHexColor(r: number, g: number, b: number): string;
  xor(b: ArrayLike<number>, from?: number, to?: number): number;
  sum8(b: ArrayLike<number>, from?: number, to?: number): number;
  crc8(b: ArrayLike<number>, poly?: number, init?: number): number;
  crc16ccitt(b: ArrayLike<number>, init?: number): number;
  crc32(b: ArrayLike<number>): number;
}

/** Pure helpers given to plugins (also unit-tested). */
export const pluginUtil: PluginUtil = Object.freeze({
  hex: (b: ArrayLike<number>) => Array.from(b, (x) => (x & 0xff).toString(16).padStart(2, '0')).join(' '),
  bytes: (length: number, fill = 0) => new Array(Math.max(0, Math.min(4096, Math.trunc(length)))).fill(fill & 0xff),
  clamp: (n: number, min: number, max: number) => Math.min(max, Math.max(min, Number.isFinite(n) ? n : min)),
  u16le: (n: number) => [n & 0xff, (n >> 8) & 0xff],
  u16be: (n: number) => [(n >> 8) & 0xff, n & 0xff],
  s16le: (n: number) => { const u = n < 0 ? 0x10000 + n : n; return [u & 0xff, (u >> 8) & 0xff]; },
  readU16le: (b: ArrayLike<number>, at: number) => (b[at] | (b[at + 1] << 8)) & 0xffff,
  readU16be: (b: ArrayLike<number>, at: number) => ((b[at] << 8) | b[at + 1]) & 0xffff,
  rgb: (hex: string): [number, number, number] => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    if (!m) throw new Error(`bad colour "${hex}"`);
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
  },
  toHexColor: (r: number, g: number, b: number) => `#${[r, g, b].map((x) => (x & 0xff).toString(16).padStart(2, '0')).join('')}`,
  xor: (b: ArrayLike<number>, from = 0, to = b.length - 1) => { let x = 0; for (let i = from; i <= to; i++) x ^= b[i]; return x & 0xff; },
  sum8: (b: ArrayLike<number>, from = 0, to = b.length - 1) => { let x = 0; for (let i = from; i <= to; i++) x = (x + b[i]) & 0xff; return x; },
  crc8: (b: ArrayLike<number>, poly = 0x07, init = 0) => {
    let c = init & 0xff;
    for (let i = 0; i < b.length; i++) { c ^= b[i] & 0xff; for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ poly) & 0xff : (c << 1) & 0xff; }
    return c;
  },
  crc16ccitt: (b: ArrayLike<number>, init = 0xffff) => {
    let c = init & 0xffff;
    for (let i = 0; i < b.length; i++) { c ^= (b[i] & 0xff) << 8; for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; }
    return c;
  },
  crc32: (b: ArrayLike<number>) => {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) { c ^= b[i] & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; }
    return (c ^ 0xffffffff) >>> 0;
  }
});
