// Wooting RGB protocol (60HE+ and the other ARM-firmware boards).
//
// Facts from WootingKb/wooting-rgb-sdk (MPL-2.0), re-expressed:
//   * src/wooting-usb.c, walk_hid_devices(): a board is opened on the vendor collection with
//     usage page 0x1337 (AVR) or 0xFF55 (ARM). The 60HE+ (0x1322) is ARM, so 0xFF55.
//   * wooting_usb_send_feature_buff(): an 8-byte FEATURE report on report id 1 holds
//     [1, 0xD1, 0xDA, command, parameter3, parameter2, parameter1, parameter0].
//   * wooting-usb.h: command 33 = color init, 32 = reset all; WOOTING_RAW_COLORS_REPORT = 11.
//   * wooting_usb_send_buffer_v3(): report id 5, 2046 data bytes + report id, magic 0xD1 0xDA,
//     report id 11, then the 6 x 21 matrix of little-endian RGB565 values.
//   * wooting_rgb-sdk.c, encodeColor(): RRRRRGGGGGGBBBBB packed as
//     ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | ((b & 0xF8) >> 3).
//   * set_meta_wooting_60he_plus(): 6 rows, 14 matrix columns; columns 14-20 do not exist.
//
// Only the vendor collection is ever used. The analog (0xFF53) and the generic-desktop /
// consumer-control collections are input-only and are never opened here.

/** Command-capable collection on ARM firmware (the 60HE+). */
export const WOOTING_CONFIG_USAGE_PAGE = 0xff55;
export const WOOTING_CONFIG_USAGE = 0x0001;

export const WOOTING_FEATURE_REPORT_ID = 1;
export const WOOTING_COLOR_INIT_COMMAND = 33;
export const WOOTING_RESET_ALL_COMMAND = 32;
export const WOOTING_RAW_COLORS_REPORT = 11;

export const WOOTING_RGB_REPORT_ID = 5;
/** Report id + 2046 payload bytes: the largest report of the 0xFF55 collection. */
export const WOOTING_RGB_REPORT_LENGTH = 2047;
/** Data bytes the firmware reads for the full matrix (6 x 21 x 2). */
export const WOOTING_RGB_COLS = 21;
export const WOOTING_RGB_ROWS = 6;
/** 60HE+ matrix columns; the SDK only fills up to max_columns. */
export const WOOTING_60HE_PLUS_COLS = 14;

export type WootingRgb = readonly [number, number, number];
export type WootingInterface = { path: string; interface: number; usagePage?: number; usage?: number };

/** The ARM config collection to open, or null. Never returns a non-vendor page. */
export function pickWootingInterface<T extends WootingInterface>(ifaces: readonly T[]): T | null {
  const vendors = ifaces.filter((i) => i.usagePage === WOOTING_CONFIG_USAGE_PAGE);
  // usage 0x0001 is the application collection the SDK opens; some OSes omit usage, so accept that too.
  const applications = vendors.filter((i) => i.usage === undefined || i.usage === WOOTING_CONFIG_USAGE);
  return applications.find((i) => i.interface === 2) ?? applications[0] ?? vendors.find((i) => i.interface === 2) ?? vendors[0] ?? null;
}

/** The 8-byte FEATURE frame of the command channel (arguments are sent last-to-first, as in the SDK). */
export function featureCommand(command: number, p0 = 0, p1 = 0, p2 = 0, p3 = 0): Uint8Array {
  return Uint8Array.from([WOOTING_FEATURE_REPORT_ID, 0xd1, 0xda, command & 0xff, p3 & 0xff, p2 & 0xff, p1 & 0xff, p0 & 0xff]);
}

/** RGB888 -> RGB565, the SDK's encodeColor(). */
export function encodeRgb565([r, g, b]: WootingRgb): number {
  const red = Math.max(0, Math.min(255, Math.round(r)));
  const green = Math.max(0, Math.min(255, Math.round(g)));
  const blue = Math.max(0, Math.min(255, Math.round(b)));
  return (((red & 0xf8) << 8) | ((green & 0xfc) << 3) | ((blue & 0xf8) >> 3)) & 0xffff;
}

/** Scale a colour by a 0-100 brightness value, clamped. */
export function scaleRgb(rgb: WootingRgb, brightness: number): WootingRgb {
  const percent = Number.isFinite(brightness) ? Math.max(0, Math.min(100, brightness)) : 100;
  const k = percent / 100;
  return [Math.round(rgb[0] * k), Math.round(rgb[1] * k), Math.round(rgb[2] * k)];
}

/** #rgb / #rrggbb / rrggbb -> [r, g, b]. Returns null for anything else. */
export function parseHexColor(value: string): WootingRgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/**
 * Full-board frame for report id 5: 4-byte header + 6 x 21 RGB565 values, zero padded to the
 * 2046-byte report payload. `colors` is row-major over the *existing* columns (`cols`); the
 * remaining matrix positions stay black, as in the SDK's matrix fill.
 */
export function buildRgbBuffer(colors: readonly WootingRgb[], cols = WOOTING_60HE_PLUS_COLS): Uint8Array {
  const out = new Uint8Array(WOOTING_RGB_REPORT_LENGTH);
  out[0] = WOOTING_RGB_REPORT_ID;
  out[1] = 0xd1;
  out[2] = 0xda;
  out[3] = WOOTING_RAW_COLORS_REPORT;
  for (let row = 0; row < WOOTING_RGB_ROWS; row++) {
    for (let col = 0; col < cols && col < WOOTING_RGB_COLS; col++) {
      const color: WootingRgb = colors[row * cols + col] ?? [0, 0, 0];
      const value = encodeRgb565(color);
      const at = 4 + (row * WOOTING_RGB_COLS + col) * 2;
      out[at] = value & 0xff;
      out[at + 1] = (value >> 8) & 0xff;
    }
  }
  return out;
}

/** Uniform frame used by the static/off controls. */
export function solidRgbBuffer(color: WootingRgb, cols = WOOTING_60HE_PLUS_COLS): Uint8Array {
  return buildRgbBuffer(new Array(WOOTING_RGB_ROWS * cols).fill(color) as WootingRgb[], cols);
}
