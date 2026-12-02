// Device pack loader: bundled packs, a temp user pack, duplicate ids and unsafe packs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeviceManager } from '../src/main/devices/manager';
import { ProfileStore } from '../src/main/store/profile-store';
import { SettingsStore } from '../src/main/store/settings-store';
import { loadPacks } from '../src/main/devices/packs/load';
import { packEqFile } from '../src/main/devices/packs/eq-registry';

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const root = process.cwd();
const BUNDLED = join(root, 'devices');
const REF = join(BUNDLED, 'steelseries', 'arctis-nova-3x-wireless');
const tmps: string[] = [];
const cleanups: Array<() => void> = [];
after(() => { for (const c of cleanups) { try { c(); } catch { /* ignore */ } } for (const t of tmps) rmSync(t, { recursive: true, force: true }); });

function userPack(id: string, edit?: (dev: Json, proto: Json) => void): string {
  const base = mkdtempSync(join(tmpdir(), 'td-user-'));
  tmps.push(base);
  const dir = join(base, 'acme', id);
  mkdirSync(dir, { recursive: true });
  for (const f of ['device.json', 'protocol.json', 'README.md']) cpSync(join(REF, f), join(dir, f));
  const dev = JSON.parse(readFileSync(join(dir, 'device.json'), 'utf8'));
  const proto = JSON.parse(readFileSync(join(dir, 'protocol.json'), 'utf8'));
  dev.id = id; dev.vendor = 'Acme';
  dev.usb = [{ vendorId: '0x1234', productId: '0x0001', role: 'device' }];
  proto.id = `acme_${id}`; proto.model = `acme_${id}`; proto.vendorId = 0x1234; proto.productIds = [1];
  edit?.(dev, proto);
  writeFileSync(join(dir, 'device.json'), JSON.stringify(dev));
  writeFileSync(join(dir, 'protocol.json'), JSON.stringify(proto));
  return base;
}

function manager(packDirs: Array<{ dir: string; origin: 'bundled' | 'user' }>) {
  const dir = mkdtempSync(join(tmpdir(), 'td-mgr-'));
  tmps.push(dir);
  const settings = new SettingsStore(dir);
  settings.set({ experimental: false, mockDevices: false });
  const mgr = new DeviceManager(settings, new ProfileStore(dir), [], () => undefined, packDirs);
  mgr.loadProtocols();
  cleanups.push(() => mgr.stop());
  return mgr;
}

test('bundled packs load: Nova 3X (protocol) and Kraken V3 Pro (builtin)', () => {
  const mgr = manager([{ dir: BUNDLED, origin: 'bundled' }]);
  assert.deepEqual(mgr.rejectedPacks, []);
  const ids = mgr.packs.map((p) => p.id);
  assert.ok(ids.includes('arctis-nova-3x-wireless') && ids.includes('kraken-v3-pro'));
  assert.ok(mgr.registry.has(0x1038, 0x226d));
  assert.ok(mgr.registry.has(0x1532, 0x052c));
  assert.ok(mgr.protocols.some((p) => p.def.model === 'arctis_nova_3x_wireless' && p.problems.length === 0));
  assert.ok(packEqFile('razer_kraken_v3_pro')?.endsWith('eq-presets.json'));
  assert.ok(packEqFile('arctis_nova_3x_wireless'));
});

test('every bundled pack loads without rejection or definition problems', () => {
  const { packs, rejected } = loadPacks(BUNDLED, 'bundled');
  assert.deepEqual(rejected, [], 'a shipped pack failed to load');
  assert.deepEqual(
    packs.filter((p) => p.problems.length).map((p) => ({ id: p.id, problems: p.problems })),
    [],
    'a shipped protocol/script pack has definition problems'
  );
  assert.ok(packs.length > 0);
});

test('a user pack in a temp folder is picked up and registered with the JSON HID driver', () => {
  const user = userPack('boom-1');
  const mgr = manager([{ dir: BUNDLED, origin: 'bundled' }, { dir: user, origin: 'user' }]);
  const pack = mgr.packs.find((p) => p.id === 'boom-1');
  assert.ok(pack, JSON.stringify(mgr.rejectedPacks));
  assert.equal(pack.origin, 'user');
  assert.ok(mgr.registry.has(0x1234, 1));
  assert.ok(mgr.registry.factories().some((f) => f.driverId === 'json:acme_boom-1'));
});

test('duplicate pack id: the later (user) pack overrides the earlier one, only one remains', () => {
  const a = userPack('dup');
  const b = userPack('dup', (dev, proto) => { dev.usb = [{ vendorId: '0x1234', productId: '0x0002' }]; proto.productIds = [2]; });
  const mgr = manager([{ dir: a, origin: 'bundled' }, { dir: b, origin: 'user' }]);
  const list = mgr.packs.filter((p) => p.id === 'dup');
  assert.equal(list.length, 1);
  assert.equal(list[0].origin, 'user');
});

test('unsafe packs are rejected, not loaded', () => {
  const base = userPack('unsafe', (_d, proto) => { proto.transport.usagePage = 0x0c; });
  const r = loadPacks(base, 'user');
  assert.equal(r.packs.length, 0);
  assert.match(r.rejected[0].reason, /forbidden/);
  const noPage = userPack('no-page', (_d, proto) => { delete proto.transport.usagePage; });
  assert.match(loadPacks(noPage, 'user').rejected[0].reason, /vendor-defined page/);
  const base2 = userPack('wrong-id', (dev) => { dev.id = 'other'; });
  assert.match(loadPacks(base2, 'user').rejected[0].reason, /must equal the folder/);
});

test('a builtin pack cannot point the Razer driver at other hardware', () => {
  const base = userPack('fake-razer', (dev) => { dev.driver = { type: 'builtin', id: 'builtin:razer-kraken-v3-pro' }; });
  const mgr = manager([{ dir: base, origin: 'user' }]);
  assert.equal(mgr.packs.length, 0);
  assert.equal(mgr.rejectedPacks.length, 1);
});
