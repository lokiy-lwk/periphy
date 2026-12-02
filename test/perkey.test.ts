// Per-key lighting: layout ids and the lighting.perKey template.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FULL_KEYS, KEY_GROUPS, TKL_KEYS } from '../src/renderer/src/components/art/keyboard-layout';
import { expandFeatures } from '../src/shared/features';
import { SLATE_K1 } from '../src/main/devices/drivers/simulated-driver';

test('key ids are unique and the groups refer to real keys', () => {
  for (const keys of [TKL_KEYS, FULL_KEYS]) assert.equal(new Set(keys.map((k) => k.id)).size, keys.length);
  assert.equal(TKL_KEYS.length, 87);
  assert.equal(FULL_KEYS.length, 104);
  const ids = new Set(FULL_KEYS.map((k) => k.id));
  for (const g of Object.values(KEY_GROUPS)) for (const id of g) assert.ok(ids.has(id), id);
});

test('lighting.perKey: keyboard-only colorZones with the keys layout', () => {
  const { descriptors, problems } = expandFeatures([{ id: 'lighting.perKey', params: { board: 'full', defaultColor: '#112233' } }], { category: 'keyboard' });
  assert.deepEqual(problems, []);
  const d = descriptors[0];
  assert.equal(d.key, 'lighting.keys');
  assert.equal(d.kind, 'colorZones');
  assert.deepEqual(d.zones, { zones: [], layout: 'keys', board: 'full', fill: '#112233' });
  assert.ok(expandFeatures([{ id: 'lighting.perKey' }], { category: 'mouse' }).problems.length > 0);
});

test('the simulated keyboard offers per-key lighting', () => {
  const d = SLATE_K1.descriptors.find((x) => x.key === 'lighting.keys');
  assert.ok(d);
  assert.ok(SLATE_K1.descriptors.find((x) => x.key === 'lighting.effect')?.options?.some((o) => o.value === 'perKey'));
});
