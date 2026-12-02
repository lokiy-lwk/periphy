// Wires every app-level feature module (profiles+, macros, lighting sync, OSD, battery centre,
// integrations, updates) into the main process: IPC handlers, hotkeys and event listeners.
import { BrowserWindow, dialog, globalShortcut } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EventChannel, EventMap, InvokeChannel, InvokeMap } from '../../shared/ipc';
import type {
  AppFeaturesConfig, BatteryOverview, HidCaptureResult, IntegrationEvent, IntegrationsStatus, LightingScene
} from '../../shared/app-features';
import type { ActionHotkeyStatus } from '../../shared/hotkeys';
import type { DeviceSummary, ForegroundInfo, KeymapValue, SettingValue } from '../../shared/types';
import type { DeviceManager } from '../devices/manager';
import type { ProfileStore } from '../store/profile-store';
import type { SettingsStore } from '../store/settings-store';
import { FeaturesConfigStore } from './config';
import { BUNDLE_EXT, parseBundle, safeFileName, toBundle } from './profiles-plus/bundle';
import { scanGames } from './profiles-plus/games';
import { HotkeyManager, cycle } from './profiles-plus/hotkeys';
import { ActionHotkeyManager } from './hotkeys/global';
import { primaryDevice, toggleLighting, toggleMute } from './device-actions';
import { MacroStore } from './macros/store';
import { dryRun, macroActionId, sanitizeMacro, NullMacroPlayer, parseMacroAction, type MacroPlayer } from './macros/model';
import { planAll, syncScene } from './lighting/scene';
import { openRgbSession } from './lighting/openrgb';
import { AmbientService, createDesktopCapturerFrameSource } from './ambient-service';
import { OsdDiffer } from './osd/events';
import { OsdWindow } from './osd/window';
import { BatteryTracker } from './battery/tracker';
import { BatteryHealthCenter } from './battery/health';
import { evaluateDeviceBatteryAlerts } from './battery/wiring';
import { HttpEventApi, newToken } from './integrations/http-api';
import { BridgeRuntime } from './integrations/bridge';
import { NullPresence, type PresenceProvider } from './integrations/presence';
import { IntegrationRuntime } from './integrations/runtime';
import { createUpdater } from './updates/updater';
import { readForeground } from '../system/foreground';
import {
  clearHidCapture, exportHidCapture, hidCapture, importHidCapture, startHidCapture, stopHidCapture
} from '../system/hid-capture';
import { analyzeCapture } from '../system/hid-analysis';

export interface AppFeaturesDeps {
  userData: string;
  appVersion: string;
  manager: DeviceManager;
  profiles: ProfileStore;
  settings: SettingsStore;
  handle: <C extends InvokeChannel>(channel: C, fn: (...args: InvokeMap[C]['args']) => Promise<InvokeMap[C]['result']> | InvokeMap[C]['result']) => void;
  send: <C extends EventChannel>(channel: C, payload: EventMap[C]) => void;
  log: (msg: string) => void;
  /** Extension points. Defaults: no macro playback, legacy presence stub (built-in OBS/Discord are configured per-user). */
  macroPlayer?: MacroPlayer;
  presence?: PresenceProvider;
  /** Show the window when hidden, hide it when visible. Used by the "show/hide window" hotkey. */
  toggleWindow?: () => void;
  /** Disable windows and global shortcuts (smoke test, screenshots). */
  isolated?: boolean;
}

export interface AppFeatures { dispose(): void }

export function registerAppFeatures(d: AppFeaturesDeps): AppFeatures {
  const { manager, profiles, handle } = d;
  const config = new FeaturesConfigStore(d.userData);
  const macros = new MacroStore(d.userData);
  const battery = new BatteryTracker(d.userData);
  const player: MacroPlayer = d.macroPlayer ?? new NullMacroPlayer();
  const presence: PresenceProvider = d.presence ?? new NullPresence();
  const osd = new OsdWindow(() => config.get().osd);
  const differ = new OsdDiffer();
  const portFile = join(d.userData, 'integration-port.txt');

  const activate = (model: string, id: string) => {
    profiles.setDefault(model, id);
    const p = profiles.byId(id);
    if (p) void manager.applyToModel(p, true);
  };

  // ---- hotkeys --------------------------------------------------------------------------------
  const hotkeys = new HotkeyManager({
    registrar: { register: (a, cb) => globalShortcut.register(a, cb), unregister: (a) => globalShortcut.unregister(a) },
    models: () => [...new Set(manager.list().map((x) => x.model))],
    profilesFor: (m) => profiles.forModel(m),
    currentId: (m) => profiles.defaultFor(m)?.id ?? null,
    activate,
    profileById: (id) => profiles.byId(id)
  });
  let hotkeyStatus = { registered: [] as string[], failed: [] as string[] };
  let hotkeyKey = '';
  const applyHotkeys = () => {
    const next = config.get().hotkeys;
    const key = JSON.stringify(next);
    if (key === hotkeyKey) return;
    hotkeyKey = key;
    hotkeyStatus = d.isolated ? hotkeyStatus : hotkeys.apply(next);
  };

  // ---- quick-action hotkeys (mute, lighting, profile cycle, window) ----------------------------
  const activeDevice = () => primaryDevice(manager.list());
  const runAction = (kind: 'mute' | 'toggleLighting') => {
    const dev = activeDevice();
    if (!dev) return;
    const result = kind === 'mute' ? toggleMute(manager, dev.id) : toggleLighting(manager, dev.id);
    void result.then((r) => { if (!r.ok) d.log(`hotkey ${kind}: ${r.error ?? 'failed'}`); });
  };
  const actionHotkeys = new ActionHotkeyManager(
    { register: (a, cb) => globalShortcut.register(a, cb), unregister: (a) => globalShortcut.unregister(a) },
    {
      cycleProfile: () => {
        const dev = activeDevice();
        if (!dev) return;
        const list = profiles.forModel(dev.model);
        const id = cycle(list, dev.activeProfileId ?? profiles.defaultFor(dev.model)?.id ?? null, 1);
        if (id) activate(dev.model, id);
      },
      mute: () => runAction('mute'),
      toggleLighting: () => runAction('toggleLighting'),
      toggleWindow: () => d.toggleWindow?.()
    }
  );
  let actionHotkeyStatus: ActionHotkeyStatus = { registered: [], failed: [] };
  let actionHotkeyKey = '';
  const applyActionHotkeys = () => {
    const cfg = config.get().actionHotkeys;
    const legacy = config.get().hotkeys;
    const taken = legacy.enabled ? [legacy.next, legacy.previous, ...Object.keys(legacy.select)] : [];
    const key = JSON.stringify([cfg, taken]);
    if (key === actionHotkeyKey) return;
    actionHotkeyKey = key;
    actionHotkeyStatus = d.isolated ? actionHotkeyStatus : actionHotkeys.apply(cfg, taken);
  };

  // ---- battery alerts -------------------------------------------------------------------------
  // Defaults are seeded from the existing settings/thresholds; persisted per-device entries win.
  const fallbackLow = d.settings.get().lowBatteryWarning;
  const batteryHealth = new BatteryHealthCenter({ low: fallbackLow, critical: Math.max(0, fallbackLow - 5) });
  const seedBatteryHealth = (c: AppFeaturesConfig) => {
    for (const [id, cfg] of Object.entries(c.batteryHealth.devices)) batteryHealth.configure(id, cfg);
    for (const [id, low] of Object.entries(c.batteryThresholds)) {
      if (c.batteryHealth.devices[id]) continue;
      batteryHealth.configure(id, { low });
    }
  };
  seedBatteryHealth(config.get());

  // ---- ambient screen lighting ----------------------------------------------------------------
  const ambient = new AmbientService({
    manager,
    getConfig: () => config.get().ambient,
    frameSource: d.isolated ? null : createDesktopCapturerFrameSource(),
    log: d.log
  });

  // ---- integrations ---------------------------------------------------------------------------
  const sceneNow = (over?: Partial<LightingScene>): LightingScene => ({ ...config.get().scene, ...(over ?? {}) });
  const api = new HttpEventApi({
    portFile, getToken: () => config.get().integrations.token, log: d.log,
    getState: () => bridge.snapshot(),
    onEvent: async (e: IntegrationEvent) => {
      if (e.type === 'osd') osd.show('custom', e.title, e.detail);
      else if (e.type === 'lighting') {
        const s = sceneNow(e.scene);
        await syncScene(manager, s);
        bridge.setLighting(s);
      } else {
        // Home Assistant may omit the model: fall back to the active device.
        const model = e.model ?? manager.list().find((x) => x.status.connected || x.mock)?.model;
        if (!model) throw new Error('no active device');
        const p = profiles.get().profiles.find((x) => x.model === model && x.name.toLowerCase() === e.profile.toLowerCase());
        if (!p) throw new Error('profile not found');
        activate(p.model, p.id);
      }
    }
  });
  const bridge = new BridgeRuntime({
    config: config.get().integrations, version: d.appVersion, log: d.log, isolated: d.isolated,
    state: { lighting: config.get().scene }
  });
  const runtime = new IntegrationRuntime({ config: config.get().integrations, log: d.log, isolated: d.isolated });
  let lastIntegrationConfig = '';
  const applyIntegrations = () => {
    const c = config.get().integrations;
    // The HTTP token is generated once, on first enable; the resulting config change re-enters.
    if (c.httpEnabled && !d.isolated && !c.token) {
      config.set({ integrations: { token: newToken() } as AppFeaturesConfig['integrations'] });
      return;
    }
    const key = JSON.stringify({
      httpEnabled: c.httpEnabled, presenceEnabled: c.presenceEnabled, obs: c.obs, discord: c.discord,
      webhooks: c.webhooks, homeAssistant: c.homeAssistant
    });
    if (key === lastIntegrationConfig) return;
    lastIntegrationConfig = key;
    if (c.httpEnabled && !d.isolated) void api.start().catch((e: Error) => d.log(`integrations: ${e.message}`)); else api.stop();
    if (c.presenceEnabled && presence.available) void presence.connect(); else if (presence.available) void presence.disconnect();
    runtime.apply(c);
    bridge.apply(c);
  };
  const status = (): IntegrationsStatus => {
    const r = runtime.status();
    return {
      enabled: api.running, port: api.port, portFile, token: config.get().integrations.token, lastEvents: [...api.recent],
      // Legacy field: the injected provider wins, otherwise it mirrors the Discord transport.
      presence: presence.available ? { available: true, state: 'ready' } : { available: r.discord.enabled, state: r.discord.enabled ? r.discord.state : 'stub' },
      obs: r.obs,
      discord: r.discord,
      bridge: bridge.status()
    };
  };

  // Outbound `feature` events carry section names only; integration secrets never leave the process.
  const BRIDGE_FEATURE_SECTIONS = ['hotkeys', 'osd', 'scene', 'openrgb', 'ambient', 'batteryHealth', 'autoUpdate'] as const;
  let bridgeSectionSnapshot: Record<string, string> = {};
  const notifyBridgeFeatures = (c: AppFeaturesConfig) => {
    const next: Record<string, string> = {};
    const changed: string[] = [];
    for (const section of BRIDGE_FEATURE_SECTIONS) {
      const json = JSON.stringify(c[section]);
      next[section] = json;
      if (bridgeSectionSnapshot[section] !== undefined && bridgeSectionSnapshot[section] !== json) changed.push(section);
    }
    const first = Object.keys(bridgeSectionSnapshot).length === 0;
    bridgeSectionSnapshot = next;
    if (!first && changed.length > 0) bridge.featuresChanged(changed);
  };
  notifyBridgeFeatures(config.get());

  // Controller state: active device/profile/mic from the device list, game from the foreground poll.
  let controllerKey = '';
  const pushIntegrationState = (list: DeviceSummary[]) => {
    const dev = list.find((x) => x.status.connected || x.mock) ?? null;
    const profile = dev ? profiles.byId(dev.activeProfileId ?? '') ?? profiles.defaultFor(dev.model) : null;
    const muted = dev && typeof dev.status.extra.micMuted === 'boolean' ? dev.status.extra.micMuted : undefined;
    const battery = dev && typeof dev.status.battery === 'number'
      ? { level: dev.status.battery, charging: dev.status.charging === true }
      : null;
    const key = JSON.stringify([dev?.id ?? null, profile?.id ?? null, muted ?? null, battery]);
    if (key === controllerKey) return;
    controllerKey = key;
    runtime.setDevice(dev ? { id: dev.id, name: dev.name, model: dev.model } : null);
    runtime.setProfile(profile ? { id: profile.id, name: profile.name, model: profile.model } : null);
    if (muted !== undefined) runtime.setMuted(muted);
    bridge.setDevice(dev ? { id: dev.id, name: dev.name, model: dev.model } : null);
    bridge.setProfile(profile ? { id: profile.id, name: profile.name, model: profile.model } : null);
    bridge.setMuted(muted);
    bridge.setBattery(battery);
  };

  let foregroundTimer: NodeJS.Timeout | null = null;
  let gameKey = '';
  const updateGame = (info: ForegroundInfo) => {
    const game = info.exe ? { exe: info.exe, title: info.title ?? undefined } : null;
    const key = game ? `${game.exe}\u0000${game.title ?? ''}` : '';
    if (key === gameKey) return;
    gameKey = key;
    runtime.setGame(game);
    bridge.setGame(game);
  };
  const syncForegroundPoll = () => {
    const c = config.get().integrations;
    const wanted = !d.isolated && (c.obs.enabled || c.discord.enabled);
    if (wanted && !foregroundTimer) {
      foregroundTimer = setInterval(() => updateGame(readForeground()), 1500);
      updateGame(readForeground());
    } else if (!wanted && foregroundTimer) {
      clearInterval(foregroundTimer);
      foregroundTimer = null;
      updateGame({ exe: null, pid: null, title: null, method: 'unsupported' });
    }
  };

  // ---- device events: OSD, battery, keymap -> macro ---------------------------------------------
  manager.changed.on((list: DeviceSummary[]) => {
    battery.record(list);
    // Low/critical battery is owned by BatteryHealthCenter (once per discharge cycle, snooze-aware);
    // the differ keeps profile/DPI/mic/charged notes and no longer duplicates the low-battery OSD.
    for (const n of differ.diff(list, () => 0, (id) => (id ? profiles.byId(id)?.name ?? null : null))) osd.show(n.kind, n.title, n.detail);
    for (const alert of evaluateDeviceBatteryAlerts(batteryHealth, list, Date.now())) {
      const dev = list.find((x) => x.id === alert.deviceId);
      osd.show('battery', `${alert.level}%`, dev?.name);
    }
    pushIntegrationState(list);
    ambient.sync();
  });
  manager.events.on((e) => {
    if (e.type !== 'button') return;
    const name = (e.payload as { name?: string } | null)?.name;
    const dev = manager.get(e.deviceId);
    if (!name || !dev) return;
    for (const v of Object.values(dev.settings) as SettingValue[]) {
      const bindings = (v as KeymapValue)?.bindings;
      if (!Array.isArray(bindings)) continue;
      for (const b of bindings) {
        const id = b.input === name ? parseMacroAction(b.action) : null;
        const m = id ? macros.get(id) : undefined;
        if (m) void player.play(m).then((r) => { if (!r.ok) d.log(`macro "${m.name}": ${r.message}`); });
      }
    }
  });
  macros.changes.on((list) => d.send('macros:changed', list));
  profiles.changes.on(() => pushIntegrationState(manager.list()));
  let updater: ReturnType<typeof createUpdater> | undefined;
  config.changes.on((c) => {
    d.send('features:changed', c);
    updater?.setAuto(c.autoUpdate);
    seedBatteryHealth(c);
    applyHotkeys();
    applyActionHotkeys();
    applyIntegrations();
    bridge.setLighting(c.scene);
    notifyBridgeFeatures(c);
    syncForegroundPoll();
    ambient.sync();
    pushIntegrationState(manager.list());
  });

  // ---- IPC ------------------------------------------------------------------------------------
  const captureResult = (): HidCaptureResult => {
    const snapshot = hidCapture.snapshot();
    return { active: hidCapture.isActive, snapshot, analysis: analyzeCapture(snapshot) };
  };
  const batteryOverview = (): BatteryOverview[] =>
    battery.overview(config.get().batteryThresholds, d.settings.get().lowBatteryWarning)
      .map((entry) => ({ ...entry, threshold: batteryHealth.configFor(entry.deviceId).low }));

  handle('features:get', () => config.get());
  handle('features:set', (patch) => config.set(patch ?? {}));
  handle('hotkeys:status', () => hotkeyStatus);
  handle('actionHotkeys:status', () => actionHotkeyStatus);

  handle('profilesPlus:export', async (profileId) => {
    const p = profiles.byId(String(profileId));
    if (!p) return { ok: false, error: 'profile not found' };
    const r = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow() ?? undefined as never, {
      defaultPath: safeFileName(p.name), filters: [{ name: 'Periphy profile', extensions: ['json'] }]
    });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    const rules = profiles.get().appRules.filter((x) => x.profileId === p.id).map((x) => x.exe);
    try { writeFileSync(r.filePath, JSON.stringify(toBundle(p, rules), null, 2)); return { ok: true, path: r.filePath }; } catch (e) { return { ok: false, error: (e as Error).message }; }
  });
  handle('profilesPlus:import', async () => {
    const r = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() ?? undefined as never, {
      properties: ['openFile'], filters: [{ name: `Periphy profile (*${BUNDLE_EXT})`, extensions: ['json'] }]
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    try {
      const b = parseBundle(readFileSync(r.filePaths[0], 'utf8'));
      const taken = profiles.forModel(b.profile.model).map((x) => x.name);
      let name = b.profile.name;
      for (let i = 2; taken.includes(name); i++) name = `${b.profile.name.slice(0, 44)} (${i})`;
      const p = profiles.create(b.profile.model, name, b.profile.settings);
      // Rules are not enabled automatically: the user reviews them on the Profiles page.
      return { ok: true, profile: p };
    } catch (e) { return { ok: false, error: (e as Error).message }; }
  });
  handle('games:scan', () => scanGames());

  handle('macros:list', () => macros.list());
  handle('macros:save', (m) => macros.save(m));
  handle('macros:delete', (id) => macros.delete(String(id)));
  handle('macros:dryRun', (m) => dryRun(sanitizeMacro(m)));
  handle('macros:play', async (id) => {
    const m = macros.get(String(id));
    return m ? player.play(m) : { ok: false, supported: false, message: 'macro not found' };
  });
  handle('macros:actions', () => macros.list().map((m) => ({ value: macroActionId(m.id), label: m.name })));

  handle('lighting:plan', (s) => planAll(manager.list(), sceneNow(s)));
  handle('lighting:sync', async (s) => {
    const scene = sceneNow(s);
    const result = await syncScene(manager, scene);
    bridge.setLighting(scene);
    return result;
  });
  handle('lighting:openrgb', async (apply) => {
    const c = config.get();
    if (!c.openrgb.enabled) return { ok: false, controllers: [], error: 'OpenRGB integration is disabled' };
    return openRgbSession(c.openrgb.host, c.openrgb.port, apply ? c.scene.effect === 'off' ? '#000000' : c.scene.color1 : undefined);
  });

  handle('battery:get', () => batteryOverview());
  handle('battery:snooze', (deviceId, durationMs) => {
    const id = String(deviceId);
    const ms = typeof durationMs === 'number' && Number.isFinite(durationMs) ? Math.max(0, Math.min(24 * 3600 * 1000, durationMs)) : 0;
    const snoozeUntil = batteryHealth.snooze(id, ms, Date.now());
    const current = batteryHealth.configFor(id);
    config.set({ batteryHealth: { devices: { [id]: { ...current, snoozeUntil } } } });
    return { deviceId: id, snoozeUntil };
  });

  handle('ambient:state', () => ambient.state());
  handle('ambient:start', () => {
    config.set({ ambient: { ...config.get().ambient, enabled: true } });
    ambient.sync();
    return ambient.state();
  });
  handle('ambient:stop', () => {
    const current = config.get().ambient;
    config.set({ ambient: { ...current, enabled: false, audio: { ...current.audio, enabled: false } } });
    ambient.stop();
    return ambient.state();
  });
  handle('ambient:audioStart', () => {
    const current = config.get().ambient;
    config.set({ ambient: { ...current, audio: { ...current.audio, enabled: true } } });
    ambient.sync();
    return ambient.state();
  });
  handle('ambient:audioStop', () => {
    const current = config.get().ambient;
    config.set({ ambient: { ...current, audio: { ...current.audio, enabled: false } } });
    ambient.sync();
    return ambient.state();
  });
  handle('ambient:audio-frame', (colors) => {
    // Never await the device write from IPC: the service coalesces to the newest frame.
    const accepted = ambient.setAudioFrame(colors);
    if (accepted) void ambient.tick();
    return accepted;
  });

  handle('capture:start', (options) => {
    startHidCapture(options ?? {});
    return captureResult();
  });
  handle('capture:stop', () => {
    stopHidCapture();
    return captureResult();
  });
  handle('capture:clear', () => {
    clearHidCapture();
    return captureResult();
  });
  handle('capture:snapshot', () => captureResult());
  handle('capture:analyze', (options) => {
    const pair = options?.pairWindowMs;
    const pairWindowMs = typeof pair === 'number' && Number.isFinite(pair) ? Math.min(60_000, Math.max(0, pair)) : undefined;
    const repeat = options?.repeatedMin;
    const repeatedMin = typeof repeat === 'number' && Number.isFinite(repeat) ? Math.min(100, Math.max(2, Math.round(repeat))) : undefined;
    return analyzeCapture(hidCapture.snapshot(), { pairWindowMs, repeatedMin });
  });
  handle('capture:export', async () => {
    const r = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow() ?? undefined as never, {
      defaultPath: 'periphy-hid-capture.json', filters: [{ name: 'HID capture', extensions: ['json'] }]
    });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    try { writeFileSync(r.filePath, exportHidCapture()); return { ok: true, path: r.filePath }; } catch (e) { return { ok: false, error: (e as Error).message }; }
  });
  handle('capture:import', async () => {
    const r = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() ?? undefined as never, {
      properties: ['openFile'], filters: [{ name: 'HID capture', extensions: ['json'] }]
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    try {
      importHidCapture(readFileSync(r.filePaths[0], 'utf8'));
      return { ok: true, result: captureResult() };
    } catch (e) { return { ok: false, error: (e as Error).message }; }
  });

  handle('integrations:status', () => status());
  handle('integrations:regenerateToken', () => {
    config.set({ integrations: { token: newToken() } as AppFeaturesConfig['integrations'] });
    return status();
  });
  handle('integrations:testWebhook', (endpointId) => bridge.testEndpoint(String(endpointId)));
  handle('integrations:testHomeAssistant', () => bridge.testHomeAssistant());
  handle('osd:test', () => osd.show('custom', 'Periphy', 'OSD', true));
  updater = createUpdater({ auto: config.get().autoUpdate, log: d.log, onState: (s) => d.send('update:changed', s) });
  handle('update:check', () => updater!.check());
  handle('update:state', () => updater!.state());
  handle('update:install', () => updater!.install());

  applyHotkeys();
  applyActionHotkeys();
  applyIntegrations();
  syncForegroundPoll();
  ambient.sync();
  pushIntegrationState(manager.list());

  return {
    dispose() {
      updater?.stop();
      clearInterval(foregroundTimer ?? undefined);
      foregroundTimer = null;
      ambient.dispose();
      runtime.dispose();
      bridge.dispose();
      hotkeys.dispose();
      actionHotkeys.dispose();
      api.stop();
      osd.dispose();
      battery.flush();
      macros.flush();
      config.flush();
    }
  };
}

