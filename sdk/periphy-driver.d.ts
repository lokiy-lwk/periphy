// Types for device pack scripts (devices/<vendor>/<model>/driver.js). Reference them at the top of driver.js:
//   /** @type {import('../../../sdk/periphy-driver').DriverPlugin} */
//   module.exports = { ... };
// Editors (VS Code etc.) then autocomplete every hook, dev.* call and setting value. Guide: docs/PLUGINS.md.
// Keep in step with src/main/devices/plugins/api.ts.

export type SettingValue =
  | number | boolean | string
  /** headset.eq */
  | { presetId: string | null; name: string; bands: Array<{ enabled: boolean; type: string; frequency: number; gain: number; q: number }>; preamp?: number }
  /** mouse.dpi */
  | { stages: Array<{ dpi: number; color: string }>; active: number }
  /** lighting.zones, lighting.perKey (key id -> '#rrggbb', ids from the keyboard layout: esc, f1, a, space, numenter...) */
  | { zones: Record<string, string> }
  /** buttons remap */
  | { bindings: Array<{ input: string; action: string }> };

export interface Transport {
  /** Vendor-defined HID usage page of the control interface, 0xFF00-0xFFFF (required; 0x01 and 0x0C are never opened). */
  usagePage: number;
  usage?: number;
  /** USB interface number (tiebreaker when several collections match). */
  interface?: number;
  /** Other vendor pages that must never be opened (firmware-update channels, ...). */
  denyUsagePages?: number[];
}

export interface CustomSetting {
  /** Unique key, e.g. "lightBar" or "mic.boost". Do not reuse keys of the feature templates. */
  key: string;
  label: string;
  kind: 'slider' | 'toggle' | 'select' | 'color' | 'readonly';
  /** Section on the device page: Audio, Microphone, Lighting, Performance, Power, Wireless, Buttons, Device... */
  group?: string;
  min?: number; max?: number; step?: number; unit?: string;
  options?: Array<{ value: string | number; label: string }>;
  default: SettingValue;
  description?: string;
  order?: number;
  /** 'device': live state (sent at once, never stored in profiles). */
  scope?: 'profile' | 'device';
}

export interface CustomAction { id: string; label: string; group?: string; description?: string; confirm?: string }

export interface Hid {
  /** Output report; bytes[0] = report id (0 if the device has none). */
  write(bytes: number[] | Uint8Array): Promise<void>;
  /** SET_FEATURE; bytes[0] = report id. */
  sendFeature(bytes: number[] | Uint8Array): Promise<void>;
  /** GET_FEATURE (length includes the report id). Always allowed. */
  getFeature(reportId: number, length: number): Promise<Uint8Array>;
  /** Send, then wait for the first input report matching `match` (byte prefix or predicate). null on timeout (default 500 ms). */
  request(bytes: number[] | Uint8Array, opts?: { match?: number[] | ((r: Uint8Array) => boolean); timeoutMs?: number; feature?: boolean }): Promise<Uint8Array | null>;
}

export interface Device {
  readonly vendorId: number;
  readonly productId: number;
  readonly name: string;
  /** Experimental mode. Writes from apply()/action() throw a "held back" error without it (unless the pack is verified). */
  readonly experimental: boolean;
  readonly hid: Hid;
  emit: {
    /** Report a value read from the device (only keys the device declares). */
    setting(key: string, value: SettingValue): void;
    status(patch: { connected?: boolean; connection?: 'usb' | 'wireless' | 'bluetooth' | 'offline' | 'unknown'; battery?: number | null; charging?: boolean | null; extra?: Record<string, string | number | boolean | null> }): void;
    /** A button or event on the device (shown in the OSD/diagnostics; macro bindings can react to it). */
    button(name: string, value?: unknown): void;
  };
  log(...parts: unknown[]): void;
  sleep(ms: number): Promise<void>;
  store: { get(key: string): unknown; set(key: string, value: unknown): void };
  util: {
    hex(bytes: ArrayLike<number>): string;
    bytes(length: number, fill?: number): number[];
    clamp(n: number, min: number, max: number): number;
    u16le(n: number): number[]; u16be(n: number): number[]; s16le(n: number): number[];
    readU16le(b: ArrayLike<number>, at: number): number; readU16be(b: ArrayLike<number>, at: number): number;
    rgb(hex: string): [number, number, number];
    toHexColor(r: number, g: number, b: number): string;
    xor(b: ArrayLike<number>, from?: number, to?: number): number;
    sum8(b: ArrayLike<number>, from?: number, to?: number): number;
    crc8(b: ArrayLike<number>, poly?: number, init?: number): number;
    crc16ccitt(b: ArrayLike<number>, init?: number): number;
    crc32(b: ArrayLike<number>): number;
  };
}

export interface DriverPlugin {
  transport: Transport;
  /** Settings beyond the feature templates listed in device.json "features" (those are declared there, not here). */
  settings?: CustomSetting[];
  actions?: CustomAction[];
  /** Call read() this often while connected (ms, >= 250; 0 = only on connect and status polls). */
  pollMs?: number;
  /** After the HID collection is open: handshake, wake-up, mode select. Writes here are status queries (not gated). */
  connect?(dev: Device): void | Promise<void>;
  /** Read state: battery, current DPI, firmware... Report it with dev.emit.*. Writes here are queries (not gated). */
  read?(dev: Device): void | Promise<void>;
  /** Send one setting. `all` holds every current value (handy when one report carries several settings). Gated. */
  apply?(dev: Device, key: string, value: SettingValue, all: Record<string, SettingValue>): void | Promise<void>;
  /** Run an action declared in `actions`. Gated. */
  action?(dev: Device, id: string): void | Promise<void>;
  /** Unsolicited input reports (button presses, battery events...). */
  onReport?(dev: Device, report: Uint8Array): void | Promise<void>;
  disconnect?(dev: Device): void | Promise<void>;
}
