// HID++ 0x8081 per-key lighting: bitmap decoding, frame chunking, key->zone mapping and the driver apply path.
// Facts from Solaar settings_templates.py PerKeyLighting / rgb_power.py (GPL-2.0-or-later); no hardware used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  FEATURES, PER_KEY_BITMAP_CHUNKS, PER_KEY_PACKED_ZONES, PER_KEY_SINGLE_VALUE_ZONES,
  clampRgb, frame, functionOf, perKeyBitmapChunk, perKeyBitmapParams, perKeyFrameEnd, perKeyPacked, perKeyRange,
  perKeySingleValue, perKeyZoneForKey, perKeyZoneIds, planPerKeyFrame, scaleRgb, type HidppFrame
} from '../src/main/devices/logitech/hidpp';
import { LogitechHidppDriver, parseLogitechHidppOptions } from '../src/main/devices/drivers/logitech-hidpp-driver';
import type { HidppLink } from '../src/main/devices/logitech/link';
import type { DetectedHardware, DriverContext } from '../src/main/devices/driver';
import { expandFeatures, type FeatureRef } from '../src/shared/features';

const reply = (dev: number, feature: number, fn: number, params: number[]): HidppFrame => {
  const out = [0x11, dev, feature, fn << 4, ...params];
  while (out.length < 20) out.push(0);
  return {
    reportId: 0x11, devIndex: out[1], featureIndex: out[2], fnSw: out[3],
    params: Uint8Array.from(out.slice(4))
  };
};
const error = (dev: number, feature: number, fnSw: number, code: number): HidppFrame => ({
  reportId: 0x10, devIndex: dev, featureIndex: 0xff, fnSw: feature,
  params: Uint8Array.from([fnSw, code, 0])
});
const requestParts = (bytes: Uint8Array) => {
  const out = [...bytes];
  return { feature: out[2], fn: functionOf(out[3]), params: out.slice(4) };
};

/** The zones this fake keyboard reports: A, B, C, W, Esc, Shift and one high id. */
const ZONES = [1, 2, 3, 23, 38, 104, 130];
function bitmapChunks(zones: number[]): number[][] {
  const bytes = new Array(PER_KEY_BITMAP_CHUNKS * 6).fill(0);
  for (const z of zones) bytes[z >> 3] |= 1 << (z & 7);
  return [0, 1, 2].map((i) => bytes.slice(i * 6, i * 6 + 6));
}

interface FakeOptions { features: Record<number, number>; zones?: number[] }
class FakeLink implements HidppLink {
  readonly endpoint = 'fake-perkey';
  readonly sent: Uint8Array[] = [];
  constructor(private readonly o: FakeOptions) {}
  async request(bytes: Uint8Array): Promise<HidppFrame> {
    this.sent.push(Uint8Array.from(bytes));
    const { feature, fn, params } = requestParts(bytes);
    if (feature === 0) {
      if (params[0] === 0xff) return error(1, feature, 0, 0x0b);
      const id = (params[0] << 8) | params[1];
      if (id === 0x0000) return reply(1, 0, fn, [0, 0, 0]);
      const idx = this.o.features[id] ?? 0;
      return idx ? reply(1, 0, fn, [idx, 0, 0]) : error(1, feature, bytes[3], 0x0b);
    }
    const byIndex = (id: number): boolean => this.o.features[id] === feature;
    if (byIndex(0x0001)) return reply(1, feature, fn, [4, 5, 0]);
    if (byIndex(FEATURES.PER_KEY_LIGHTING_V2)) {
      if (fn === 0) {
        const offset = params[2] ?? 0;
        return reply(1, feature, fn, [0, 0, ...bitmapChunks(this.o.zones ?? ZONES)[offset]]);
      }
      return reply(1, feature, fn, [0, 0, 0]);
    }
    if (byIndex(FEATURES.RGB_EFFECTS)) {
      if (fn === 0) return reply(1, feature, fn, [0xff, 0xff, 0]);
      if (fn === 5) return reply(1, feature, fn, [1, 3, 0]);
      return reply(1, feature, fn, [0, 0, 0]);
    }
    return error(1, feature, bytes[3], 0x07);
  }
  async close(): Promise<void> { /* nothing */ }
}

const DEVICE: DetectedHardware = {
  key: '046d:fake-keyboard', vendorId: 0x046d, productId: 0xc33e, serial: '', product: 'G915',
  interfaces: [{ vendorId: 0x046d, productId: 0xc33e, path: 'fake', interface: 2, usagePage: 0xff00 }]
};
const PACK: FeatureRef[] = [
  { id: 'lighting.rgb', params: { effects: ['off', 'static'], default: 'static', colors: 1, defaultColor: '#ffffff' } },
  { id: 'lighting.perKey', params: { board: 'full', defaultColor: '#ffffff' } }
];
const FEATURES_ON = { 0x0001: 1, 0x8071: 2, 0x8081: 3 };
function driver(link: HidppLink, experimental = true) {
  const ctx: DriverContext = { experimental: () => experimental, log: () => undefined };
  return new LogitechHidppDriver({ id: 'g915-fake', name: 'G915', model: 'logitech_g915', category: 'keyboard', features: PACK }, DEVICE, ctx, parseLogitechHidppOptions({}, 'keyboard'), async () => link);
}
const perKeyCalls = (l: FakeLink) => l.sent.filter((b) => b[2] === 3);

/* ------------------------------------------------------------------ pure protocol */

test('0x8081 bitmap: three 6-byte chunks, bit zone%8 of byte zone/8', () => {
  const bitmap = bitmapChunks(ZONES).flat();
  assert.deepEqual(perKeyZoneIds(bitmap), ZONES);
  assert.deepEqual(perKeyBitmapParams(0), [0, 0, 0]);
  assert.deepEqual(perKeyBitmapParams(2), [0, 0, 2]);
  assert.throws(() => perKeyBitmapParams(3));
  const f = reply(1, 3, 0, [0xaa, 0xbb, ...bitmapChunks(ZONES)[1]]);
  assert.deepEqual([...perKeyBitmapChunk(f)], bitmapChunks(ZONES)[1]);
});

test('0x8081 frame builders: packed 4 zones, range, 13-zone single value and FrameEnd', () => {
  const packed = perKeyPacked([{ zone: 1, rgb: [1, 2, 3] }, { zone: 2, rgb: [4, 5, 6] }, { zone: 3, rgb: [7, 8, 9] }, { zone: 4, rgb: [10, 11, 12] }]);
  assert.equal(packed.length, 20);
  assert.deepEqual([...packed.subarray(3, 5)], [0x10, 1]); // fn 1, first zone id
  assert.deepEqual([...packed.subarray(4, 20)], [1, 1, 2, 3, 2, 4, 5, 6, 3, 7, 8, 9, 4, 10, 11, 12]);
  const range = perKeyRange(3, 40, [0x10, 0x20, 0x30]);
  assert.deepEqual([...range.subarray(3, 9)], [0x50, 3, 40, 0x10, 0x20, 0x30]);
  const single = perKeySingleValue([9, 8, 7], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  assert.equal(single[3], 0x60);
  assert.deepEqual([...single.subarray(4, 8)], [9, 8, 7, 1]);
  assert.equal(single.length, 20);
  assert.deepEqual([...perKeyFrameEnd().subarray(3, 5)], [0x70, 0]);
  assert.throws(() => perKeyPacked([{ zone: 1, rgb: [0, 0, 0] }, { zone: 2, rgb: [0, 0, 0] }, { zone: 3, rgb: [0, 0, 0] }, { zone: 4, rgb: [0, 0, 0] }, { zone: 5, rgb: [0, 0, 0] }]));
  assert.throws(() => perKeySingleValue([0, 0, 0], Array.from({ length: PER_KEY_SINGLE_VALUE_ZONES + 1 }, (_, i) => i + 1)));
});

test('colours clamp and scale; invalid zones are rejected', () => {
  assert.deepEqual(clampRgb([300, -5, 12.6]), [255, 0, 13]);
  assert.deepEqual(scaleRgb([255, 128, 0], 50), [128, 64, 0]);
  assert.deepEqual(scaleRgb([255, 255, 255], 200), [255, 255, 255]);
  assert.throws(() => perKeyRange(0, 4, [0, 0, 0]));
  assert.throws(() => perKeyRange(5, 4, [0, 0, 0]));
  assert.throws(() => planPerKeyFrame(new Map([[255, [0, 0, 0]]])));
});

test('plan: contiguous same colour is one range write, other colours chunk by 13 or 4', () => {
  const range = planPerKeyFrame(new Map(Array.from({ length: 20 }, (_, i) => [i + 1, [10, 20, 30]] as [number, [number, number, number]])));
  assert.deepEqual(range, [{ fn: 5, params: [1, 20, 10, 20, 30] }, { fn: 7, params: [0] }]);

  const sameColor = Array.from({ length: 20 }, (_, i) => [2 + i * 2, [1, 2, 3]] as [number, [number, number, number]]);
  const chunked = planPerKeyFrame(new Map(sameColor));
  assert.equal(chunked.length, 3);
  assert.deepEqual(chunked[0], { fn: 6, params: [1, 2, 3, ...sameColor.slice(0, 13).map(([z]) => z)] });
  assert.deepEqual(chunked[1], { fn: 6, params: [1, 2, 3, ...sameColor.slice(13).map(([z]) => z)] });
  assert.deepEqual(chunked[2], { fn: 7, params: [0] });

  const mixed = planPerKeyFrame(new Map([[10, [255, 0, 0]], [11, [0, 255, 0]], [12, [0, 0, 255]], [13, [0, 0, 0]], [14, [0, 0, 0]]]));
  assert.equal(mixed.length, 5);
  assert.deepEqual(mixed[0], { fn: 5, params: [13, 14, 0, 0, 0] });
  assert.deepEqual(mixed.slice(1, 4).map((c) => c.params), [[10, 255, 0, 0], [11, 0, 255, 0], [12, 0, 0, 255]]);
  assert.deepEqual(mixed[4], { fn: 7, params: [0] });
});

test('key -> zone table covers the ANSI layout and unknown ids are null', () => {
  assert.equal(perKeyZoneForKey('a'), 1);
  assert.equal(perKeyZoneForKey('z'), 26);
  assert.equal(perKeyZoneForKey('esc'), 38);
  assert.equal(perKeyZoneForKey('up'), 79);
  assert.equal(perKeyZoneForKey('g5'), 184);
  assert.equal(perKeyZoneForKey('logo'), 210);
  assert.equal(perKeyZoneForKey('f13'), null);
});

/* ------------------------------------------------------------------ driver apply */

test('driver: 0x8081 bitmap makes lighting.keys visible and adds the Per key effect', async () => {
  const link = new FakeLink({ features: FEATURES_ON });
  const d = driver(link);
  await d.connect();
  const desc = d.describe();
  const keys = desc.find((x) => x.key === 'lighting.keys');
  assert.ok(keys, 'lighting.keys descriptor');
  assert.deepEqual(keys.zones, { zones: [], layout: 'keys', board: 'full', fill: '#ffffff' });
  const effect = desc.find((x) => x.key === 'lighting.effect');
  assert.ok(effect?.options?.some((o) => o.value === 'perKey'));
});

test('driver: painting keys sends packed writes, overlays only reported zones and ends the frame', async () => {
  const link = new FakeLink({ features: FEATURES_ON });
  const d = driver(link);
  await d.connect();
  assert.deepEqual((await d.setSetting('lighting.effect', 'perKey')).ok, true);
  link.sent.length = 0;
  const r = await d.setSetting('lighting.keys', { zones: { a: '#ff0000', b: '#00ff00', esc: '#0000ff', f13: '#123456' } });
  assert.equal(r.ok, true, r.error);
  const calls = perKeyCalls(link);
  const fns = calls.map((b) => functionOf(b[3]));
  assert.deepEqual(fns, [1, 1, 1, 1, 7]); // four colours incl. the white base group, then FrameEnd
  const packed = calls.filter((b) => functionOf(b[3]) === 1).flatMap((b) => [...b.subarray(4, 20)]);
  const records = Array.from({ length: packed.length / 4 }, (_, i) => packed.slice(i * 4, i * 4 + 4));
  // The default brightness slider is 80%, so the wire colours are scaled (this is the 0x8081 brightness path).
  assert.deepEqual(records.find((x) => x[0] === 1), [1, 204, 0, 0]);
  assert.deepEqual(records.find((x) => x[0] === 2), [2, 0, 204, 0]);
  assert.deepEqual(records.find((x) => x[0] === 38), [38, 0, 0, 204]);
  for (const zone of ZONES) assert.ok(records.some((x) => x[0] === zone), `zone ${zone} painted`);
  assert.ok(!records.some((x) => x[0] === 211), 'unknown key f13 skipped');
});

test('driver: absent 0x8081 hides lighting.keys and refuses to send per-key frames', async () => {
  const link = new FakeLink({ features: { 0x0001: 1, 0x8071: 2 } });
  const d = driver(link);
  await d.connect();
  const keys = d.describe().find((x) => x.key === 'lighting.keys');
  assert.equal(keys?.hidden, true);
  link.sent.length = 0;
  const r = await d.setSetting('lighting.keys', { zones: { a: '#ff0000' } });
  assert.equal(r.ok, false);
  assert.match(String(r.error), /per-key/i);
  assert.equal(perKeyCalls(link).length, 0);
});

test('driver: per-key writes are gated by Experimental mode', async () => {
  const link = new FakeLink({ features: FEATURES_ON });
  const d = driver(link, false);
  await d.connect();
  link.sent.length = 0;
  const r = await d.setSetting('lighting.keys', { zones: { a: '#ff0000' } });
  assert.deepEqual([r.ok, r.deferred], [true, true]);
  assert.equal(perKeyCalls(link).length, 0);
});

test('packs: 0x8081-capable keyboards declare lighting.perKey and expand cleanly', () => {
  const root = join(process.cwd(), 'devices', 'logitech');
  const packs = readdirSync(root).filter((d) => !d.startsWith('_') && !d.includes('.'));
  const withPerKey: string[] = [];
  for (const name of packs) {
    const manifest = JSON.parse(readFileSync(join(root, name, 'device.json'), 'utf8')) as { category: string; features?: FeatureRef[] };
    if (!manifest.features?.some((f) => f.id === 'lighting.perKey')) continue;
    withPerKey.push(name);
    assert.equal(manifest.category, 'keyboard', `${name}: per-key lighting is keyboard-only`);
    const r = expandFeatures(manifest.features, { category: 'keyboard' });
    assert.deepEqual(r.problems, [], name);
    assert.ok(r.descriptors.some((d) => d.key === 'lighting.keys'), `${name}: lighting.keys descriptor`);
  }
  for (const name of ['g915', 'g915-lightspeed', 'g915-tkl']) assert.ok(withPerKey.includes(name), `${name} packs per-key lighting`);
});
