// Razer 90-byte driver: fake-link coverage of every read/write path, plus every bundled pack.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { RazerHidDriver, RAZER_EFFECTS, parseRazerHidOptions } from '../src/main/devices/drivers/razer-hid-driver';
import { REPORT_SIZE, parseReply, type RazerCommand, type RazerReply } from '../src/main/devices/razer/report';
import type { RazerLink } from '../src/main/devices/razer/link';
import type { DetectedHardware, DriverContext } from '../src/main/devices/driver';
import { loadPacks } from '../src/main/devices/packs/load';
import { builtinFactories } from '../src/main/devices/packs/builtins';
import { DriverRegistry } from '../src/main/devices/registry';
import { jsonHidFactory } from '../src/main/devices/drivers/json-hid-driver';
import { expandFeatures, type FeatureRef } from '../src/shared/features';
import { isDpiStages } from '../src/shared/categories';
import * as nxp from '../src/main/devices/serial/razer-nxp';

const HW: DetectedHardware = { key: 'probe', vendorId: 0x1532, productId: 0x0084, serial: '', product: 'Razer Probe', interfaces: [] };
const CTX: DriverContext = { experimental: () => true, vendorWritesAllowed: () => true, log: () => undefined };

interface FakeData {
  dpi?: number;
  stages?: Array<{ dpi: number; y?: number }>;
  activeStage?: number;
  polling?: number;
  polling2?: number;
  brightness?: number;
  battery?: number;
  charging?: number;
  fail?: Record<string, true>;
}

/** Answers like a device: echoes class/id, fills the documented reply bytes, reports failure on demand. */
class FakeLink implements RazerLink {
  sent: RazerCommand[] = [];
  constructor(readonly data: FakeData = {}) {}
  async request(c: RazerCommand): Promise<RazerReply> {
    this.sent.push(c);
    if (this.data.fail?.[`${c.cls}:${c.id}`]) throw new Error(`Razer: command ${c.cls.toString(16)}/${c.id.toString(16)} failure`);
    const r = new Uint8Array(REPORT_SIZE);
    const put = (i: number, v: number) => { r[8 + i] = v & 0xff; };
    r[0] = 2; r[5] = c.size ?? c.args.length; r[6] = c.cls; r[7] = c.id;
    if (c.cls === 0x00 && c.id === 0x81) { put(0, 1); put(1, 2); }
    if (c.cls === 0x04 && c.id === 0x85) { const dpi = this.data.dpi ?? 1600; put(1, dpi >> 8); put(2, dpi); put(3, dpi >> 8); put(4, dpi); }
    if (c.cls === 0x04 && c.id === 0x86) {
      const stages = this.data.stages ?? [{ dpi: this.data.dpi ?? 1600 }];
      put(1, (this.data.activeStage ?? 0) + 1); put(2, stages.length);
      stages.forEach((s, i) => { const at = 3 + i * 7; put(at, i); put(at + 1, s.dpi >> 8); put(at + 2, s.dpi); put(at + 3, (s.y ?? s.dpi) >> 8); put(at + 4, s.y ?? s.dpi); });
    }
    if (c.cls === 0x00 && c.id === 0x85) put(0, this.data.polling ?? 0x02);
    if (c.cls === 0x00 && c.id === 0xc0) put(1, this.data.polling2 ?? 0x08);
    if (c.cls === 0x0f && c.id === 0x84) put(2, this.data.brightness ?? 204);
    if (c.cls === 0x07 && c.id === 0x80) put(1, this.data.battery ?? 204);
    if (c.cls === 0x07 && c.id === 0x84) put(1, this.data.charging ?? 0);
    if (c.cls === 0x0b && c.id === 0x8b) { put(2, 1); put(3, 2); }
    return parseReply(r);
  }
  async close(): Promise<void> { /* nothing */ }
}

const FEATURES: FeatureRef[] = [
  { id: 'mouse.dpi', params: { min: 100, max: 30000, step: 50, minStages: 1, maxStages: 1, colors: false } },
  { id: 'mouse.pollingRate', params: { rates: [125, 500, 1000] } },
  { id: 'lighting.rgb', params: { effects: [{ value: 'off', label: 'Off' }, { value: 'static', label: 'Static' }, { value: 'breathing', label: 'Breathing' }, { value: 'spectrum', label: 'Spectrum' }], colors: 1, brightness: true } }
];

function probe(features: FeatureRef[], opts: Partial<Parameters<typeof parseRazerHidOptions>[0]> = {}, data: FakeData = {}, category: 'mouse' | 'keyboard' = 'mouse') {
  const link = new FakeLink(data);
  const options = parseRazerHidOptions({ transactionId: '0x1f', regions: ['logo', 'scrollWheel'], ...opts });
  const d = new RazerHidDriver({ id: 'probe', name: 'Probe', model: 'razer_probe', category, features }, HW, CTX, options, async () => link);
  return { d, link };
}

test('extended polling: reads 0x00/0xc0, writes 0x00/0x40 twice, rejects unknown rates', async () => {
  const { d, link } = probe([
    { id: 'mouse.pollingRate', params: { rates: [125, 500, 1000, 2000, 4000, 8000], default: 1000 } }
  ], { polling: 'extended' }, { polling2: 0x08 });
  await d.connect();
  assert.equal(d.getSettings().pollingRate, 1000);
  assert.ok(link.sent.some((c) => c.cls === 0x00 && c.id === 0xc0), 'read uses the extended command');
  link.sent = [];
  assert.ok((await d.setSetting('pollingRate', 8000)).ok);
  assert.deepEqual(link.sent.map((c) => [c.cls, c.id, c.args]), [[0x00, 0x40, [0, 0x01]], [0x00, 0x40, [1, 0x01]]]);
  link.sent = [];
  assert.ok((await d.setSetting('pollingRate', 500)).ok);
  assert.deepEqual(link.sent.map((c) => c.args), [[0, 0x10], [1, 0x10]]);
  assert.equal((await d.setSetting('pollingRate', 333)).ok, false);
  await d.disconnect();
});

test('battery, firmware and device name are read when the pack declares them', async () => {
  const { d, link } = probe([
    { id: 'status.battery', params: {} },
    { id: 'status.firmware', params: {} },
    { id: 'device.name', params: {} }
  ], {}, { battery: 204, charging: 1 });
  await d.connect();
  assert.deepEqual(link.sent.slice(0, 3).map((c) => [c.cls, c.id]), [[0x00, 0x81], [0x07, 0x80], [0x07, 0x84]]);
  const s = d.getSettings();
  assert.equal(s['status.battery'], 80);
  assert.equal(s['status.firmware'], 'v1.2');
  assert.equal(s['status.deviceName'], 'Razer Probe');
  assert.equal(d.peekStatus().battery, 80);
  assert.equal(d.peekStatus().charging, true);
  link.data.battery = 51;
  link.data.charging = 0;
  const refreshed = await d.getStatus();
  assert.equal(refreshed.battery, 20);
  assert.equal(refreshed.charging, false);
  assert.equal(d.getSettings()['status.battery'], 20);
  await d.disconnect();
});

test('multi-stage DPI: reads 0x04/0x86 and writes the whole list with 0x04/0x06', async () => {
  const { d, link } = probe([
    { id: 'mouse.dpi', params: { min: 100, max: 30000, step: 50, minStages: 1, maxStages: 3, colors: true, stages: [{ dpi: 800, color: '#ff0000' }] } }
  ], {}, { stages: [{ dpi: 400 }, { dpi: 1600 }, { dpi: 3200 }], activeStage: 1 });
  await d.connect();
  assert.ok(link.sent.some((c) => c.cls === 0x04 && c.id === 0x86), 'read uses the stage-list command');
  const read = d.getSettings().dpi;
  assert.ok(isDpiStages(read));
  assert.deepEqual(read.stages.map((x) => x.dpi), [400, 1600, 3200]);
  assert.equal(read.active, 1);
  assert.equal(read.stages[1].color, '#ff0000', 'colours come from the pack, the wire has none');
  link.sent = [];
  const res = await d.setSetting('dpi', { stages: [{ dpi: 800, color: '#00ff00' }, { dpi: 1600, color: '#0000ff' }], active: 1 });
  assert.ok(res.ok);
  const cmd = link.sent.at(-1)!;
  assert.deepEqual([cmd.cls, cmd.id, cmd.size], [0x04, 0x06, 0x26]);
  assert.deepEqual(cmd.args.slice(0, 3), [1, 2, 2]);
  assert.deepEqual(cmd.args.slice(3, 10), [0, 0x03, 0x20, 0x03, 0x20, 0, 0]);
  assert.deepEqual(cmd.args.slice(10, 17), [1, 0x06, 0x40, 0x06, 0x40, 0, 0]);
  await d.disconnect();
});

test('two-colour packs send both breathing colours', async () => {
  const { d, link } = probe([
    { id: 'lighting.rgb', params: { effects: [{ value: 'off', label: 'Off' }, { value: 'breathing', label: 'Breathing' }], colors: 2, default: 'breathing' } }
  ]);
  await d.connect();
  link.sent = [];
  assert.ok((await d.setSetting('lighting.color1', '#112233')).ok);
  assert.ok((await d.setSetting('lighting.color2', '#445566')).ok);
  assert.ok((await d.setSetting('lighting.effect', 'breathing')).ok);
  const effect = link.sent.at(-1)!;
  assert.deepEqual(effect.args, [1, 1, 2, 2, 0, 2, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66]);
  await d.disconnect();
});

test('device failure replies surface instead of reporting success', async () => {
  const { d } = probe(FEATURES, {}, { fail: { '0:5': true } });
  await d.connect();
  const res = await d.setSetting('pollingRate', 500);
  assert.equal(res.ok, false);
  assert.match(res.error ?? '', /failure/);
  await d.disconnect();
});

test('options: polling command selection is validated', () => {
  assert.equal(parseRazerHidOptions({ transactionId: '0x1f' }).polling, 'basic');
  assert.equal(parseRazerHidOptions({ transactionId: '0x1f', polling: 'extended' }).polling, 'extended');
  assert.throws(() => parseRazerHidOptions({ transactionId: '0x1f', polling: 'turbo' }), /polling/);
});

/* ---------- every bundled Razer pack ---------- */

const SUPPORTED: Record<string, true> = {
  'mouse.dpi': true, 'mouse.pollingRate': true, 'keyboard.pollingRate': true, 'lighting.rgb': true,
  'lighting.perKey': true, 'status.battery': true, 'status.firmware': true, 'device.name': true, 'mouse.liftOff': true
};

/** Effects a pack lists (objects use {value,label}); anything else is ignored, the validator catches it. */
function effectValues(f: FeatureRef | undefined): string[] {
  const raw = f?.params?.effects;
  if (!Array.isArray(raw)) return [];
  return raw.map((e) => (typeof e === 'string' ? e : e && typeof e === 'object' && 'value' in e && typeof e.value === 'string' ? e.value : '')).filter(Boolean);
}

test('every Razer pack resolves to a driver that supports its declared features', async () => {
  const packs = loadPacks(join(process.cwd(), 'devices'), 'bundled');
  const razer = packs.packs.filter((p) => p.manifest.driver.type === 'builtin' && p.manifest.driver.id === 'builtin:razer-hid');
  assert.equal(packs.rejected.filter((r) => r.dir.startsWith('razer/')).length, 0);
  assert.ok(razer.length >= 195, `only ${razer.length} Razer packs`);

  for (const p of razer) {
    const m = p.manifest;
    const { descriptors, problems } = expandFeatures(m.features ?? [], { category: m.category });
    assert.deepEqual(problems, [], p.id);
    for (const f of m.features ?? []) assert.ok(SUPPORTED[f.id], `${p.id}: ${f.id}`);
    for (const d of descriptors) assert.ok(d.key, p.id);

    const opts = m.driver.type === 'builtin' ? parseRazerHidOptions(m.driver.options) : null;
    assert.ok(opts, p.id);
    const rgb = (m.features ?? []).find((f) => f.id === 'lighting.rgb');
    for (const e of effectValues(rgb)) assert.ok(RAZER_EFFECTS.some((x) => x === e), `${p.id}: effect ${e}`);
    const perKey = (m.features ?? []).find((f) => f.id === 'lighting.perKey');
    if (perKey) {
      assert.ok(opts!.matrix, `${p.id}: lighting.perKey needs a matrix`);
      if (opts!.matrixFamily === 'standard') {
        assert.equal(perKey.params?.board, 'tkl', `${p.id}: the 6x16 laptop map uses the TKL editor`);
        assert.deepEqual(opts!.matrix, [6, 16], `${p.id}: standard per-key layout`);
        assert.ok(opts!.laptopLayout === 'common' || opts!.laptopLayout === 'spacebar', `${p.id}: laptop layout`);
      } else {
        const cols = perKey.params?.board === 'tkl' ? 18 : 22;
        assert.equal(opts!.matrix![1], cols, `${p.id}: matrix columns for board ${String(perKey.params?.board)}`);
      }
    }
    assert.equal(descriptors.some((d) => d.key === 'lighting.keys'), !!perKey, p.id);
    assert.ok(descriptors.some((d) => d.key === 'lighting.keys') === !!opts!.matrix, `${p.id}: matrix without lighting.perKey`);

    const usb = m.usb.find((u) => u.role !== 'bootloader');
    assert.ok(usb, p.id);
    const hw: DetectedHardware = { key: p.id, vendorId: usb!.vendorId, productId: usb!.productId, serial: '', product: m.name, interfaces: [] };
    const link = new FakeLink({ dpi: 1600, polling: 0x02, polling2: 0x08 });
    const drv = new RazerHidDriver(
      { id: m.id, name: m.name, model: `razer_${m.id.replace(/-/g, '_')}`, category: m.category, features: m.features ?? [] },
      hw, CTX, opts!, async () => link
    );
    await drv.connect();
    assert.deepEqual(drv.describe().map((d) => d.key).sort(), descriptors.map((d) => d.key).sort(), p.id);
    const initial = drv.getSettings();
    if ('dpi' in initial) {
      assert.ok(link.sent.some((c) => c.cls === 0x04 && (c.id === 0x85 || c.id === 0x86)), `${p.id}: DPI read`);
      assert.ok(isDpiStages(initial.dpi) && initial.dpi.stages.length >= 1, p.id);
    }
    if ('lighting.brightness' in initial) assert.equal(initial['lighting.brightness'], 80, `${p.id}: brightness read`);
    if ('status.battery' in initial) {
      assert.ok(link.sent.some((c) => c.cls === 0x07 && c.id === 0x80), `${p.id}: battery read`);
      assert.equal(initial['status.battery'], 80, `${p.id}: battery value`);
    }

    for (const desc of drv.describe()) {
      if (desc.kind === 'readonly' || desc.stubbed) continue;
      const res = await drv.setSetting(desc.key, desc.default);
      assert.notEqual(res.ok, false, `${p.id}: ${desc.key}: ${res.error ?? ''}`);
    }

    if (perKey) {
      assert.ok((await drv.setSetting('lighting.effect', 'perKey')).ok, `${p.id}: per-key effect`);
      const painted = await drv.setSetting('lighting.keys', { zones: { esc: '#ff0000' } });
      assert.ok(painted.ok, `${p.id}: paint: ${painted.error ?? ''}`);
      const standard = opts!.matrixFamily === 'standard';
      const frames = (painted.written ?? []).filter((w) => w.startsWith(standard ? '03/0b' : '0f/03'));
      assert.equal(frames.length, 6, `${p.id}: one frame per matrix row`);
      assert.ok((painted.written ?? []).some((w) => w.startsWith(standard ? '03/0a' : '0f/02')), `${p.id}: show frame`);
    }

    if (opts!.polling === 'extended') {
      assert.ok(link.sent.some((c) => c.cls === 0x00 && c.id === 0xc0), `${p.id}: extended polling read`);
    } else if ('pollingRate' in drv.getSettings()) {
      assert.ok(link.sent.some((c) => c.cls === 0x00 && c.id === 0x85), `${p.id}: basic polling read`);
    }
    await drv.disconnect();
  }
});

/* ---------- Kraken V3 Pro serial codec ---------- */

test('kraken serial: 28-byte framing, checksum, direction and targets', () => {
  const f = nxp.buildFrame(nxp.TARGET.headset, nxp.DIR.get, nxp.CMD.firmware);
  assert.equal(f.length, nxp.FRAME_LEN);
  assert.deepEqual(f.slice(0, 7), [0x01, 0xf3, 0xff, 0x18, 0x02, 0x20, 0x20]);
  assert.equal(f[27], 0, 'all-zero payload sums to 0');
  assert.throws(() => nxp.buildFrame(2, 0x20, 0x20, Array.from({ length: 21 }, () => 0)), /20 bytes/);

  const set = nxp.setSidetone(9);
  assert.deepEqual(set.slice(4, 7), [0x02, 0x21, nxp.CMD.sidetone]);
  assert.deepEqual(set.slice(7, 9), [1, 4], 'level clamps to 5 -> step 4');
  assert.deepEqual(nxp.setSidetone(0).slice(7, 9), [0, 0]);
  assert.deepEqual(nxp.setAutoOff(900).slice(7, 10), [1, 0x84, 0x03]);
  assert.deepEqual(nxp.setAutoOff(99999).slice(8, 11), [0xff, 0xff, 0], 'seconds clamp to 0xffff');
  assert.deepEqual(nxp.setHaptics(true, 9).slice(7, 11), [nxp.SUB.hapticsSet, 0, 1, 3]);
  const check = (fr: number[]) => { let s = 0; for (let i = 7; i <= 26; i++) s += fr[i]; return ((256 - (s & 0xff)) & 0xff) === fr[27]; };
  assert.ok(check(nxp.setAutoOff(900)) && check(nxp.setChroma('breathing', ['#112233', '#445566'])));
});

test('kraken serial: colour and brightness encoders', () => {
  const staticFrame = nxp.setChroma('static', ['#112233', '#445566']);
  assert.deepEqual(staticFrame.slice(7, 17), [nxp.SUB.chromaSet, 0, 0, 1, 1, 0x11, 0x22, 0x33, 0, 0]);
  const breathing = nxp.setChroma('breathing', ['#112233', '#445566']);
  assert.deepEqual(breathing.slice(10, 19), [2, 2, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0]);
  const meter = nxp.setChroma('audioMeter', [], 50);
  assert.equal(meter[10], 4);
  assert.equal(meter[18], 200);
  assert.equal(nxp.setChroma('nonsense', []).length, nxp.FRAME_LEN);
  assert.equal(nxp.setBrightness(50)[10], 127);
  assert.equal(nxp.setBrightness(100)[10], 255);
  assert.equal(nxp.setBrightness(-5)[10], 0);
});

test('kraken serial: reply parsing, matching and decoding', () => {
  assert.equal(nxp.parseReply([0x04, 0, 0x03, 0, 0x9a, 0, 0]), null, 'link reply needs 8 bytes');
  assert.equal(nxp.parseReply([0x04, 0, 0x03, 0, 0x9a, 0, 0, 2])?.kind, 'link');
  const link = nxp.parseReply([0x04, 0, 0x04, 0, 0x9a, 0, 0, 1, 0]);
  assert.deepEqual(link, { kind: 'link', state: 1 });
  assert.equal(nxp.answers([0x01, 0x9a, 0xfc, 0x00], link!), true);

  const battery = Array(28).fill(0); battery[0] = 0x04; battery[7] = 2; battery[8] = 0x20; battery[9] = nxp.CMD.battery; battery[10] = 6; battery[11] = 0x0e; battery[12] = 0x10; battery[13] = 90;
  const b = nxp.parseReply(battery)!;
  assert.equal(b.kind, 'cmd');
  if (b.kind === 'cmd') assert.equal(nxp.answers(nxp.get(nxp.CMD.battery), b), true);
  assert.deepEqual(nxp.decodeBattery(battery), { state: 'complete', voltage: 0x0e10, percent: 90, charging: false, complete: true });

  const sidetone = Array(28).fill(0); sidetone[0] = 0x04; sidetone[9] = nxp.CMD.sidetone; sidetone[10] = 1; sidetone[11] = 2;
  assert.equal(nxp.decodeSidetone(sidetone), 3);
  const silence = Array(28).fill(0); silence[10] = 1; silence[11] = 0x84; silence[12] = 0x03;
  assert.equal(nxp.decodeAutoOff(silence), 900);
  const haptics = Array(28).fill(0); haptics[13] = 1; haptics[14] = 2;
  assert.deepEqual(nxp.decodeHaptics(haptics), { enabled: true, intensity: 2 });
  const chroma = Array(28).fill(0); chroma[14] = 2; chroma[16] = 0x11; chroma[17] = 0x22; chroma[18] = 0x33; chroma[19] = 0x44; chroma[20] = 0x55; chroma[21] = 0x66;
  assert.deepEqual(nxp.decodeChroma(chroma), { effect: 'breathing', color1: '#112233', color2: '#445566' });
  const bright = Array(28).fill(0); bright[14] = 255;
  assert.equal(nxp.decodeBrightness(bright), 100);
  assert.equal(nxp.decodeVersion3([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3]), '1.2.3');
  assert.equal(nxp.decodeMcuVersion([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4]), '1.2.3.4');
});

test('kraken serial: frame splitter handles concatenated and partial frames', () => {
  const split = new nxp.FrameSplitter();
  const a = [0x04, 0x01, 0x03, 1, 2, 3];
  const b = [0x04, 0x02, 0x02, 4, 5];
  assert.deepEqual(split.push([...a, 0x99]), [a]);
  assert.deepEqual(split.push(b), [b]);
  assert.deepEqual(split.push([0x04, 0x03, 0x05, 1, 2]), [], 'partial frame is held back');
  assert.deepEqual(split.flush(), [0x04, 0x03, 0x05, 1, 2]);
  assert.equal(split.flush(), null);
});

test('every Razer pack USB id resolves to a factory, including the Kraken wired id', () => {
  const packs = loadPacks(join(process.cwd(), 'devices'), 'bundled');
  const razer = packs.packs.filter((p) => p.manifest.vendor === 'Razer');
  assert.ok(razer.length >= 200, `only ${razer.length} Razer packs`);
  const registry = new DriverRegistry();
  for (const p of razer) {
    if (p.protocol) { registry.register(jsonHidFactory(p.protocol, () => false)); continue; }
    if (p.manifest.driver.type !== 'builtin') continue;
    for (const f of builtinFactories(p.manifest)) registry.register(f);
  }
  for (const p of razer) {
    for (const u of p.manifest.usb.filter((x) => x.role !== 'bootloader')) {
      assert.ok(registry.has(u.vendorId, u.productId), `${p.id}: ${u.productId} has no factory`);
    }
  }
  const kraken = razer.find((p) => p.id === 'kraken-v3-pro');
  assert.ok(kraken);
  const ids = kraken.manifest.usb.map((u) => u.productId);
  assert.deepEqual([...ids].sort(), [0x052c, 0x052d].sort());
  for (const pid of ids) assert.ok(registry.has(0x1532, pid), `Kraken ${pid.toString(16)}`);
});
