// Razer catalog: every bundled pack, duplicate USB-id screening, and the packs added by the
// catalog-gap pass (new device.json files). Loads the real pack loader; no hardware I/O.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, sep } from 'node:path';
import { loadPacks, type LoadedPack } from '../src/main/devices/packs/load';
import { builtinFactories } from '../src/main/devices/packs/builtins';
import { DriverRegistry } from '../src/main/devices/registry';
import { RAZER_EFFECTS, RazerHidDriver, parseRazerHidOptions } from '../src/main/devices/drivers/razer-hid-driver';
import { expandFeatures } from '../src/shared/features';
import type { DetectedHardware, DriverContext } from '../src/main/devices/driver';

/** Packs added by the catalog-gap pass: id -> { productId, transactionId }. */
const NEW_PACKS: Record<string, { productId: number; transactionId: number }> = {
  'naga-classic': { productId: 0x0093, transactionId: 0x1f },
  'naga-pro-v3-wired': { productId: 0x00e7, transactionId: 0x1f },
  'naga-pro-v3-wireless': { productId: 0x00e8, transactionId: 0x1f },
  'mamba-hyperflux-wired': { productId: 0x0069, transactionId: 0x3f },
  'huntsman-v3-he-magnetic-mini': { productId: 0x02e4, transactionId: 0x3f },
  'reclusa-x-mini-65': { productId: 0x02e3, transactionId: 0x1f },
  'blackwidow-v3-pro-bluetooth': { productId: 0x025b, transactionId: 0x3f }
};

const CTX: DriverContext = { experimental: () => true, vendorWritesAllowed: () => true, log: () => undefined };

function razerPacks(): LoadedPack[] {
  const { packs, rejected } = loadPacks(join(process.cwd(), 'devices'), 'bundled');
  const bad = rejected.filter((r) => r.dir.startsWith(`razer${sep}`));
  assert.deepEqual(bad, [], `rejected Razer packs: ${bad.map((r) => `${r.dir}: ${r.reason}`).join('; ')}`);
  return packs.filter((p) => p.manifest.vendor === 'Razer');
}

test('every Razer VID:PID belongs to exactly one pack, including the new catalog packs', () => {
  const packs = razerPacks();
  assert.ok(packs.length >= 210, `only ${packs.length} Razer packs`);

  const owner = new Map<string, string>();
  for (const p of packs) {
    const local = new Set<string>();
    for (const u of p.manifest.usb) {
      const key = `${u.vendorId}:${u.productId}`;
      assert.equal(local.has(key), false, `${p.id}: ${key} is listed twice`);
      local.add(key);
      const seen = owner.get(key);
      assert.equal(seen, undefined, `${key} is claimed by both ${seen} and ${p.id}`);
      owner.set(key, p.id);
    }
  }

  for (const [id, expect] of Object.entries(NEW_PACKS)) {
    const p = packs.find((x) => x.id === id);
    assert.ok(p, `new pack ${id} was not loaded`);
    assert.ok(
      p.manifest.usb.some((u) => u.vendorId === 0x1532 && u.productId === expect.productId),
      `${id}: expected 1532:${expect.productId.toString(16).padStart(4, '0')}`
    );
  }
});

test('new catalog packs resolve to the razer-hid factory on their USB ids', () => {
  const packs = razerPacks();
  const registry = new DriverRegistry();
  for (const p of packs) {
    if (p.manifest.driver.type !== 'builtin') continue;
    for (const f of builtinFactories(p.manifest)) registry.register(f);
  }

  for (const id of Object.keys(NEW_PACKS)) {
    const p = packs.find((x) => x.id === id);
    assert.ok(p, `new pack ${id} was not loaded`);
    assert.equal(p.manifest.driver.type, 'builtin', `${id}: expected a builtin driver`);
    if (p.manifest.driver.type !== 'builtin') continue;
    assert.equal(p.manifest.driver.id, 'builtin:razer-hid', id);

    const factories = builtinFactories(p.manifest);
    assert.ok(factories.length > 0, `${id}: no factory`);
    const ids = new Set(p.manifest.usb.filter((u) => u.role !== 'bootloader').map((u) => `${u.vendorId}:${u.productId}`));
    for (const f of factories) {
      assert.ok(f.driverId.startsWith('builtin:razer-hid:'), `${id}: ${f.driverId}`);
      for (const u of f.ids) assert.ok(ids.has(`${u.vendorId}:${u.productId}`), `${id}: factory for an undeclared id`);
    }
    for (const u of p.manifest.usb.filter((x) => x.role !== 'bootloader')) {
      assert.ok(registry.has(u.vendorId, u.productId), `${id}: ${u.vendorId}:${u.productId} has no factory`);
    }
  }
});

test('new catalog packs: transaction id is one byte and every feature is accepted by the driver descriptors', () => {
  const packs = razerPacks();
  for (const [id, expect] of Object.entries(NEW_PACKS)) {
    const p = packs.find((x) => x.id === id);
    assert.ok(p, `new pack ${id} was not loaded`);
    const m = p.manifest;
    assert.equal(m.support, 'experimental', `${id}: support must stay experimental without a tester entry`);
    assert.equal(m.tested?.length ?? 0, 0, `${id}: unexpected "tested" entry`);
    assert.ok(m.category === 'mouse' || m.category === 'keyboard', `${id}: razer-hid is mouse/keyboard only`);

    // transactionId: a hex byte, both as written in device.json and as parsed by the driver.
    const raw = m.driver.type === 'builtin' ? m.driver.options?.transactionId : undefined;
    assert.equal(typeof raw, 'string', `${id}: driver.options.transactionId must be a hex string`);
    assert.match(String(raw), /^0x[0-9a-f]{1,2}$/i, `${id}: transactionId "${String(raw)}" is not a hex byte`);
    const opts = parseRazerHidOptions(m.driver.type === 'builtin' ? m.driver.options : undefined);
    assert.ok(Number.isInteger(opts.transactionId) && opts.transactionId >= 0 && opts.transactionId <= 0xff, `${id}: txid out of range`);
    assert.equal(opts.transactionId, expect.transactionId, id);

    // Every feature template must expand cleanly and every produced descriptor must exist in the driver.
    const expanded = expandFeatures(m.features ?? [], { category: m.category });
    assert.deepEqual(expanded.problems, [], `${id}: ${expanded.problems.join('; ')}`);
    assert.ok(expanded.descriptors.length > 0, `${id}: no settings`);

    const rgb = (m.features ?? []).find((f) => f.id === 'lighting.rgb');
    for (const e of rgb?.params?.effects ?? []) {
      const value = typeof e === 'object' ? e.value : e;
      assert.ok(RAZER_EFFECTS.includes(value as (typeof RAZER_EFFECTS)[number]), `${id}: effect ${String(value)} cannot be sent`);
    }
    const perKey = (m.features ?? []).find((f) => f.id === 'lighting.perKey');
    if (perKey) {
      assert.ok(opts.matrix, `${id}: lighting.perKey needs driver.options.matrix`);
      const board = perKey.params?.board;
      assert.ok(board === 'full' || board === 'tkl', `${id}: per-key board "${String(board)}"`);
      if (opts.matrixFamily === 'standard') {
        assert.equal(board, 'tkl', `${id}: standard-matrix laptops use the TKL editor`);
        assert.deepEqual(opts.matrix, [6, 16], `${id}: the confirmed standard layout is 6x16`);
        assert.ok(opts.laptopLayout === 'common' || opts.laptopLayout === 'spacebar', `${id}: laptopLayout`);
      } else {
        assert.equal(opts.matrix?.[1], board === 'full' ? 22 : 18, `${id}: matrix columns for board ${String(board)}`);
      }
    } else {
      assert.equal(opts.matrix, undefined, `${id}: matrix declared without lighting.perKey`);
    }

    const usb = m.usb.find((u) => u.role !== 'bootloader');
    assert.ok(usb, id);
    const hw: DetectedHardware = { key: id, vendorId: usb!.vendorId, productId: usb!.productId, serial: '', product: m.name, interfaces: [] };
    const drv = new RazerHidDriver(
      { id: m.id, name: m.name, model: `razer_${m.id.replace(/-/g, '_')}`, category: m.category, features: m.features ?? [] },
      hw, CTX, opts
    );
    const accepted = new Set(drv.describe().map((d) => d.key));
    for (const d of expanded.descriptors) assert.ok(accepted.has(d.key), `${id}: driver does not expose setting "${d.key}"`);
  }
});
