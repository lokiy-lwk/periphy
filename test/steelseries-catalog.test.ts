// SteelSeries catalog: one real loader pass over every pack, then cross-pack
// invariants (unique ids, protocol binding, feature coverage, safe usage pages).
// Run with: npx esbuild test/steelseries-catalog.test.ts --bundle ... && node --test ...
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPacks } from '../src/main/devices/packs/load';
import { expandFeatures } from '../src/shared/features';

const root = process.cwd();
const { packs, rejected } = loadPacks(join(root, 'devices'), 'bundled');
const ss = packs.filter((p) => p.manifest.vendor === 'SteelSeries');
const ssRejected = rejected.filter((r) => r.dir.includes('steelseries'));

test('every SteelSeries pack loads and owns unique USB ids', () => {
  assert.deepEqual(ssRejected, [], `rejected SteelSeries packs: ${JSON.stringify(ssRejected)}`);
  assert.ok(ss.length >= 30, `expected the full SteelSeries catalog, got ${ss.length}`);

  const packIds = new Set<string>();
  const usb = new Map<string, string>();
  for (const pack of ss) {
    assert.ok(!packIds.has(pack.id), `${pack.id}: duplicate pack id`);
    packIds.add(pack.id);

    for (const entry of pack.manifest.usb) {
      if (entry.role === 'bootloader') continue;
      const key = `${entry.vendorId}:${entry.productId}`;
      const owner = usb.get(key);
      assert.equal(owner, undefined, `${pack.id}: USB id ${key} is also claimed by ${owner}`);
      usb.set(key, pack.id);
    }
  }

  // Every protocol pid must be one of the pack's non-bootloader USB ids.
  for (const pack of ss) {
    const def = pack.protocol;
    if (!def) continue;
    const known = new Set(
      pack.manifest.usb
        .filter((u) => u.role !== 'bootloader')
        .map((u) => `${u.vendorId}:${u.productId}`)
    );
    const seen = new Set<number>();
    for (const pid of def.productIds) {
      assert.ok(known.has(`${def.vendorId}:${pid}`), `${pack.id}: protocol pid ${pid} is not a USB id of the pack`);
      assert.ok(!seen.has(pid), `${pack.id}: duplicate protocol pid ${pid}`);
      seen.add(pid);
    }
  }
});

test('every declared standard feature has a write/parser or is stored only', () => {
  for (const pack of ss) {
    const def = pack.protocol;
    assert.ok(def, `${pack.id}: no protocol definition`);
    const refs = pack.manifest.features ?? [];
    const { descriptors, problems } = expandFeatures(refs, { category: pack.manifest.category });
    assert.deepEqual(problems, [], `${pack.id}: feature expansion problems`);

    for (const d of descriptors) {
      if (d.kind === 'action') {
        const id = d.key.replace(/^action:/, '');
        assert.ok((def.actions ?? []).some((a) => a.id === id), `${pack.id}: action feature ${d.feature} has no protocol action "${id}"`);
        continue;
      }

      const setting = def.settings.find((s) => s.key === d.key);
      assert.ok(setting, `${pack.id}: feature ${d.feature} key "${d.key}" is missing from the protocol`);

      if (setting.write?.length) {
        assert.ok(!setting.stubbed, `${pack.id}: "${d.key}" has writes but is marked stubbed`);
        continue;
      }
      const storedOnly = setting.stubbed === true || setting.kind === 'readonly' || setting.scope === 'device';
      assert.ok(storedOnly, `${pack.id}: "${d.key}" has no write and is not explicitly stored-only`);

      if (d.feature === 'status.battery') {
        const feedsBattery = def.queries.some((q) =>
          q.expect.some((id) => def.parsers.find((p) => p.id === id)?.fields.some((f) => f.target === 'battery'))
        );
        assert.ok(feedsBattery, `${pack.id}: status.battery is declared but no query/parser reports a battery`);
      }
    }
  }
});

test('no SteelSeries pack opens generic desktop or consumer control', () => {
  for (const pack of ss) {
    const def = pack.protocol;
    assert.ok(def, `${pack.id}: no protocol definition`);
    const page = def.transport.usagePage;

    assert.ok(page !== undefined && page >= 0xff00, `${pack.id}: transport.usagePage must be vendor-defined`);
    assert.notEqual(page, 0x01, `${pack.id}: must never open generic desktop (0x01)`);
    assert.notEqual(page, 0x0c, `${pack.id}: must never open consumer control (0x0c)`);
    assert.ok(!(def.transport.denyUsagePages ?? []).includes(page), `${pack.id}: denyUsagePages contains the opened page`);

    for (const entry of pack.manifest.usb) {
      if (!entry.usagePage) continue;
      const usbPage = entry.usagePage;
      assert.notEqual(usbPage, 0x01, `${pack.id}: USB entry ${entry.productId} declares generic desktop (0x01)`);
      assert.notEqual(usbPage, 0x0c, `${pack.id}: USB entry ${entry.productId} declares consumer control (0x0c)`);
    }
  }
});

test('every SteelSeries protocol id is unique and binds at least one id', () => {
  const seen = new Map<string, string>();
  for (const pack of ss) {
    const def = pack.protocol;
    assert.ok(def, `${pack.id}: no protocol definition`);
    assert.ok(def.productIds.length > 0, `${pack.id}: protocol productIds is empty`);
    const owner = seen.get(def.id);
    assert.equal(owner, undefined, `${pack.id}: protocol id "${def.id}" is also used by ${owner}`);
    seen.set(def.id, pack.id);
  }
});

test('every protocol setting is either feature-backed or fully described', () => {
  for (const pack of ss) {
    const def = pack.protocol;
    assert.ok(def, `${pack.id}: no protocol definition`);
    const { descriptors } = expandFeatures(pack.manifest.features ?? [], { category: pack.manifest.category });
    const featureKeys = new Set(descriptors.map((d) => d.key).filter((k) => !k.startsWith('action:')));

    for (const setting of def.settings) {
      if (featureKeys.has(setting.key)) continue;
      // Settings without a feature template must be complete on their own; the
      // validator enforces this, the test keeps it from regressing.
      for (const field of ['label', 'group', 'kind'] as const) {
        assert.ok(setting[field] !== undefined, `${pack.id}: setting "${setting.key}" has no feature and no "${field}"`);
      }
    }
  }
});

test('every SteelSeries pack is experimental, cites sources and documents its evidence', () => {
  for (const pack of ss) {
    assert.equal(pack.manifest.support, 'experimental', `${pack.id}: support must stay experimental until a tester entry exists`);
    assert.ok(pack.manifest.sources.length > 0, `${pack.id}: no sources`);
    for (const source of pack.manifest.sources) {
      assert.ok(source.title?.trim(), `${pack.id}: source without a title`);
      assert.ok(source.url?.trim(), `${pack.id}: source "${source.title}" has no URL`);
    }

    const readme = readFileSync(join(pack.dir, 'README.md'), 'utf8');
    assert.match(readme, /evidence/i, `${pack.id}: README has no Evidence section`);
    assert.match(readme, /not verified|unverified/i, `${pack.id}: README has no "Not verified" section`);
    assert.ok(!/\bTODO\b/.test(readme), `${pack.id}: README still contains a TODO marker`);
  }
});
