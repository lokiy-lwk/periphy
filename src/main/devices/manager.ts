// Device manager: owns the registry, hotplug watcher and live drivers, loads
// protocol definitions, keeps the app (profiles) as the source of truth for
// settings, and applies profiles on connect / app switch.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { DeviceCategory, DeviceEvent, DeviceImageKey, DeviceStatus, DeviceSummary, Profile, SetResult, SettingValue } from '../../shared/types';
import { DEFAULT_IMAGE_KEY, isDeviceCategory } from '../../shared/categories';
import { Emitter, GATED_VENDORS, type DetectedHardware, type DeviceDriver, type DriverContext, type DriverFactory } from './driver';
import { DriverRegistry } from './registry';
import { detectCategory } from './category';
import { SIMULATED_DEVICES, SimulatedDriver } from './drivers/simulated-driver';
import { HidHotplug } from './hotplug';
import { jsonHidFactory } from './drivers/json-hid-driver';
import { MockProtocolDriver } from './drivers/mock-driver';
import { USB_AUDIO_MODELS, usbAudioFactory } from './drivers/usb-audio-driver';
import { razerKrakenFactory } from './drivers/razer-kraken-driver';
import { loadProtocolJson } from './protocol/import';
import { validateDefinition } from './protocol/engine';
import type { ProtocolDefinition } from './protocol/schema';
import { loadPacks, type LoadedPack, type RejectedPack } from './packs/load';
import { builtinFactories } from './packs/builtins';
import { scriptFactories } from './drivers/script-driver';
import { clearPackEq, registerPackEq } from './packs/eq-registry';
import type { ProfileStore } from '../store/profile-store';
import type { SettingsStore } from '../store/settings-store';

const MODEL_FILE_MAX = 16 * 1024 * 1024;

export interface LoadedProtocol { def: ProtocolDefinition; file: string; problems: string[] }

interface Live {
  driver: DeviceDriver;
  unsub: () => void;
  appliedProfileId: string | null;
  lastError: string | null;
  category: DeviceCategory;
  imageKey: DeviceImageKey;
}

/**
 * Category of a driver: the driver's own, else its factory's (set at registration), else a
 * read-only HID usage heuristic over the enumerated interfaces, else 'headset'.
 */
export function resolveCategory(driver: DeviceDriver, factory?: DriverFactory | null, hw?: DetectedHardware | null): { category: DeviceCategory; imageKey: DeviceImageKey } {
  const category = [driver.category, factory?.category, hw ? detectCategory(hw.interfaces, hw.product) : null].find(isDeviceCategory) ?? 'headset';
  const imageKey = driver.imageKey ?? (factory?.category === category ? factory.imageKey : undefined) ?? DEFAULT_IMAGE_KEY[category];
  return { category, imageKey };
}

export class DeviceManager {
  readonly registry = new DriverRegistry();
  readonly changed = new Emitter<DeviceSummary[]>();
  readonly events = new Emitter<DeviceEvent>();
  private live = new Map<string, Live>();
  private hotplug: HidHotplug;
  private pollTimer: NodeJS.Timeout | null = null;
  private notifyTimer: NodeJS.Timeout | null = null;
  protocols: LoadedProtocol[] = [];
  /** Driver ids registered from packs in the last reload; deleted packs must not keep matching devices. */
  private packDriverIds = new Set<string>();
  /** Device packs found in the pack directories (bundled first, then user packs). */
  packs: LoadedPack[] = [];
  rejectedPacks: RejectedPack[] = [];
  private ctx: DriverContext;
  private vendorPolicy: (vendorId: number) => boolean;

  constructor(
    private settings: SettingsStore,
    private profiles: ProfileStore,
    private protocolDirs: string[],
    private log: (msg: string, data?: unknown) => void,
    /** Device pack roots (<root>/<vendor>/<model>/device.json). Later roots override earlier ones. */
    private packDirs: Array<{ dir: string; origin: 'bundled' | 'user' }> = []
  ) {
    this.vendorPolicy = (vendorId: number) => {
      const g = GATED_VENDORS[vendorId];
      const s = this.settings.get();
      return !g || (s[g.setting] && s.experimental);
    };
    this.ctx = { experimental: () => this.settings.get().experimental, vendorWritesAllowed: this.vendorPolicy, log };
    this.hotplug = new HidHotplug(() => new Set(this.registry.keys()));
    this.hotplug.events.on((e) => {
      if (e.type === 'added') void this.attach(e.hw);
      else void this.detach(e.key);
    });
  }

  loadProtocols(): void {
    this.protocols = [];
    // Vendor-neutral fallbacks first; JSON protocols registered later take precedence.
    for (const m of USB_AUDIO_MODELS) {
      // The Kraken V3 Pro adds its serial control channel on top of the endpoint-only driver.
      this.registry.register(m.vendorId === 0x1532 && m.productId === 0x052c ? razerKrakenFactory(m) : usbAudioFactory(m));
    }
    for (const dir of this.protocolDirs) {
      if (!existsSync(dir)) { try { mkdirSync(dir, { recursive: true }); } catch { /* read-only */ } continue; }
      for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
        const file = join(dir, f);
        try {
          const def = loadProtocolJson(JSON.parse(readFileSync(file, 'utf8')), f);
          this.registerProtocol(def, file, validateDefinition(def));
        } catch (e) {
          this.log(`protocol ${file} rejected: ${(e as Error).message}`);
        }
      }
    }
    this.loadDevicePacks();
  }

  private registerProtocol(def: ProtocolDefinition, file: string, problems: string[]): void {
    this.protocols = this.protocols.filter((p) => p.def.id !== def.id); // later source overrides earlier
    this.protocols.push({ def, file, problems });
    this.registry.unregister(`json:${def.id}`);
    this.registry.register(jsonHidFactory(def, this.vendorPolicy));
    const gate = GATED_VENDORS[def.vendorId];
    if (gate) this.log(`WARNING: protocol ${def.id} targets ${gate.name} hardware; it stays inactive unless "Allow ${gate.name} device writes" and Experimental mode are both on`);
    this.log(`protocol ${def.id} loaded from ${file}${problems.length ? ` (${problems.length} problems)` : ''}`);
  }

  /** Device packs: protocol packs run on the JSON HID driver, builtin packs pick an existing code driver. */
  private loadDevicePacks(): void {
    this.packs = [];
    this.rejectedPacks = [];
    clearPackEq();
    const nextDriverIds = new Set<string>();
    for (const { dir, origin } of this.packDirs) {
      const { packs, rejected } = loadPacks(dir, origin, { runUserScripts: this.settings.get().allowUserScripts });
      for (const r of rejected) { this.rejectedPacks.push(r); this.log(`device pack ${r.dir} rejected: ${r.reason}`); }
      for (const pack of packs) {
        try {
          const m = pack.manifest;
          if (pack.scriptBlocked) throw new Error('scripts from user packs are off (Settings > Experimental commands > "Allow device scripts from user packs")');
          if (pack.protocol) {
            this.registerProtocol(pack.protocol, join(pack.dir, (m.driver as { file: string }).file), pack.problems);
            nextDriverIds.add(`json:${pack.protocol.id}`);
          } else if (pack.script) {
            // Scripts from user packs are code the user installed: they run only after an explicit opt-in.
            if (origin === 'user' && !this.settings.get().allowUserScripts) throw new Error('scripts from user packs are off (Settings > Experimental commands > "Allow device scripts from user packs")');
            for (const f of scriptFactories({ manifest: m, ...pack.script }, this.vendorPolicy)) { nextDriverIds.add(f.driverId); this.registry.unregister(f.driverId); this.registry.register(f); }
          } else for (const f of builtinFactories(m)) { nextDriverIds.add(f.driverId); this.registry.unregister(f.driverId); this.registry.register(f); }
          if (pack.eqFile) {
            let model = pack.protocol?.model;
            if (!model) { try { model = JSON.parse(readFileSync(pack.eqFile, 'utf8')).model; } catch { /* ignore */ } }
            if (model) registerPackEq(model, pack.eqFile);
          }
          this.packs = this.packs.filter((p) => p.id !== pack.id);
          this.packs.push(pack);
          this.log(`device pack ${pack.id} (${pack.origin}, ${m.support}) loaded from ${pack.dir}`);
        } catch (e) {
          this.rejectedPacks.push({ dir: pack.dir, origin: pack.origin, reason: (e as Error).message });
          this.log(`device pack ${pack.dir} rejected: ${(e as Error).message}`);
        }
      }
    }
    for (const id of this.packDriverIds) if (!nextDriverIds.has(id)) this.registry.unregister(id);
    this.packDriverIds = nextDriverIds;
  }

  start(): void {
    this.loadProtocols();
    this.syncMocks();
    this.hotplug.start();
    this.restartPolling();
    let lastGate = JSON.stringify(this.gateState());
    this.settings.changes.on(() => {
      this.syncMocks(); this.restartPolling(); this.notify();
      const g = JSON.stringify(this.gateState());
      // Gate flipped: re-attach hardware so the right driver takes over.
      if (g !== lastGate) {
        // The user-script opt-in changes which packs are registered.
        if (JSON.parse(g).at(-1) !== JSON.parse(lastGate).at(-1)) this.loadDevicePacks();
        lastGate = g; this.hotplug.reset(); void this.hotplug.scan();
      }
    });
  }

  stop(): void {
    this.hotplug.stop();
    if (this.pollTimer) clearInterval(this.pollTimer);
    for (const key of [...this.live.keys()]) void this.detach(key);
  }

  /** Re-scan the pack folders and re-register their drivers (device library install/uninstall). */
  reloadPacks(): void {
    this.loadDevicePacks();
    // Re-announce present devices so a running device picks up the new driver immediately.
    // Without reset(), scan() skips it because its interface-path signature is unchanged.
    this.hotplug.reset();
    this.notify();
    void this.hotplug.scan();
  }

  private gateState(): boolean[] {
    return [...Object.keys(GATED_VENDORS).map((v) => this.vendorPolicy(Number(v))), this.settings.get().allowUserScripts];
  }

  private restartPolling(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => void this.pollAll(), this.settings.get().statusPollMs);
  }

  private async pollAll(): Promise<void> {
    for (const l of this.live.values()) {
      try { await l.driver.getStatus(); } catch (e) { l.lastError = (e as Error).message; }
    }
    this.notify();
  }

  /** Simulated devices wanted by the "Simulated devices" setting: the Nova 3X headset plus a mouse, keyboard and mic. */
  private simulatedDrivers(): DeviceDriver[] {
    const nova = this.protocols.find((p) => p.def.model === 'arctis_nova_3x_wireless')?.def;
    return [
      ...(nova ? [new MockProtocolDriver(nova, this.ctx)] : []),
      ...SIMULATED_DEVICES.map((s) => new SimulatedDriver(s, this.ctx))
    ];
  }

  /** Create/remove simulated devices according to settings. */
  private syncMocks(): void {
    const want = this.settings.get().mockDevices;
    const wanted = want ? this.simulatedDrivers() : [];
    const ids = new Set(wanted.map((d) => d.id));
    for (const [key, l] of this.live) if (l.driver.mock && !ids.has(key)) void this.detach(key);
    for (const d of wanted) if (!this.live.has(d.id)) void this.adopt(d);
  }

  private async attach(hw: DetectedHardware): Promise<void> {
    const factory = this.registry.find(hw);
    if (!factory) return;
    const driver = factory.create(hw, this.ctx);
    const cat = resolveCategory(driver, factory, hw);
    this.log(`attach ${hw.key} -> ${factory.driverId} (${cat.category})`);
    await this.adopt(driver, cat);
  }

  private async adopt(driver: DeviceDriver, cat = resolveCategory(driver)): Promise<void> {
    const entry: Live = { driver, unsub: () => undefined, appliedProfileId: null, lastError: null, ...cat };
    this.live.set(driver.id, entry);
    entry.unsub = driver.onEvent((e) => {
      if (e.type === 'error') entry.lastError = e.message;
      this.events.emit({ deviceId: driver.id, type: e.type, at: Date.now(), payload: e });
      if (e.type === 'status' || e.type === 'setting') this.notify();
    });
    // Every model gets a Default profile as soon as it is seen (before the possibly slow connect).
    this.profiles.ensureDefault(driver.model, driver.describe());
    entry.appliedProfileId = this.profiles.defaultFor(driver.model)?.id ?? null;
    this.notify();
    try {
      await driver.connect();
      entry.lastError = null;
    } catch (e) {
      entry.lastError = (e as Error).message;
      this.log(`connect ${driver.id} failed: ${entry.lastError}`);
    }
    // describe() can grow after connect (e.g. endpoints found); fill in any new profile keys.
    const profile = this.profiles.ensureDefault(driver.model, driver.describe());
    await this.applyProfile(driver.id, profile);
    try { await driver.getStatus(); } catch { /* reported via events */ }
    this.notify();
  }

  private async detach(key: string): Promise<void> {
    const l = this.live.get(key);
    if (!l) return;
    this.live.delete(key);
    l.unsub();
    try { await l.driver.disconnect(); } catch { /* ignore */ }
    this.log(`detach ${key}`);
    this.notify();
  }

  private notify(): void {
    if (this.notifyTimer) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      this.changed.emit(this.list());
    }, 50);
  }

  list(): DeviceSummary[] {
    return [...this.live.values()].map(({ driver, appliedProfileId, lastError, category, imageKey }) => ({
      id: driver.id,
      driverId: driver.driverId,
      name: driver.name,
      model: driver.model,
      vendorId: driver.vendorId,
      productId: driver.productId,
      mock: driver.mock,
      experimental: driver.experimental,
      protocolSource: driver.protocolSource,
      category,
      imageKey,
      model3d: this.packFor(driver)?.manifest.model,
      status: withDerived(driver.peekStatus()),
      settings: driver.getSettings(),
      descriptors: driver.describe(),
      activeProfileId: appliedProfileId,
      lastError
    })).sort((a, b) => Number(a.mock) - Number(b.mock) || a.name.localeCompare(b.name));
  }

  private packFor(driver: DeviceDriver): LoadedPack | undefined {
    return this.packs.find((p) => p.manifest.usb.some((u) => u.vendorId === driver.vendorId && u.productId === driver.productId));
  }

  /** The pack's own 3D model file (device.json "model".file): only a plain file name inside the pack folder, at most 16 MB. */
  modelFile(id: string): Uint8Array | null {
    const l = this.live.get(id);
    const pack = l && this.packFor(l.driver);
    const name = pack?.manifest.model?.file;
    if (!pack || typeof name !== 'string' || basename(name) !== name || !/^[A-Za-z0-9._-]+\.(glb|gltf)$/.test(name)) return null;
    const file = join(pack.dir, name);
    try {
      if (!statSync(file).isFile() || statSync(file).size > MODEL_FILE_MAX) return null;
      return new Uint8Array(readFileSync(file));
    } catch { return null; }
  }

  get(id: string): DeviceSummary | null {
    return this.list().find((d) => d.id === id) ?? null;
  }

  drivers(): DeviceDriver[] { return [...this.live.values()].map((l) => l.driver); }

  async refresh(id: string): Promise<DeviceSummary | null> {
    const l = this.live.get(id);
    if (!l) return null;
    try { await l.driver.getStatus(); } catch (e) { l.lastError = (e as Error).message; }
    return this.get(id);
  }

  /** Live preview: send one setting to the device. Profiles are only changed by Save. */
  async set(id: string, key: string, value: SettingValue): Promise<SetResult> {
    const l = this.live.get(id);
    if (!l) return { ok: false, error: 'device not found' };
    const d = l.driver.describe().find((x) => x.key === key);
    if (d?.noLiveDeploy) return { ok: true, deferred: true, note: `${d.label} is applied on Save` };
    const res = await l.driver.setSetting(key, value);
    if (!res.ok) l.lastError = res.error ?? null;
    this.events.emit({ deviceId: id, type: 'log', at: Date.now(), payload: { type: 'log', message: `set ${key}: ${res.ok ? 'ok' : res.error}${res.note ? ` (${res.note})` : ''}`, data: res.written } });
    this.notify();
    return res;
  }

  async action(id: string, action: string): Promise<SetResult> {
    const l = this.live.get(id);
    if (!l) return { ok: false, error: 'device not found' };
    if (!l.driver.runAction) return { ok: false, error: 'driver has no actions' };
    return l.driver.runAction(action.replace(/^action:/, ''));
  }

  /** Send every setting of `profile` (plus the model's global settings) to the device. */
  async deploy(id: string, profile: Profile): Promise<SetResult> {
    const l = this.live.get(id);
    if (!l) return { ok: false, error: 'device not found' };
    if (profile.model !== l.driver.model) return { ok: false, error: 'profile is for another model' };
    const values = this.profiles.effective(profile);
    const written: string[] = [];
    const notes: string[] = [];
    let error: string | undefined;
    for (const d of l.driver.describe()) {
      if (d.kind === 'action' || d.kind === 'readonly' || d.scope === 'device' || !(d.key in values)) continue;
      const r = await l.driver.setSetting(d.key, values[d.key]);
      if (!r.ok) { error = `${d.label}: ${r.error}`; l.lastError = error; continue; }
      written.push(...(r.written ?? []));
      if (r.deferred && r.note && !notes.includes(r.note)) notes.push(r.note);
    }
    l.appliedProfileId = profile.id;
    this.log(`deployed profile "${profile.name}" to ${id} (${written.length} reports)`);
    this.events.emit({ deviceId: id, type: 'log', at: Date.now(), payload: { type: 'log', message: `deploy "${profile.name}": ${written.length} reports${notes.length ? `; ${notes.join('; ')}` : ''}`, data: written } });
    this.notify();
    if (error) return { ok: false, error, written };
    return { ok: true, written, deferred: written.length === 0 && notes.length > 0, note: notes.join('; ') || undefined };
  }

  async applyProfile(id: string, profile: Profile): Promise<void> {
    await this.deploy(id, profile);
  }

  /** Apply `profile` to every connected device of its model. */
  async applyToModel(profile: Profile, force = false): Promise<void> {
    for (const l of this.live.values()) {
      if (l.driver.model === profile.model && (force || l.appliedProfileId !== profile.id)) await this.deploy(l.driver.id, profile);
    }
  }

  models(): string[] { return [...new Set(this.drivers().map((d) => d.model))]; }

  appliedProfile(id: string): string | null { return this.live.get(id)?.appliedProfileId ?? null; }
}

/** Adds derived status fields the UI relies on (extra.chargeState). */
function withDerived(s: DeviceStatus): DeviceStatus {
  if (s.charging === null || s.battery === null && !s.charging) return s;
  const chargeState = s.charging ? ((s.battery ?? 0) >= 100 ? 'charged' : 'charging') : 'discharging';
  return { ...s, extra: { ...s.extra, chargeState } };
}
