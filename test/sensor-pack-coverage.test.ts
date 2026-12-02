// Sensor-setting pack coverage for the vendors whose drivers were audited:
// Logitech HID++ (lift-off + per-axis DPI), Razer 90-byte (lift-off, no debounce/angle-snap facts) and
// SinoWealth (debounce only; the LOD byte is documented but must never be written).
//
// This test is the ledger: a pack may only claim one of these features when there is a fact behind it,
// and the set of packs that do is exactly the set listed here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateFeatureRef } from '../src/shared/features';

interface Pack {
  id: string;
  category: string;
  usb: Array<{ vendorId: string; productId: string; role?: string }>;
  driver: { type: string; id?: string };
  features?: Array<{ id: string; params?: Record<string, unknown> }>;
}

const readPacks = (vendor: string): Pack[] => {
  const root = join(process.cwd(), 'devices', vendor);
  const out: Pack[] = [];
  for (const name of readdirSync(root)) {
    let raw: string;
    try { raw = readFileSync(join(root, name, 'device.json'), 'utf8'); } catch { continue; }
    out.push(JSON.parse(raw) as Pack);
  }
  return out;
};

const withFeature = (pack: Pack, id: string) => pack.features?.find((f) => f.id === id);

test('Logitech HID++: only the HERO 2 pack may claim lift-off, and the template expands with 1-3 levels', () => {
  const packs = readPacks('logitech').filter((p) => p.driver.type === 'builtin' && p.driver.id === 'builtin:logitech-hidpp');
  const lod = packs.filter((p) => withFeature(p, 'mouse.liftOff')).map((p) => p.id).sort();
  // Only the HERO 2 pack has evidence (LOD article + Solaar issue #3372). The generator does not emit lift-off yet,
  // so the claim is allowed there but not required; no other Logitech pack may claim it.
  assert.deepEqual(lod.filter((id) => id !== 'g-pro-x-superlight-2'), [], 'no Logitech pack other than the HERO 2 one claims lift-off');

  for (const pack of packs.filter((p) => withFeature(p, 'mouse.liftOff'))) {
    const feature = withFeature(pack, 'mouse.liftOff')!;
    assert.equal(pack.category, 'mouse', pack.id);
    assert.ok(withFeature(pack, 'mouse.dpi'), `${pack.id}: lift-off is written through the DPI feature`);
    assert.deepEqual(validateFeatureRef(feature, 'mouse'), []);
    const options = (feature.params?.options ?? []) as Array<{ value?: number } | number>;
    assert.deepEqual(options.map((o) => (typeof o === 'object' ? o.value : o)), [1, 2, 3], `${pack.id}: low / medium / high`);
    assert.ok([1, 2, 3].includes(Number(feature.params?.default)), `${pack.id}: default lift-off level`);
  }

  // Solaar exposes ANGLE_SNAPPING (0x2230) as a constant but documents no command bytes; debounce has no
  // HID++ feature in Solaar or libratbag. No Logitech pack may claim them.
  for (const pack of packs) {
    assert.equal(withFeature(pack, 'mouse.angleSnapping'), undefined, `${pack.id}: no angle-snapping fact`);
    assert.equal(withFeature(pack, 'mouse.debounce'), undefined, `${pack.id}: no debounce fact`);
  }
});

test('Razer: lift-off is claimed only by the two verified Viper V3 Pro ids; no debounce or angle-snap claim', () => {
  const packs = readPacks('razer').filter((p) => p.driver.type === 'builtin' && p.driver.id === 'builtin:razer-hid');
  const lod = packs.filter((p) => withFeature(p, 'mouse.liftOff')).map((p) => `${p.id}:${(p.usb[0]?.productId ?? '').toLowerCase()}`).sort();
  assert.deepEqual(lod, ['viper-v3-pro-wired:0x00c0', 'viper-v3-pro-wireless:0x00c1'], 'freenapse verified the tracking page on these two ids');

  for (const pack of packs.filter((p) => withFeature(p, 'mouse.liftOff'))) {
    assert.equal(pack.category, 'mouse', pack.id);
    assert.deepEqual(validateFeatureRef(withFeature(pack, 'mouse.liftOff')!, 'mouse'), []);
    assert.ok(withFeature(pack, 'mouse.dpi'), `${pack.id}: lift-off is a sensor setting`);
  }
  for (const pack of packs) {
    assert.equal(withFeature(pack, 'mouse.debounce'), undefined, `${pack.id}: OpenRazer has no debounce command`);
    assert.equal(withFeature(pack, 'mouse.angleSnapping'), undefined, `${pack.id}: OpenRazer has no angle-snapping command`);
  }
});

test('SinoWealth / Glorious: debounce is claimed, lift-off is not (byte 129 is never written)', () => {
  const packs = readPacks('glorious').filter((p) => p.driver.type === 'builtin' && p.driver.id === 'builtin:sinowealth-mouse');
  assert.ok(packs.length >= 2, 'Model O and Model D packs');
  for (const pack of packs) {
    assert.ok(withFeature(pack, 'mouse.debounce'), `${pack.id}: debounce read-back exists`);
    assert.equal(withFeature(pack, 'mouse.liftOff'), undefined, `${pack.id}: libratbag documents the LOD byte but says never to overwrite it, and 0x1b needs the report-0x06 family`);
    assert.equal(withFeature(pack, 'mouse.angleSnapping'), undefined, `${pack.id}: no documented angle-snapping write for the short-report family`);
  }
});
