// Logitech mice and keyboards over HID++ 1.0 ("builtin:logitech-hidpp10").
//
// One driver for every pack with driver { "type": "builtin", "id": "builtin:logitech-hidpp10", "options": {...} }.
// HID++ 1.0 addresses registers instead of features, which the JSON protocol engine cannot express; the framing
// and register builders/decoders live in ../logitech/hidpp10.ts (pure) and the transport in ../logitech/link.ts
// (vendor usage page only).
//
// What this driver reads/writes:
//   * battery register 0x07 BATTERY_STATUS, falling back to 0x0D BATTERY_CHARGE (read only);
//   * register 0x63 MOUSE_DPI, one sensitivity byte 0x81..0x8E = 100..1400 DPI (read/write);
//   * register 0xF1 sub 1/2 firmware version (read only).
// There is no HID++ 1.0 device-name, polling-rate or user-lighting register in Solaar or libratbag. Register
// 0x51 ("three LEDs") is a battery indicator, not a lighting control, and register 0x17 is only a notification
// id. Onboard-profile DPI (libratbag's G500/G700/G9 profile path) is deliberately absent: it writes profile
// memory, which is out of scope and unsafe to infer. Notification, pairing, profile, firmware-update and reset
// registers are neither read nor written.
//
// Gates:
//   * reads (battery, DPI, firmware) run as soon as the device is connected;
//   * the DPI write needs Experimental mode; without it the value is kept and reported as deferred;
//   * a wired pack addresses soft index 0 (Solaar's direct HID++ 1.0 index, device.py); a pack for a nano
//     receiver sets options.wireless and the paired device's soft index (normally 1).
// Nothing was verified on hardware: every pack using this driver stays "experimental".
import type { DeviceStatus, DpiStagesValue, SetResult, SettingDescriptor, SettingValue } from '../../../shared/types';
import { isDpiStages } from '../../../shared/categories';
import { expandFeatures, type FeatureRef } from '../../../shared/features';
import { Emitter, Watcher, offlineStatus, type DetectedHardware, type DeviceDriver, type DriverContext, type DriverEvent, type DriverFactory } from '../driver';
import { openHidppLink, type HidppLink } from '../logitech/link';
import { activeDpi } from '../logitech/hidpp';
import {
  HIDPP10_ERRORS, REGISTERS, batteryChargeReading10, batteryStatusReading10,
  dpiFromRegisterValue, encodeDpiRegister, firmwareVersionFromReply, registerErrorFromReply, registerRead, registerWrite
} from '../logitech/hidpp10';

export interface LogitechHidpp10Options {
  /** Soft device index: 0 for a directly connected (wired) device, 1-6 behind a receiver. */
  deviceIndex: number;
  /** True when the pack addresses a device paired to a receiver (report it as wireless). */
  wireless: boolean;
  /** hidraw interface number hint used on Linux; null = first vendor collection. */
  interface: number | null;
}
export interface LogitechHidpp10Identity {
  id: string;
  name: string;
  model: string;
  category: 'mouse' | 'keyboard';
  features: FeatureRef[];
}
export type LogitechHidpp10Opener = (hw: DetectedHardware, o: LogitechHidpp10Options) => Promise<HidppLink>;

const defaultOpener: LogitechHidpp10Opener = (hw, o) => openHidppLink(hw.interfaces, o.interface);

/** What the device answered during the connection probe. */
interface Capabilities {
  devIndex: number;
  battery: 'status' | 'charge' | null;
  dpi: boolean;
}

export class LogitechHidpp10Driver implements DeviceDriver {
  readonly id: string;
  readonly driverId: string;
  readonly name: string;
  readonly model: string;
  readonly vendorId: number;
  readonly productId: number;
  readonly mock = false;
  readonly experimental = true;
  readonly protocolSource = 'Logitech HID++ 1.0 registers (Solaar GPL-2.0-or-later, libratbag MIT facts); not verified on hardware';
  readonly category: 'mouse' | 'keyboard';
  readonly imageKey: 'mouse' | 'keyboard-full';

  private link: HidppLink | null = null;
  private caps: Capabilities | null = null;
  private status: DeviceStatus = offlineStatus();
  private settings: Record<string, SettingValue> = {};
  private events = new Emitter<DriverEvent>();
  private queue: Promise<unknown> = Promise.resolve();
  private descriptorsCached: SettingDescriptor[] = [];
  /** Battery and DPI refresh every 30 s; the DPI button on the mouse then shows up in the app. */
  private watcher = new Watcher(() => this.poll(), (m) => this.events.emit({ type: 'error', message: `HID++ 1.0 polling: ${m}` }), 30000);

  constructor(private ident: LogitechHidpp10Identity, private hw: DetectedHardware, private ctx: DriverContext, private opts: LogitechHidpp10Options, private open: LogitechHidpp10Opener = defaultOpener) {
    this.id = hw.key;
    this.driverId = `builtin:logitech-hidpp10:${ident.id}`;
    this.name = ident.name;
    this.model = ident.model;
    this.vendorId = hw.vendorId;
    this.productId = hw.productId;
    this.category = ident.category;
    this.imageKey = ident.category === 'keyboard' ? 'keyboard-full' : 'mouse';
    for (const d of expandFeatures(ident.features, { category: ident.category }).descriptors) this.settings[d.key] = d.default;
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
   * One register read on the current link. A HID++ 1.0 error reply (byte 2 == 0x8f) or a transport failure
   * becomes null, so an absent register is a capability answer, not an exception.
   */
  private async readRegister(register: number, params: number[] = []): Promise<Uint8Array | null> {
    if (!this.link) throw new Error('HID++ 1.0 device not open');
    try {
      const r = await this.link.request(registerRead(this.caps?.devIndex ?? this.opts.deviceIndex, register, params));
      return registerErrorFromReply(r) === null ? r.params : null;
    } catch { return null; }
  }

  /** One register write. Only MOUSE_DPI reaches here (hidpp10.registerWrite refuses everything else). */
  private async writeRegister(register: number, params: number[]): Promise<string> {
    if (!this.link) throw new Error('HID++ 1.0 device not open');
    const frame = registerWrite(this.caps?.devIndex ?? this.opts.deviceIndex, register, params);
    const r = await this.link.request(frame);
    const err = registerErrorFromReply(r);
    if (err !== null) throw new Error(`the device refused the command (HID++ 1.0 error ${err}: ${HIDPP10_ERRORS[err] ?? 'unknown'})`);
    return hex(frame);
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
      await this.serial(() => this.probe());
      this.watcher.start();
    } catch (e) {
      await opened?.close().catch(() => undefined);
      if (this.link === opened) this.link = null;
      this.caps = null;
      this.setStatus({}, { control: `unavailable: ${(e as Error).message}` });
    }
  }

  /**
   * Probe the registers the pack declares. There is no feature index to discover in HID++ 1.0: every probe is
   * a plain read of a read-only register, and a device that answers none of them is reported as unavailable
   * rather than pretending to control it.
   */
  private async probe(): Promise<void> {
    const caps: Capabilities = { devIndex: this.opts.deviceIndex, battery: null, dpi: false };
    this.caps = caps;
    const keys = new Set(Object.keys(this.settings));
    let firmware: string | null = null;
    if (keys.has('status.firmware')) {
      const version = await this.readRegister(REGISTERS.FIRMWARE, [0x01]);
      const build = version ? await this.readRegister(REGISTERS.FIRMWARE, [0x02]) : null;
      const v = version ? firmwareVersionFromReply(version) : null;
      const b = build ? firmwareVersionFromReply(build, true) : null;
      firmware = v ? (b ? `${v}.${b}` : v) : null;
      if (firmware) this.fromDevice('status.firmware', firmware);
    }
    if (keys.has('status.battery')) {
      if (await this.readRegister(REGISTERS.BATTERY_STATUS) !== null) caps.battery = 'status';
      else if (await this.readRegister(REGISTERS.BATTERY_CHARGE) !== null) caps.battery = 'charge';
    }
    if (keys.has('dpi')) {
      const reply = await this.readRegister(REGISTERS.MOUSE_DPI);
      caps.dpi = !!reply && dpiFromRegisterValue(reply[0] ?? 0) !== null;
    }
    this.descriptorsCached = this.descriptorsFor();
    const anyAnswer = !!firmware || caps.battery !== null || caps.dpi;
    this.setStatus({ connected: true, connection: this.opts.wireless ? 'wireless' : 'usb' }, {
      control: anyAnswer ? 'on' : 'unavailable: no HID++ 1.0 register answered', deviceIndex: caps.devIndex, protocol: 'HID++ 1.0', firmware: firmware ?? '',
      features: [caps.dpi ? 'MOUSE_DPI' : '', caps.battery === 'status' ? 'BATTERY_STATUS' : caps.battery === 'charge' ? 'BATTERY_CHARGE' : ''].filter(Boolean).join(', ')
    });
    await this.readAll();
  }

  /* ------------------------------------------------------------------ reads */

  private async readAll(): Promise<void> {
    if (!this.caps) return;
    await this.readBattery().catch((e) => this.ctx.log(`hidpp10: battery: ${(e as Error).message}`));
    await this.readDpi().catch((e) => this.ctx.log(`hidpp10: DPI: ${(e as Error).message}`));
  }

  private async readBattery(): Promise<void> {
    const c = this.caps;
    if (!c?.battery) return;
    const reply = await this.readRegister(c.battery === 'status' ? REGISTERS.BATTERY_STATUS : REGISTERS.BATTERY_CHARGE);
    if (!reply) return;
    const reading = c.battery === 'status' ? batteryStatusReading10(reply) : batteryChargeReading10(reply);
    this.setStatus({ battery: reading.percent, charging: reading.charging }, { batteryState: reading.state });
  }

  private async readDpi(): Promise<void> {
    const c = this.caps;
    if (!c?.dpi || !('dpi' in this.settings)) return;
    const reply = await this.readRegister(REGISTERS.MOUSE_DPI);
    const dpi = reply ? dpiFromRegisterValue(reply[0] ?? 0) : null;
    if (!dpi) return;
    const cur = this.settings.dpi;
    if (!isDpiStages(cur)) return;
    const active = Math.min(cur.active, cur.stages.length - 1);
    if (cur.stages[active]?.dpi === dpi) return;
    this.fromDevice('dpi', { ...cur, stages: cur.stages.map((s, k) => (k === active ? { ...s, dpi } : s)) } as DpiStagesValue);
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
    this.link = null;
    this.caps = null;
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

  /** Descriptors from the pack, with the DPI control hidden when register 0x63 did not answer. */
  private descriptorsFor(): SettingDescriptor[] {
    const c = this.caps;
    const refs = this.ident.features.map((f) => {
      const params: Record<string, unknown> = { ...(f.params ?? {}), experimental: true };
      const overrides: Record<string, Record<string, unknown>> = { ...((params.overrides as Record<string, Record<string, unknown>> | undefined) ?? {}) };
      if (c && f.id === 'mouse.dpi' && !c.dpi) overrides.dpi = { ...(overrides.dpi ?? {}), hidden: true };
      for (const k of Object.keys(overrides)) overrides[k] = { ...overrides[k], scope: 'device' };
      return { id: f.id, params: { ...params, overrides } };
    });
    return expandFeatures(refs, { category: this.ident.category }).descriptors;
  }

  /* ------------------------------------------------------------------ writes */

  async setSetting(key: string, value: SettingValue): Promise<SetResult> {
    if (!(key in this.settings)) return { ok: false, error: `unknown setting ${key}` };
    if (key !== 'dpi') return { ok: false, error: `${key} is read-only on the HID++ 1.0 driver` };
    const prev = this.settings[key];
    if (!isDpiStages(value) || !value.stages.length) return { ok: false, error: 'DPI value must be a stage list' };
    if (this.caps && !this.caps.dpi) return { ok: false, error: 'this device did not answer the HID++ 1.0 DPI register (0x63)' };
    const raw = encodeDpiRegister(activeDpi(value));
    const dpi = dpiFromRegisterValue(raw);
    if (dpi === null) return { ok: false, error: 'DPI is outside the 100-1400 range of register 0x63' };
    this.settings[key] = value;
    if (!this.canWrite()) return { ok: true, deferred: true, note: 'turn on Experimental mode to send settings to Logitech HID++ 1.0 devices' };
    await this.ensureLink();
    if (!this.link || !this.caps) return { ok: true, deferred: true, note: String(this.status.extra.control ?? 'device not reachable') };
    return this.serial(async () => {
      try {
        const written = await this.writeRegister(REGISTERS.MOUSE_DPI, [raw]);
        const active = Math.min(value.active, value.stages.length - 1);
        const next = { ...value, stages: value.stages.map((s, k) => (k === active ? { ...s, dpi } : s)) } as DpiStagesValue;
        this.fromDevice('dpi', next);
        return { ok: true, written: [written] };
      } catch (e) {
        this.settings[key] = prev;
        return { ok: false, error: (e as Error).message };
      }
    });
  }
}

const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');

export function parseLogitechHidpp10Options(raw: unknown): LogitechHidpp10Options {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (o.wireless !== undefined && typeof o.wireless !== 'boolean') throw new Error('driver.options.wireless must be true or false');
  const wireless = o.wireless === true;
  const deviceIndex = o.deviceIndex === undefined ? (wireless ? 1 : 0) : Number(o.deviceIndex);
  if (!Number.isInteger(deviceIndex) || deviceIndex < 0 || deviceIndex > 6) throw new Error('driver.options.deviceIndex must be 0-6 (0 = a wired device, 1-6 = a paired receiver slot)');
  if (o.interface !== undefined && !(Number.isInteger(o.interface) && Number(o.interface) >= 0)) throw new Error('driver.options.interface must be a HID interface number');
  return { deviceIndex, wireless, interface: typeof o.interface === 'number' ? o.interface : null };
}

export function logitechHidpp10Factories(ident: LogitechHidpp10Identity, ids: Array<{ vendorId: number; productId: number; role?: string }>, opts: LogitechHidpp10Options): DriverFactory[] {
  const deviceIds = ids.filter((u) => u.role !== 'bootloader' && u.vendorId === 0x046d);
  return deviceIds.map((u) => ({
    driverId: `builtin:logitech-hidpp10:${ident.id}`,
    label: ident.name,
    category: ident.category,
    imageKey: ident.category === 'keyboard' ? 'keyboard-full' : 'mouse',
    ids: [{ vendorId: u.vendorId, productId: u.productId }],
    // Need the HID++ control collection: a vendor usage page (0xFF00-0xFFFF).
    detect: (hw) => hw.interfaces.some((i) => (i.usagePage ?? 0) >= 0xff00 && (i.usagePage ?? 0) <= 0xffff),
    create: (hw, ctx) => new LogitechHidpp10Driver(ident, hw, ctx, opts)
  }));
}
