import { app, BrowserWindow, clipboard, desktopCapturer, ipcMain, screen, session, shell, type IpcMainInvokeEvent } from 'electron';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import type { InvokeChannel, InvokeMap, EventChannel, EventMap } from '../shared/ipc';
import type { AppInfo, DeviceSummary, ForegroundInfo, LocalPacksInfo, SettingValue } from '../shared/types';
import type { ProtocolExample } from '../shared/protocol-editor';
import { isPeriphyUrl } from '../shared/urls';
import { DeviceManager } from './devices/manager';
import { previewProtocolText, validateProtocolText } from './devices/protocol/editor';
import { CatalogService } from './devices/catalog';
import { RazerKrakenDriver } from './devices/drivers/razer-kraken-driver';
import { USB_AUDIO_MODELS } from './devices/drivers/usb-audio-driver';
import { hidLoadError, hidModule } from './devices/hid';
import { ProfileStore } from './store/profile-store';
import { SettingsStore } from './store/settings-store';
import { builtInPresets, gamePresetCount, searchGamePresets } from './store/eq-presets';
import { ForegroundWatcher, readForeground } from './system/foreground';
import { VIRTUAL_AUDIO_FEATURES } from './system/virtual-audio';
import { audioEndpoints } from './system/audio-endpoints';
import { hidDiagnostics } from './system/hid-diagnostics';
import { exportDeviceReport, listUsbDevices, openReportFolder } from './system/device-report';
import { win32, win32Error } from './system/win32';
import { appIcon } from './icons';
import { AppTray, applyLoginItem } from './tray';
import type { TrayLang } from './tray-menu';
import { toggleLighting, toggleMute } from './features/device-actions';
import { bundledDevicesDir, bundledProtocolsDir, userDevicesDir, userProtocolsDir } from './paths';
import { SPEC_STATUS } from './spec-status';
import { registerAppFeatures } from './features';

export const APP_NAME = 'Periphy';
const SMOKE = process.argv.includes('--smoke-test');
const START_HIDDEN = process.argv.includes('--hidden');
// Dev-only UI screenshot mode (`npm run shots`): never available in a packaged build.
const SHOTS_DIR = app.isPackaged ? null : process.argv.find((a) => a.startsWith('--screenshots='))?.slice('--screenshots='.length) || null;
// Dev-only 3D model gallery capture (`npm run gallery -- [style]`): never available in a packaged build.
const GALLERY_OUT = app.isPackaged ? null : process.argv.find((a) => a.startsWith('--gallery='))?.slice('--gallery='.length) || null;
const GALLERY_STYLE = process.argv.find((a) => a.startsWith('--gallery-style='))?.slice('--gallery-style='.length) || '';
const ISOLATED = SMOKE || !!SHOTS_DIR || !!GALLERY_OUT;

if (SMOKE) app.setPath('userData', join(tmpdir(), `periphy-smoke-${process.pid}`));
if (GALLERY_OUT) { app.setPath('userData', join(tmpdir(), `periphy-gallery-${process.pid}`)); app.commandLine.appendSwitch('force-device-scale-factor', '1'); }
if (SHOTS_DIR) {
  app.setPath('userData', join(tmpdir(), `periphy-shots-${process.pid}`));
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
  app.commandLine.appendSwitch('lang', 'en'); // screenshots (README, reviews) are in English
}
app.setName(APP_NAME);
// The app was called Tonedeck before: carry its settings, profiles and presets over once.
if (!ISOLATED) {
  try {
    const appData = app.getPath('appData');
    const oldDir = join(appData, 'Tonedeck'), newDir = join(appData, APP_NAME);
    if (existsSync(oldDir) && !existsSync(newDir)) cpSync(oldDir, newDir, { recursive: true });
  } catch { /* start fresh */ }
}
if (process.platform === 'win32') app.setAppUserModelId('app.periphy.desktop');

const logLines: string[] = [];
function log(msg: string): void {
  const line = `${new Date().toISOString()} ${msg}`;
  logLines.push(line);
  if (logLines.length > 500) logLines.shift();
  if (!app.isPackaged) console.log(line);
}

let win: BrowserWindow | null = null;
let tray: AppTray | null = null;
let quitting = false;

if (!ISOLATED && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  void app.whenReady().then(main);
}

function send<C extends EventChannel>(channel: C, payload: EventMap[C]): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function trusted(e: IpcMainInvokeEvent): boolean {
  const url = e.senderFrame?.url ?? '';
  return url.startsWith('file://') || (!!process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL));
}

function handle<C extends InvokeChannel>(channel: C, fn: (...args: InvokeMap[C]['args']) => Promise<InvokeMap[C]['result']> | InvokeMap[C]['result']): void {
  ipcMain.handle(channel, async (e, ...args: unknown[]) => {
    if (!trusted(e)) throw new Error('untrusted sender');
    return fn(...(args as InvokeMap[C]['args']));
  });
}

function showWindow(): void {
  if (!win || win.isDestroyed()) createWindow();
  win!.show();
  if (win!.isMinimized()) win!.restore();
  win!.focus();
}

/** Bundled pack protocol used by the protocol editor's "Load example" button. */
function readProtocolExample(): ProtocolExample | null {
  try {
    const json = readFileSync(join(bundledDevicesDir(), 'razer', 'kraken-v3', 'protocol.json'), 'utf8');
    const parsed: unknown = JSON.parse(json);
    const name = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      && 'name' in parsed && typeof parsed.name === 'string'
      ? parsed.name
      : 'Razer Kraken V3';
    return { name, json };
  } catch {
    return null;
  }
}

/** Hide the window when it is visible; otherwise restore/show it. */
function toggleWindow(): void {
  if (!win || win.isDestroyed()) { showWindow(); return; }
  if (win.isVisible() && !win.isMinimized()) { win.hide(); return; }
  showWindow();
}

/** Tray "Settings": show the window and ask the renderer to open the Settings page. */
function openSettings(): void {
  showWindow();
  if (!win || win.isDestroyed()) return;
  const target = win.webContents;
  if (target.isLoading()) target.once('did-finish-load', () => send('app:navigate', { page: 'settings' }));
  else send('app:navigate', { page: 'settings' });
}

const trayLang = (): TrayLang => (app.getLocale().toLowerCase().startsWith('fr') ? 'fr' : 'en');

function createWindow(): void {
  win = new BrowserWindow({
    width: 1180, height: 780, minWidth: 900, minHeight: 600,
    title: APP_NAME, icon: appIcon(), backgroundColor: '#0d1117', show: false, autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => {
    if (!quitting && settingsStore.get().closeToTray && !ISOLATED) {
      e.preventDefault();
      win?.hide();
    }
  });
  win.once('ready-to-show', () => {
    if (ISOLATED) return;
    if (!(START_HIDDEN || settingsStore.get().startMinimized)) win?.show();
  });
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(__dirname, '../renderer/index.html'), GALLERY_OUT ? { hash: `gallery${GALLERY_STYLE ? `=${GALLERY_STYLE}` : ''}` } : undefined);
  if (GALLERY_OUT) void captureGallery(win, GALLERY_OUT);
}

let settingsStore: SettingsStore;

async function main(): Promise<void> {
  const userData = app.getPath('userData');
  mkdirSync(userData, { recursive: true });
  settingsStore = new SettingsStore(userData);
  const profiles = new ProfileStore(userData);
  const manager = new DeviceManager(settingsStore, profiles, [bundledProtocolsDir(), userProtocolsDir()], log, [{ dir: bundledDevicesDir(), origin: 'bundled' }, { dir: userDevicesDir(), origin: 'user' }]);
  const catalog = new CatalogService({
    userData,
    bundledRoot: bundledDevicesDir(),
    bundledCatalogFile: join(bundledDevicesDir(), 'catalog.json'),
    userRoot: userDevicesDir(),
    installed: () => manager.packs.map((p) => ({
      id: p.id, dir: p.dir, origin: p.origin,
      name: p.manifest.name, vendor: p.manifest.vendor, category: p.manifest.category, support: p.manifest.support
    })),
    reload: () => manager.reloadPacks(),
    log,
    rebuildBundled: !app.isPackaged
  });
  const fg = new ForegroundWatcher(1000);

  // ---- per-app profile switching -------------------------------------------
  const ownExe = basename(process.execPath).toLowerCase();
  const evaluateAppSwitch = async (info: ForegroundInfo) => {
    if (!settingsStore.get().appSwitching) return;
    if (info.pid === process.pid || info.exe === ownExe) return; // our own window: keep current profile
    for (const model of manager.models()) {
      const target = profiles.ruleFor(info.exe, model) ?? profiles.defaultFor(model);
      if (target) await manager.applyToModel(target);
    }
  };
  fg.changes.on((info) => {
    send('foreground:changed', info);
    void evaluateAppSwitch(info);
  });

  // ---- events to renderer / tray --------------------------------------------
  manager.changed.on((list) => { send('devices:changed', list); tray?.update(list); });
  manager.events.on((e) => send('device:event', e));
  // Dev aid: PERIPHY_DEBUG_EVENTS=1 prints every device event (sent reports, script logs, errors) to the console.
  if (process.env.PERIPHY_DEBUG_EVENTS === '1') manager.events.on((e) => log(`event ${e.deviceId} ${e.type} ${JSON.stringify(e.payload).slice(0, 400)}`));
  profiles.changes.on((p) => { send('profiles:changed', p); tray?.refresh(); });
  settingsStore.changes.on((s) => {
    send('settings:changed', s);
    tray?.refresh();
    if (s.appSwitching) fg.start(); else fg.stop();
  });

  // ---- IPC --------------------------------------------------------------------
  handle('app:info', (): AppInfo => ({
    name: APP_NAME, version: app.getVersion(), platform: `${process.platform} ${process.arch}`, userData,
    hidAvailable: !!hidModule(), hidError: hidLoadError(),
    foregroundMethod: win32() ? 'win32 (GetForegroundWindow via koffi)' : `unavailable (${win32Error() ?? 'n/a'})`,
    protocols: manager.protocols.map((p) => ({
      id: p.def.id, name: p.def.name, source: p.file,
      experimentalCount: p.def.settings.filter((s) => s.inferred).length + p.def.queries.filter((q) => q.inferred).length
    })),
    specs: SPEC_STATUS
  }));
  handle('app:openUserData', async () => { await shell.openPath(userData); });
  handle('devices:list', () => manager.list());
  handle('devices:refresh', (id) => manager.refresh(String(id)));
  handle('devices:set', (id, key, value) => manager.set(String(id), String(key), value));
  handle('devices:action', (id, action) => manager.action(String(id), String(action)));
  handle('devices:modelFile', (id) => manager.modelFile(String(id)));
  handle('profiles:get', () => profiles.get());
  handle('profiles:create', (model, name, fromProfileId) => {
    const src = fromProfileId ? profiles.byId(String(fromProfileId)) : undefined;
    // New profiles start from the device defaults; duplicates copy the source profile.
    const dev = manager.list().find((d) => d.model === model);
    const defaults: Record<string, SettingValue> = {};
    for (const d of dev?.descriptors ?? []) if (d.kind !== 'action' && d.kind !== 'readonly' && d.scope !== 'global' && d.scope !== 'device') defaults[d.key] = d.default;
    return profiles.create(String(model), String(name), src?.settings ?? defaults);
  });
  handle('profiles:save', async (deviceId, profileId, values, globals) => {
    const p = profiles.byId(String(profileId));
    if (!p) return { ok: false, error: 'profile not found' };
    profiles.update(p.id, { settings: values ?? {} });
    if (globals && Object.keys(globals).length) profiles.setGlobals(p.model, globals);
    return manager.deploy(String(deviceId), profiles.byId(p.id)!);
  });
  handle('profiles:apply', async (deviceId) => {
    const dev = manager.get(String(deviceId));
    if (!dev) return { ok: false, error: 'device not found' };
    const p = profiles.byId(dev.activeProfileId ?? '') ?? profiles.defaultFor(dev.model);
    return p ? manager.deploy(dev.id, p) : { ok: false, error: 'no profile' };
  });
  handle('profiles:update', (id, patch) => profiles.update(String(id), { name: patch?.name }));
  handle('profiles:delete', (id) => profiles.delete(String(id)));
  handle('profiles:activate', async (model, id) => {
    const ok = profiles.setDefault(String(model), String(id));
    const p = profiles.byId(String(id));
    if (ok && p) await manager.applyToModel(p, true);
    return ok;
  });
  handle('profiles:setRules', (rules) => profiles.setRules(Array.isArray(rules) ? rules : []));
  handle('settings:get', () => settingsStore.get());
  handle('settings:set', (patch) => {
    const before = settingsStore.get();
    const next = settingsStore.set(patch ?? {});
    if (before.startAtLogin !== next.startAtLogin) applyLoginItem(next.startAtLogin);
    return next;
  });
  handle('eq:presets', (model) => ({
    presets: [...builtInPresets(String(model)), ...profiles.userPresets(String(model))],
    gameCount: gamePresetCount(String(model))
  }));
  handle('eq:searchGame', (model, query, limit) => searchGamePresets(String(model), String(query ?? ''), Number(limit ?? 40)));
  handle('eq:savePreset', (model, preset) => profiles.saveUserPreset(String(model), preset));
  handle('eq:deletePreset', (model, id) => profiles.deleteUserPreset(String(model), String(id)));
  handle('foreground:current', () => readForeground());
  handle('audio:features', () => VIRTUAL_AUDIO_FEATURES);
  handle('audio:endpoints', () => audioEndpoints.list(0));
  handle('diag:hid', (vid, pid) => hidDiagnostics(Number(vid), Number(pid)));
  handle('diag:usbDevices', () => listUsbDevices(manager.list()));
  // Only folders this session exported can be opened from the renderer.
  const exportedReports = new Set<string>();
  handle('diag:exportReport', async (vid, pid) => {
    const r = await exportDeviceReport(Number(vid), Number(pid), manager.list());
    exportedReports.add(r.dir);
    openReportFolder(r.dir);
    return r;
  });
  handle('diag:openReport', (dir) => { if (exportedReports.has(String(dir))) openReportFolder(String(dir)); });
  const localPacks = (): LocalPacksInfo => {
    const root = userDevicesDir();
    const scriptsAllowed = settingsStore.get().allowUserScripts;
    const packs: LocalPacksInfo['packs'] = manager.packs.filter((p) => p.origin === 'user').map((p) => ({
      id: p.id, name: p.manifest.name, dir: p.dir, script: p.manifest.driver.type === 'script',
      usb: p.manifest.usb.map((u) => `${u.vendorId.toString(16).padStart(4, '0')}:${u.productId.toString(16).padStart(4, '0')}`),
      status: 'loaded', warnings: p.problems.slice(0, 10)
    }));
    for (const r of manager.rejectedPacks.filter((x) => x.origin === 'user')) {
      const off = /scripts from user packs are off/.test(r.reason);
      let id = '', name = '';
      try { const m = JSON.parse(readFileSync(join(r.dir, 'device.json'), 'utf8').trimStart()) as { id?: string; name?: string }; id = String(m.id ?? ''); name = String(m.name ?? ''); } catch { /* unreadable manifest */ }
      packs.push({ id, name: name || basename(r.dir), dir: r.dir, usb: [], script: off, status: off ? 'scripts-off' : 'rejected', reason: off ? undefined : r.reason, warnings: [] });
    }
    // The loader only walks <root>/<vendor>/<model>/device.json. A folder dropped one level too high
    // (e.g. packs/rog-laptop-keyboard/device.json) is otherwise invisible, so explain the layout.
    try {
      for (const e of readdirSync(root, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        const dir = join(root, e.name);
        if (existsSync(join(dir, 'device.json'))) {
          packs.push({ id: '', name: e.name, dir, usb: [], script: false, status: 'rejected', reason: 'Expected <vendor>/<model>/device.json. Move this folder inside a vendor folder.', warnings: [] });
        }
      }
    } catch { /* packs folder does not exist yet */ }
    return { dir: root, scriptsAllowed, packs };
  };
  handle('packs:local', () => localPacks());
  handle('packs:openFolder', async () => { mkdirSync(userDevicesDir(), { recursive: true }); await shell.openPath(userDevicesDir()); });
  handle('packs:reload', () => { manager.reloadPacks(); return localPacks(); });
  handle('protocol:validate', (json) => validateProtocolText(json));
  handle('protocol:preview', (request) => previewProtocolText(request));
  handle('protocol:example', () => readProtocolExample());
  handle('app:openExternal', (url) => {
    const u = String(url);
    if (!isPeriphyUrl(u)) return false;
    void shell.openExternal(u);
    return true;
  });
  handle('app:copyText', (text) => {
    if (typeof text !== 'string' || text.length > 2_000_000) return false;
    try { clipboard.writeText(text); return true; } catch { return false; }
  });
  handle('catalog:list', () => catalog.view());
  handle('catalog:refresh', (url) => catalog.refresh(url));
  handle('catalog:install', (packPath, allowScripts) => catalog.install(String(packPath), allowScripts === true));
  handle('catalog:update', (packPath, allowScripts) => catalog.update(String(packPath), allowScripts === true));
  handle('catalog:uninstall', (packPath) => catalog.uninstall(String(packPath)));
  handle('catalog:publish', async (packPath) => {
    const result = catalog.publish(String(packPath));
    if (result.ok && result.dir) await shell.openPath(result.dir);
    return result;
  });
  handle('catalog:export', async (packPath) => {
    const result = catalog.export(String(packPath));
    if (result.ok && result.dir) await shell.openPath(result.dir);
    return result;
  });

  const appFeatures = registerAppFeatures({
    userData, appVersion: app.getVersion(), manager, profiles, settings: settingsStore, handle, send, log, isolated: ISOLATED,
    toggleWindow
  });

  // ---- UI, tray, devices --------------------------------------------------------
  // Only the microphone (Live Mic Preview) and our own pages may be requested. Audio-reactive
  // lighting uses the same grant for getUserMedia({audio}).
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
    const url = wc.getURL();
    const own = url.startsWith('file://') || (!!process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL));
    cb(own && (permission === 'media' || permission === 'display-capture'));
  });
  // getDisplayMedia: hand back the primary screen, plus system loopback audio on Windows. Linux has
  // no loopback through Chromium, so the renderer gets a video-only stream and reports that clearly
  // instead of silently lighting up from an empty analyser.
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const url = request.frame?.url ?? '';
    const own = url.startsWith('file://') || (!!process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL));
    if (!own) {
      callback({});
      return;
    }
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'], fetchWindowIcons: false });
      const primary = String(screen.getPrimaryDisplay().id);
      const video = sources.find((source) => source.display_id === primary) ?? sources[0];
      if (!video) {
        callback({});
        return;
      }
      callback(process.platform === 'win32' ? { video, audio: 'loopback' } : { video });
    } catch (e) {
      log(`ambient audio: display media failed: ${(e as Error).message}`);
      callback({});
    }
  }, { useSystemPicker: false });
  createWindow();
  tray = new AppTray({
    appName: APP_NAME,
    show: showWindow,
    openSettings,
    quit: () => { quitting = true; app.quit(); },
    getSettings: () => settingsStore.get(),
    setSettings: (p) => {
      const before = settingsStore.get();
      const next = settingsStore.set(p);
      if (before.startAtLogin !== next.startAtLogin) applyLoginItem(next.startAtLogin);
    },
    getProfiles: () => profiles.get(),
    activateProfile: (model, id) => {
      profiles.setDefault(model, id);
      const p = profiles.byId(id);
      if (p) void manager.applyToModel(p);
    },
    toggleMute: (deviceId) => {
      void toggleMute(manager, deviceId).then((r) => { if (!r.ok) log(`tray mute: ${r.error ?? 'failed'}`); });
    },
    toggleLighting: (deviceId) => {
      void toggleLighting(manager, deviceId).then((r) => { if (!r.ok) log(`tray lighting: ${r.error ?? 'failed'}`); });
    },
    getLang: trayLang
  });
  manager.start();
  if (settingsStore.get().appSwitching) fg.start();

  app.on('before-quit', () => {
    quitting = true;
    fg.stop();
    appFeatures.dispose();
    manager.stop();
    audioEndpoints.dispose();
    settingsStore.flush();
    profiles.flush();
    tray?.destroy();
  });
  app.on('window-all-closed', () => { /* stay in tray */ });

  if (SMOKE) void runSmoke(manager);
  if (SHOTS_DIR) void runScreenshots(manager, profiles, settingsStore, SHOTS_DIR);
}

/** --gallery=<file.png>: render the model gallery, capture it, quit. */
async function captureGallery(w: BrowserWindow, out: string): Promise<void> {
  try {
    w.setContentSize(GALLERY_STYLE ? 900 : 1600, GALLERY_STYLE ? 720 : 700);
    w.showInactive();
    await new Promise<void>((r) => (w.webContents.isLoading() ? w.webContents.once('did-finish-load', () => r()) : r()));
    // Wait until every model on the page reports it is in place (data-model-ready), at most 30 s, then two frames.
    const t0 = Date.now();
    while (Date.now() - t0 < 30000) {
      const ready = await w.webContents.executeJavaScript(`(() => { const m = [...document.querySelectorAll('.device-model')]; return m.length > 0 && m.every((e) => e.dataset.modelReady === '1'); })()`);
      if (ready) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    await w.webContents.executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 150))))');
    const img = await w.webContents.capturePage();
    writeFileSync(out, img.toPNG());
    console.log(`GALLERY ${out}`);
  } catch (e) {
    console.error(`GALLERY FAIL ${(e as Error).message}`);
  }
  quitting = true;
  app.exit(0);
}

/** --smoke-test: load the UI, check the renderer and the device layer, write a report, quit. */
async function runSmoke(manager: DeviceManager): Promise<void> {
  const report: Record<string, unknown> = { startedAt: new Date().toISOString() };
  // Packaged builds run from a read-only app.asar: write next to the (temporary) userData instead.
  const outDir = app.isPackaged ? app.getPath('userData') : join(app.getAppPath(), 'out');
  const done = (code: number) => {
    const out = join(outDir, 'smoke-report.json');
    try { writeFileSync(out, JSON.stringify(report, null, 2)); } catch { /* ignore */ }
    console.log(`SMOKE ${code === 0 ? 'PASS' : 'FAIL'} ${JSON.stringify(report)}`);
    quitting = true;
    app.exit(code);
  };
  const timeout = setTimeout(() => { report.error = 'timeout'; done(1); }, 45000);
  try {
    await new Promise<void>((r) => (win!.webContents.isLoading() ? win!.webContents.once('did-finish-load', () => r()) : r()));
    const t0 = Date.now();
    let ui: { ready: boolean; devices: number; title: string; text: string } = { ready: false, devices: 0, title: '', text: '' };
    while (Date.now() - t0 < 20000) {
      ui = await win!.webContents.executeJavaScript(`(() => ({
        ready: !!document.querySelector('[data-testid="app-ready"]'),
        devices: document.querySelectorAll('[data-testid="device-item"]').length,
        title: document.title,
        text: (document.querySelector('main')?.innerText || '').slice(0, 300)
      }))()`);
      if (ui.ready && ui.devices > 0) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    report.ui = ui;
    const devices = manager.list();
    report.devices = devices.map((d) => ({ id: d.id, name: d.name, mock: d.mock, connected: d.status.connected, battery: d.status.battery, descriptors: d.descriptors.length, error: d.lastError }));
    report.protocols = manager.protocols.map((p) => ({ id: p.def.id, file: p.file, problems: p.problems }));
    const mock = devices.find((d) => d.mock);
    if (mock) {
      const r = await manager.set(mock.id, 'sidetone', 5);
      report.mockSetSidetone = r;
      const eq = mock.settings.eq;
      if (eq) report.mockSetEq = await manager.set(mock.id, 'eq', eq);
    }
    report.foreground = readForeground();
    // Read-only device report for the first real device (or the first USB product found).
    const usb = await listUsbDevices(manager.list());
    const target = usb.find((u) => u.supported) ?? usb[0];
    if (target) {
      const r = await exportDeviceReport(target.vendorId, target.productId, manager.list(), join(outDir, 'smoke-device-report'));
      report.deviceReport = { dir: r.dir, bytes: r.markdown.length, usbProducts: usb.length };
    }
    report.log = logLines.slice(-30);
    clearTimeout(timeout);
    done(ui.ready && ui.devices > 0 && manager.protocols.every((p) => p.problems.length === 0) ? 0 : 1);
  } catch (e) {
    report.error = (e as Error).message;
    clearTimeout(timeout);
    done(1);
  }
}

/**
 * --screenshots=<dir> (dev only): drive the renderer through every screen with the simulated
 * Nova 3X plus a Kraken V3 Pro fixture (built from the real driver's descriptors, never opened),
 * and save PNGs at 1280x800 and 960x640. Inactive unless the flag is passed to an unpackaged build.
 */
async function runScreenshots(manager: DeviceManager, profiles: ProfileStore, settings: SettingsStore, dir: string): Promise<void> {
  const w = win!;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const js = (code: string) => w.webContents.executeJavaScript(code, true);
  // PERIPHY_SHOTS_EXPERIMENTAL=1: capture with Experimental mode on (no held-back notices; README shots).
  if (process.env.PERIPHY_SHOTS_EXPERIMENTAL === '1') settings.set({ experimental: true });
  try {
    mkdirSync(dir, { recursive: true });
    await new Promise<void>((r) => (w.webContents.isLoading() ? w.webContents.once('did-finish-load', () => r()) : r()));

    // Kraken fixture: the real driver's descriptors with fake endpoints; no port or HID is opened.
    const m = USB_AUDIO_MODELS[0];
    const kraken = new RazerKrakenDriver(m, { key: 'shots:kraken', vendorId: m.vendorId, productId: m.productId, serial: '', product: m.name, interfaces: [] },
      { experimental: () => false, log: () => undefined });
    const k = kraken as unknown as { endpoints: { render: string | null; capture: string | null }; settings: Record<string, SettingValue> };
    k.endpoints = { render: 'shots-render', capture: 'shots-capture' };
    Object.assign(k.settings, { 'output.volume': 64, 'output.mute': false, 'mic.volume': 80, 'mic.mute': false });
    const descriptors = kraken.describe();
    profiles.ensureDefault(kraken.model, descriptors);
    const online = { ...kraken.peekStatus(), extra: { ...kraken.peekStatus().extra, micMuted: false } };
    let krakenStatus = online;
    let fixtures = true;
    const krakenSummary = (): DeviceSummary => ({
      id: kraken.id, driverId: kraken.driverId, name: kraken.name, model: kraken.model, vendorId: kraken.vendorId, productId: kraken.productId,
      category: 'headset', imageKey: 'headset-over-ear',
      mock: false, experimental: kraken.experimental, protocolSource: kraken.protocolSource, status: krakenStatus,
      settings: kraken.getSettings(), descriptors, activeProfileId: profiles.defaultFor(kraken.model)?.id ?? null, lastError: null
    });
    const realList = manager.list.bind(manager);
    // Real hardware of the fixture model is hidden so the shots do not depend on what is plugged in.
    const others = () => realList().filter((d) => d.model !== kraken.model);
    manager.list = () => (fixtures ? [...others(), krakenSummary()] : others());
    const push = () => send('devices:changed', manager.list());

    // Wait for the UI and the simulated headset.
    for (let i = 0; i < 60; i++) {
      if (await js(`document.querySelectorAll('[data-testid="device-item"]').length >= 2`)) break;
      push();
      await wait(250);
    }
    await js(`window.__shot = {
      find(sel, text) {
        const els = [...document.querySelectorAll(sel)];
        const t = (text || '').toLowerCase();
        const el = t ? els.find((e) => ((e.textContent || '') + ' ' + (e.getAttribute('aria-label') || '')).toLowerCase().includes(t)) : els[0];
        if (!el) throw new Error('screenshot step: nothing matches ' + sel + ' ' + text);
        return el;
      },
      click(sel, text) { this.find(sel, text).click(); return true; },
      key(k) { (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); return true; },
      hover(sel, fx, fy) {
        const el = this.find(sel); const r = el.getBoundingClientRect();
        const o = { clientX: r.left + r.width * fx, clientY: r.top + r.height * fy, bubbles: true, pointerId: 1 };
        el.dispatchEvent(new PointerEvent('pointerover', o)); el.dispatchEvent(new PointerEvent('pointerenter', o));
        el.dispatchEvent(new PointerEvent('pointermove', o)); el.dispatchEvent(new MouseEvent('mousemove', o)); return true;
      },
      scroll(sel, y) { const el = document.querySelector(sel); if (el) el.scrollTop = y; return true; }
    }; true`);

    type Step = { name?: string; js?: string; main?: () => void | Promise<void>; settle?: number; optional?: boolean };
    const device = (t: string) => `__shot.click('[data-testid="device-item"]', ${JSON.stringify(t)})`;
    // No category tabs any more: open the first device of that kind in the device list.
    const cat = (c: string) => `__shot.click('[data-testid="device-item"][data-category="${c}"]')`;
    const tile = (id: string) => `__shot.click('[data-tile="${id}"]')`;
    // Settings are inline now: nothing to close; kept as a no-op step so the sequence reads the same.
    const close = 'true';
    const steps: Step[] = [
      { js: cat('headset') }, { js: device('Nova'), name: '01-nova-hero' },
      { js: tile('eq'), name: '02-nova-eq' },
      { js: `__shot.click('[aria-haspopup="listbox"]')`, name: '03-preset-picker', optional: true },
      { js: `__shot.click('[role="option"]', 'Smiley')`, optional: true }, { js: `(() => { const b = document.querySelectorAll('.band-chip')[2]; if (!b) throw new Error('no band chip'); b.click(); return true; })()`, optional: true, name: '04-nova-eq-curve' },
      { js: close }, { js: tile('mic'), name: '05-nova-mic', optional: true }, { js: close, optional: true },
      { js: `__shot.click('[data-action="revert"]')`, optional: true },
      { js: device('Kraken'), name: '06-kraken-hero' },
      { js: tile('lighting'), name: '07-kraken-lighting', optional: true }, { js: close, optional: true },
      { js: cat('mouse'), name: '08-mouse-hero' }, { js: tile('perf'), name: '09-mouse-dpi', optional: true }, { js: close, optional: true },
      { js: cat('keyboard'), name: '10-keyboard-hero' }, { js: tile('lighting'), name: '11-keyboard-lighting', optional: true },
      { js: `__shot.scroll('[data-shot="scroll"]', 9999)`, name: '12-keyboard-zones', optional: true }, { js: close, optional: true },
      { js: cat('microphone'), name: '13-mic-hero' }, { js: tile('mic'), name: '14-mic-input', optional: true }, { js: close, optional: true },
      { js: `__shot.click('[data-nav="profiles"]')`, name: '15-profiles' },
      { js: `__shot.click('[data-nav="settings"]')`, name: '16-app-settings' },
      { js: cat('headset') },
      { main: () => { krakenStatus = { ...online, connected: false, connection: 'offline', battery: null }; push(); } },
      { js: device('Kraken'), name: '17-kraken-disconnected' },
      { main: () => { fixtures = false; settings.set({ mockDevices: false }); push(); }, settle: 1200, name: '18-empty' },
      { main: () => { krakenStatus = online; fixtures = true; settings.set({ mockDevices: true }); push(); }, settle: 1500 }
    ];
    for (const [width, height] of [[1280, 800], [960, 640]] as const) {
      w.setContentSize(width, height);
      w.center();
      if (!w.isVisible()) w.showInactive();
      await wait(600);
      for (const s of steps) {
        if (s.main) await s.main();
        if (s.js) {
          try { await js(s.js); } catch (e) {
            if (!s.optional) throw e;
            console.log(`SHOT skipped ${s.name}: ${(e as Error).message}`);
            continue;
          }
        }
        await wait(s.settle ?? 350);
        if (!s.name) continue;
        // Let React commit and the compositor paint the new frame before capturing (avoids stale shots).
        await js('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60))))');
        w.webContents.invalidate();
        await wait(120);
        const img = await w.webContents.capturePage();
        writeFileSync(join(dir, `${width}-${s.name}.png`), img.toPNG());
        console.log(`SHOT ${width}x${height} ${s.name}`);
      }
    }
    quitting = true;
    app.exit(0);
  } catch (e) {
    console.error(`SHOTS FAIL ${(e as Error).message}`);
    quitting = true;
    app.exit(1);
  }
}
