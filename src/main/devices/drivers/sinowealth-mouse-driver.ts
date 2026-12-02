// SinoWealth wired mice (Glorious Model O/O- and the many rebadged clones on 258a:0036).
//
// DPI stages and polling rate live in one config feature report that must be read, modified and written
// back whole, which the data-driven protocol engine cannot express; hence this builtin driver.
// Byte layout and encodings: ../sinowealth/config.ts (facts from libratbag, MIT).
//
// Gates:
//   * reading the config (command 0x11 GET_CONFIG, then GET_FEATURE) is always allowed: it changes nothing;
//   * every write (config report, debounce command) needs Experimental mode.
// Values shown at first connect come from the mouse itself, so the Default profile mirrors the mouse
// instead of overwriting it with template defaults.
import type { DeviceStatus, DpiStagesValue, SetResult, SettingDescriptor, SettingValue } from '../../../shared/types';
import { isDpiStages } from '../../../shared/categories';
import { expandFeatures, type FeatureRef } from '../../../shared/features';
import { Emitter, Watcher, offlineStatus, type DetectedHardware, type DeviceDriver, type DriverContext, type DriverEvent, type DriverFactory } from '../driver';
import {
  DEBOUNCE_READ_COMMAND, GET_CONFIG_COMMAND, RATE_LIST, SINO, SINO_EFFECTS, SINO_EFFECT_LABELS, SINO_EFFECT_LIST, clampDpi, debounceCommand,
  debounceFromReply, encodeConfig, hex, parseConfig, parseLighting,
  type ColorOrder, type ConfigChange, type SinoConfig, type SinoEffect, type SinoLighting
} from '../sinowealth/config';
import { openSinoLink, type SinoLink } from '../sinowealth/link';

/** Hardware this driver is known to work with. configSize: bytes of real config data (libratbag: 123..167). */
export interface SinoModel {
  vendorId: number;
  productId: number;
  /** Bytes of real config data (the `config_write` byte is this minus 8). */
  configSize: number;
  interface: number;
  colorOrder: ColorOrder;
  /** False when the config size / interface of this exact model has not been read back yet: writes stay experimental. */
  configSizeConfirmed?: boolean;
}
export const SINOWEALTH_MODELS: SinoModel[] = [
  // Verified 2026-11-30 on a "Wired Gaming Mouse" (PMW3360): config read, polling-rate, DPI and lighting writes;
  // colours are RBG (00 ff 00 lit blue). Same ids as the Glorious Model O / O-.
  { vendorId: 0x258a, productId: 0x0036, configSize: 131, interface: 1, colorOrder: 'rbg', configSizeConfirmed: true },
  // Glorious Model D / D-: libratbag drives it with the same sinowealth layout (PMW3360, RBG, 6 buttons) and OpenRGB
  // lists 258a:0033 on usage page 0xff00. The 131-byte config size is taken from the Model O until a Model D capture
  // confirms it; the driver reads the config back after every write, so a wrong size surfaces as a failed write.
  { vendorId: 0x258a, productId: 0x0033, configSize: 131, interface: 1, colorOrder: 'rbg', configSizeConfirmed: false }
];

/** Feature ids a pack using this driver declares in device.json (params are filled from the mouse at runtime). */
export const SINOWEALTH_FEATURE_IDS = ['mouse.dpi', 'mouse.pollingRate', 'mouse.debounce', 'lighting.rgb'] as const;
const LIGHT_KEYS: Record<string, keyof SinoLighting> = { 'lighting.effect': 'effect', 'lighting.color': 'color', 'lighting.brightness': 'brightness', 'lighting.speed': 'speed' };

const STAGE_COLOR = '#ffffff';
const READ_SETTLE_MS = 50;
const WRITE_SETTLE_MS = 150;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface SinoIdentity { id: string; name: string; model: string }
export type LinkOpener = (hw: DetectedHardware, model: SinoModel) => Promise<SinoLink>;

const defaultOpener: LinkOpener = (hw, m) => openSinoLink(hw.interfaces, m.interface);

export class SinowealthMouseDriver implements DeviceDriver {
  readonly id: string;
  readonly driverId: string;
  readonly name: string;
  readonly model: string;
  readonly vendorId: number;
  readonly productId: number;
  readonly mock = false;
  readonly experimental = true;
  readonly protocolSource = 'SinoWealth config report (libratbag driver-sinowealth facts, MIT); confirmed on 258a:0036';
  readonly category = 'mouse' as const;
  readonly imageKey = 'mouse' as const;

  private link: SinoLink | null = null;
  private raw: Uint8Array | null = null;
  private cfg: SinoConfig | null = null;
  private status: DeviceStatus = offlineStatus();
  private settings: Record<string, SettingValue> = {};
  private events = new Emitter<DriverEvent>();
  private queue: Promise<unknown> = Promise.resolve();
  private light: SinoLighting | null = null;
  /** Re-reads the config every second so DPI-button presses show up in the app (read-only). */
  private watcher = new Watcher(() => this.link ? this.serial(() => this.read()).then(() => undefined) : Promise.resolve(),
    (m) => this.events.emit({ type: 'error', message: `live DPI watch: ${m}` }));

  constructor(ident: SinoIdentity, private hw: DetectedHardware, private ctx: DriverContext, private hwModel: SinoModel, private open: LinkOpener = defaultOpener) {
    this.id = hw.key;
    this.driverId = `builtin:sinowealth-mouse:${ident.id}`;
    this.name = ident.name;
    this.model = ident.model;
    this.vendorId = hw.vendorId;
    this.productId = hw.productId;
    this.settings.debounce = SINO.debounceMin;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => undefined);
    return p;
  }

  private async read(): Promise<SinoConfig> {
    const l = this.link;
    if (!l) throw new Error('mouse not open');
    await l.command(GET_CONFIG_COMMAND);
    await sleep(READ_SETTLE_MS);
    const raw = await l.readConfig();
    if (raw.length !== SINO.configReportSize) {
      throw new Error(`config read returned ${raw.length} bytes (expected ${SINO.configReportSize}); is the mouse busy or unplugged?`);
    }
    const cfg = parseConfig(raw);
    this.raw = raw;
    this.adopt(cfg);
    return cfg;
  }

  /** Read the click debounce (command 0x1a with a zero value, then GET_FEATURE of the command report). */
  private async readDebounce(): Promise<number> {
    const l = this.link;
    if (!l) throw new Error('mouse not open');
    await l.command(DEBOUNCE_READ_COMMAND);
    await sleep(READ_SETTLE_MS);
    const ms = debounceFromReply(await l.readCommand());
    if (this.settings.debounce !== ms) {
      this.settings.debounce = ms;
      this.events.emit({ type: 'setting', key: 'debounce', value: ms, source: 'device' });
    }
    return ms;
  }

  /** Take values reported by the mouse; emit only what changed. */
  private adopt(cfg: SinoConfig): void {
    this.cfg = cfg;
    const next: Record<string, SettingValue> = { dpi: this.dpiValue(cfg) };
    if (cfg.pollingRate !== null) next.pollingRate = cfg.pollingRate;
    if (this.raw) {
      const l = parseLighting(this.raw, this.hwModel.colorOrder);
      this.light = l;
      if (l.effect) next['lighting.effect'] = l.effect;
      next['lighting.color'] = l.color; next['lighting.brightness'] = l.brightness; next['lighting.speed'] = l.speed;
    }
    for (const [k, v] of Object.entries(next)) {
      if (JSON.stringify(this.settings[k]) === JSON.stringify(v)) continue;
      this.settings[k] = v;
      this.events.emit({ type: 'setting', key: k, value: v, source: 'device' });
    }
    this.status = {
      ...this.status, connected: true, connection: 'usb', updatedAt: Date.now(),
      extra: { ...this.status.extra, sensor: cfg.sensor?.name ?? `unknown (0x${cfg.sensorId.toString(16)})` }
    };
  }

  private dpiValue(cfg: SinoConfig): DpiStagesValue {
    return { stages: cfg.stages.map((dpi) => ({ dpi, color: STAGE_COLOR })), active: cfg.active };
  }

  async connect(): Promise<void> {
    if (this.link) return;
    const link = await this.open(this.hw, this.hwModel);
    this.link = link;
    try {
      await this.serial(async () => {
        await this.read();
        // Some boards do not answer the debounce read; that must not make the mouse unusable.
        await this.readDebounce().catch((e) => this.ctx.log(`sinowealth: debounce read failed (${(e as Error).message})`));
      });
      this.ctx.log(`sinowealth: ${this.name} config read (${this.cfg?.sensor?.name ?? 'unknown sensor'}, ${this.cfg?.pollingRate} Hz, ${this.cfg?.stages.join('/')} DPI)`);
      if (this.hwModel.configSizeConfirmed === false) {
        this.ctx.log(`sinowealth: config size ${this.hwModel.configSize} for 0x${this.hwModel.productId.toString(16).padStart(4, '0')} is unconfirmed; every write is verified by read-back`);
      }
      this.watcher.start();
    } catch (e) {
      // A half-open link would hold the collections another app needs; close it and forget the stale config.
      this.link = null;
      this.raw = null;
      this.cfg = null;
      this.light = null;
      await link.close().catch(() => undefined);
      this.status = { ...offlineStatus(), connected: true, connection: 'usb', extra: { config: `unreadable: ${(e as Error).message}` }, updatedAt: Date.now() };
      throw e;
    }
  }

  async disconnect(): Promise<void> {
    this.watcher.stop();
    const l = this.link;
    this.link = null;
    this.raw = null;
    this.cfg = null;
    this.light = null;
    // Let a read/write that already started finish on the open handle before it is closed; anything queued
    // after this point sees `this.link === null` and fails cleanly instead of touching a closed handle.
    await this.queue.catch(() => undefined);
    await l?.close();
    this.status = offlineStatus();
    this.events.clear();
  }

  peekStatus(): DeviceStatus { return this.status; }
  getSettings(): Record<string, SettingValue> { return structuredClone(this.settings); }
  onEvent(l: (e: DriverEvent) => void): () => void { return this.events.on(l); }

  async getStatus(): Promise<DeviceStatus> {
    return this.status;
  }

  /** Nothing is described until the mouse has been read, so profile defaults are the mouse's own values. */
  describe(): SettingDescriptor[] {
    const cfg = this.cfg;
    if (!cfg) return [];
    const refs: FeatureRef[] = [];
    if (cfg.sensor) {
      refs.push({ id: 'mouse.dpi', params: {
        min: SINO.dpiMin, max: cfg.sensor.maxDpi, step: SINO.dpiStep, minStages: 1, maxStages: SINO.slots, colors: false,
        stages: this.dpiValue(cfg).stages, active: cfg.active, experimental: true,
        overrides: { dpi: { description: `The DPI button cycles through these stages. Sensor ${cfg.sensor.name}, up to ${cfg.sensor.maxDpi} DPI.` } }
      } });
    }
    refs.push({ id: 'mouse.pollingRate', params: { rates: RATE_LIST, default: cfg.pollingRate ?? 1000, experimental: true } });
    refs.push({ id: 'mouse.debounce', params: { max: SINO.debounceMax, default: Number(this.settings.debounce ?? SINO.debounceMin), experimental: true, overrides: { debounce: {
      min: SINO.debounceMin, step: 2, scope: 'device',
      description: 'Ignores very fast repeated clicks (4-16 ms). Read from the mouse and checked again after every change.'
    } } } });
    const l = this.light;
    refs.push({ id: 'lighting.rgb', params: {
      effects: SINO_EFFECT_LIST.map((v) => ({ value: v, label: SINO_EFFECT_LABELS[v] })),
      default: l?.effect && SINO_EFFECT_LIST.includes(l.effect) ? l.effect : 'static',
      colors: 1, defaultColor: l?.color ?? '#ff0000', brightness: true, speed: true, experimental: true,
      overrides: {
        'lighting.brightness': { default: l?.brightness ?? 100, step: 25 },
        'lighting.speed': { min: 1, max: 3, default: l?.speed ?? 2, description: 'Animation speed (1 = slow, 3 = fast).' }
      }
    } });
    return expandFeatures(refs, { category: 'mouse' }).descriptors;
  }

  private change(key: string, value: SettingValue): ConfigChange | string {
    const lk = LIGHT_KEYS[key];
    if (lk === 'effect') return String(value) in SINO_EFFECTS ? { lighting: { effect: String(value) as SinoEffect } } : `unsupported effect ${String(value)}`;
    if (lk === 'color') return /^#[0-9a-f]{6}$/i.test(String(value)) ? { lighting: { color: String(value) } } : `bad colour ${String(value)}`;
    if (lk === 'brightness' || lk === 'speed') return Number.isFinite(Number(value)) ? { lighting: { [lk]: Number(value) } } : `${key} must be a number`;
    if (key === 'pollingRate') {
      const hz = Number(value);
      return RATE_LIST.includes(hz) ? { pollingRate: hz } : `unsupported polling rate ${String(value)}`;
    }
    if (!isDpiStages(value)) return 'DPI value must be a stage list';
    const s = this.cfg?.sensor;
    if (!s) return 'unknown sensor: DPI cannot be written';
    if (value.stages.length < 1 || value.stages.length > SINO.slots) return `need 1 to ${SINO.slots} DPI stages`;
    return { stages: value.stages.map((x) => clampDpi(x.dpi, s)), active: value.active };
  }

  async setSetting(key: string, value: SettingValue): Promise<SetResult> {
    if (key === 'debounce') return this.setDebounce(Number(value));
    if (key !== 'dpi' && key !== 'pollingRate' && !(key in LIGHT_KEYS)) return { ok: false, error: `unknown setting ${key}` };
    const ch = this.change(key, value);
    if (typeof ch === 'string') return { ok: false, error: ch };
    if (!this.ctx.experimental()) { this.settings[key] = value; return { ok: true, deferred: true, note: 'turn on Experimental mode to send DPI and polling rate to the mouse' }; }
    if (!this.link || !this.raw) { this.settings[key] = value; return { ok: true, deferred: true, note: 'mouse offline; will apply on reconnect' }; }
    return this.serial(async () => {
      const link = this.link;
      if (!link) return { ok: false, error: 'mouse disconnected before the write' };
      try {
        const before = await this.read();
        const order = this.hwModel.colorOrder;
        const raw = this.raw;
        if (!raw) return { ok: false, error: 'mouse disconnected before the write' };
        const out = encodeConfig(raw, ch, this.hwModel.configSize, order);
        const want = parseConfig(out);
        const wantLight = parseLighting(out, order);
        const sameLight = (a: SinoLighting | null) => JSON.stringify(a) === JSON.stringify(wantLight);
        if (sameConfig(before, want) && sameLight(parseLighting(raw, order))) return { ok: true, written: [] };
        await link.writeConfig(out);
        const h = hex(out.subarray(0, 24));
        this.events.emit({ type: 'log', message: `config tx ${h}` });
        await sleep(WRITE_SETTLE_MS);
        const after = await this.read();
        if (!sameConfig(after, want) || !sameLight(this.light)) return { ok: false, error: 'the mouse did not keep the new config (read-back differs)', written: [h] };
        return { ok: true, written: [h] };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    });
  }

  private async setDebounce(ms: number): Promise<SetResult> {
    if (!Number.isFinite(ms)) return { ok: false, error: 'debounce must be a number' };
    const frame = debounceCommand(ms);
    const target = frame[2] * 2;
    this.settings.debounce = target;
    if (!this.ctx.experimental()) return { ok: true, deferred: true, note: 'turn on Experimental mode to send debounce to the mouse' };
    if (!this.link) return { ok: true, deferred: true, note: 'mouse offline' };
    return this.serial(async () => {
      const link = this.link;
      if (!link) return { ok: false, error: 'mouse disconnected before the write' };
      try {
        await link.command(frame);
        const h = hex(frame);
        this.events.emit({ type: 'log', message: `cmd tx ${h}` });
        try {
          const applied = await this.readDebounce();
          if (applied !== target) return { ok: false, error: `the mouse did not keep the new debounce (read back ${applied} ms)`, written: [h] };
          return { ok: true, written: [h] };
        } catch (e) {
          return { ok: true, written: [h], note: `debounce sent; read-back failed (${(e as Error).message})` };
        }
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    });
  }
}

function sameConfig(a: SinoConfig, b: SinoConfig): boolean {
  return a.pollingRate === b.pollingRate && a.active === b.active && a.stages.length === b.stages.length && a.stages.every((d, i) => d === b.stages[i]);
}

export function sinowealthFactories(ident: SinoIdentity, ids: Array<{ vendorId: number; productId: number }>): DriverFactory[] {
  return ids.map((u) => {
    const m = SINOWEALTH_MODELS.find((x) => x.vendorId === u.vendorId && x.productId === u.productId)!;
    return {
      driverId: `builtin:sinowealth-mouse:${ident.id}`,
      label: ident.name,
      category: 'mouse',
      imageKey: 'mouse',
      ids: [{ vendorId: m.vendorId, productId: m.productId }],
      detect: (hw) => hw.interfaces.some((i) => (i.usagePage ?? 0) >= 0xff00 || i.interface === m.interface),
      create: (hw, ctx) => new SinowealthMouseDriver(ident, hw, ctx, m)
    };
  });
}
