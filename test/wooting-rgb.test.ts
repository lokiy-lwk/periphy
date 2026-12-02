// Wooting 60HE+ builtin driver: pack wiring, interface selection and exact report bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { WootingRgbDriver, wootingRgbFactories, type WootingRgbLink } from '../src/main/devices/drivers/wooting-rgb-driver';
import {
  WOOTING_RGB_REPORT_ID, WOOTING_RGB_REPORT_LENGTH, WOOTING_CONFIG_USAGE_PAGE,
  buildRgbBuffer, encodeRgb565, featureCommand, parseHexColor, pickWootingInterface, scaleRgb
} from '../src/main/devices/wooting/rgb';
import type { DetectedHardware, DriverContext } from '../src/main/devices/driver';
import { loadPacks } from '../src/main/devices/packs/load';
import { builtinFactories } from '../src/main/devices/packs/builtins';
import type { FeatureRef } from '../src/shared/features';

const HW: DetectedHardware = {
  key: 'wooting-probe', vendorId: 0x31e3, productId: 0x1322, serial: '', product: 'Wooting 60HE+',
  interfaces: [
    { vendorId: 0x31e3, productId: 0x1322, path: 'keyboard', interface: 1, usagePage: 0x01, usage: 0x06 },
    { vendorId: 0x31e3, productId: 0x1322, path: 'consumer', interface: 3, usagePage: 0x0c, usage: 0x01 },
    { vendorId: 0x31e3, productId: 0x1322, path: 'analog', interface: 4, usagePage: 0xff53, usage: 0x01 },
    { vendorId: 0x31e3, productId: 0x1322, path: 'config', interface: 2, usagePage: 0xff55, usage: 0x01 }
  ]
};
const FEATURES: FeatureRef[] = [{
  id: 'lighting.rgb',
  params: {
    effects: [{ value: 'off', label: 'Off' }, { value: 'static', label: 'Static' }],
    default: 'static', colors: 1, defaultColor: '#ff5a00', brightness: true
  }
}];
const ctx = (experimental = true): DriverContext => ({ experimental: () => experimental, log: () => undefined });

class FakeLink implements WootingRgbLink {
  readonly endpoint = 'fake';
  features: Uint8Array[] = [];
  outputs: Uint8Array[] = [];
  closed = false;
  failOutput = false;
  async feature(bytes: Uint8Array): Promise<void> { this.features.push(Uint8Array.from(bytes)); }
  async output(bytes: Uint8Array): Promise<void> {
    if (this.failOutput) throw new Error('write refused');
    this.outputs.push(Uint8Array.from(bytes));
  }
  async close(): Promise<void> { this.closed = true; }
}

function probe(experimental = true) {
  const link = new FakeLink();
  const d = new WootingRgbDriver(
    { id: '60he-plus', name: 'Wooting 60HE+', model: 'wooting_60he_plus', category: 'keyboard', features: FEATURES },
    HW, ctx(experimental), async () => link
  );
  return { d, link };
}

test('pack loads as a Wooting builtin with the 0xFF55 command collection', () => {
  const { packs, rejected } = loadPacks(join(process.cwd(), 'devices'), 'bundled');
  assert.equal(rejected.filter((r) => r.dir.includes('wooting')).length, 0);
  const pack = packs.find((p) => p.manifest.id === '60he-plus');
  assert.ok(pack, 'the 60HE+ pack is bundled');
  assert.equal(pack.manifest.vendor, 'Wooting');
  assert.equal(pack.manifest.category, 'keyboard');
  assert.equal(pack.manifest.support, 'experimental');
  assert.deepEqual(pack.manifest.driver, { type: 'builtin', id: 'builtin:wooting-rgb' });
  assert.deepEqual(pack.manifest.usb[0], { vendorId: 0x31e3, productId: 0x1322, role: 'device', interface: 2, usagePage: 0xff55 });
  const factories = builtinFactories(pack.manifest);
  assert.equal(factories.length, 1);
  assert.deepEqual(factories[0].ids, [{ vendorId: 0x31e3, productId: 0x1322 }]);
  assert.equal(factories[0].detect(HW), true);
  assert.equal(factories[0].detect({ ...HW, interfaces: HW.interfaces.filter((i) => i.usagePage !== 0xff55) }), false);
  assert.throws(() => builtinFactories({ ...pack.manifest, usb: [{ vendorId: 0x31e3, productId: 0x1322 }] }), /0xff55/);
  assert.throws(() => builtinFactories({ ...pack.manifest, usb: [{ vendorId: 0x1234, productId: 0x1322, usagePage: 0xff55 }] }), /Wooting/);
});

test('interface selection only accepts the vendor config collection', () => {
  const picked = pickWootingInterface(HW.interfaces);
  assert.equal(picked?.path, 'config');
  assert.equal(picked?.usagePage, WOOTING_CONFIG_USAGE_PAGE);
  assert.equal(pickWootingInterface(HW.interfaces.filter((i) => i.usagePage !== 0xff55)), null);
});

test('color helpers follow the SDK bit layout and clamp brightness', () => {
  assert.equal(encodeRgb565([255, 0, 0]), 0xf800);
  assert.equal(encodeRgb565([0, 255, 0]), 0x07e0);
  assert.equal(encodeRgb565([0, 0, 255]), 0x001f);
  assert.deepEqual(scaleRgb([255, 128, 64], 50), [128, 64, 32]);
  assert.deepEqual(scaleRgb([200, 100, 50], 999), [200, 100, 50]);
  assert.deepEqual(scaleRgb([200, 100, 50], -1), [0, 0, 0]);
  assert.deepEqual(parseHexColor('#FF8000'), [255, 128, 0]);
  assert.equal(parseHexColor('nope'), null);
});

test('command and matrix frames', () => {
  assert.deepEqual(Array.from(featureCommand(33)), [1, 0xd1, 0xda, 0x21, 0, 0, 0, 0]);
  assert.deepEqual(Array.from(featureCommand(32)), [1, 0xd1, 0xda, 0x20, 0, 0, 0, 0]);
  const buf = buildRgbBuffer(new Array(6 * 14).fill([255, 0, 0]) as Array<readonly [number, number, number]>, 14);
  assert.equal(buf.length, WOOTING_RGB_REPORT_LENGTH);
  assert.deepEqual(Array.from(buf.slice(0, 6)), [WOOTING_RGB_REPORT_ID, 0xd1, 0xda, 11, 0x00, 0xf8]);
  // Row 0 column 13 is the last existing key; column 14 stays black.
  assert.deepEqual(Array.from(buf.slice(4 + 13 * 2, 4 + 15 * 2)), [0x00, 0xf8, 0, 0]);
  // Row 1 starts one 21-column stride later.
  assert.deepEqual(Array.from(buf.slice(4 + 21 * 2, 4 + 21 * 2 + 2)), [0x00, 0xf8]);
  assert.ok(buf.slice(4 + 6 * 21 * 2).every((b) => b === 0), 'padding is zero');
});

test('Experimental mode off: no frame reaches the keyboard', async () => {
  const { d, link } = probe(false);
  const statuses: string[] = [];
  d.onEvent((e) => { if (e.type === 'status') statuses.push(String(e.status.extra.control)); });
  await d.connect();
  assert.equal(link.features.length + link.outputs.length, 0);
  const result = await d.setSetting('lighting.effect', 'static');
  assert.deepEqual(result, { ok: true, deferred: true, note: 'turn on Experimental mode to write Wooting lighting' });
  assert.equal(link.features.length + link.outputs.length, 0);
  assert.ok(statuses.some((s) => s.startsWith('off:')));
  await d.disconnect();
  assert.equal(link.closed, false, 'a link was never opened');
});

test('static: one color-init feature report, then a 2047-byte matrix report', async () => {
  const { d, link } = probe();
  await d.connect();
  assert.equal(link.features.length + link.outputs.length, 0, 'connect writes nothing');
  assert.ok((await d.setSetting('lighting.color', '#ff0000')).ok);
  assert.ok((await d.setSetting('lighting.brightness', 50)).ok);
  assert.ok((await d.setSetting('lighting.effect', 'static')).ok);

  assert.equal(link.features.length, 1);
  assert.deepEqual(Array.from(link.features[0]), [1, 0xd1, 0xda, 0x21, 0, 0, 0, 0]);
  assert.equal(link.outputs.length, 3, 'the colour, brightness and effect changes each push the matrix');
  const frame = link.outputs.at(-1)!;
  assert.equal(frame.length, 2047);
  assert.deepEqual(Array.from(frame.slice(0, 6)), [5, 0xd1, 0xda, 11, 0x00, 0x80]);
  const red = encodeRgb565([128, 0, 0]);
  assert.equal(frame[4] | (frame[5] << 8), red);
  for (let col = 0; col < 14; col++) assert.equal(frame[4 + col * 2] | (frame[5 + col * 2] << 8), red);
  assert.equal(frame[4 + 14 * 2], 0, 'column 14 does not exist');
  assert.ok(frame.slice(4 + 6 * 21 * 2).every((b) => b === 0));

  await d.disconnect();
  assert.deepEqual(Array.from(link.features.at(-1)!), [1, 0xd1, 0xda, 0x20, 0, 0, 0, 0]);
  assert.equal(link.closed, true);
});

test('off writes a black matrix; unknown effects are refused without touching the keyboard', async () => {
  const { d, link } = probe();
  assert.ok((await d.setSetting('lighting.effect', 'off')).ok);
  const frame = link.outputs.at(-1)!;
  assert.ok(frame.slice(4, 4 + 6 * 21 * 2).every((b) => b === 0));
  const outputs = link.outputs.length;
  const result = await d.setSetting('lighting.effect', 'breathing');
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /off and static/);
  assert.equal(d.getSettings()['lighting.effect'], 'off');
  assert.equal(link.outputs.length, outputs);
  await d.disconnect();
});

test('brightness is clamped and a failed write restores the previous value', async () => {
  const { d, link } = probe();
  assert.ok((await d.setSetting('lighting.brightness', 250)).ok);
  assert.equal(d.getSettings()['lighting.brightness'], 100);
  assert.ok((await d.setSetting('lighting.brightness', -5)).ok);
  assert.equal(d.getSettings()['lighting.brightness'], 0);
  link.failOutput = true;
  const result = await d.setSetting('lighting.color', '#00ff00');
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /write refused/);
  assert.equal(d.getSettings()['lighting.color'], '#ff5a00');
  await d.disconnect();
});

test('factories enforce the Wooting vendor', () => {
  const ident = { id: '60he-plus', name: 'Wooting 60HE+', model: 'wooting_60he_plus', category: 'keyboard' as const, features: FEATURES };
  const factories = wootingRgbFactories(ident, [{ vendorId: 0x31e3, productId: 0x1322 }]);
  assert.equal(factories[0].driverId, 'builtin:wooting-rgb:60he-plus');
  assert.equal(factories[0].detect(HW), true);
  assert.equal(factories[0].detect({ ...HW, interfaces: [] }), false);
});
