// Every bundled Logitech pack: USB ids are unique, each resolves to the HID++ factory, every declared
// feature expands into descriptor keys the driver actually offers, and receiver packs name a supported family.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { loadPacks } from '../src/main/devices/packs/load';
import { builtinFactories } from '../src/main/devices/packs/builtins';
import { DriverRegistry } from '../src/main/devices/registry';
import { expandFeatures } from '../src/shared/features';
import type { DetectedHardware, DriverContext } from '../src/main/devices/driver';

const root = process.cwd();
const { packs, rejected } = loadPacks(join(root, 'devices'), 'bundled');
const logitech = packs.filter((p) => p.manifest.vendor === 'Logitech');
const logitechRejected = rejected.filter((r) => r.dir.split(/[\\/]/).includes('logitech'));

const CTX: DriverContext = { experimental: () => false, log: () => undefined };

/** A detected device exposing one vendor collection (0xFF00), enough for the HID++ factories' detect(). */
function hardwareFor(vendorId: number, productId: number): DetectedHardware {
  return {
    key: `${vendorId.toString(16)}:${productId.toString(16)}`,
    vendorId, productId, serial: '', product: 'probe',
    interfaces: [{ vendorId, productId, path: 'probe', interface: 2, usagePage: 0xff00, usage: 0x0001 }]
  };
}

/** Solaar KNOWN_RECEIVERS (lib/logitech_receiver/base_usb.py), split by receiver_kind. */
const SOLAAR_RECEIVERS = {
  bolt: new Set([0xc548]),
  unifying: new Set([0xc52b, 0xc532]),
  lightspeed: new Set([0xc539, 0xc53a, 0xc53d, 0xc53f, 0xc541, 0xc545, 0xc547, 0xc54d])
};

const pidsOf = (p: (typeof logitech)[number]): number[] => p.manifest.usb.filter((u) => u.role !== 'bootloader').map((u) => u.productId);

test('every Logitech pack loads (none rejected)', () => {
  assert.deepEqual(logitechRejected, []);
  assert.ok(logitech.length >= 45, `only ${logitech.length} Logitech packs loaded`);
});

test('g815 is the only script pack; builtin Logitech packs use HID++ 2.0 or 1.0, headsets may use protocol packs', () => {
  const script = logitech.filter((p) => p.manifest.driver.type === 'script');
  assert.deepEqual(script.map((p) => p.id), ['g815']);
  for (const p of logitech.filter((x) => x.manifest.driver.type === 'builtin')) {
    assert.ok(
      p.manifest.driver.id === 'builtin:logitech-hidpp' || p.manifest.driver.id === 'builtin:logitech-hidpp10',
      `${p.id}: unexpected builtin driver ${p.manifest.driver.id}`
    );
  }
  for (const p of logitech.filter((x) => x.manifest.driver.type === 'protocol')) {
    assert.ok(p.protocol, `${p.id}: protocol pack without a loaded protocol`);
    assert.equal(p.manifest.category, 'headset', `${p.id}: non-headset Logitech pack should use the HID++ builtin`);
  }
});

test('no USB VID:PID appears in two Logitech packs', () => {
  const seen = new Map<string, string>();
  for (const p of logitech) {
    for (const u of p.manifest.usb) {
      const key = `${u.vendorId.toString(16)}:${u.productId.toString(16)}`;
      const other = seen.get(key);
      assert.equal(other, undefined, `${key} is declared by both ${other} and ${p.id}`);
      seen.set(key, p.id);
    }
  }
});

test('every builtin Logitech USB id resolves to its HID++ factory', () => {
  const builtin = logitech.filter((p) => p.manifest.driver.type === 'builtin');
  const registry = new DriverRegistry();
  for (const p of builtin) {
    for (const f of builtinFactories(p.manifest)) registry.register(f);
  }
  for (const p of builtin) {
    for (const u of p.manifest.usb.filter((x) => x.role !== 'bootloader')) {
      assert.ok(registry.has(u.vendorId, u.productId), `${p.id}: ${u.vendorId.toString(16)}:${u.productId.toString(16)} has no factory`);
      const hw = hardwareFor(u.vendorId, u.productId);
      const factory = registry.find(hw);
      assert.ok(factory, `${p.id}: ${u.productId.toString(16)} has no matching factory for a 0xFF00 collection`);
      assert.match(factory.driverId, /^builtin:logitech-hidpp(?:10)?:/, `${p.id}: resolved to ${factory.driverId}`);
      assert.ok(factory.category === 'mouse' || factory.category === 'keyboard', `${p.id}: unexpected category ${factory.category}`);
      assert.ok(factory.detect(hw), `${p.id}: factory rejects its own vendor collection`);
    }
  }
});

test('every declared feature is accepted by the driver and produces its descriptors', () => {
  for (const p of logitech) {
    const features = p.manifest.features ?? [];
    const expanded = expandFeatures(features, { category: p.manifest.category });
    assert.deepEqual(expanded.problems, [], `${p.id}: feature template problems`);

    if (p.manifest.driver.type === 'script') {
      // g815 ships its own HID++ script for per-key lighting; it is not bound to the builtin descriptor set.
      assert.ok(p.script, `${p.id}: script pack without a loadable driver.js`);
      assert.ok((p.script.shape.transport.usagePage ?? 0) >= 0xff00, `${p.id}: script does not open a vendor collection`);
      continue;
    }
    if (p.manifest.driver.type === 'protocol') {
      // Headset packs (e.g. ASTRO A50) use the JSON engine; the loader validates their mappings.
      assert.ok(p.protocol, `${p.id}: protocol pack without a loaded protocol`);
      for (const d of expanded.descriptors) {
        const mapped = (p.protocol.settings ?? []).some((s) => s.key === d.key)
          || (p.protocol.queries ?? []).some((q) => q.expect.length > 0 && d.kind === 'readonly');
        assert.ok(mapped || d.stubbed, `${p.id}: protocol has no mapping for descriptor "${d.key}"`);
      }
      continue;
    }

    const factory = builtinFactories(p.manifest)[0];
    assert.ok(factory, `${p.id}: no factory`);
    const first = p.manifest.usb.find((u) => u.role !== 'bootloader');
    assert.ok(first, `${p.id}: no usable USB id`);
    const driver = factory.create(hardwareFor(first.vendorId, first.productId), CTX);
    const offered = new Set(driver.describe().map((d) => d.key));
    for (const d of expanded.descriptors) {
      assert.ok(offered.has(d.key), `${p.id}: driver does not offer descriptor "${d.key}" produced by its features`);
    }
    assert.equal(driver.experimental, true, `${p.id}: Logitech HID++ writes must stay behind Experimental mode`);
  }
});

test('every Solaar Bolt, Unifying and Lightspeed receiver id is covered by a pack', () => {
  const declared = new Set(logitech.flatMap(pidsOf));
  for (const [family, ids] of Object.entries(SOLAAR_RECEIVERS)) {
    for (const pid of ids) assert.ok(declared.has(pid), `${family} receiver 0x${pid.toString(16)} has no pack`);
  }
});

test('receiver packs declare a receiver family Solaar and the driver both support', () => {
  const receiverPacks = logitech.filter((p) => p.id.startsWith('receiver-') || p.id === 'lightspeed-receiver');
  assert.deepEqual(receiverPacks.map((p) => p.id).sort(), ['lightspeed-receiver', 'receiver-bolt', 'receiver-unifying']);

  for (const p of receiverPacks) {
    const opts = (p.manifest.driver.options ?? {}) as { wireless?: boolean; receiver?: unknown };
    assert.equal(opts.wireless, true, `${p.id}: a receiver pack must set options.wireless: true`);
    const pids = pidsOf(p);
    assert.ok(pids.length > 0);
    if (p.id === 'lightspeed-receiver') {
      // Lightspeed receivers use the HID++ 2.0 connection query (root fn 0 with 0xff 0xff), not HID++ 1.0 registers.
      assert.equal(opts.receiver, undefined, 'lightspeed-receiver must not claim the Bolt/Unifying register path');
      for (const pid of pids) assert.ok(SOLAAR_RECEIVERS.lightspeed.has(pid), `lightspeed-receiver: 0x${pid.toString(16)} is not a Solaar Lightspeed receiver`);
    } else {
      assert.ok(opts.receiver === 'bolt' || opts.receiver === 'unifying', `${p.id}: options.receiver must be "bolt" or "unifying"`);
      for (const pid of pids) {
        assert.ok(SOLAAR_RECEIVERS[opts.receiver].has(pid), `${p.id}: 0x${pid.toString(16)} is not a Solaar ${opts.receiver} receiver`);
        if (opts.receiver === 'bolt') assert.ok(SOLAAR_RECEIVERS.bolt.has(pid));
        else assert.ok(SOLAAR_RECEIVERS.unifying.has(pid));
      }
    }
  }

  // Any pack whose ids are all known receiver ids must use the receiver path that matches Solaar's family.
  for (const p of logitech) {
    const pids = pidsOf(p);
    const opts = (p.manifest.driver.options ?? {}) as { wireless?: boolean; receiver?: unknown };
    if (pids.every((pid) => SOLAAR_RECEIVERS.bolt.has(pid))) {
      assert.equal(opts.receiver, 'bolt', `${p.id}: Bolt receiver ids need options.receiver "bolt"`);
    } else if (pids.every((pid) => SOLAAR_RECEIVERS.unifying.has(pid))) {
      assert.equal(opts.receiver, 'unifying', `${p.id}: Unifying receiver ids need options.receiver "unifying"`);
    } else if (pids.every((pid) => SOLAAR_RECEIVERS.lightspeed.has(pid))) {
      assert.equal(opts.wireless, true, `${p.id}: a Lightspeed receiver pack needs options.wireless: true`);
      assert.equal(opts.receiver, undefined, `${p.id}: Lightspeed receivers use the HID++ 2.0 connection query, not registers`);
    }
  }
});
