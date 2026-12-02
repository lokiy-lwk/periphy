// Logitech mice and keyboards over HID++ 2.0 ("builtin:logitech-hidpp").
//
// One driver for every pack with driver { "type": "builtin", "id": "builtin:logitech-hidpp", "options": {...} }.
// HID++ needs a request/reply exchange with a feature-index lookup (feature 0x0000), which the JSON protocol
// engine cannot express; the framing and command builders live in ../logitech/hidpp.ts (pure) and the transport
// in ../logitech/link.ts (vendor usage page only).
//
// Settings come from the pack's "features" (mouse.dpi, mouse.liftOff, mouse.pollingRate, keyboard.pollingRate,
// lighting.rgb, lighting.perKey, status.battery, status.firmware, device.name). Which features exist is decided by the device:
// the driver looks them up through the root feature and only describes what it found. 0x2202 devices report
// both DPI axes and an optional LOW/MEDIUM/HIGH lift-off level; mouse.liftOff is hidden when the device does
// not report the LOD capability bit.
//
// Gates:
//   * reads (battery, DPI, polling rate, brightness, firmware version, device name, feature discovery) are pure
//     GET functions and run as soon as the device is connected;
//   * every write (DPI, lift-off distance, polling rate, lighting, LED host control, brightness) needs Experimental mode; without it
//     the value is kept and reported as deferred, and nothing is sent;
//   * a "wired" pack (options.wireless=false) addresses the device directly with soft index options.deviceIndex
//     (default 1), falling back to the receiver question; a "receiver" pack (options.wireless=true) asks the
//     receiver which soft indices have a device connected first (root fn 0 with 0xff 0xff, params[1] = connection
//     bitmap) and then confirms each with a root lookup.
// Nothing was verified on hardware: every pack using this driver stays "experimental".
import type { DeviceStatus, DpiStagesValue, SetResult, SettingDescriptor, SettingValue } from '../../../shared/types';
import { isDpiStages } from '../../../shared/categories';
import { expandFeatures, type FeatureRef } from '../../../shared/features';
import { Emitter, Watcher, offlineStatus, type DetectedHardware, type DeviceDriver, type DriverContext, type DriverEvent, type DriverFactory } from '../driver';
import { openHidppLink, type HidppLink } from '../logitech/link';
import {
  COLOR_EFFECTS, FEATURES, FEATURE_NAMES, HIDPP_ERRORS, RECEIVER_INDEX, activeDpi, batteryStatusReading, batteryVoltageReading,
  brightnessInfoFromReply, brightnessLevelFromReply, clampDpi, classicDpiFromReply, classicReportRateFromReply, classicReportRates,
  colorZoneCount, decodeNameBytes, deviceNameChunk, deviceNameCount, errorFromReply, estimatePercentFromVoltage,
  extendedDpiCaps, extendedDpiState, extendedReportRateFromReply, extendedReportRates, featureIndexFromReply, firmwareEntityCount,
  firmwareEntityFromReply, frame, friendlyNameChunk, friendlyNameCount, isForbiddenFeature, isSupportedFeature, ledRecord, parseDpiList,
  setBrightnessLevel, setClassicReportRate, setDpi, setExtendedReportRate, setLedControl, setRgbStaticEffect, setRgbSwControl,
  registerRead, setZoneEffect, unifiedBatteryStatus, unifiedBatteryTime, type ColorEffect, type HidppFrame,
  PER_KEY_BITMAP_CHUNKS, perKeyBitmapChunk, perKeyBitmapParams, perKeyZoneIds, perKeyZoneForKey, planPerKeyFrame, scaleRgb,
  type Rgb
} from '../logitech/hidpp';

export interface LogitechHidppOptions {
  /** Soft device index when the pack is a wired device (default 1). Receivers find their device themselves. */
  deviceIndex: number;
  /** True for a receiver pack: the settings are written to the paired device, not the receiver. */
  wireless: boolean;
  /** Receiver family used to enumerate paired devices. Null = Lightspeed-style HID++ 2.0 connection query. */
  receiver: 'bolt' | 'unifying' | null;
  /** hidraw interface number hint used on Linux; null = first vendor collection. */
  interface: number | null;
}
export interface LogitechHidppIdentity { id: string; name: string; model: string; category: 'mouse' | 'keyboard'; features: FeatureRef[] }
export type LogitechOpener = (hw: DetectedHardware, o: LogitechHidppOptions) => Promise<HidppLink>;

const defaultOpener: LogitechOpener = (hw, o) => openHidppLink(hw.interfaces, o.interface);

const BRIGHTNESS_KEY = 'lighting.brightness';
const MAX_ZONES = 8;

/** What the device turned out to support, from the root feature lookup. */
interface Capabilities {
  devIndex: number;
  /** True when the device answered through a Lightspeed receiver (soft index found by the receiver). */
  viaReceiver: boolean;
  /** feature id -> feature index (0 = absent). */
  index: Record<number, number>;
  dpi: '2201' | '2202' | null;
  dpiMin: number;
  dpiMax: number;
  dpiStep: number;
  /** 0x2202 capabilities. */
  dpiY: boolean;
  dpiLod: boolean;
  /** 0x2202 Y-axis range, when the device reports it (direction 1 DPI list). */
  dpiYMin: number;
  dpiYMax: number;
  dpiYStep: number;
  /** Last 0x2202 read: both axes and the lift-off level (0 low, 1 medium, 2 high). */
  dpiXCurrent: number;
  dpiYCurrent: number;
  dpiLodCurrent: number;
  reportRate: 'classic' | 'extended' | null;
  rates: number[];
  lighting: 'color-led' | 'rgb-effects' | null;
  zoneCount: number;
  /** 0x8081 reported at least one addressable key zone. */
  perKey: boolean;
  /** Key zone ids the 0x8081 bitmap reports (1..254). */
  perKeyZones: number[];
  /** 0x8040 BRIGHTNESS_CONTROL range, when the device reports it. */
  brightness: { min: number; max: number } | null;
  battery: boolean;
  name: string | null;
  protocol: string | null;
  /** 0x8071: host control claimed by this session (released on disconnect). */
  rgbClaimed: boolean;
  /** 0x8070: LED control claimed by this session (released on disconnect). */
  ledClaimed: boolean;
}

export class LogitechHidppDriver implements DeviceDriver {
  readonly id: string;
  readonly driverId: string;
  readonly name: string;
  readonly model: string;
  readonly vendorId: number;
  readonly productId: number;
  readonly mock = false;
  readonly experimental = true;
  readonly protocolSource = 'Logitech HID++ 2.0 (Solaar GPL-2.0-or-later, libratbag MIT facts); not verified on hardware';
  readonly category: 'mouse' | 'keyboard';
  readonly imageKey: 'mouse' | 'keyboard-full';

  private link: HidppLink | null = null;
  private caps: Capabilities | null = null;
  private status: DeviceStatus = offlineStatus();
  private settings: Record<string, SettingValue> = {};
  private events = new Emitter<DriverEvent>();
  private queue: Promise<unknown> = Promise.resolve();
  private descriptorsCached: SettingDescriptor[] = [];
  /** Battery and DPI refresh every 30 s (pure GET functions); DPI-button presses then show up in the app. */
  private watcher = new Watcher(() => this.poll(), (m) => this.events.emit({ type: 'error', message: `HID++ polling: ${m}` }), 30000);

  constructor(private ident: LogitechHidppIdentity, private hw: DetectedHardware, private ctx: DriverContext, private opts: LogitechHidppOptions, private open: LogitechOpener = defaultOpener) {
    this.id = hw.key;
    this.driverId = `builtin:logitech-hidpp:${ident.id}`;
    this.name = ident.name;
    this.model = ident.model;
    this.vendorId = hw.vendorId;
    this.productId = hw.productId;
    this.category = ident.category;
    this.imageKey = ident.category === 'keyboard' ? 'keyboard-full' : 'mouse';
    for (const d of expandFeatures(ident.features, { category: ident.category }).descriptors) {
      this.settings[d.key] = d.default;
    }
    this.descriptorsCached = this.descriptorsFor();
  }

  /* ------------------------------------------------------------------ gates & plumbing */

  private canWrite(): boolean { return this.ctx.experimental(); }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => undefined);
    return p;
  }

  private setStatus(patch: Partial<DeviceStatus>, extra: DeviceStatus['extra'] = {}): void {
    this.status = { ...this.status, ...patch, extra: { ...this.status.extra, ...extra }, updatedAt: Date.now() };
    this.events.emit({ type: 'status', status: this.status });
  }

  private fromDevice(key: string, value: SettingValue): void {
    if (!(key in this.settings)) return;
    if (JSON.stringify(this.settings[key]) === JSON.stringify(value)) return;
    this.settings[key] = value;
    this.events.emit({ type: 'setting', key, value, source: 'device' });
  }

  /**
   * One request on the current link, addressed to a feature id. The feature index comes from the root lookup;
   * anything not looked up, forbidden (RESET / bootloader range) or unknown is refused here.
   */
  private async call(devIndex: number, featureId: number, fn: number, params: number[] = []): Promise<HidppFrame> {
    if (isForbiddenFeature(featureId) || !isSupportedFeature(featureId)) throw new Error(`HID++ feature 0x${featureId.toString(16)} is never sent`);
    if (!this.link) throw new Error('HID++ device not open');
    const fi = this.featureIndex(featureId);
    return this.link.request(frame(devIndex, fi, fn, params));
  }

  private featureIndex(featureId: number): number {
    const fi = this.caps?.index[featureId] ?? 0;
    if (!fi) throw new Error(`HID++ ${FEATURE_NAMES[featureId] ?? featureId} is not available on this device`);
    return fi;
  }

  /** A write: any reply that is not an error is the device's acknowledgement — never claim more than that. */
  private async write(devIndex: number, featureId: number, fn: number, params: number[]): Promise<string> {
    const r = await this.call(devIndex, featureId, fn, params);
    const err = errorFromReply(r);
    if (err !== null) throw new Error(`the device refused the command (HID++ error ${err}: ${HIDPP_ERRORS[err] ?? 'unknown'})`);
    return hex(frame(devIndex, this.featureIndex(featureId), fn, params));
  }

  /* ------------------------------------------------------------------ connect / discovery */

  async connect(): Promise<void> {
    this.setStatus({ connected: true, connection: this.opts.wireless ? 'wireless' : 'usb' });
    await this.ensureLink();
  }

  private async ensureLink(): Promise<void> {
    if (this.link) return;
    let opened: HidppLink | null = null;
    try {
      opened = await this.open(this.hw, this.opts);
      this.link = opened;
      await this.serial(() => this.discover());
      this.watcher.start();
    } catch (e) {
      await opened?.close().catch(() => undefined);
      if (this.link === opened) this.link = null;
      this.caps = null;
      this.setStatus({}, { control: `unavailable: ${(e as Error).message}` });
    }
  }

  /** Feature-index lookup (root 0x0000 fn 0), then one probe per feature the pack declares. */
  private async discover(): Promise<void> {
    const link = this.link;
    if (!link) throw new Error('HID++ device not open');
    const found = await this.findDevice();
    const devIndex = found.index;
    const index: Record<number, number> = {};
    const caps: Capabilities = {
      devIndex, viaReceiver: found.viaReceiver, index, dpi: null, dpiMin: 100, dpiMax: 0, dpiStep: 1, dpiY: false, dpiLod: false,
      dpiYMin: 100, dpiYMax: 0, dpiYStep: 1, dpiXCurrent: 0, dpiYCurrent: 0, dpiLodCurrent: 0,
      reportRate: null, rates: [], lighting: null, zoneCount: 0, perKey: false, perKeyZones: [], brightness: null, battery: false,
      name: null, protocol: null, rgbClaimed: false, ledClaimed: false
    };
    this.caps = caps;
    // Root is always at feature index 0; every other feature is asked for its index first.
    const probe = async (featureId: number): Promise<number> => {
      if (isForbiddenFeature(featureId) || featureId === FEATURES.ROOT) return 0;
      const r = await link.request(frame(devIndex, FEATURES.ROOT, 0, [featureId >> 8, featureId & 0xff]));
      if (errorFromReply(r) !== null) return 0;
      return featureIndexFromReply(r);
    };
    for (const id of this.wanted()) {
      try { index[id] = await probe(id); } catch (e) { index[id] = 0; this.ctx.log(`hidpp: ${FEATURE_NAMES[id] ?? id}: ${(e as Error).message}`); }
    }
    caps.protocol = await this.readProtocol(devIndex);
    if (index[FEATURES.DEVICE_NAME] || index[FEATURES.DEVICE_FRIENDLY_NAME]) {
      try { caps.name = await this.readName(devIndex); } catch { /* optional */ }
    }
    await this.readDpiCaps(devIndex);
    await this.readRateCaps(devIndex);
    await this.readLightingCaps(devIndex);
    caps.battery = !!(index[FEATURES.UNIFIED_BATTERY] || index[FEATURES.BATTERY_STATUS] || index[FEATURES.BATTERY_VOLTAGE]);
    if (caps.protocol) this.fromDevice('status.firmware', caps.protocol);
    await this.readFirmware(devIndex);
    if (caps.name) this.fromDevice('status.deviceName', caps.name);
    this.setStatus({ connected: true, connection: caps.viaReceiver ? 'wireless' : 'usb' }, {
      control: 'on', deviceIndex: devIndex, protocol: caps.protocol ?? '', deviceName: caps.name ?? '',
      features: Object.keys(index).filter((k) => index[Number(k)]).map((k) => FEATURE_NAMES[Number(k)] ?? k).join(', ')
    });
    // First read: show what the device has, so the Default profile mirrors it.
    await this.readAll();
  }

  /** Feature ids to look up: the basic device info plus whatever the pack declares settings for. */
  private wanted(): number[] {
    const keys = new Set(Object.keys(this.settings));
    const f: number[] = [FEATURES.FEATURE_SET, FEATURES.DEVICE_NAME, FEATURES.DEVICE_FRIENDLY_NAME];
    if (keys.has('dpi') || keys.has('liftOff')) f.push(FEATURES.EXTENDED_ADJUSTABLE_DPI, FEATURES.ADJUSTABLE_DPI);
    if (keys.has('pollingRate')) f.push(FEATURES.REPORT_RATE, FEATURES.EXTENDED_REPORT_RATE);
    if ([...keys].some((k) => k.startsWith('lighting.'))) {
      f.push(FEATURES.COLOR_LED_EFFECTS, FEATURES.RGB_EFFECTS, FEATURES.BRIGHTNESS_CONTROL);
      if (this.ident.category === 'keyboard') f.push(FEATURES.PER_KEY_LIGHTING_V2);
    }
    if (keys.has('status.battery')) f.push(FEATURES.UNIFIED_BATTERY, FEATURES.BATTERY_STATUS, FEATURES.BATTERY_VOLTAGE);
    if (keys.has('status.firmware')) f.push(FEATURES.DEVICE_FW_VERSION);
    return [...new Set(f)];
  }

  /**
   * Find the soft index to address. A wired device answers directly at options.deviceIndex. Behind a
   * Lightspeed receiver the paired device usually sits at 1 too, so try the direct index first and then ask the
   * receiver which indices are connected (root fn 0 with 0xff 0xff: params[1] is the connection bitmap, params[2]
   * the pairing count). Bolt/Unifying receivers use HID++ 1.0 pairing registers instead: register 0x2B5 with
   * sub-register 0x50+n (Bolt) or 0x20+n-1 (Unifying), whose reply carries the paired WPID. Each candidate is
   * confirmed with a HID++ 2.0 root lookup before use. Both orders are tried so a pack that lists a dongle and
   * the cabled device works either way round.
   */
  private async findDevice(): Promise<{ index: number; viaReceiver: boolean }> {
    const direct = async (): Promise<number | null> => (await this.deviceAnswers(this.opts.deviceIndex) ? this.opts.deviceIndex : null);
    const receiver = async (): Promise<number | null> => {
      const r = await this.link!.request(frame(RECEIVER_INDEX, FEATURES.ROOT, 0, [0xff, 0xff]));
      const connected = r.params[1];
      for (let idx = 1; idx <= 6; idx++) {
        if (!(connected & (1 << (idx - 1)))) continue;
        if (await this.deviceAnswers(idx)) return idx;
      }
      return null;
    };
    const viaRegisters = async (kind: 'bolt' | 'unifying'): Promise<number | null> => {
      for (let n = 1; n <= 6; n++) {
        const info = await this.readRegister(0x2b5, [kind === 'bolt' ? 0x50 + n : 0x20 + n - 1]);
        if (!info) continue;
        // Bolt: WPID = bytes [3],[2]; Unifying/Nano/Lightspeed: bytes [3:5]. Empty slots answer zeroes.
        const wpid = kind === 'bolt' ? (info[3] || info[2]) : (info[3] || info[4]);
        if (!wpid) continue;
        if (await this.deviceAnswers(n)) return n;
      }
      return null;
    };
    if (this.opts.wireless) {
      const ridx = this.opts.receiver ? await viaRegisters(this.opts.receiver).catch(() => null) : await receiver().catch(() => null);
      if (ridx !== null) return { index: ridx, viaReceiver: true };
      const didx = await direct();
      if (didx !== null) return { index: didx, viaReceiver: false };
      throw new Error('HID++: no paired device answered on the receiver (power the device on or re-pair it)');
    }
    const didx = await direct();
    if (didx !== null) return { index: didx, viaReceiver: false };
    const ridx = this.opts.receiver ? await viaRegisters(this.opts.receiver).catch(() => null) : await receiver().catch(() => null);
    if (ridx !== null) return { index: ridx, viaReceiver: true };
    throw new Error(`HID++: no device at soft index ${this.opts.deviceIndex}`);
  }

  /** Confirm that a HID++ 2.0 device answers at this soft index (root feature lookup of feature 0x0001). */
  private async deviceAnswers(idx: number): Promise<boolean> {
    try {
      const r = await this.link!.request(frame(idx, FEATURES.ROOT, 0, [0x00, 0x01]));
      return errorFromReply(r) === null && featureIndexFromReply(r) !== 0;
    } catch { return false; }
  }

  /** One HID++ 1.0 register read on the receiver; null on an error reply (0x8f) or a transport error. */
  private async readRegister(register: number, params: number[] = []): Promise<Uint8Array | null> {
    try {
      const r = await this.link!.request(registerRead(register, params));
      return r.featureIndex === 0x8f ? null : r.params;
    } catch { return null; }
  }

  /** Read-only: feature 0x0001 fn 0 returns the HID++ protocol version (major, minor) - not firmware. */
  private async readProtocol(devIndex: number): Promise<string | null> {
    if (!this.caps?.index[FEATURES.FEATURE_SET]) return null;
    try {
      const r = await this.call(devIndex, FEATURES.FEATURE_SET, 0);
      return `HID++ 2.0 (${r.params[0]}.${r.params[1]})`;
    } catch { return null; }
  }

  /**
   * 0x0003 DEVICE_FW_VERSION (read only): fn 0 getEntityCount, then fn 1 getEntityInfo(index) for each entity.
   * The main firmware (level 0) is reported as "NAME version"; other layers are logged only. No function here
   * writes, and the driver has no update/bootloader path.
   */
  private async readFirmware(devIndex: number): Promise<void> {
    const c = this.caps!;
    if (!c.index[FEATURES.DEVICE_FW_VERSION]) return;
    try {
      const count = firmwareEntityCount(await this.call(devIndex, FEATURES.DEVICE_FW_VERSION, 0));
      if (!count) return;
      const entities = [];
      for (let i = 0; i < Math.min(count, 8); i++) {
        entities.push(firmwareEntityFromReply(await this.call(devIndex, FEATURES.DEVICE_FW_VERSION, 1, [i])));
      }
      const main = entities.find((e) => e.level === 0) ?? entities[0];
      for (const e of entities) this.ctx.log(`hidpp: firmware entity ${e.level} ${e.name} ${e.version} (${e.kind})`);
      if (main.name || main.version) this.fromDevice('status.firmware', `${main.name} ${main.version}`.trim());
    } catch { /* optional: some devices answer 0x0003 only in their receiver firmware */ }
  }

  /**
   * 0x0005 DEVICE_NAME fn 0 getCount + fn 1 chunk(offset), or 0x0007 DEVICE_FRIENDLY_NAME with the same
   * pattern (its reply echoes the offset in params[0]). Chunks are 3 bytes in a short reply and up to 16 in a
   * long reply; advance by the bytes actually received so a short chunk never stalls the loop.
   */
  private async readName(devIndex: number): Promise<string | null> {
    const c = this.caps!;
    const bytes: number[] = [];
    if (c.index[FEATURES.DEVICE_NAME]) {
      const count = deviceNameCount(await this.call(devIndex, FEATURES.DEVICE_NAME, 0));
      while (bytes.length < count) {
        const chunk = deviceNameChunk(await this.call(devIndex, FEATURES.DEVICE_NAME, 1, [bytes.length]));
        if (!chunk.length) break;
        bytes.push(...chunk);
      }
    } else if (c.index[FEATURES.DEVICE_FRIENDLY_NAME]) {
      const count = friendlyNameCount(await this.call(devIndex, FEATURES.DEVICE_FRIENDLY_NAME, 0));
      while (bytes.length < count) {
        const chunk = friendlyNameChunk(await this.call(devIndex, FEATURES.DEVICE_FRIENDLY_NAME, 1, [bytes.length]));
        if (!chunk.length) break;
        bytes.push(...chunk);
      }
    }
    const name = decodeNameBytes(bytes);
    return name || null;
  }

  /**
   * DPI ranges. 0x2201 fn 1 getSensorDpiList(sensor) and 0x2202 fn 2 getSensorDpiList(sensor, direction,
   * index) return a big-endian list after a 1-byte (0x2201) or 3-byte (0x2202) prefix. A long list may need
   * several pages (Solaar produce_dpi_list asks page 0, 1, ... and concatenates); page until the list ends or
   * the page cap is reached. 0x2202 fn 1 also says whether Y and LOD are reported.
   */
  private async readDpiCaps(devIndex: number): Promise<void> {
    const c = this.caps!;
    const list = async (featureId: number, extended: boolean, direction = 0): Promise<{ min: number; max: number; step: number } | null> => {
      const offset = extended ? 3 : 1;
      const bytes: number[] = [];
      for (let page = 0; page < 8; page++) {
        const params = extended ? [0, direction, page] : [0, 0, page];
        const r = await this.call(devIndex, featureId, extended ? 2 : 1, params);
        const chunk = r.params.slice(offset);
        if (!chunk.length) break;
        bytes.push(...chunk);
        if (chunk.length < 2 || (chunk[chunk.length - 1] === 0 && chunk[chunk.length - 2] === 0)) break;
      }
      const parsed = parseDpiList(bytes, 0);
      return parsed ? { min: parsed.first, max: parsed.last, step: parsed.step } : null;
    };
    if (c.index[FEATURES.ADJUSTABLE_DPI]) {
      c.dpi = '2201';
      try {
        const info = await list(FEATURES.ADJUSTABLE_DPI, false);
        if (info) { c.dpiMin = info.min; c.dpiMax = info.max; c.dpiStep = info.step; }
      } catch { /* keep the pack's range */ }
    } else if (c.index[FEATURES.EXTENDED_ADJUSTABLE_DPI]) {
      c.dpi = '2202';
      try {
        const caps = extendedDpiCaps(await this.call(devIndex, FEATURES.EXTENDED_ADJUSTABLE_DPI, 1, [0]));
        c.dpiY = caps.y;
        c.dpiLod = caps.lod;
      } catch { /* optional */ }
      try {
        const info = await list(FEATURES.EXTENDED_ADJUSTABLE_DPI, true, 0);
        if (info) { c.dpiMin = info.min; c.dpiMax = info.max; c.dpiStep = info.step; }
      } catch { /* keep the pack's range */ }
      if (c.dpiY) {
        try {
          const info = await list(FEATURES.EXTENDED_ADJUSTABLE_DPI, true, 1);
          if (info) { c.dpiYMin = info.min; c.dpiYMax = info.max; c.dpiYStep = info.step; }
        } catch { /* the X range remains the fallback for Y */ }
      }
    }
  }

  private async readRateCaps(devIndex: number): Promise<void> {
    const c = this.caps!;
    if (c.index[FEATURES.REPORT_RATE]) {
      c.reportRate = 'classic';
      try { c.rates = classicReportRates(await this.call(devIndex, FEATURES.REPORT_RATE, 0)); } catch { /* keep pack rates */ }
    } else if (c.index[FEATURES.EXTENDED_REPORT_RATE]) {
      c.reportRate = 'extended';
      // fn 1 (0x10) getReportRateList, a 16-bit bitmap; fn 2 (0x20) getReportRate, fn 3 (0x30) set.
      try { c.rates = extendedReportRates(await this.call(devIndex, FEATURES.EXTENDED_REPORT_RATE, 1)); } catch { /* keep pack rates */ }
    }
    if (!c.rates.length) c.rates = this.packRates();
  }

  /**
   * Lighting. 0x8070 zones can be driven directly (libratbag set_zone_effect) after the host claims LED
   * control (fn 0x80). 0x8071 static effects need host control first (fn 0x50) and the device's per-slot
   * parameter order; only a static colour is encoded. Brightness is its own feature, 0x8040: getInfo gives
   * the min/max level, fn 0x10 reads it and fn 0x20 writes it.
   */
  private async readLightingCaps(devIndex: number): Promise<void> {
    const c = this.caps!;
    if (c.index[FEATURES.COLOR_LED_EFFECTS]) {
      c.lighting = 'color-led';
      try {
        c.zoneCount = Math.min(MAX_ZONES, colorZoneCount(await this.call(devIndex, FEATURES.COLOR_LED_EFFECTS, 0)));
      } catch {
        c.lighting = null;
        c.zoneCount = 0;
      }
    } else if (c.index[FEATURES.RGB_EFFECTS]) {
      c.lighting = 'rgb-effects';
      try { await this.call(devIndex, FEATURES.RGB_EFFECTS, 0, [0xff, 0xff, 0x00]); } catch { c.lighting = null; }
    }
    if (c.index[FEATURES.BRIGHTNESS_CONTROL]) {
      try { c.brightness = brightnessInfoFromReply(await this.call(devIndex, FEATURES.BRIGHTNESS_CONTROL, 0)); } catch { c.brightness = null; }
    }
    if (c.index[FEATURES.PER_KEY_LIGHTING_V2] && this.ident.category === 'keyboard') {
      try {
        const bitmap: number[] = [];
        for (let page = 0; page < PER_KEY_BITMAP_CHUNKS; page++) {
          bitmap.push(...perKeyBitmapChunk(await this.call(devIndex, FEATURES.PER_KEY_LIGHTING_V2, 0, perKeyBitmapParams(page))));
        }
        c.perKeyZones = perKeyZoneIds(bitmap);
        c.perKey = c.perKeyZones.length > 0;
        if (c.perKey && !('lighting.keys' in this.settings)) this.settings['lighting.keys'] = { zones: {} };
      } catch (e) {
        c.perKey = false;
        this.ctx.log(`hidpp: per-key lighting: ${(e as Error).message}`);
      }
    }
  }

  /** Board layout for the per-key editor; the pack can override it with its lighting.perKey params. */
  private perKeyBoard(): 'full' | 'tkl' {
    const declared = this.ident.features.find((f) => f.id === 'lighting.perKey')?.params as { board?: string } | undefined;
    if (declared?.board === 'full' || declared?.board === 'tkl') return declared.board;
    return /tkl/i.test(this.ident.name) ? 'tkl' : 'full';
  }

  /** Polling rates the pack declares (the device's own list replaces them once discovery has run). */
  private packRates(): number[] {
    const d = this.descriptorsCached.find((x) => x.key === 'pollingRate');
    return (d?.options ?? []).map((o) => Number(o.value)).filter((n) => Number.isFinite(n) && n > 0);
  }

  /* ------------------------------------------------------------------ reads */

  private async readAll(): Promise<void> {
    if (!this.caps) return;
    await this.readBattery().catch((e) => this.ctx.log(`hidpp: battery: ${(e as Error).message}`));
    await this.readDpi().catch((e) => this.ctx.log(`hidpp: DPI: ${(e as Error).message}`));
    await this.readPolling().catch(() => undefined);
    await this.readBrightness().catch(() => undefined);
  }

  private async readBattery(): Promise<void> {
    const c = this.caps!;
    const i = c.index;
    let percent: number | null = null;
    let charging: boolean | null = null;
    let state = 'unknown';
    if (i[FEATURES.UNIFIED_BATTERY]) {
      const u = unifiedBatteryStatus(await this.call(c.devIndex, FEATURES.UNIFIED_BATTERY, 1));
      percent = u.percent < 0 ? null : u.percent;
      state = u.state;
      try {
        const t = await this.call(c.devIndex, FEATURES.UNIFIED_BATTERY, 3);
        const time = unifiedBatteryTime(t);
        charging = time.charging;
        if (time.minutesUntilFull !== null) this.setStatus({}, { chargeTimeToFullMin: time.minutesUntilFull });
        else if (time.minutesUntilEmpty !== null) this.setStatus({}, { chargeTimeToEmptyMin: time.minutesUntilEmpty });
      } catch { /* optional */ }
    } else if (i[FEATURES.BATTERY_STATUS]) {
      const s = batteryStatusReading(await this.call(c.devIndex, FEATURES.BATTERY_STATUS, 0));
      percent = s.percent < 0 ? null : s.percent;
      charging = s.charging;
      state = s.state;
    } else if (i[FEATURES.BATTERY_VOLTAGE]) {
      const v = batteryVoltageReading(await this.call(c.devIndex, FEATURES.BATTERY_VOLTAGE, 0));
      percent = estimatePercentFromVoltage(v.voltageMv);
      charging = v.charging;
      state = v.charging ? 'recharging' : 'discharging';
    } else {
      return;
    }
    this.setStatus({ battery: percent, charging }, { batteryState: state });
  }

  private async readDpi(): Promise<void> {
    const c = this.caps!;
    let dpi = 0;
    if (c.dpi === '2201') dpi = classicDpiFromReply(await this.call(c.devIndex, FEATURES.ADJUSTABLE_DPI, 2));
    else if (c.dpi === '2202') {
      const state = extendedDpiState(await this.call(c.devIndex, FEATURES.EXTENDED_ADJUSTABLE_DPI, 5, [0]));
      dpi = state.x;
      c.dpiXCurrent = state.x;
      c.dpiYCurrent = state.y;
      c.dpiLodCurrent = state.lod;
      if (c.dpiLod && 'liftOff' in this.settings) this.fromDevice('liftOff', state.lod + 1);
    }
    if (!(dpi > 0) || !('dpi' in this.settings)) return;
    const cur = this.settings.dpi;
    if (!isDpiStages(cur)) return;
    const active = Math.min(cur.active, cur.stages.length - 1);
    if (cur.stages[active]?.dpi === dpi) return;
    this.fromDevice('dpi', { ...cur, stages: cur.stages.map((s, k) => (k === active ? { ...s, dpi } : s)) } as DpiStagesValue);
  }

  private async readPolling(): Promise<void> {
    const c = this.caps!;
    let hz = 0;
    if (c.reportRate === 'classic') hz = classicReportRateFromReply(await this.call(c.devIndex, FEATURES.REPORT_RATE, 1));
    else if (c.reportRate === 'extended') hz = extendedReportRateFromReply(await this.call(c.devIndex, FEATURES.EXTENDED_REPORT_RATE, 2));
    if (hz > 0) this.fromDevice('pollingRate', hz);
  }

  private async readBrightness(): Promise<void> {
    const c = this.caps!;
    if (!c.brightness || !(BRIGHTNESS_KEY in this.settings)) return;
    try {
      const level = brightnessLevelFromReply(await this.call(c.devIndex, FEATURES.BRIGHTNESS_CONTROL, 1));
      const { min, max } = c.brightness;
      const pct = max > min ? Math.round(((level - min) / (max - min)) * 100) : 100;
      this.fromDevice(BRIGHTNESS_KEY, Math.max(0, Math.min(100, pct)));
    } catch {
      c.brightness = null;
      this.descriptorsCached = this.descriptorsFor();
    }
  }

  private async poll(): Promise<void> {
    if (!this.link || !this.caps) return;
    await this.serial(() => this.readBattery());
    await this.serial(() => this.readDpi());
  }

  /* ------------------------------------------------------------------ lifecycle */

  async disconnect(): Promise<void> {
    this.watcher.stop();
    const l = this.link;
    const c = this.caps;
    this.link = null;
    this.caps = null;
    // Hand the LED pipeline back to the firmware if this session claimed it (Solaar rgb_power.cleanup).
    if (l && c?.rgbClaimed && c.index[FEATURES.RGB_EFFECTS]) {
      try { await l.request(frame(c.devIndex, c.index[FEATURES.RGB_EFFECTS], 5, [...setRgbSwControl(0).subarray(4)])); } catch { /* best effort */ }
    }
    if (l && c?.ledClaimed && c.index[FEATURES.COLOR_LED_EFFECTS]) {
      try { await l.request(frame(c.devIndex, c.index[FEATURES.COLOR_LED_EFFECTS], 8, [...setLedControl(false).subarray(4)])); } catch { /* best effort */ }
    }
    await l?.close().catch(() => undefined);
    this.status = offlineStatus();
    this.events.clear();
  }

  peekStatus(): DeviceStatus { return this.status; }
  describe(): SettingDescriptor[] {
    this.descriptorsCached = this.descriptorsFor();
    return this.descriptorsCached;
  }
  getSettings(): Record<string, SettingValue> { return structuredClone(this.settings); }
  onEvent(l: (e: DriverEvent) => void): () => void { return this.events.on(l); }

  async getStatus(): Promise<DeviceStatus> {
    if (!this.link) await this.ensureLink();
    return this.status;
  }

  /** Descriptors tightened with what the device reported (sensor range, its polling rates, its lighting). */
  private descriptorsFor(): SettingDescriptor[] {
    const c = this.caps;
    const featureRefs = [...this.ident.features];
    if (c?.perKey && !featureRefs.some((f) => f.id === 'lighting.perKey')) featureRefs.push({ id: 'lighting.perKey', params: { board: this.perKeyBoard() } });
    const refs = featureRefs.map((f) => {
      const params: Record<string, unknown> = { ...(f.params ?? {}), experimental: true };
      const overrides: Record<string, Record<string, unknown>> = { ...((params.overrides as Record<string, Record<string, unknown>> | undefined) ?? {}) };
      if (c) {
        if (f.id === 'mouse.dpi' && c.dpiMax > 0) {
          params.max = c.dpiMax;
          params.min = Math.min(Number(params.min ?? c.dpiMin), c.dpiMin);
          const packStep = Number(params.step ?? 1);
          params.step = Math.max(1, c.dpiStep > 1 ? c.dpiStep : packStep);
        }
        if (f.id === 'mouse.liftOff' && !(c.dpi === '2202' && c.dpiLod)) {
          overrides['liftOff'] = { ...(overrides['liftOff'] ?? {}), hidden: true };
        }
        if ((f.id === 'mouse.pollingRate' || f.id === 'keyboard.pollingRate') && c.rates.length) params.rates = c.rates;
        if (f.id === 'lighting.rgb') {
          // Only effects this driver can encode are offered: zone effects for 0x8070, a static colour for 0x8071,
          // plus per-key paint when 0x8081 reports key zones.
          if (c.lighting === null && !c.perKey) {
            for (const k of ['lighting.effect', 'lighting.color', 'lighting.color1', 'lighting.color2', 'lighting.speed']) {
              overrides[k] = { ...(overrides[k] ?? {}), hidden: true };
            }
          } else if (c.lighting === 'rgb-effects' || c.perKey) {
            const raw = c.lighting === 'rgb-effects' ? ['off', 'static'] : Array.isArray(params.effects) ? params.effects as unknown[] : ['off', 'static'];
            const opts = raw.map((o) => (o && typeof o === 'object' ? o as { value: string; label: string } : { value: String(o), label: String(o).charAt(0).toUpperCase() + String(o).slice(1) }));
            if (c.perKey && !opts.some((o) => o.value === 'perKey')) opts.push({ value: 'perKey', label: 'Per key' });
            overrides['lighting.effect'] = { ...(overrides['lighting.effect'] ?? {}), options: opts };
            if (c.lighting === 'rgb-effects') overrides['lighting.speed'] = { ...(overrides['lighting.speed'] ?? {}), hidden: true };
          }
          if (!c.brightness && !(overrides[BRIGHTNESS_KEY] as { hidden?: boolean } | undefined)?.hidden) {
            overrides[BRIGHTNESS_KEY] = { ...(overrides[BRIGHTNESS_KEY] ?? {}), hidden: true };
          }
        }
        if (f.id === 'lighting.perKey' && !c.perKey && !(overrides['lighting.keys'] as { hidden?: boolean } | undefined)?.hidden) {
          overrides['lighting.keys'] = { ...(overrides['lighting.keys'] ?? {}), hidden: true };
        }
      }
      for (const k of Object.keys(overrides)) overrides[k] = { ...overrides[k], scope: 'device' };
      return { id: f.id, params: { ...params, overrides } };
    });
    return expandFeatures(refs, { category: this.ident.category }).descriptors;
  }

  /* ------------------------------------------------------------------ writes */

  private desiredDpi(value: SettingValue): number | string {
    if (!isDpiStages(value) || !value.stages.length) return 'DPI value must be a stage list';
    const c = this.caps;
    const packD = this.ident.features.find((f) => f.id === 'mouse.dpi')?.params as { min?: number; max?: number; step?: number } | undefined;
    // The device's own sensor list wins; the pack's range is the fallback before discovery.
    const known = !!c && c.dpiMax > 0;
    const max = known ? c!.dpiMax : packD?.max ?? 25600;
    const min = known ? c!.dpiMin : packD?.min ?? 100;
    const step = Math.max(1, known ? (c!.dpiStep > 1 ? c!.dpiStep : packD?.step ?? 1) : packD?.step ?? 1);
    return clampDpi(activeDpi(value), min, max, step);
  }

  async setSetting(key: string, value: SettingValue): Promise<SetResult> {
    if (!(key in this.settings)) return { ok: false, error: `unknown setting ${key}` };
    const prev = this.settings[key];
    let send: (() => Promise<string[]>) | string;
    if (key === 'dpi') {
      const dpi = this.desiredDpi(value);
      if (typeof dpi === 'string') return { ok: false, error: dpi };
      send = () => this.writeDpi(dpi);
    } else if (key === 'liftOff') {
      const mm = Number(value);
      if (!Number.isInteger(mm) || mm < 1 || mm > 3) return { ok: false, error: 'lift-off distance must be 1 (low), 2 (medium) or 3 (high)' };
      send = () => this.writeLiftOff(mm);
    } else if (key === 'pollingRate') {
      const hz = Number(value);
      if (!Number.isInteger(hz) || hz < 125 || hz > 8000) return { ok: false, error: 'polling rate must be 125-8000 Hz' };
      if (this.caps && this.caps.rates.length && !this.caps.rates.includes(hz)) return { ok: false, error: `the device does not list ${hz} Hz (supported: ${this.caps.rates.join(', ')})` };
      send = () => this.writePolling(hz);
    } else if (key === 'lighting.effect' || key === 'lighting.color' || key === 'lighting.speed' || key === BRIGHTNESS_KEY) {
      send = () => this.writeLighting(key);
    } else if (key === 'lighting.keys') {
      send = () => this.writePerKey();
    } else if (key === 'lighting.color1' || key === 'lighting.color2') {
      return { ok: false, error: `${key} cannot be sent over HID++ 0x8070` };
    } else {
      return { ok: false, error: `${key} is read-only on HID++ devices` };
    }
    this.settings[key] = value;
    if (!this.canWrite()) return { ok: true, deferred: true, note: 'turn on Experimental mode to send settings to Logitech HID++ devices' };
    await this.ensureLink();
    if (!this.link || !this.caps) return { ok: true, deferred: true, note: String(this.status.extra.control ?? 'device not reachable') };
    return this.serial(async () => {
      try {
        const written = await send();
        return { ok: true, written };
      } catch (e) {
        this.settings[key] = prev;
        return { ok: false, error: (e as Error).message };
      }
    });
  }

  /**
   * 0x2202 keeps X and Y separately. A symmetric mouse (X == Y) gets the new value on both axes; a mouse
   * already running independent axes keeps its Y and LOD, so changing X does not silently reset them.
   * 0x2201 has one value and is always written on its own.
   */
  private async writeDpi(dpi: number): Promise<string[]> {
    const c = this.caps!;
    if (c.dpi === '2201') return [await this.write(c.devIndex, FEATURES.ADJUSTABLE_DPI, 3, [...setDpi(true, dpi).subarray(4)])];
    if (c.dpi === '2202') return this.writeExtended(dpi, this.keepY(dpi), c.dpiLodCurrent);
    throw new Error('this device reports no DPI feature');
  }

  /** Write the new lift-off level, keeping both DPI axes as the device last reported them. */
  private async writeLiftOff(mm: number): Promise<string[]> {
    const c = this.caps!;
    if (c.dpi !== '2202') throw new Error('lift-off distance needs HID++ feature 0x2202 (extended DPI)');
    if (!c.dpiLod) throw new Error('this device does not report a lift-off distance (0x2202 capability bit 1)');
    const cur = this.settings.dpi;
    const x = c.dpiXCurrent > 0 ? c.dpiXCurrent : isDpiStages(cur) ? activeDpi(cur) : 800;
    const y = c.dpiYCurrent > 0 ? c.dpiYCurrent : x;
    return this.writeExtended(x, y, mm - 1);
  }

  /** Y to send with a new X: an independent axis is preserved, a symmetric one follows X. */
  private keepY(x: number): number {
    const c = this.caps!;
    if (c.dpiYCurrent > 0 && c.dpiXCurrent > 0 && c.dpiYCurrent !== c.dpiXCurrent) {
      return clampDpi(c.dpiYCurrent, c.dpiYMax > 0 ? c.dpiYMin : c.dpiMin, c.dpiYMax > 0 ? c.dpiYMax : c.dpiMax, c.dpiYMax > 0 ? c.dpiYStep : c.dpiStep);
    }
    return x;
  }

  private async writeExtended(x: number, y: number, lod: number): Promise<string[]> {
    const c = this.caps!;
    // Solaar writes 0 in the LOD byte when the device does not report the capability.
    const level = c.dpiLod ? Math.min(2, Math.max(0, Math.round(lod))) : 0;
    const written = await this.write(c.devIndex, FEATURES.EXTENDED_ADJUSTABLE_DPI, 6, [...setDpi(false, x, level, y).subarray(4)]);
    c.dpiXCurrent = x;
    c.dpiYCurrent = y;
    c.dpiLodCurrent = level;
    return [written];
  }

  private async writePolling(hz: number): Promise<string[]> {
    const c = this.caps!;
    if (c.reportRate === 'classic') return [await this.write(c.devIndex, FEATURES.REPORT_RATE, 2, [...setClassicReportRate(1000 / hz).subarray(4)])];
    if (c.reportRate === 'extended') {
      const p = setExtendedReportRate(hz);
      return [await this.write(c.devIndex, FEATURES.EXTENDED_REPORT_RATE, 3, [...p.subarray(4)])];
    }
    throw new Error('this device reports no polling-rate feature');
  }

  /**
   * Changing the effect needs a colour; changing the colour re-sends the effect with that colour (a zone effect
   * is always a colour + effect pair). Only RAM effects are written (persistency 0): onboard memory is untouched.
   */
  private async writeLighting(key: string): Promise<string[]> {
    const c = this.caps!;
    if (key === BRIGHTNESS_KEY) {
      if (!c.brightness) throw new Error('this device reports no brightness control (0x8040)');
      const { min, max } = c.brightness;
      const pct = Math.min(100, Math.max(0, Number(this.settings[BRIGHTNESS_KEY])));
      const level = min + Math.round((pct / 100) * (max - min));
      return [await this.write(c.devIndex, FEATURES.BRIGHTNESS_CONTROL, 2, [...setBrightnessLevel(level, min, max).subarray(4)])];
    }
    if (String(this.settings['lighting.effect']) === 'perKey') return this.writePerKey();
    if (c.lighting === null) throw new Error('this device reports no lighting feature');
    if (c.lighting === 'rgb-effects') {
      // 0x8071: claim the pipeline only if it is not already ours, then a RAM-only static colour.
      const effect = String(this.settings['lighting.effect'] ?? 'static');
      if (effect !== 'static' && effect !== 'off') throw new Error(`0x8071 only takes a static colour (got ${effect})`);
      await this.claimLighting();
      const rgb = effect === 'off' ? [0, 0, 0] as [number, number, number] : hexToRgb(String(this.settings['lighting.color'] ?? '#ffffff'));
      const p = setRgbStaticEffect(0, 0x01, rgb);
      return [await this.write(c.devIndex, FEATURES.RGB_EFFECTS, 1, [...p.subarray(4)])];
    }
    return this.writeColorZones();
  }

  /** Claim host control once per session: 0x8071 fn 5 mode 3, or 0x8070 fn 8. Released on disconnect. */
  private async claimLighting(): Promise<void> {
    const c = this.caps!;
    if (c.lighting === 'rgb-effects' && !c.rgbClaimed) {
      const fi = this.featureIndex(FEATURES.RGB_EFFECTS);
      const r = await this.link!.request(frame(c.devIndex, fi, 5, [...setRgbSwControl(3).subarray(4)]));
      if (errorFromReply(r) !== null) throw new Error(`the device refused host LED control (HID++ error ${errorFromReply(r)})`);
      c.rgbClaimed = true;
    } else if (c.lighting === 'color-led' && !c.ledClaimed) {
      await this.write(c.devIndex, FEATURES.COLOR_LED_EFFECTS, 8, [...setLedControl(true).subarray(4)]);
      c.ledClaimed = true;
    }
  }

  /** 0x8070: claim host LED control once, then the same effect (by mode id) in every zone. */
  private async writeColorZones(): Promise<string[]> {
    const c = this.caps!;
    const effect = String(this.settings['lighting.effect'] ?? 'static') as ColorEffect;
    if (!COLOR_EFFECTS.includes(effect)) throw new Error(`unsupported effect ${effect}`);
    if (c.zoneCount < 1) throw new Error('this device does not report addressable lighting zones');
    await this.claimLighting();
    const rgb = hexToRgb(String(this.settings['lighting.color'] ?? '#ffffff'));
    const speed = Math.min(10, Math.max(1, Number(this.settings['lighting.speed'] ?? 5)));
    const period = 2000 - (speed - 1) * 190;
    const record = ledRecord(effect, rgb, period);
    const written: string[] = [];
    for (let zone = 0; zone < c.zoneCount; zone++) {
      const p = setZoneEffect(zone, record);
      written.push(await this.write(c.devIndex, FEATURES.COLOR_LED_EFFECTS, 3, [...p.subarray(4)]));
    }
    return written;
  }

  /**
   * 0x8081: fill every reported key zone with the base colour (the current static colour, or black when the
   * effect is off), overlay the painted per-key colours, then send the planned frame. The paint is only visible
   * while the keys' zone has a fixed colour, so a 0x8071 device gets the zone's static effect first (perihub's
   * hardware test, issue #30; Solaar documents the same Static sub-mode). Brightness is applied to the RGB values
   * here because 0x8081 has no brightness function; 0x8040 remains the backlight control. A failure aborts before
   * FrameEnd, so the keyboard keeps showing its previous frame.
   */
  private async writePerKey(): Promise<string[]> {
    const c = this.caps!;
    if (!c.perKey) throw new Error('this device does not report per-key lighting (HID++ 0x8081 key zones)');
    await this.claimLighting();
    const effect = String(this.settings['lighting.effect'] ?? 'static');
    const rawPct = Number(this.settings[BRIGHTNESS_KEY] ?? 100);
    const pct = Number.isFinite(rawPct) ? Math.min(100, Math.max(0, rawPct)) : 100;
    const base: Rgb = effect === 'off' ? [0, 0, 0] : scaleRgb(hexToRgb(String(this.settings['lighting.color'] ?? '#ffffff')), pct);
    const written: string[] = [];
    if (c.lighting === 'rgb-effects') {
      const p = setRgbStaticEffect(0, 0x01, base);
      written.push(await this.write(c.devIndex, FEATURES.RGB_EFFECTS, 1, [...p.subarray(4)]));
    }
    const map = new Map<number, Rgb>(c.perKeyZones.map((zone) => [zone, base]));
    // Painted keys are applied whenever the frame is written: 0x8081 paint does not depend on the zone effect,
    // and the UI switches the effect to Per key when the paint changes so the frame stays visible.
    const value = this.settings['lighting.keys'] as { zones?: Record<string, string> } | undefined;
    for (const [key, color] of Object.entries(value?.zones ?? {})) {
      const zone = perKeyZoneForKey(key);
      if (zone === null || !map.has(zone)) continue;
      map.set(zone, scaleRgb(hexToRgb(color), pct));
    }
    for (const cmd of planPerKeyFrame(map)) written.push(await this.write(c.devIndex, FEATURES.PER_KEY_LIGHTING_V2, cmd.fn, cmd.params));
    return written;
  }
}

const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');
function hexToRgb(s: string): [number, number, number] {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s);
  if (!m) return [255, 255, 255];
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

export function parseLogitechHidppOptions(raw: unknown, category: 'mouse' | 'keyboard'): LogitechHidppOptions {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const deviceIndex = o.deviceIndex === undefined ? 1 : Number(o.deviceIndex);
  if (!Number.isInteger(deviceIndex) || deviceIndex < 1 || deviceIndex > 6) throw new Error('driver.options.deviceIndex must be 1-6 (the soft index of a wired device)');
  if (o.wireless !== undefined && typeof o.wireless !== 'boolean') throw new Error('driver.options.wireless must be true or false');
  if (o.receiver !== undefined && o.receiver !== 'bolt' && o.receiver !== 'unifying') throw new Error('driver.options.receiver must be "bolt" or "unifying"');
  if (o.interface !== undefined && !(Number.isInteger(o.interface) && Number(o.interface) >= 0)) throw new Error('driver.options.interface must be a HID interface number');
  return {
    deviceIndex,
    wireless: o.wireless === true || o.receiver === 'bolt' || o.receiver === 'unifying',
    receiver: o.receiver === 'bolt' || o.receiver === 'unifying' ? o.receiver : null,
    interface: typeof o.interface === 'number' ? o.interface : null
  };
}

export function logitechHidppFactories(ident: LogitechHidppIdentity, ids: Array<{ vendorId: number; productId: number; role?: string }>, opts: LogitechHidppOptions): DriverFactory[] {
  const deviceIds = ids.filter((u) => u.role !== 'bootloader' && u.vendorId === 0x046d);
  return deviceIds.map((u) => ({
    driverId: `builtin:logitech-hidpp:${ident.id}`,
    label: ident.name,
    category: ident.category,
    imageKey: ident.category === 'keyboard' ? 'keyboard-full' : 'mouse',
    ids: [{ vendorId: u.vendorId, productId: u.productId }],
    // Need the HID++ control collection: a vendor usage page (0xFF00-0xFFFF).
    detect: (hw) => hw.interfaces.some((i) => (i.usagePage ?? 0) >= 0xff00 && (i.usagePage ?? 0) <= 0xffff),
    create: (hw, ctx) => new LogitechHidppDriver(ident, hw, ctx, opts)
  }));
}
