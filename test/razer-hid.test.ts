// Razer 90-byte driver: gates, live-only settings, command building, and the generated packs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RazerHidDriver, parseRazerHidOptions, type RazerHidOptions } from '../src/main/devices/drivers/razer-hid-driver';
import { razerLink, type RazerLink } from '../src/main/devices/razer/link';
import { checksum, parseReply, type RazerCommand } from '../src/main/devices/razer/report';
import type { DetectedHardware } from '../src/main/devices/driver';
import { loadPacks } from '../src/main/devices/packs/load';
import { builtinFactories } from '../src/main/devices/packs/builtins';
import { isDpiStages } from '../src/shared/categories';

const HW: DetectedHardware = { key: 'k', vendorId: 0x1532, productId: 0x0084, serial: '', product: 'DeathAdder V2', interfaces: [] };
const FEATURES = [
  { id: 'mouse.dpi', params: { min: 100, max: 20000, step: 50, minStages: 1, maxStages: 1, colors: false } },
  { id: 'mouse.pollingRate', params: { rates: [125, 500, 1000] } },
  { id: 'lighting.rgb', params: { effects: [{ value: 'off', label: 'Off' }, { value: 'static', label: 'Static' }, { value: 'spectrum', label: 'Spectrum' }], colors: 1 } }
];

class FakeLink implements RazerLink {
  sent: RazerCommand[] = [];
  dpi = 3200;
  /** Symmetric fixed lift-off distance reported by class 0x0B (1-3 mm). */
  liftOff = 2;
  /** False = the sensor page answers unsupported, like a mouse without the tracking page. */
  liftOffSupported = true;
  async request(c: RazerCommand) {
    this.sent.push(c);
    const r = new Uint8Array(90); r[0] = 2; r[6] = c.cls; r[7] = c.id;
    if (c.cls === 0x04 && c.id === 0x85) { r[9] = this.dpi >> 8; r[10] = this.dpi & 0xff; }
    if (c.cls === 0x00 && c.id === 0x85) r[8] = 0x02;
    if (c.cls === 0x0b && c.id === 0x8b) {
      if (!this.liftOffSupported) r[0] = 5;
      else { r[10] = 0x01; r[11] = this.liftOff - 1; }
    }
    if (c.cls === 0x0b && c.id === 0x0b) this.liftOff = c.args[3] + 1;
    return parseReply(r);
  }
  async close() { /* nothing */ }
}

function driver(experimental: boolean, razerAllowed: boolean) {
  const link = new FakeLink();
  const d = new RazerHidDriver({ id: 'deathadder-v2', name: 'DeathAdder V2', model: 'razer_deathadder_v2', category: 'mouse', features: FEATURES }, HW,
    { experimental: () => experimental, vendorWritesAllowed: () => razerAllowed, log: () => undefined },
    { transactionId: 0x3f, regions: ['logo', 'scrollWheel'], interface: null }, async () => link);
  return { d, link };
}

test('nothing is exchanged without Experimental mode AND the Razer opt-in', async () => {
  for (const [exp, ok] of [[false, true], [true, false]] as const) {
    const { d, link } = driver(exp, ok);
    await d.connect();
    const r = await d.setSetting('pollingRate', 500);
    assert.equal(r.deferred, true);
    assert.equal(link.sent.length, 0);
  }
});

test('every setting is live-only (scope device) and experimental', () => {
  const { d } = driver(false, false);
  const desc = d.describe();
  assert.ok(desc.length >= 4);
  for (const x of desc) { assert.equal(x.scope, 'device', x.key); assert.equal(x.experimental, true, x.key); }
});

test('with both gates on: reads current DPI/polling, sends per-region effects', async () => {
  const { d, link } = driver(true, true);
  await d.connect();
  assert.equal(d.getSettings().pollingRate, 500);
  const dpiRead = d.getSettings().dpi;
  assert.ok(isDpiStages(dpiRead));
  assert.deepEqual(dpiRead.stages.map((s) => s.dpi), [3200]);
  link.sent = [];
  assert.ok((await d.setSetting('lighting.effect', 'spectrum')).ok);
  assert.deepEqual(link.sent.map((c) => [c.cls, c.id, c.args[1], c.args[2]]), [[0x0f, 0x02, 4, 3], [0x0f, 0x02, 1, 3]]);
  assert.equal((await d.setSetting('pollingRate', 250)).ok, false);
});

const LIFT_FEATURES = [
  ...FEATURES,
  { id: 'mouse.liftOff', params: { options: [{ value: 1, label: '1 mm' }, { value: 2, label: '2 mm' }, { value: 3, label: '3 mm' }], default: 2 } }
];

test('Razer: class 0x0B lift-off is read on connect and written as state + symmetric distance', async () => {
  const link = new FakeLink();
  link.liftOff = 3;
  const d = new RazerHidDriver({ id: 'viper-v3-pro-wired', name: 'Viper V3 Pro', model: 'razer_viper_v3_pro_wired', category: 'mouse', features: LIFT_FEATURES }, HW,
    { experimental: () => true, vendorWritesAllowed: () => true, log: () => undefined },
    { transactionId: 0x1f, regions: [], interface: null }, async () => link);
  await d.connect();
  assert.equal(d.getSettings().liftOff, 3, 'read back through 0x0B/0x8B');
  const desc = d.describe().find((x) => x.key === 'liftOff');
  assert.equal(desc?.hidden, undefined);
  assert.equal(desc?.scope, 'device', 'lift-off is live-only like every Razer setting');

  link.sent = [];
  const r = await d.setSetting('liftOff', 1);
  assert.ok(r.ok, r.error);
  assert.deepEqual(link.sent.map((c) => [c.cls, c.id, ...c.args]), [[0x0b, 0x03, 0, 4, 0], [0x0b, 0x0b, 0, 4, 1, 0]]);
  assert.equal(link.liftOff, 1);
  assert.equal((await d.setSetting('liftOff', 4)).ok, false, 'only 1-3 mm is encoded');
  await d.disconnect();
});

test('Razer: a mouse that does not answer 0x0B hides lift-off and refuses the write', async () => {
  const link = new FakeLink();
  link.liftOffSupported = false;
  const d = new RazerHidDriver({ id: 'x', name: 'X', model: 'razer_x', category: 'mouse', features: LIFT_FEATURES }, HW,
    { experimental: () => true, vendorWritesAllowed: () => true, log: () => undefined },
    { transactionId: 0x1f, regions: [], interface: null }, async () => link);
  await d.connect();
  assert.equal(d.describe().find((x) => x.key === 'liftOff')?.hidden, true);
  link.sent = [];
  const r = await d.setSetting('liftOff', 2);
  assert.equal(r.ok, false);
  assert.match(r.error ?? '', /did not answer the lift-off read/);
  assert.equal(link.sent.length, 0, 'nothing is sent to a device that lacks the sensor page');
  await d.disconnect();
});


test('link: frames carry the transaction id, retries while busy, refuses device-mode commands', async () => {
  const frames: Uint8Array[] = [];
  let calls = 0;
  const raw = {
    async set(f: Uint8Array) { frames.push(f); },
    async get() { const r = Uint8Array.from(frames[frames.length - 1]); r[0] = calls++ === 0 ? 1 : 2; r[88] = checksum(r); return r; },
    async close() { /* nothing */ }
  };
  const l = razerLink(raw, 0x1f);
  const rep = await l.request({ cls: 0x00, id: 0x81, args: [0, 0] });
  assert.equal(rep.status, 'ok');
  assert.equal(frames[0][1], 0x1f);
  await assert.rejects(l.request({ cls: 0x00, id: 0x04, args: [3, 0] }), /not allowed/);
});

test('options parsing', () => {
  assert.equal(parseRazerHidOptions({ transactionId: '0x1F', regions: ['logo'] }).transactionId, 0x1f);
  assert.throws(() => parseRazerHidOptions({}), /transactionId/);
  assert.throws(() => parseRazerHidOptions({ transactionId: '0x3f', regions: ['disco'] }), /unknown region/);
});

test('generated Razer packs load and build factories', () => {
  const dir = join(process.cwd(), 'devices');
  const packs = loadPacks(dir, 'bundled');
  // Other vendors' packs are tested by their own suites; a sibling's in-flight edit must not fail this one.
  assert.deepEqual(packs.rejected.filter((r) => /[\\/]razer[\\/]/.test(r.dir)), []);
  const razer = packs.packs.filter((p) => p.manifest.driver.type === 'builtin' && p.manifest.driver.id === 'builtin:razer-hid');
  assert.ok(razer.length > 150, `only ${razer.length} Razer packs`);
  for (const p of razer) assert.ok(builtinFactories(p.manifest).length >= 1, p.id);
  const folders = readdirSync(join(dir, 'razer'));
  for (const f of folders.slice(0, 20)) JSON.parse(readFileSync(join(dir, 'razer', f, 'device.json'), 'utf8'));
});

test('Razer: DPI-button presses show up within a second (read-only GET), and stop when gates close', async () => {
  let exp = true;
  const link = new FakeLink();
  const d = new RazerHidDriver({ id: 'x', name: 'X', model: 'razer_x', category: 'mouse', features: FEATURES }, HW,
    { experimental: () => exp, vendorWritesAllowed: () => true, log: () => undefined },
    { transactionId: 0x3f, regions: ['logo'], interface: null }, async () => link);
  await d.connect();
  link.dpi = 1600;
  await new Promise((r) => setTimeout(r, 1300));
  const dpiAfter = d.getSettings().dpi;
  assert.ok(isDpiStages(dpiAfter));
  assert.deepEqual(dpiAfter.stages.map((s) => s.dpi), [1600]);
  assert.ok(link.sent.every((c) => c.id & 0x80), 'only GET commands while watching');
  exp = false;
  await new Promise((r) => setTimeout(r, 1200));
  const n = link.sent.length;
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(link.sent.length, n, 'no traffic once Experimental mode is off');
  await d.disconnect();
});

test('Razer per-key: painting sends frames only while the "Per key" effect is on', async () => {
  const link = new FakeLink();
  const feats = [
    { id: 'lighting.rgb', params: { effects: [{ value: 'off', label: 'Off' }, { value: 'static', label: 'Static' }, { value: 'perKey', label: 'Per key' }], colors: 1 } },
    { id: 'lighting.perKey', params: { board: 'full', defaultColor: '#000000' } }
  ];
  const d = new RazerHidDriver({ id: 'bw', name: 'BlackWidow', model: 'razer_bw', category: 'keyboard', features: feats },
    { ...HW, productId: 0x0228 }, { experimental: () => true, vendorWritesAllowed: () => true, log: () => undefined },
    { transactionId: 0x3f, regions: ['backlight'], interface: null, matrix: [6, 22] }, async () => link);
  await d.connect();
  link.sent = [];
  assert.ok((await d.setSetting('lighting.keys', { zones: { w: '#ff0000' } })).ok);
  assert.equal(link.sent.length, 0, 'stored only while another effect is active');
  assert.ok((await d.setSetting('lighting.effect', 'perKey')).ok);
  assert.equal(link.sent.filter((c) => c.id === 0x03).length, 6);
  assert.equal(link.sent.at(-1)?.args[2], 8);
  link.sent = [];
  assert.ok((await d.setSetting('lighting.keys', { zones: { w: '#00ff00' } })).ok);
  assert.equal(link.sent.length, 7);
  await d.disconnect();
});

const STD_FEATURES = [
  { id: 'lighting.rgb', params: { effects: [{ value: 'off', label: 'Off' }, { value: 'static', label: 'Static' }, { value: 'spectrum', label: 'Spectrum' }, { value: 'perKey', label: 'Per key' }], colors: 1, brightness: false } },
  { id: 'lighting.perKey', params: { board: 'tkl', defaultColor: '#000000' } }
];
const STD_OPTS: RazerHidOptions = { transactionId: 0xff, regions: ['backlight'], interface: null, matrix: [6, 16], matrixFamily: 'standard' };

test('Razer: extended packs keep the class 0x0F frames; standard packs use class 0x03', async () => {
  const ext = driver(true, true);
  await ext.d.connect();
  ext.link.sent = [];
  assert.ok((await ext.d.setSetting('lighting.effect', 'spectrum')).ok);
  assert.deepEqual(ext.link.sent.map((c) => [c.cls, c.id, c.args[1], c.args[2]]), [[0x0f, 0x02, 4, 3], [0x0f, 0x02, 1, 3]]);

  const link = new FakeLink();
  const std = new RazerHidDriver({ id: 'blade', name: 'Blade', model: 'razer_blade', category: 'keyboard', features: STD_FEATURES },
    { ...HW, productId: 0x020f }, { experimental: () => true, vendorWritesAllowed: () => true, log: () => undefined },
    { ...STD_OPTS, regions: ['backlight'] }, async () => link);
  await std.connect();
  link.sent = [];
  assert.ok((await std.setSetting('lighting.effect', 'spectrum')).ok);
  assert.deepEqual(link.sent.map((c) => [c.cls, c.id, ...c.args]), [[0x03, 0x0a, 0x04]]);

  link.sent = [];
  assert.ok((await std.setSetting('lighting.effect', 'static')).ok);
  assert.deepEqual(link.sent.map((c) => [c.cls, c.id, ...c.args]), [[0x03, 0x0a, 0x06, 0x0a, 0x84, 0xff]]);
  assert.equal(link.sent[0].size, 4);
});

test('Razer standard per-key: class 0x03 rows and the standard custom-frame switch', async () => {
  const link = new FakeLink();
  const d = new RazerHidDriver({ id: 'blade', name: 'Blade', model: 'razer_blade', category: 'keyboard', features: STD_FEATURES },
    { ...HW, productId: 0x020f }, { experimental: () => true, vendorWritesAllowed: () => true, log: () => undefined },
    STD_OPTS, async () => link);
  await d.connect();
  link.sent = [];
  assert.ok((await d.setSetting('lighting.keys', { zones: { w: '#ff0000' } })).ok);
  assert.equal(link.sent.length, 0, 'stored only while another effect is active');
  assert.ok((await d.setSetting('lighting.effect', 'perKey')).ok);
  const rows = link.sent.filter((c) => c.id === 0x0b);
  assert.equal(rows.length, 6);
  assert.ok(rows.every((c) => c.cls === 0x03 && c.size === 0x46 && c.args.length === 4 + 15 * 3));
  assert.deepEqual(rows.map((c) => [c.args[1], c.args[2], c.args[3]]), Array.from({ length: 6 }, (_, r) => [r, 1, 15]));
  assert.deepEqual(link.sent.at(-1)?.args.slice(0, 2), [0x05, 0x00]);
  link.sent = [];
  assert.ok((await d.setSetting('lighting.keys', { zones: { w: '#00ff00' } })).ok);
  assert.equal(link.sent.length, 7);
});

test('options parsing: matrix family defaults to extended and accepts the standard form', () => {
  const ext = parseRazerHidOptions({ transactionId: '0x1F', matrix: [6, 22] });
  assert.equal(ext.matrixFamily, 'extended');
  assert.deepEqual(ext.matrix, [6, 22]);

  const std = parseRazerHidOptions({ transactionId: '0xff', matrixFamily: 'standard', matrix: [6, 16] });
  assert.equal(std.matrixFamily, 'standard');
  assert.deepEqual(std.matrix, [6, 16]);

  const viaString = parseRazerHidOptions({ transactionId: '0xff', matrix: 'standard', matrixSize: [6, 16] });
  assert.equal(viaString.matrixFamily, 'standard');
  assert.deepEqual(viaString.matrix, [6, 16]);

  assert.throws(() => parseRazerHidOptions({ transactionId: '0xff', matrixFamily: 'chroma' }), /extended" or "standard/);
  assert.equal(parseRazerHidOptions({ transactionId: '0xff' }).laptopLayout, 'spacebar');
  assert.equal(parseRazerHidOptions({ transactionId: '0xff', laptopLayout: 'common' }).laptopLayout, 'common');
  assert.throws(() => parseRazerHidOptions({ transactionId: '0xff', laptopLayout: 'tkl' }), /laptopLayout/);
  assert.throws(() => parseRazerHidOptions({ transactionId: '0xff', matrixFamily: 'standard', matrix: [6, 26] }), /rows 1-9/);
});

test('standard-matrix packs load, resolve to the driver, and declare only supported features', () => {
  const packs = loadPacks(join(process.cwd(), 'devices'), 'bundled');
  const razer = packs.packs.filter((p) => p.manifest.driver.type === 'builtin' && p.manifest.driver.id === 'builtin:razer-hid');
  const standard = razer.filter((p) => p.manifest.driver.type === 'builtin' && p.manifest.driver.options?.matrixFamily === 'standard');
  const extended = razer.filter((p) => p.manifest.driver.type === 'builtin' && p.manifest.driver.options?.matrixFamily !== 'standard');
  assert.ok(standard.length >= 45, `only ${standard.length} standard-matrix packs`);
  assert.ok(extended.length >= 206, `only ${extended.length} extended-matrix packs`);

  const ctx = { experimental: () => true, vendorWritesAllowed: () => true, log: () => undefined };
  for (const p of standard) {
    const m = p.manifest;
    if (m.driver.type !== 'builtin') continue;
    assert.equal(m.support, 'experimental', m.id);
    assert.equal(m.category, 'keyboard', m.id);
    const opts = parseRazerHidOptions(m.driver.options);
    assert.equal(opts.matrixFamily, 'standard', m.id);
    assert.ok(opts.transactionId >= 0 && opts.transactionId <= 0xff, m.id);

    const factories = builtinFactories(m);
    assert.ok(factories.length >= 1, `${m.id}: no factory`);
    const usb = m.usb.find((u) => u.role !== 'bootloader');
    assert.ok(usb, m.id);
    const drv = new RazerHidDriver({ id: m.id, name: m.name, model: `razer_${m.id.replace(/-/g, '_')}`, category: m.category, features: m.features ?? [] },
      { key: m.id, vendorId: usb!.vendorId, productId: usb!.productId, serial: '', product: m.name, interfaces: [] }, ctx, opts);
    const accepted = new Set(drv.describe().map((d) => d.key));

    const rgb = (m.features ?? []).find((f) => f.id === 'lighting.rgb');
    assert.ok(rgb, `${m.id}: no lighting.rgb`);
    for (const e of rgb!.params?.effects ?? []) {
      const value = typeof e === 'object' ? e.value : e;
      assert.ok((['off', 'static', 'breathing', 'spectrum', 'wave', 'reactive', 'perKey'] as unknown[]).includes(value), `${m.id}: effect ${String(value)}`);
    }
    assert.equal(rgb!.params?.brightness, false, `${m.id}: Blade brightness uses a different command`);

    const perKey = (m.features ?? []).find((f) => f.id === 'lighting.perKey');
    if (perKey) {
      assert.ok(opts.matrix, `${m.id}: per-key needs matrix size`);
      assert.deepEqual(opts.matrix, [6, 16], `${m.id}: the confirmed standard layout is 6x16`);
      assert.ok(opts.laptopLayout === 'common' || opts.laptopLayout === 'spacebar', `${m.id}: laptop layout`);
      assert.ok(accepted.has('lighting.keys'), m.id);
    } else {
      assert.equal(opts.matrix, undefined, `${m.id}: matrix declared without lighting.perKey`);
    }
  }
});

test('standard-matrix per-key packs: only the confirmed OpenRGB 6x16 laptop layouts', () => {
  const packs = loadPacks(join(process.cwd(), 'devices'), 'bundled');
  const confirmed: Record<string, 'common' | 'spacebar'> = {
    'blade-14-2021': 'common',
    'blade-14-2022': 'spacebar',
    'blade-14-2023': 'spacebar'
  };
  const seen = new Set<string>();
  for (const p of packs.packs) {
    const m = p.manifest;
    if (m.driver.type !== 'builtin' || m.driver.id !== 'builtin:razer-hid') continue;
    if (m.driver.options?.matrixFamily !== 'standard') continue;
    const perKey = (m.features ?? []).find((f) => f.id === 'lighting.perKey');
    const want = confirmed[m.id];
    if (!want) {
      assert.equal(perKey, undefined, `${m.id}: no confirmed 6x16 key map, so no per-key`);
      assert.equal(m.driver.options?.matrix, undefined, `${m.id}: matrix declared without a confirmed key map`);
      continue;
    }
    seen.add(m.id);
    assert.ok(perKey, `${m.id}: confirmed ${want} layout needs lighting.perKey`);
    assert.equal(perKey?.params?.board, 'tkl', `${m.id}: 6x16 laptop uses the TKL editor`);
    const opts = parseRazerHidOptions(m.driver.options);
    assert.deepEqual(opts.matrix, [6, 16], m.id);
    assert.equal(opts.laptopLayout, want, m.id);
  }
  assert.deepEqual([...seen].sort(), Object.keys(confirmed).sort());
});
