// Driver for device packs that ship their own driver.js (device.json "driver": { "type": "script", "file": "driver.js" }).
// The script decides how settings become reports; Periphy keeps the profile model, the UI, and the safety rules
// (see ../plugins/hid-broker.ts and ../plugins/sandbox.ts). docs/PLUGINS.md is the author guide.
import type { DeviceCategory, DeviceImageKey, DeviceStatus, SetResult, SettingDescriptor, SettingValue } from '../../../shared/types';
import { expandFeatures } from '../../../shared/features';
import { Emitter, Watcher, gateMessage, offlineStatus, vendorAllowed, type DetectedHardware, type DeviceDriver, type DriverContext, type DriverEvent, type DriverFactory } from '../driver';
import { hidModule } from '../hid';
import { sanitizeValue } from '../values';
import { pluginUtil, type PluginDevice } from '../plugins/api';
import { BlockedWrite, HidBroker, pickPluginInterface, type HidOpener, type RawHid } from '../plugins/hid-broker';
import { instantiate, type PluginInstance, type PluginShape } from '../plugins/sandbox';
import type { PackManifest } from '../packs/load';

export interface ScriptPack { manifest: PackManifest; code: string; file: string; shape: PluginShape }

const defaultOpener: HidOpener = async (path) => {
  const hid = hidModule();
  if (!hid) throw new Error('node-hid unavailable');
  return (await hid.HIDAsync.open(path)) as unknown as RawHid;
};

/** Descriptors of a script pack: the device.json feature templates, then the plugin's own settings and actions. */
export function scriptDescriptors(m: PackManifest, shape: PluginShape): SettingDescriptor[] {
  const verified = m.support === 'verified';
  const fromFeatures = expandFeatures((m.features ?? []).map((f) => ({ ...f, params: { ...(f.params ?? {}), experimental: !verified } })), { category: m.category }).descriptors;
  const own: SettingDescriptor[] = shape.settings.map((s) => ({
    key: s.key, label: s.label, group: s.group ?? 'Device', kind: s.kind, min: s.min, max: s.max, step: s.step, unit: s.unit,
    options: s.options, default: s.default, description: s.description, order: s.order, scope: s.scope, experimental: !verified && s.kind !== 'readonly'
  }));
  const actions: SettingDescriptor[] = shape.actions.map((a) => ({
    key: `action:${a.id}`, label: a.label, group: a.group ?? 'Device', kind: 'action', default: '', description: a.description, experimental: !verified
  }));
  const seen = new Set<string>();
  return [...fromFeatures, ...own, ...actions].filter((d) => (seen.has(d.key) ? false : (seen.add(d.key), true)));
}

export class ScriptDriver implements DeviceDriver {
  readonly id: string;
  readonly driverId: string;
  readonly name: string;
  readonly model: string;
  readonly vendorId: number;
  readonly productId: number;
  readonly mock = false;
  readonly experimental: boolean;
  readonly protocolSource: string;
  readonly category: DeviceCategory;
  readonly imageKey: DeviceImageKey;

  private plugin: PluginInstance | null = null;
  private broker: HidBroker;
  private status: DeviceStatus = offlineStatus();
  private settings: Record<string, SettingValue> = {};
  private events = new Emitter<DriverEvent>();
  private queue: Promise<unknown> = Promise.resolve();
  private store = new Map<string, unknown>();
  private descriptors: SettingDescriptor[];
  private watcher: Watcher | null = null;
  private dev: PluginDevice;

  constructor(private pack: ScriptPack, private hw: DetectedHardware, private ctx: DriverContext, opener: HidOpener = defaultOpener) {
    const m = pack.manifest;
    this.id = hw.key;
    this.driverId = `script:${m.id}`;
    this.name = m.name;
    this.model = `${m.vendor}_${m.id}`.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    this.vendorId = hw.vendorId;
    this.productId = hw.productId;
    this.experimental = m.support !== 'verified';
    this.protocolSource = `device pack script ${m.id}/${pack.file}${m.support === 'verified' ? '' : ' (experimental)'}`;
    this.category = m.category;
    this.imageKey = m.imageKey;
    this.descriptors = scriptDescriptors(m, pack.shape);
    for (const d of this.descriptors) if (d.kind !== 'action') this.settings[d.key] = d.default;
    this.broker = new HidBroker({ vendorId: hw.vendorId, verified: m.support === 'verified', experimental: ctx.experimental, vendorWritesAllowed: ctx.vendorWritesAllowed }, opener);
    this.broker.onReport = (r) => { void this.hook('query', 'onReport', r).catch((e: Error) => this.error(`onReport: ${e.message}`)); };
    this.broker.onError = (msg) => this.error(msg);
    this.dev = this.makeDevice();
  }

  private error(message: string): void { this.events.emit({ type: 'error', message }); }

  private makeDevice(): PluginDevice {
    const self = this;
    const b = this.broker;
    const known = (k: string) => k in self.settings;
    return Object.freeze({
      vendorId: this.vendorId, productId: this.productId, name: this.name,
      get experimental() { return self.ctx.experimental(); },
      hid: Object.freeze({
        write: (bytes: number[] | Uint8Array) => b.write(bytes),
        sendFeature: (bytes: number[] | Uint8Array) => b.sendFeature(bytes),
        getFeature: (id: number, len: number) => b.getFeature(id, len),
        request: (bytes: number[] | Uint8Array, opts?: Parameters<HidBroker['request']>[1]) => b.request(bytes, opts)
      }),
      emit: Object.freeze({
        setting(key: string, value: SettingValue) {
          if (!known(key)) { self.events.emit({ type: 'log', message: `script: ignored unknown setting "${key}"` }); return; }
          const d = self.descriptors.find((x) => x.key === key)!;
          const v = sanitizeValue(d, value);
          if ('error' in v) { self.events.emit({ type: 'log', message: `script: ${v.error}` }); return; }
          if (JSON.stringify(self.settings[key]) === JSON.stringify(v.value)) return;
          self.settings[key] = v.value;
          self.events.emit({ type: 'setting', key, value: v.value, source: 'device' });
        },
        status(patch: Partial<DeviceStatus>) { self.patchStatus(patch); },
        button(name: string, value?: unknown) { self.events.emit({ type: 'button', name: String(name), value }); }
      }),
      log: (...parts: unknown[]) => self.events.emit({ type: 'log', message: `script: ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}` }),
      sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, Math.min(5000, Number(ms) || 0)))),
      store: Object.freeze({ get: (k: string) => self.store.get(String(k)), set: (k: string, v: unknown) => { if (self.store.size < 256) self.store.set(String(k), v); } }),
      util: pluginUtil
    });
  }

  private patchStatus(p: Partial<DeviceStatus>): void {
    const next: DeviceStatus = { ...this.status, updatedAt: Date.now(), extra: { ...this.status.extra } };
    if (typeof p.connected === 'boolean') next.connected = p.connected;
    if (p.connection && ['usb', 'wireless', 'bluetooth', 'offline', 'unknown'].includes(p.connection)) next.connection = p.connection;
    if (p.battery === null || (typeof p.battery === 'number' && Number.isFinite(p.battery))) next.battery = p.battery === null ? null : Math.max(0, Math.min(100, Math.round(p.battery)));
    if (p.charging === null || typeof p.charging === 'boolean') next.charging = p.charging;
    if (p.extra && typeof p.extra === 'object') {
      for (const [k, v] of Object.entries(p.extra).slice(0, 32)) if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) next.extra[k] = typeof v === 'string' ? v.slice(0, 200) : v;
    }
    this.status = next;
    this.events.emit({ type: 'status', status: next });
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => undefined);
    return p;
  }

  private async hook(phase: 'query' | 'write', name: Parameters<PluginInstance['call']>[0], ...args: unknown[]): Promise<unknown> {
    if (!this.plugin) return undefined;
    this.broker.phase = phase;
    try { return await this.plugin.call(name, this.dev, ...args); } finally { this.broker.phase = 'query'; }
  }

  private gated(): string | null {
    return vendorAllowed(this.vendorId, this.ctx.vendorWritesAllowed) ? null : gateMessage(this.vendorId);
  }

  async connect(): Promise<void> {
    const g = this.gated();
    if (g) throw new Error(g);
    this.plugin = instantiate(this.pack.code, this.pack.file, (msg) => this.events.emit({ type: 'log', message: `script: ${msg}` }));
    const iface = await this.broker.open(this.plugin.shape.transport, this.hw.interfaces);
    this.ctx.log(`script pack ${this.pack.manifest.id}: opened ${iface.path}`);
    this.patchStatus({ connected: true, connection: 'usb' });
    await this.serial(async () => { await this.hook('query', 'connect'); await this.hook('query', 'read'); });
    const ms = this.plugin.shape.pollMs;
    if (ms > 0) {
      this.watcher = new Watcher(() => this.serial(() => this.hook('query', 'read')).then(() => undefined), (m) => this.error(`read: ${m}`), ms);
      this.watcher.start();
    }
  }

  async disconnect(): Promise<void> {
    this.watcher?.stop();
    this.watcher = null;
    try { await this.serial(() => this.hook('query', 'disconnect')); } catch { /* ignore */ }
    await this.broker.close();
    this.plugin = null;
    this.status = offlineStatus();
    this.events.clear();
  }

  peekStatus(): DeviceStatus { return this.status; }
  describe(): SettingDescriptor[] { return this.descriptors; }
  getSettings(): Record<string, SettingValue> { return structuredClone(this.settings); }
  onEvent(l: (e: DriverEvent) => void): () => void { return this.events.on(l); }

  async getStatus(): Promise<DeviceStatus> {
    if (this.plugin && this.broker.isOpen && !this.watcher) {
      try { await this.serial(() => this.hook('query', 'read')); } catch (e) { this.error(`read: ${(e as Error).message}`); }
    }
    return this.status;
  }

  async setSetting(key: string, value: SettingValue): Promise<SetResult> {
    const d = this.descriptors.find((x) => x.key === key);
    if (!d || d.kind === 'action') return { ok: false, error: `unknown setting ${key}` };
    if (d.kind === 'readonly') return { ok: false, error: `${d.label} is read-only` };
    const v = sanitizeValue(d, value);
    if ('error' in v) return { ok: false, error: v.error };
    this.settings[key] = v.value;
    if (!this.plugin || !this.broker.isOpen) return { ok: true, deferred: true, note: 'device offline; will apply on reconnect' };
    if (!this.plugin.shape.hooks.includes('apply')) return { ok: true, deferred: true, note: 'this pack has no apply() hook' };
    const block = (this.broker.phase = 'write', this.broker.writeBlock());
    this.broker.phase = 'query';
    if (block) return { ok: true, deferred: true, note: block };
    const before = this.broker.sent.length;
    return this.serial(async () => {
      try {
        await this.hook('write', 'apply', key, v.value, structuredClone(this.settings));
        return { ok: true, written: this.broker.sent.slice(before) };
      } catch (e) {
        if (e instanceof BlockedWrite) return { ok: true, deferred: true, note: e.message };
        return { ok: false, error: (e as Error).message, written: this.broker.sent.slice(before) };
      }
    });
  }

  async runAction(action: string): Promise<SetResult> {
    if (!this.pack.shape.actions.some((a) => a.id === action)) return { ok: false, error: `unknown action ${action}` };
    if (!this.plugin || !this.broker.isOpen) return { ok: false, error: 'device offline' };
    const before = this.broker.sent.length;
    return this.serial(async () => {
      try {
        await this.hook('write', 'action', action);
        return { ok: true, written: this.broker.sent.slice(before) };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    });
  }
}

export function scriptFactories(pack: ScriptPack, vendorPolicy?: (vendorId: number) => boolean): DriverFactory[] {
  const m = pack.manifest;
  return m.usb.filter((u) => u.role !== 'bootloader').map((u) => ({
    driverId: `script:${m.id}`,
    label: m.name,
    category: m.category,
    imageKey: m.imageKey,
    ids: [{ vendorId: u.vendorId, productId: u.productId }],
    detect: (hw: DetectedHardware) => vendorAllowed(u.vendorId, vendorPolicy) && pickPluginInterface(pack.shape.transport, hw.interfaces) !== null,
    create: (hw: DetectedHardware, ctx: DriverContext) => new ScriptDriver(pack, hw, ctx)
  }));
}
