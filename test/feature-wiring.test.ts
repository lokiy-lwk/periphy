// Wiring tests: battery alert dedupe/snooze, HID capture instrumentation, the ambient service and
// the OBS/Discord integration lifecycle/config surface. No Electron app, no real timers/devices.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FeaturesConfigStore, defaultConfig, sanitizeConfig } from '../src/main/features/config';
import { BatteryHealthCenter } from '../src/main/features/battery/health';
import { evaluateDeviceBatteryAlerts } from '../src/main/features/battery/wiring';
import { instrumentHidHandle } from '../src/main/devices/hid';
import { clearHidCapture, hidCapture, startHidCapture, stopHidCapture } from '../src/main/system/hid-capture';
import { AmbientService, normalizeBitmapFrame, type AmbientFrameSource } from '../src/main/features/ambient-service';
import { IntegrationRuntime, type ObsTransport, type PresenceTransport } from '../src/main/features/integrations/runtime';
import type { DiscordActivity } from '../src/main/features/integrations/discord';
import type {
  AmbientConfig, AppFeaturesConfig, IntegrationsConfig, IntegrationsDiscordConfig
} from '../src/shared/app-features';
import type { DeviceSummary, SetResult, SettingDescriptor, SettingValue } from '../src/shared/types';

const tmps: string[] = [];
after(() => { for (const t of tmps) rmSync(t, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'td-fw-')); tmps.push(d); return d; };

function device(id: string, battery: number | null, charging: boolean | null, extra: Record<string, string | number | boolean | null> = {}): DeviceSummary {
  return {
    id, driverId: 'test', name: `Device ${id}`, model: 'm', vendorId: 0, productId: 0, mock: true, experimental: false,
    protocolSource: '', category: 'headset', imageKey: 'headset',
    status: { connected: true, connection: 'usb', battery, charging, extra, updatedAt: 0 },
    descriptors: [], settings: {}, activeProfileId: null
  } as unknown as DeviceSummary;
}

// ---- battery alerts -------------------------------------------------------------------------
test('battery alerts fire once per discharge cycle and re-arm after charging', () => {
  const center = new BatteryHealthCenter({ low: 20, critical: 10, hysteresis: 5 });
  let now = 1_000;
  const low = () => [device('d1', 18, false)];

  assert.equal(evaluateDeviceBatteryAlerts(center, low(), now).length, 1);
  now += 1_000;
  assert.deepEqual(evaluateDeviceBatteryAlerts(center, low(), now), [], 'same cycle must not repeat');

  now += 1_000;
  evaluateDeviceBatteryAlerts(center, [device('d1', 100, true)], now);
  now += 1_000;
  const again = evaluateDeviceBatteryAlerts(center, low(), now);
  assert.deepEqual(again.map((a) => a.kind), ['low']);

  now += 1_000;
  assert.deepEqual(evaluateDeviceBatteryAlerts(center, [device('d1', 9, false)], now).map((a) => a.kind), ['critical']);
  now += 1_000;
  assert.deepEqual(evaluateDeviceBatteryAlerts(center, [device('d1', 8, false)], now), []);
});

test('battery snooze suppresses alerts and lets one fire after it expires', () => {
  const center = new BatteryHealthCenter({ low: 20, critical: 10 });
  const now = 10_000;
  center.snooze('d1', 60_000, now);
  assert.equal(evaluateDeviceBatteryAlerts(center, [device('d1', 12, false)], now + 10_000).length, 0);
  assert.equal(evaluateDeviceBatteryAlerts(center, [device('d1', 12, false)], now + 60_001).length, 1);
  // A disconnected or level-less device never alerts.
  assert.equal(evaluateDeviceBatteryAlerts(center, [device('d2', null, false)], now).length, 0);
});

// ---- HID capture instrumentation -------------------------------------------------------------
class FakeRawHid {
  readonly writes: number[][] = [];
  readonly features: number[][] = [];
  dataListener: ((bytes: Buffer) => void) | null = null;
  constructor(readonly name = 'fake') {}

  async write(data: number[] | Buffer): Promise<number> {
    const bytes = Array.from(data);
    this.writes.push(bytes);
    return bytes.length;
  }

  async sendFeatureReport(data: number[] | Buffer): Promise<number> {
    const bytes = Array.from(data);
    this.features.push(bytes);
    return bytes.length;
  }

  async getFeatureReport(): Promise<Buffer> {
    return Buffer.from([0x0a, 0x11, 0x22]);
  }

  async read(): Promise<Buffer> {
    return Buffer.from([0x03, 0x44]);
  }

  on(event: string, listener: (bytes: Buffer) => void): this {
    if (event === 'data') this.dataListener = listener;
    return this;
  }

  emitData(bytes: number[]): void {
    this.dataListener?.(Buffer.from(bytes));
  }
}

test('HID handles record out/feature/in reports and stay silent when capture is off', async () => {
  stopHidCapture();
  startHidCapture({ maxReports: 100, maxBytes: 10_000 });
  try {
    const raw = new FakeRawHid();
    const handle = instrumentHidHandle(raw, '046d:c33f', 'Fake Mouse');
    assert.equal(instrumentHidHandle(handle, '046d:c33f', 'Fake Mouse'), handle, 'instrumentation is idempotent');
    handle.on('data', () => undefined);

    await handle.write([0x02, 0x10]);
    await handle.sendFeatureReport([0x05, 0x01]);
    await handle.getFeatureReport(0x0a, 3);
    await handle.read();
    raw.emitData([0x03, 0x99]);

    const snapshot = hidCapture.snapshot();
    assert.equal(snapshot.reports.length, 5);
    assert.deepEqual(snapshot.reports.map((r) => r.direction), ['out', 'feature', 'feature', 'in', 'in']);
    assert.deepEqual(snapshot.reports[0].bytes, [0x02, 0x10]);
    assert.equal(snapshot.reports[0].deviceKey, '046d:c33f');
    assert.equal(snapshot.reports[2].reportId, 0x0a);
    assert.deepEqual(snapshot.reports[3].bytes, [0x03, 0x44]);
    assert.deepEqual(snapshot.reports[4].bytes, [0x03, 0x99]);
  } finally {
    stopHidCapture();
    clearHidCapture();
  }

  // With no capture session the same instrumented handle still works and records nothing.
  const raw = new FakeRawHid();
  const handle = instrumentHidHandle(raw, '046d:c33f');
  await handle.write([1, 2, 3]);
  await handle.read();
  raw.emitData([4]);
  assert.equal(hidCapture.snapshot().reports.length, 0);
});

// ---- ambient service ------------------------------------------------------------------------
type ManagerFake = { list(): DeviceSummary[]; set(id: string, key: string, value: SettingValue): Promise<SetResult> };

function zoneDevice(id: string, zones: Array<{ id: string; label: string }>): DeviceSummary {
  const descriptor: SettingDescriptor = {
    key: 'lighting.zones', label: 'Zone colours', group: 'Lighting', kind: 'colorZones', default: { zones: {} },
    zones: { zones }
  };
  return { ...device(id, 80, false), descriptors: [descriptor] } as unknown as DeviceSummary;
}

function colorDevice(id: string): DeviceSummary {
  const descriptor: SettingDescriptor = {
    key: 'lighting.color', label: 'Colour', group: 'Lighting', kind: 'color', default: '#ffffff'
  };
  return { ...device(id, 80, false), descriptors: [descriptor] } as unknown as DeviceSummary;
}

function managerFake(devices: DeviceSummary[]): ManagerFake & { calls: Array<{ id: string; key: string; value: SettingValue }> } {
  const calls: Array<{ id: string; key: string; value: SettingValue }> = [];
  return {
    calls,
    list: () => devices,
    set: async (id, key, value) => { calls.push({ id, key, value }); return { ok: true }; }
  };
}

function ambientConfig(layout: AmbientConfig['layout'] = { kind: 'grid', edge: 'top', cols: 2, rows: 1, thickness: 0.12 }): AmbientConfig {
  return { enabled: true, fps: 10, brightness: 100, saturation: 100, smoothing: 0, layout };
}

function splitFrame(): { data: Uint8ClampedArray; width: number; height: number } {
  const data = new Uint8ClampedArray(2 * 4);
  // left pixel red, right pixel blue (RGBA)
  data.set([255, 0, 0, 255, 0, 0, 255, 255]);
  return { data, width: 2, height: 1 };
}

function solidFrame(r: number, g: number, b: number): { data: Uint8ClampedArray; width: number; height: number } {
  const data = new Uint8ClampedArray(4);
  data.set([r, g, b, 255]);
  return { data, width: 1, height: 1 };
}

function serviceFor(manager: ManagerFake, config: AmbientConfig, frameSource: AmbientFrameSource | null): AmbientService {
  return new AmbientService({
    manager,
    getConfig: () => config,
    frameSource,
    now: () => 0,
    scheduler: { schedule: () => 0, cancel: () => undefined },
    log: () => undefined
  });
}

test('ambient service maps frame zones through manager.set and skips unchanged colours', async () => {
  const manager = managerFake([zoneDevice('mouse', [{ id: 'left', label: 'Left' }, { id: 'right', label: 'Right' }])]);
  let frame = splitFrame();
  const service = serviceFor(manager, ambientConfig(), { capture: async () => frame });
  service.start();
  await service.tick();

  assert.deepEqual(manager.calls, [{
    id: 'mouse', key: 'lighting.zones', value: { zones: { left: '#ff0000', right: '#0000ff' } }
  }]);

  await service.tick();
  assert.equal(manager.calls.length, 1, 'identical colours are not re-sent');

  frame = splitFrame();
  frame.data.set([0, 255, 0, 255, 0, 255, 0, 255]);
  await service.tick();
  assert.deepEqual(manager.calls.at(-1)?.value, { zones: { left: '#00ff00', right: '#00ff00' } });
  service.dispose();
});

test('ambient service uses lighting.color for single-colour devices and fails closed without a source', async () => {
  const manager = managerFake([colorDevice('pad')]);
  const service = serviceFor(manager, ambientConfig({ kind: 'grid', edge: 'top', cols: 1, rows: 1, thickness: 0.12 }), { capture: async () => solidFrame(10, 20, 30) });
  service.start();
  await service.tick();
  assert.deepEqual(manager.calls, [{ id: 'pad', key: 'lighting.color', value: '#0a141e' }]);
  service.dispose();

  const off = serviceFor(manager, ambientConfig(), null);
  off.start();
  assert.equal(off.state().running, false);
  assert.equal(off.state().error, 'no display source');
  await off.tick();
  assert.equal(manager.calls.length, 1);
  off.dispose();
});

test('desktop bitmaps are converted from BGRA on Windows and RGBA elsewhere', () => {
  const bgra = new Uint8Array([30, 20, 10, 128]); // B=30 G=20 R=10
  assert.deepEqual(Array.from(normalizeBitmapFrame(bgra, 1, 1, 'win32').data), [10, 20, 30, 255]);
  assert.deepEqual(Array.from(normalizeBitmapFrame(bgra, 1, 1, 'linux').data), [30, 20, 10, 255]);
  assert.throws(() => normalizeBitmapFrame(new Uint8Array(3), 1, 1), /expected 4/);
});

// ---- integrations config + runtime ----------------------------------------------------------
function enabledIntegrations(): IntegrationsConfig {
  const base = defaultConfig().integrations;
  const discord: IntegrationsDiscordConfig = {
    ...base.discord, enabled: true, clientId: '123456789012345678', details: '{profile}', state: '{game}'
  };
  return {
    ...base,
    obs: { ...base.obs, enabled: true, sceneByGame: { 'game.exe': 'Gameplay' }, idleScene: 'Desktop' },
    discord
  };
}

class FakeObs implements ObsTransport {
  state = 'idle';
  connects = 0;
  disconnects = 0;
  scenes: string[] = [];
  readonly sources: Array<{ scene: string; source: string; enabled: boolean }> = [];
  private readonly listeners = new Set<(event: { type: string }) => void>();

  async connect(): Promise<void> {
    this.connects++;
    this.state = 'ready';
    this.emit({ type: 'connected' });
  }

  disconnect(): void { this.disconnects++; this.state = 'idle'; }

  onEvent(listener: (event: { type: string }) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: { type: string }): void { for (const listener of [...this.listeners]) listener(event); }

  async setCurrentScene(scene: string): Promise<void> { this.scenes.push(scene); }

  async setSourceEnabled(scene: string, source: string, enabled: boolean): Promise<void> {
    this.sources.push({ scene, source, enabled });
  }
}

class FakeDiscord implements PresenceTransport {
  state = 'idle';
  connects = 0;
  disconnects = 0;
  clears = 0;
  activities: DiscordActivity[] = [];
  private readonly listeners = new Set<(event: { type: string }) => void>();

  async connect(): Promise<void> {
    this.connects++;
    this.state = 'ready';
    for (const listener of [...this.listeners]) listener({ type: 'ready' });
  }

  disconnect(): void { this.disconnects++; this.state = 'idle'; }

  onEvent(listener: (event: { type: string }) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async setActivity(activity: DiscordActivity): Promise<void> { this.activities.push(activity); }

  async clearActivity(): Promise<void> { this.clears++; }
}

test('integration config sanitisation clamps mappings and drops socket/URL overrides', () => {
  const cfg = sanitizeConfig({
    integrations: {
      httpEnabled: true, presenceEnabled: true, token: 'A'.repeat(20),
      obs: {
        enabled: true, password: 'p'.repeat(400),
        sceneByGame: { ' GAME.EXE ': '  Gameplay  ', '': 'ignored', '__proto__': 'ignored' },
        sceneByProfile: { headset_model: 'Headset' },
        idleScene: '   ',
        muteSource: { scene: 'Gameplay', source: '' },
        url: 'ws://evil.example:4455', socketPaths: ['/tmp/obs']
      },
      discord: {
        enabled: true, clientId: '123',
        details: 'a\u0000b', buttons: [
          { label: 'ok', url: 'https://example.com' },
          { label: 'bad', url: 'javascript:alert(1)' },
          { label: 'third', url: 'https://example.org' }
        ],
        socketPaths: ['/tmp/discord-ipc-0']
      }
    }
  });

  const obs = cfg.integrations.obs;
  assert.equal(obs.enabled, true);
  assert.equal(obs.password.length, 256);
  assert.deepEqual(obs.sceneByGame, { 'game.exe': 'Gameplay' });
  assert.deepEqual(obs.sceneByProfile, { headset_model: 'Headset' });
  assert.equal(Object.hasOwn(obs.sceneByGame, '__proto__'), false);
  assert.equal(obs.idleScene, null);
  assert.equal(obs.muteSource, null);
  assert.equal(Object.hasOwn(obs, 'url'), false);
  assert.deepEqual(cfg.integrations.discord.buttons, [
    { label: 'ok', url: 'https://example.com' },
    { label: 'third', url: 'https://example.org' }
  ]);
  assert.equal(cfg.integrations.discord.clientId, '');
  assert.equal(cfg.integrations.discord.details, 'a b');
  assert.equal(Object.hasOwn(cfg.integrations.discord, 'socketPaths'), false);

  const ambient = sanitizeConfig({ ambient: { fps: 999, brightness: -5, saturation: 500, smoothing: 100, layout: { kind: 'nope', cols: 999, rows: 0, thickness: 9 } } }).ambient;
  assert.equal(ambient.fps, 30);
  assert.equal(ambient.brightness, 0);
  assert.equal(ambient.saturation, 200);
  assert.equal(ambient.smoothing, 95);
  assert.equal(ambient.layout.kind, 'border');
  assert.equal(ambient.layout.cols, 32);
  assert.equal(ambient.layout.rows, 1);
  assert.equal(ambient.layout.thickness, 0.5);

  const health = sanitizeConfig({ batteryHealth: { devices: { d: { low: 5, critical: 30, hysteresis: 500, snoozeUntil: Number.NaN } } } }).batteryHealth.devices.d;
  assert.equal(health.low, 5);
  assert.equal(health.critical, 4);
  assert.equal(health.hysteresis, 50);
  assert.equal(health.snoozeUntil, null);
});

test('config store merges nested integration and battery sections across patches', () => {
  const dir = tmp();
  const store = new FeaturesConfigStore(dir);
  store.set({ integrations: { obs: { enabled: true, password: 'secret' } } } as never);
  store.set({ integrations: { discord: { details: '{game}' } } } as never);
  const cfg: AppFeaturesConfig = store.get();
  assert.equal(cfg.integrations.obs.enabled, true);
  assert.equal(cfg.integrations.obs.password, 'secret');
  assert.equal(cfg.integrations.discord.details, '{game}');

  store.set({ batteryHealth: { devices: { a: { enabled: true, low: 15, critical: 5, hysteresis: 5, snoozeUntil: null } } } });
  store.set({ batteryHealth: { devices: { b: { enabled: false, low: 30, critical: 20, hysteresis: 2, snoozeUntil: 1234 } } } });
  const devices = store.get().batteryHealth.devices;
  assert.equal(devices.a.low, 15);
  assert.equal(devices.b.snoozeUntil, 1234);
  store.flush();
});

test('integration runtime starts/stops fake transports and re-sends state on reconnect', async () => {
  const obs = new FakeObs();
  const discord = new FakeDiscord();
  const config = enabledIntegrations();
  const runtime = new IntegrationRuntime({
    config,
    log: () => undefined,
    debounceMs: 0,
    now: () => 1_700_000_000_000,
    obsFactory: () => obs,
    discordFactory: () => discord
  });

  assert.equal(obs.connects, 1);
  assert.equal(discord.connects, 1);
  assert.deepEqual(runtime.status(), { obs: { enabled: true, state: 'ready' }, discord: { enabled: true, state: 'ready' } });

  runtime.update({ game: { exe: 'game.exe', title: 'My Game' }, profile: { id: 'p1', name: 'FPS', model: 'm' } });
  await runtime.flush();
  assert.deepEqual(obs.scenes, ['Gameplay']);
  assert.equal(discord.activities.length, 1);
  assert.equal(discord.activities[0].details, 'FPS');

  // Transport reconnect asks the controller to re-send everything.
  obs.emit({ type: 'connected' });
  await runtime.flush();
  assert.deepEqual(obs.scenes, ['Gameplay', 'Gameplay']);
  assert.equal(discord.activities.length, 2, 'presence is re-sent after a transport reconnect');
  assert.deepEqual(discord.activities[1], discord.activities[0]);

  runtime.apply({
    ...config,
    obs: { ...config.obs, enabled: false },
    discord: { ...config.discord, enabled: false }
  });
  assert.equal(obs.disconnects, 1);
  assert.equal(discord.disconnects, 1);
  assert.equal(runtime.status().obs.enabled, false);
  assert.equal(runtime.status().discord.enabled, false);

  runtime.apply({ ...config, discord: { ...config.discord, enabled: true, clientId: '' } });
  assert.equal(runtime.status().discord.enabled, true);
  assert.equal(runtime.status().discord.state, 'unconfigured');
  runtime.dispose();
});
