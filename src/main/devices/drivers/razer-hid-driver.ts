// Razer mice and keyboards on the 90-byte HID feature-report protocol ("razer-90byte").
//
// One driver for every pack with driver { "type": "builtin", "id": "builtin:razer-hid", "options": {...} }.
// options.transactionId (hex), options.regions (lighting zones), options.matrix (per-key boards),
// options.matrixFamily ("extended" class 0x0F, the default, or "standard" class 0x03 for Blade/Book
// laptops) and options.polling ("extended" for the 0x00/0x40 HyperPolling command) come from the pack;
// DPI range, polling rates, effects and battery support come from the pack's "features".
//
// Nothing is verified on hardware yet, so:
//   * no report is exchanged unless Experimental mode AND "Allow Razer device writes" are on;
//   * every setting is scope "device": it is sent only when the user changes it, never re-deployed from a
//     profile, so connecting never overwrites what the device already has.
import type { DeviceStatus, DpiStagesValue, SetResult, SettingDescriptor, SettingValue } from '../../../shared/types';
import { isDpiStages } from '../../../shared/categories';
import { expandFeatures, type FeatureRef } from '../../../shared/features';
import { Emitter, Watcher, gateMessage, offlineStatus, vendorAllowed, type DetectedHardware, type DeviceDriver, type DriverContext, type DriverEvent, type DriverFactory } from '../driver';
import {
  GET_BATTERY, GET_CHARGING, GET_DPI, GET_DPI_STAGES, GET_FIRMWARE, GET_LIFT_OFF, GET_POLLING, GET_POLLING2, REGION, SENSOR_STATE, VARSTORE,
  batteryFromReply, brightnessFromReply, chargingFromReply, dpiFromReply, dpiStagesFromReply, getBrightness,
  getStandardBrightness, hexToRgb, liftOffFromReply, perKeyCommands, polling2FromReply, pollingFromReply, setBrightness, setDpi,
  setDpiStages, setEffect, setLiftOff, setPollingRate, setPollingRate2, setSensorState, setStandardBrightness, setStandardEffect,
  standardBrightnessFromReply, type ChromaEffect, type LaptopLayout, type MatrixFamily, type RazerCommand, type RazerReply, type RegionName
} from '../razer/report';
import { openRazerLink, type RazerLink } from '../razer/link';
import type { DeviceCategory } from '../../../shared/types';

export interface RazerHidOptions {
  transactionId: number;
  regions: RegionName[];
  interface: number | null;
  /** [rows, cols] of the LED matrix (per-key boards). */
  matrix?: [number, number];
  /** Chroma command family: class 0x0F "extended" (default) or class 0x03 "standard" (Blade/Book laptops). */
  matrixFamily?: MatrixFamily;
  /** Key map of a 6x16 standard-matrix laptop keyboard (OpenRGB's common or spacebar layout). */
  laptopLayout?: LaptopLayout;
  /** HyperPolling devices use class 0x00 id 0x40/0xc0 instead of id 0x05/0x85 for the polling rate. */
  polling?: 'basic' | 'extended';
}
export interface RazerHidIdentity { id: string; name: string; model: string; category: DeviceCategory; features: FeatureRef[] }
export type RazerLinkOpener = (hw: DetectedHardware, o: RazerHidOptions) => Promise<RazerLink>;

/** Region names a pack may list (catalog zone names map onto these). */
export const RAZER_REGION_NAMES = Object.keys(REGION) as RegionName[];
/** Effects the driver can send; a pack's lighting.rgb effects must be a subset. */
export const RAZER_EFFECTS = ['off', 'static', 'breathing', 'spectrum', 'wave', 'reactive', 'perKey'] as const;

const defaultOpener: RazerLinkOpener = (hw, o) => openRazerLink(hw.vendorId, hw.interfaces, o.transactionId, o.interface);

export class RazerHidDriver implements DeviceDriver {
  readonly id: string;
  readonly driverId: string;
  readonly name: string;
  readonly model: string;
  readonly vendorId: number;
  readonly productId: number;
  readonly mock = false;
  readonly experimental = true;
  readonly protocolSource = 'Razer 90-byte feature report (Synapse 4 static analysis + OpenRazer facts); not verified on hardware';
  readonly category: DeviceCategory;
  readonly imageKey: 'mouse' | 'keyboard-full';

  private link: RazerLink | null = null;
  private status: DeviceStatus = offlineStatus();
  private settings: Record<string, SettingValue> = {};
  private events = new Emitter<DriverEvent>();
  private queue: Promise<unknown> = Promise.resolve();
  private descriptors: SettingDescriptor[];
  /** null = not probed; false = class 0x0B did not answer, so the lift-off control is hidden. */
  private liftOffSupported: boolean | null = null;
  /** Polls the current DPI every second (read-only GET) so DPI-button presses show up in the app. */
  private watcher = new Watcher(() => this.watchDpi(), (m) => this.events.emit({ type: 'error', message: `live DPI watch: ${m}` }));

  constructor(private ident: RazerHidIdentity, private hw: DetectedHardware, private ctx: DriverContext, private opts: RazerHidOptions, private open: RazerLinkOpener = defaultOpener) {
    this.id = hw.key;
    this.driverId = `builtin:razer-hid:${ident.id}`;
    this.name = ident.name;
    this.model = ident.model;
    this.vendorId = hw.vendorId;
    this.productId = hw.productId;
    this.category = ident.category;
    this.imageKey = ident.category === 'keyboard' ? 'keyboard-full' : 'mouse';
    // Every setting is live-only (scope device) and experimental.
    this.descriptors = this.buildDescriptors();
    for (const d of this.descriptors) this.settings[d.key] = d.default;
  }

  /** Descriptors follow the pack, except lift-off, which is hidden after a device that does not answer 0x0B. */
  private buildDescriptors(): SettingDescriptor[] {
    const refs = this.ident.features.map((f) => {
      const overrides = deviceScope(f);
      if (f.id === 'mouse.liftOff' && this.liftOffSupported === false) {
        overrides['liftOff'] = { ...(overrides['liftOff'] ?? {}), hidden: true };
      }
      return { ...f, params: { ...(f.params ?? {}), experimental: true, overrides } };
    });
    return expandFeatures(refs, { category: this.ident.category }).descriptors;
  }

  private allowed(): string | null {
    if (!this.ctx.experimental()) return 'turn on Experimental mode to talk to Razer devices';
    if (!vendorAllowed(this.vendorId, this.ctx.vendorWritesAllowed)) return gateMessage(this.vendorId);
    return null;
  }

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
    this.settings[key] = value;
    this.events.emit({ type: 'setting', key, value, source: 'device' });
  }

  async connect(): Promise<void> {
    this.setStatus({ connected: true, connection: 'usb' });
    await this.ensureLink();
  }

  private async ensureLink(): Promise<void> {
    const why = this.allowed();
    if (why) { this.setStatus({}, { control: `off: ${why}` }); return; }
    if (this.link) return;
    try {
      this.link = await this.open(this.hw, this.opts);
      await this.serial(() => this.readAll());
      if ('dpi' in this.settings) this.watcher.start();
    } catch (e) {
      await this.link?.close();
      this.link = null;
      this.setStatus({}, { control: `unavailable: ${(e as Error).message}` });
    }
  }

  /**
   * Read-only probes. Only settings with a confirmed GET layout are read: firmware (0x00/0x81), DPI or the
   * DPI stage list, polling rate, brightness (0x0F/0x84 extended, 0x03/0x83 standard) and battery/charging.
   * The Chroma effect and per-key
   * colours have no confirmed read command in OpenRazer, so they stay write-only.
   */
  private async readAll(): Promise<void> {
    const l = this.link!;
    const fw = await l.request(GET_FIRMWARE);
    const firmware = `v${fw.args[0]}.${fw.args[1]}`;
    this.setStatus({}, { control: 'on', firmware });
    if ('status.firmware' in this.settings) this.fromDevice('status.firmware', firmware);
    if ('status.deviceName' in this.settings) this.fromDevice('status.deviceName', this.hw.product || this.name);
    const tryRead = async (c: RazerCommand, apply: (r: RazerReply) => void) => {
      try { apply(await l.request(c)); } catch (e) { this.events.emit({ type: 'log', message: (e as Error).message }); }
    };
    if ('dpi' in this.settings) {
      if ((this.dpiCaps()?.maxStages ?? 1) > 1) await tryRead(GET_DPI_STAGES, (r) => this.adoptDpiStages(r));
      else await tryRead(GET_DPI, (r) => this.adoptDpi(r));
    }
    if ('liftOff' in this.settings) {
      // 0x0B/0x8B is a documented read. Devices without the sensor page answer failure/unsupported and the
      // control is hidden instead of being left on screen as a setting that cannot work.
      try {
        const mm = liftOffFromReply(await l.request(GET_LIFT_OFF));
        this.liftOffSupported = mm !== null;
        if (mm !== null) this.fromDevice('liftOff', mm);
        this.descriptors = this.buildDescriptors();
      } catch (e) {
        this.liftOffSupported = false;
        this.descriptors = this.buildDescriptors();
        this.events.emit({ type: 'log', message: `lift-off: ${(e as Error).message}` });
      }
    }
    if ('pollingRate' in this.settings) {
      const extended = this.opts.polling === 'extended';
      await tryRead(extended ? GET_POLLING2 : GET_POLLING, (r) => {
        const hz = extended ? polling2FromReply(r) : pollingFromReply(r);
        if (hz) this.fromDevice('pollingRate', hz);
      });
    }
    if ('lighting.brightness' in this.settings) {
      if (this.family() === 'standard') await tryRead(getStandardBrightness(), (r) => this.fromDevice('lighting.brightness', standardBrightnessFromReply(r)));
      else await tryRead(getBrightness(REGION[this.opts.regions[0] ?? 'all']), (r) => this.fromDevice('lighting.brightness', brightnessFromReply(r)));
    }
    if ('status.battery' in this.settings) {
      await tryRead(GET_BATTERY, (r) => {
        const percent = batteryFromReply(r);
        this.fromDevice('status.battery', percent);
        this.setStatus({ battery: percent });
      });
      await tryRead(GET_CHARGING, (r) => this.setStatus({ charging: chargingFromReply(r) }));
    }
  }

  private dpiCaps(): SettingDescriptor['dpi'] {
    return this.descriptors.find((d) => d.key === 'dpi')?.dpi;
  }

  private adoptDpi(r: RazerReply): void {
    const { x } = dpiFromReply(r);
    const cur = this.settings.dpi;
    if (x <= 0 || !isDpiStages(cur) || (cur.stages[cur.active]?.dpi === x && cur.stages.length === 1)) return;
    this.fromDevice('dpi', { stages: [{ dpi: x, color: cur.stages[0]?.color ?? '#ffffff' }], active: 0 });
  }

  /** Multi-stage mice: keep the colour the pack declared for each slot, only the DPI values are read back. */
  private adoptDpiStages(r: RazerReply): void {
    const { stages, active } = dpiStagesFromReply(r);
    const cur = this.settings.dpi;
    if (!stages.length || !isDpiStages(cur)) return;
    const same = cur.stages.length === stages.length && cur.active === active && cur.stages.every((s, i) => s.dpi === stages[i].dpi);
    if (same) return;
    this.fromDevice('dpi', { stages: stages.map((s, i) => ({ dpi: s.dpi, color: cur.stages[i]?.color ?? cur.stages[0]?.color ?? '#ffffff' })), active });
  }

  private async watchDpi(): Promise<void> {
    if (!this.link || this.allowed()) { this.watcher.stop(); return; }
    const multi = (this.dpiCaps()?.maxStages ?? 1) > 1;
    await this.serial(async () => {
      if (!this.link) return;
      if (multi) this.adoptDpiStages(await this.link.request(GET_DPI_STAGES));
      else this.adoptDpi(await this.link.request(GET_DPI));
    });
  }

  async disconnect(): Promise<void> {
    this.watcher.stop();
    const l = this.link;
    this.link = null;
    await l?.close();
    this.status = offlineStatus();
    this.events.clear();
  }

  peekStatus(): DeviceStatus { return this.status; }
  describe(): SettingDescriptor[] { return this.descriptors; }
  getSettings(): Record<string, SettingValue> { return structuredClone(this.settings); }
  onEvent(l: (e: DriverEvent) => void): () => void { return this.events.on(l); }

  async getStatus(): Promise<DeviceStatus> {
    if (!this.link) await this.ensureLink();
    else if (this.allowed()) { this.watcher.stop(); await this.link.close(); this.link = null; this.setStatus({}, { control: `off: ${this.allowed()}` }); }
    const link = this.link;
    if (link && 'status.battery' in this.settings) {
      await this.serial(async () => {
        try {
          const percent = batteryFromReply(await link.request(GET_BATTERY));
          this.fromDevice('status.battery', percent);
          this.setStatus({ battery: percent });
          this.setStatus({ charging: chargingFromReply(await link.request(GET_CHARGING)) });
        } catch (e) { this.events.emit({ type: 'log', message: `battery: ${(e as Error).message}` }); }
      });
    }
    return this.status;
  }

  private regions(): number[] {
    return (this.opts.regions.length ? this.opts.regions : (['all'] as RegionName[])).map((r) => REGION[r]);
  }

  /** Packs that omit the option keep the class 0x0F extended family they were written for. */
  private family(): MatrixFamily {
    return this.opts.matrixFamily ?? 'extended';
  }

  private effectCommand(): ChromaEffect {
    const s = this.settings;
    const color = hexToRgb(String(s['lighting.color'] ?? s['lighting.color1'] ?? '#00ff00'));
    switch (String(s['lighting.effect'] ?? 'static')) {
      case 'off': return { kind: 'off' };
      case 'breathing': {
        const second = 'lighting.color2' in s ? hexToRgb(String(s['lighting.color2'])) : null;
        return { kind: 'breathing', colors: second ? [color, second] : [color] };
      }
      case 'spectrum': return { kind: 'spectrum' };
      case 'wave': return { kind: 'wave', direction: 1 };
      case 'reactive': return { kind: 'reactive', color, speed: 2 };
      default: return { kind: 'static', color };
    }
  }

  private commandsFor(key: string, value: SettingValue): RazerCommand[] | string {
    if (key === 'dpi') {
      if (!isDpiStages(value) || !value.stages.length) return 'DPI value must be a stage list';
      const d = this.dpiCaps();
      const v: DpiStagesValue = value;
      try {
        if ((d?.maxStages ?? 1) > 1) return [setDpiStages(v.stages.map((s) => ({ dpi: s.dpi })), v.active, VARSTORE, d?.max ?? 30000)];
        return [setDpi(v.stages[Math.min(v.active, v.stages.length - 1)].dpi, undefined, VARSTORE, d?.max ?? 30000)];
      } catch (e) { return (e as Error).message; }
    }
    if (key === 'liftOff') {
      if (this.liftOffSupported === false) return 'this device did not answer the lift-off read (class 0x0B); the control is not available';
      const mm = Number(value);
      try {
        // Synapse sends the fixed-distance state first, then the symmetric 1/2/3 mm lift setting.
        return [setSensorState(SENSOR_STATE.fixedDistance), setLiftOff(mm)];
      } catch (e) { return (e as Error).message; }
    }
    if (key === 'pollingRate') {
      const hz = Number(value);
      // HyperPolling devices answer only class 0x00 id 0x40/0xc0; OpenRazer sends arg[0] 0x00 then 0x01.
      if (this.opts.polling === 'extended') {
        try { return [setPollingRate2(hz, 0x00), setPollingRate2(hz, 0x01)]; } catch (e) { return (e as Error).message; }
      }
      try { return [setPollingRate(hz)]; } catch (e) { return (e as Error).message; }
    }
    if (key === 'lighting.brightness') {
      if (this.family() === 'standard') return [setStandardBrightness(Number(value))];
      return this.regions().map((r) => setBrightness(r, Number(value)));
    }
    const perKey = String(this.settings['lighting.effect']) === 'perKey';
    if (key === 'lighting.keys' && !perKey) return [];
    if (perKey && (key === 'lighting.effect' || key === 'lighting.keys')) {
      const m = this.opts.matrix;
      if (!m) return 'this keyboard has no per-key matrix';
      const v = this.settings['lighting.keys'];
      const zones = v && typeof v === 'object' && 'zones' in v ? v.zones : null;
      const colors: Record<string, string> = {};
      if (zones && typeof zones === 'object') for (const [id, hex] of Object.entries(zones)) if (typeof hex === 'string') colors[id] = hex;
      const fill = this.descriptors.find((d) => d.key === 'lighting.keys')?.zones?.fill ?? '#ffffff';
      try { return perKeyCommands(colors, fill, m[0], m[1], this.family(), this.opts.laptopLayout); } catch (e) { return (e as Error).message; }
    }
    if (key === 'lighting.effect' || key === 'lighting.color' || key === 'lighting.color1' || key === 'lighting.color2') {
      try {
        const e = this.effectCommand();
        if (this.family() === 'standard') return [setStandardEffect(e)];
        return this.regions().map((r) => setEffect(r, e));
      } catch (e) { return (e as Error).message; }
    }
    return `unknown setting ${key}`;
  }

  async setSetting(key: string, value: SettingValue): Promise<SetResult> {
    if (!(key in this.settings)) return { ok: false, error: `unknown setting ${key}` };
    const prev = this.settings[key];
    this.settings[key] = value;
    const cmds = this.commandsFor(key, value);
    if (typeof cmds === 'string') { this.settings[key] = prev; return { ok: false, error: cmds }; }
    const why = this.allowed();
    if (why) return { ok: true, deferred: true, note: why };
    await this.ensureLink();
    if (!this.link) return { ok: true, deferred: true, note: String(this.status.extra.control ?? 'device not reachable') };
    return this.serial(async () => {
      const written: string[] = [];
      try {
        for (const c of cmds) {
          await this.link!.request(c);
          written.push(`${c.cls.toString(16).padStart(2, '0')}/${c.id.toString(16).padStart(2, '0')} ${c.args.slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join(' ')}`);
        }
        if (key === 'liftOff') this.liftOffSupported = true;
        return { ok: true, written };
      } catch (e) {
        return { ok: false, error: (e as Error).message, written };
      }
    });
  }
}

/** Make every descriptor of a feature live-only (scope "device"). */
function deviceScope(f: FeatureRef): Record<string, Record<string, unknown>> {
  const keys: Record<string, string[]> = {
    'mouse.dpi': ['dpi'], 'mouse.liftOff': ['liftOff'], 'mouse.pollingRate': ['pollingRate'],
    'lighting.rgb': ['lighting.effect', 'lighting.color', 'lighting.color1', 'lighting.color2', 'lighting.brightness', 'lighting.speed'],
    'lighting.perKey': ['lighting.keys']
  };
  const existing = ((f.params ?? {}) as { overrides?: Record<string, Record<string, unknown>> }).overrides ?? {};
  const out: Record<string, Record<string, unknown>> = { ...existing };
  for (const k of keys[f.id] ?? []) out[k] = { ...(existing[k] ?? {}), scope: 'device' };
  return out;
}

export function parseRazerHidOptions(raw: unknown): RazerHidOptions {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const tid = typeof o.transactionId === 'string' && /^0x[0-9a-f]{1,2}$/i.test(o.transactionId) ? parseInt(o.transactionId, 16) : NaN;
  if (!Number.isFinite(tid)) throw new Error('builtin:razer-hid needs driver.options.transactionId, a hex byte like "0x1f"');
  const regions = Array.isArray(o.regions) ? o.regions : [];
  for (const r of regions) if (!RAZER_REGION_NAMES.includes(r as RegionName)) throw new Error(`driver.options.regions: unknown region "${String(r)}" (known: ${RAZER_REGION_NAMES.join(', ')})`);
  // "matrix" historically carries [rows, cols]; a string form was proposed for the command family, so
  // accept it too and take the per-key size from "matrixSize" in that case.
  const familyRaw = o.matrixFamily ?? (typeof o.matrix === 'string' ? o.matrix : undefined);
  if (familyRaw !== undefined && familyRaw !== 'extended' && familyRaw !== 'standard') {
    throw new Error('driver.options.matrixFamily must be "extended" or "standard"');
  }
  const matrixFamily: MatrixFamily = familyRaw === 'standard' ? 'standard' : 'extended';
  const sizeRaw = Array.isArray(o.matrix) ? o.matrix : o.matrixSize;
  let matrix: [number, number] | undefined;
  if (sizeRaw !== undefined) {
    const mx = sizeRaw as unknown[];
    if (!Array.isArray(mx) || mx.length !== 2 || !mx.every((n) => Number.isInteger(n)) || (mx[0] as number) < 1 || (mx[0] as number) > 9 || (mx[1] as number) < 1 || (mx[1] as number) > 25) {
      throw new Error('driver.options.matrix/matrixSize must be [rows 1-9, columns 1-25]');
    }
    matrix = [mx[0] as number, mx[1] as number];
  }
  if (o.polling !== undefined && o.polling !== 'basic' && o.polling !== 'extended') throw new Error('driver.options.polling must be "basic" or "extended"');
  const polling: 'basic' | 'extended' = o.polling === 'extended' ? 'extended' : 'basic';
  if (o.laptopLayout !== undefined && o.laptopLayout !== 'common' && o.laptopLayout !== 'spacebar') {
    throw new Error('driver.options.laptopLayout must be "common" or "spacebar"');
  }
  const laptopLayout: LaptopLayout = o.laptopLayout === 'common' ? 'common' : 'spacebar';
  return { transactionId: tid, regions: regions as RegionName[], interface: typeof o.interface === 'number' ? o.interface : null, matrixFamily, laptopLayout, polling, ...(matrix ? { matrix } : {}) };
}

export function razerHidFactories(ident: RazerHidIdentity, ids: Array<{ vendorId: number; productId: number }>, opts: RazerHidOptions): DriverFactory[] {
  return ids.map((u) => ({
    driverId: `builtin:razer-hid:${ident.id}`,
    label: ident.name,
    category: ident.category,
    imageKey: ident.category === 'keyboard' ? 'keyboard-full' : 'mouse',
    ids: [u],
    detect: () => true,
    create: (hw, ctx) => new RazerHidDriver(ident, hw, ctx, opts)
  }));
}
