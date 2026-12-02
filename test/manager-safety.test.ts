// Mock driver through the device manager, experimental gating and the Razer (VID 0x1532) no-write rule.
// Never opens real HID devices: JsonHidDriver gets a fake in-memory device.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeviceManager } from '../src/main/devices/manager';
import { ProfileStore } from '../src/main/store/profile-store';
import { SettingsStore } from '../src/main/store/settings-store';
import { MockProtocolDriver } from '../src/main/devices/drivers/mock-driver';
import { JsonHidDriver, jsonHidFactory } from '../src/main/devices/drivers/json-hid-driver';
import { USB_AUDIO_MODELS, UsbAudioDriver } from '../src/main/devices/drivers/usb-audio-driver';
import { loadProtocolJson } from '../src/main/devices/protocol/import';
import type { ProtocolDefinition } from '../src/main/devices/protocol/schema';
import type { DetectedHardware, DriverContext } from '../src/main/devices/driver';
import type { EqState } from '../src/shared/types';

const root = process.cwd();
const protoDir = join(root, 'protocols');
const RAZER = 0x1532;

const cleanups: Array<() => void> = [];
// Safety net: a failing assertion skips done(), which would leave mock timers alive and hang the runner.
after(() => { for (const c of cleanups) { try { c(); } catch { /* ignore */ } } });

function setup(experimental = false) {
  const dir = mkdtempSync(join(tmpdir(), 'td-mgr-'));
  const settings = new SettingsStore(dir);
  settings.set({ experimental, mockDevices: false });
  const profiles = new ProfileStore(dir);
  const mgr = new DeviceManager(settings, profiles, [protoDir], () => undefined);
  mgr.loadProtocols();
  const nova = mgr.protocols.find((p) => p.def.model === 'arctis_nova_3x_wireless')!.def;
  const ctx: DriverContext = { experimental: () => settings.get().experimental, log: () => undefined };
  const done = () => { mgr.stop(); rmSync(dir, { recursive: true, force: true }); };
  cleanups.push(done);
  return { dir, settings, profiles, mgr, nova, ctx, done };
}
const adopt = (mgr: DeviceManager, d: MockProtocolDriver) => (mgr as unknown as { adopt(d: unknown): Promise<void> }).adopt(d);

test('loadProtocols loads bundled nova 3X spec with no problems', () => {
  const { mgr, nova, done } = setup();
  assert.equal(nova.vendorId, 0x1038);
  assert.deepEqual(mgr.protocols.find((p) => p.def.id === nova.id)!.problems, []);
  done();
});

test('mock device appears, gets a Default profile and is deployed', async () => {
  const { mgr, profiles, nova, ctx, done } = setup();
  const d = new MockProtocolDriver(nova, ctx);
  await adopt(mgr, d);
  const list = mgr.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].mock, true);
  assert.equal(list[0].model, 'arctis_nova_3x_wireless');
  assert.equal(list[0].status.connected, true);
  assert.equal(list[0].status.battery, 78);
  const prof = profiles.defaultFor(list[0].model)!;
  assert.equal(prof.name, 'Default');
  assert.equal(list[0].activeProfileId, prof.id);
  assert.ok(list[0].descriptors.some((x) => x.key === 'sidetone'));
  assert.ok(!('extendedRange' in prof.settings), 'global settings are not stored per profile');
  assert.ok('extendedRange' in profiles.globalsFor(list[0].model));
  done();
});

test('mock: set sidetone is encoded 00 39 .. followed by save 00 09', async () => {
  const { mgr, nova, ctx, done } = setup();
  const d = new MockProtocolDriver(nova, ctx);
  await adopt(mgr, d);
  const r = await mgr.set(d.id, 'sidetone', 6);
  assert.equal(r.ok, true);
  assert.match(r.written![0], /^00 39 06 00/);
  assert.match(r.written![1], /^00 09 00/);
  assert.equal(mgr.get(d.id)!.settings.sidetone, 6);
  done();
});

test('mock: unknown setting/device/action errors', async () => {
  const { mgr, nova, ctx, done } = setup();
  const d = new MockProtocolDriver(nova, ctx);
  await adopt(mgr, d);
  assert.equal((await mgr.set(d.id, 'bogus', 1)).ok, false);
  assert.equal((await mgr.set('nope', 'sidetone', 1)).ok, false);
  assert.equal((await mgr.action('nope', 'x')).ok, false);
  assert.equal((await mgr.action(d.id, 'action:bogus')).ok, false);
  done();
});

test('mock: out-of-range sidetone is clamped in the bytes written', async () => {
  const { mgr, nova, ctx, done } = setup();
  const d = new MockProtocolDriver(nova, ctx);
  await adopt(mgr, d);
  const r = await mgr.set(d.id, 'sidetone', 200);
  assert.match(r.written![0], /^00 39 0a /, 'sidetone 200 must be sent as 0x0a');
  done();
});

test('mock: EQ set encodes 10 bands', async () => {
  const { mgr, nova, ctx, done } = setup();
  const d = new MockProtocolDriver(nova, ctx);
  await adopt(mgr, d);
  const eq = structuredClone(d.getSettings().eq) as EqState;
  eq.bands[0].gain = 12;
  const r = await mgr.set(d.id, 'eq', eq);
  assert.equal(r.ok, true);
  assert.match(r.written![0], /^00 33 20 00 01 78 86 05/);
  done();
});

test('deploy: sends profile + globals, rejects other models, restores after change', async () => {
  const { mgr, profiles, nova, ctx, done } = setup();
  const d = new MockProtocolDriver(nova, ctx);
  await adopt(mgr, d);
  const base = profiles.defaultFor(d.model)!;
  const p2 = profiles.create(d.model, 'Loud', { ...base.settings, sidetone: 9 });
  const r = await mgr.deploy(d.id, p2);
  assert.equal(r.ok, true);
  assert.ok(r.written!.some((w) => w.startsWith('00 39 09')));
  assert.equal(mgr.appliedProfile(d.id), p2.id);
  const other = profiles.create('other_model', 'X', {});
  assert.equal((await mgr.deploy(d.id, other)).ok, false);
  done();
});

test('mock: deploy of a duplicated profile yields identical bytes', async () => {
  const { mgr, profiles, nova, ctx, done } = setup();
  const d = new MockProtocolDriver(nova, ctx);
  await adopt(mgr, d);
  const base = profiles.defaultFor(d.model)!;
  const copy = profiles.create(d.model, 'Copy', base.settings);
  const a = await mgr.deploy(d.id, base);
  const b = await mgr.deploy(d.id, copy);
  assert.deepEqual(a.written, b.written);
  done();
});

test('noLiveDeploy settings are deferred on live set', async () => {
  const { mgr, nova, ctx, done } = setup();
  const d = new MockProtocolDriver(nova, ctx);
  await adopt(mgr, d);
  const nl = d.describe().find((x) => x.noLiveDeploy);
  assert.ok(nl);
  const r = await mgr.set(d.id, nl!.key, true);
  assert.equal(r.deferred, true);
  done();
});

test('manager list/notify: changed emitter fires; detach removes device', async () => {
  const { mgr, nova, ctx, done } = setup();
  const d = new MockProtocolDriver(nova, ctx);
  let seen = 0;
  mgr.changed.on(() => seen++);
  await adopt(mgr, d);
  await new Promise((r) => setTimeout(r, 120));
  assert.ok(seen >= 1);
  await (mgr as unknown as { detach(k: string): Promise<void> }).detach(d.id);
  assert.equal(mgr.list().length, 0);
  done();
});

/* ---------------- safety ---------------- */

class FakeHid {
  writes: number[][] = [];
  features: number[][] = [];
  on() { return this; }
  async write(b: number[]) { this.writes.push([...b]); return b.length; }
  async sendFeatureReport(b: number[]) { this.features.push([...b]); return b.length; }
  async getFeatureReport() { return []; }
  async close() { /* noop */ }
}

function hwFor(def: ProtocolDefinition): DetectedHardware {
  const t = def.transport;
  return {
    key: `${def.vendorId}:${def.productIds[0]}`, vendorId: def.vendorId, productId: def.productIds[0], serial: '', product: def.name,
    interfaces: [{ vendorId: def.vendorId, productId: def.productIds[0], path: 'fake', interface: t.interface ?? 0, usagePage: t.usagePage, usage: t.usage }]
  };
}

function fakeDriver(def: ProtocolDefinition, experimental: boolean) {
  const ctx: DriverContext = { experimental: () => experimental, log: () => undefined };
  const drv = new JsonHidDriver(def, hwFor(def), ctx);
  const fake = new FakeHid();
  (drv as unknown as { dev: FakeHid }).dev = fake;
  return { drv, fake };
}

test('experimental OFF: no HID write for any inferred setting, action or status poll', async () => {
  const { nova, done } = setup(false);
  const { drv, fake } = fakeDriver(nova, false);
  await drv.getStatus();
  for (const s of nova.settings) {
    const v = s.kind === 'eq' ? s.default : s.kind === 'toggle' ? true : s.options?.[0]?.value ?? s.max ?? 1;
    const r = await drv.setSetting(s.key, v as never);
    if (s.inferred && s.write?.length) assert.equal(r.deferred, true, `${s.key} should be deferred`);
  }
  for (const a of nova.actions ?? []) await drv.runAction(a.id);
  assert.equal(fake.writes.length + fake.features.length, 0, 'nothing may be written while experimental is off');
  done();
});

test('experimental ON: sidetone is written to the (fake) device', async () => {
  const { nova, done } = setup(true);
  const { drv, fake } = fakeDriver(nova, true);
  const r = await drv.setSetting('sidetone', 5);
  assert.equal(r.ok, true);
  assert.equal(fake.writes.length, 2);
  assert.deepEqual(fake.writes[0].slice(0, 3), [0, 0x39, 5]);
  assert.deepEqual(fake.writes[1].slice(0, 2), [0, 0x09]);
  assert.ok(fake.writes.every((w) => w.length === 64));
  done();
});

test('toggling experimental at runtime takes effect immediately', async () => {
  const { nova, settings, done } = setup(false);
  const ctx: DriverContext = { experimental: () => settings.get().experimental, log: () => undefined };
  const drv = new JsonHidDriver(nova, hwFor(nova), ctx);
  const fake = new FakeHid();
  (drv as unknown as { dev: FakeHid }).dev = fake;
  await drv.setSetting('sidetone', 5);
  assert.equal(fake.writes.length, 0);
  settings.set({ experimental: true });
  await drv.setSetting('sidetone', 5);
  assert.equal(fake.writes.length, 2);
  settings.set({ experimental: false });
  await drv.setSetting('sidetone', 6);
  assert.equal(fake.writes.length, 2);
  done();
});

test('settings store: experimental defaults to false and rejects non-boolean', () => {
  const { settings, done } = setup(false);
  assert.equal(settings.get().experimental, false);
  settings.set({ experimental: 'yes' as unknown as boolean });
  assert.equal(settings.get().experimental, false);
  done();
});

test('no shipped protocol targets Razer VID 0x1532', () => {
  const files = readdirSync(protoDir).filter((f) => f.endsWith('.json'));
  assert.ok(files.length > 0);
  for (const f of files) {
    const def = loadProtocolJson(JSON.parse(readFileSync(join(protoDir, f), 'utf8')), f);
    assert.notEqual(def.vendorId, RAZER, `${f} targets Razer`);
  }
});

test('Razer: a (hypothetical) protocol for VID 0x1532 never writes, even with experimental on', async () => {
  const { nova, done } = setup(true);
  const razer: ProtocolDefinition = { ...nova, id: 'razer_test', vendorId: RAZER, productIds: [0x052c] };
  const { drv, fake } = fakeDriver(razer, true);
  for (const s of razer.settings) await drv.setSetting(s.key, (s.default as never));
  for (const a of razer.actions ?? []) await drv.runAction(a.id);
  await drv.getStatus();
  assert.equal(fake.writes.length + fake.features.length, 0, 'driver must refuse to write to VID 0x1532');
  done();
});

test('Razer: jsonHidFactory does not claim VID 0x1532 hardware', () => {
  const { nova, done } = setup(true);
  const razer: ProtocolDefinition = { ...nova, id: 'razer_test', vendorId: RAZER, productIds: [0x052c] };
  assert.equal(jsonHidFactory(razer).detect(hwFor(razer)), false, 'factory must not detect VID 0x1532');
  done();
});

test('Razer: explicit opt-in gate (allowRazerWrites AND experimental) enables writes', async () => {
  const { nova, settings, mgr, done } = setup(true);
  const razer: ProtocolDefinition = { ...nova, id: 'razer_test', vendorId: RAZER, productIds: [0x052c] };
  const policy = (mgr as unknown as { vendorPolicy: (v: number) => boolean }).vendorPolicy;
  assert.equal(policy(RAZER), false, 'default off');
  assert.equal(jsonHidFactory(razer, policy).detect(hwFor(razer)), false);
  settings.set({ allowRazerWrites: true, experimental: false });
  assert.equal(policy(RAZER), false, 'needs experimental too');
  settings.set({ experimental: true });
  assert.equal(policy(RAZER), true);
  assert.equal(jsonHidFactory(razer, policy).detect(hwFor(razer)), true);
  const ctx: DriverContext = { experimental: () => true, vendorWritesAllowed: policy, log: () => undefined };
  const drv = new JsonHidDriver(razer, hwFor(razer), ctx);
  const fake = new FakeHid();
  (drv as unknown as { dev: FakeHid }).dev = fake;
  await drv.setSetting('sidetone', 3);
  assert.ok(fake.writes.length > 0, 'opted-in driver writes');
  assert.equal(policy(0x1038), true, 'other vendors are not gated');
  done();
});

test('Razer Kraken V3 Pro uses the HID-free USB audio driver', () => {
  const m = USB_AUDIO_MODELS.find((x) => x.vendorId === RAZER);
  assert.ok(m);
  const src = readFileSync(join(root, 'src', 'main', 'devices', 'drivers', 'usb-audio-driver.ts'), 'utf8');
  assert.ok(!/node-hid|hidModule|sendFeatureReport|HIDAsync|\.write\(/.test(src.replace(/^\s*\/\/.*$/gm, '')), 'usb-audio-driver must not touch HID');
  const hw: DetectedHardware = { key: 'k', vendorId: RAZER, productId: m!.productId, serial: '', product: '', interfaces: [] };
  const drv = new UsbAudioDriver(m!, hw);
  assert.equal(drv.vendorId, RAZER);
});

test('Razer Seiren Mini is a microphone on the HID-free USB audio driver', () => {
  const m = USB_AUDIO_MODELS.find((x) => x.vendorId === RAZER && x.productId === 0x0531);
  assert.ok(m, 'the model table lists 1532:0531');
  assert.equal(m!.category, 'microphone');
  assert.equal(m!.imageKey, 'mic-usb');
  assert.match(m!.endpointName.source, /seiren\s*mini/i);
  const all = USB_AUDIO_MODELS.map((x) => `${x.vendorId}:${x.productId}`);
  assert.equal(new Set(all).size, all.length, 'model table has no duplicate USB ids');

  const hw: DetectedHardware = { key: 'seiren', vendorId: RAZER, productId: m!.productId, serial: '', product: '', interfaces: [] };
  const drv = new UsbAudioDriver(m!, hw);
  const keys = drv.describe().map((d) => d.key);
  assert.ok(keys.includes('softwareEq'));
  assert.ok(!keys.some((k) => k.startsWith('unavailable.')), 'headset-only placeholders are hidden for a microphone');
});

test('no src file other than json-hid-driver opens HID write paths', () => {
  const hits: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      // The emulator is test infrastructure: it models HID handles, it never touches a real device.
      if (e.isDirectory() && p.endsWith(join('devices', 'emulator'))) continue;
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(e.name) && /sendFeatureReport|\.HidD_SetFeature\(|\.HIDAsync\.open|HID\.open|new HID\(/.test(readFileSync(p, 'utf8'))) hits.push(p.replace(root, ''));
    }
  };
  walk(join(root, 'src'));
  assert.ok(existsSync(join(root, 'src')));
  // sinowealth/link.ts: config/command feature reports of the SinoWealth mouse driver (vendor pages only, see below).
  // razer/link.ts: the one approved exception for Razer 90-byte feature reports (see the test below).
  // logitech/link.ts: HID++ 2.0 reports (0x10 short / 0x11 long) on the 0xFF00-0xFFFF vendor collection only (guarded below).
  // plugins/hid-broker.ts + drivers/script-driver.ts: the only HID path of driver.js plugins (vendor pages only, gated writes, guarded below).
  // devices/hid.ts: the central loader; it wraps HIDAsync handles to record reports for the opt-in
  // capture, and never issues a write itself (the wrapped call is always the driver's own method).
  // drivers/wooting-rgb-driver.ts: builtin driver for 31e3:1322; opens only the 0xFF55 vendor collection,
  // sends feature + 2047-byte output reports, and requires Experimental mode for every write (guarded by its tests).
  const allowed = ['json-hid-driver.ts', 'hid-diagnostics.ts', 'hid.ts', 'wooting-rgb-driver.ts', join('sinowealth', 'link.ts'), join('razer', 'link.ts'), join('logitech', 'link.ts'), join('plugins', 'hid-broker.ts'), 'script-driver.ts'];
  const bad = hits.filter((h) => !allowed.some((a) => h.endsWith(a)));
  assert.deepEqual(bad, []);
});

test('sinowealth link opens only vendor-defined collections on Windows', () => {
  const src = readFileSync(join(root, 'src', 'main', 'devices', 'sinowealth', 'link.ts'), 'utf8');
  assert.match(src, /filter\(isVendorPage\)/);
  assert.match(src, /usagePage \?\? 0\) >= 0xff00/);
  assert.ok(!/firmware|bootloader|dfu/i.test(src.replace(/^\s*\/\/.*$/gm, '')), 'no firmware/DFU paths');
});

test('logitech link opens only vendor-defined collections and has no firmware/DFU paths', () => {
  const src = readFileSync(join(root, 'src', 'main', 'devices', 'logitech', 'link.ts'), 'utf8');
  const code = src.replace(/^\s*\/\/.*$/gm, '');
  assert.match(code, /filter\(isVendorCollection\)/);
  assert.match(code, /page >= HIDPP_VENDOR_PAGE_MIN && page <= 0xffff/);
  assert.ok(!/HidD_SetOutputReport|setOutputReport/.test(code), 'no output reports');
  const hidpp = readFileSync(join(root, 'src', 'main', 'devices', 'logitech', 'hidpp.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  // 0x0003 is a read-only firmware-version decoder; strip those names before looking for command paths.
  const readOnlyFirmwareApi = /FEATURE_NAMES|FORBIDDEN_FEATURES|DEVICE_NAME|firmwareEntityCount|firmwareEntityFromReply|FirmwareEntity|'firmware'/g;
  assert.ok(!/firmware|bootloader|dfu/i.test(hidpp.replace(readOnlyFirmwareApi, '')), 'no firmware/DFU commands');
  assert.match(hidpp, /FORBIDDEN_FEATURES: readonly number\[\] = \[FEATURES\.RESET\]/);
});

test('razer link: Razer-only, feature reports only, forbidden commands refused', () => {
  const src = readFileSync(join(root, 'src', 'main', 'devices', 'razer', 'link.ts'), 'utf8');
  const code = src.replace(/^\s*\/\/.*$/gm, '');
  assert.match(code, /vendorId !== RAZER_VID\) throw/);
  assert.match(code, /isForbidden\(c\)\) throw/);
  assert.ok(!/\.write\(|setOutputReport|HidD_SetOutputReport/.test(code), 'no output reports');
});

test('hid-diagnostics performs no writes', () => {
  const p = join(root, 'src', 'main', 'system', 'hid-diagnostics.ts');
  const src = readFileSync(p, 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/sendFeatureReport|\.write\(|\.send\(|writeSync/.test(src), 'diagnostics must be read-only');
});

test('plugin broker only opens vendor collections and gates setting writes', () => {
  const src = readFileSync(join(root, 'src', 'main', 'devices', 'plugins', 'hid-broker.ts'), 'utf8');
  assert.match(src, /usagePage >= VENDOR_PAGE_MIN/);
  assert.match(src, /FORBIDDEN_WRITE_PAGES\.includes/);
  assert.match(src, /if \(this\.phase !== 'write'\) return null;/);
});
