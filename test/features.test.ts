// Feature templates: expansion, overrides, validation, pack merging, i18n coverage and the validator script.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  FEATURE_TEMPLATES, expandFeature, expandFeatures, featureTexts, getTemplate, standardKeys, validateFeatureRef
} from '../src/shared/features';
import type { DeviceCategory, SettingDescriptor } from '../src/shared/types';
import { sanitizeValue } from '../src/main/devices/values';
import { applyFeaturesToProtocol } from '../src/main/devices/features/merge';
import { descriptorsFromProtocol } from '../src/main/devices/drivers/json-hid-driver';
import { loadPacks } from '../src/main/devices/packs/load';
import { KRAKEN_FEATURES } from '../src/main/devices/drivers/razer-kraken-driver';
import { VECTOR_M1, SLATE_K1, PILLAR_MIC } from '../src/main/devices/drivers/simulated-driver';
import type { ProtocolDefinition } from '../src/main/devices/protocol/schema';
import { en } from '../src/renderer/src/i18n/en';
import { fr } from '../src/renderer/src/i18n/fr';

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const root = process.cwd();
const NOVA = join(root, 'devices', 'steelseries', 'arctis-nova-3x-wireless');
const CATS: DeviceCategory[] = ['headset', 'mouse', 'keyboard', 'microphone', 'controller'];
const KINDS = ['slider', 'toggle', 'select', 'eq', 'action', 'readonly', 'color', 'dpiStages', 'colorZones', 'keymap'];
const tmps: string[] = [];
after(() => { for (const t of tmps) rmSync(t, { recursive: true, force: true }); });

const allowed = (t: (typeof FEATURE_TEMPLATES)[number]): DeviceCategory[] => (t.categories === 'any' ? CATS : [...t.categories]);

test('template ids are unique, well formed and every key is listed in the template', () => {
  const ids = FEATURE_TEMPLATES.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const t of FEATURE_TEMPLATES) {
    assert.match(t.id, /^[a-z]+\.[A-Za-z][A-Za-z0-9]*$/);
    assert.ok(t.keys.length > 0, t.id);
    for (const c of allowed(t)) {
      const { descriptors, problems } = expandFeature({ id: t.id }, { category: c });
      assert.deepEqual(problems, [], `${t.id} for ${c}`);
      assert.ok(descriptors.length > 0);
      for (const d of descriptors) assert.ok(t.keys.includes(d.key), `${t.id}: ${d.key} is not in keys`);
    }
  }
  assert.ok(standardKeys().has('pollingRate'));
});

test('every template renders with an existing control and has sane defaults and limits', () => {
  for (const t of FEATURE_TEMPLATES) for (const c of allowed(t)) {
    const keys = new Set<string>();
    for (const d of expandFeature({ id: t.id }, { category: c }).descriptors) {
      assert.ok(KINDS.includes(d.kind), `${d.key}: unknown kind ${d.kind}`);
      assert.ok(!keys.has(d.key));
      keys.add(d.key);
      assert.equal(d.feature, t.id);
      assert.match(d.labelKey ?? '', /^feat\./);
      assert.ok(d.group);
      if (d.kind === 'slider') {
        assert.ok(d.min !== undefined && d.max !== undefined && d.min < d.max, `${d.key} range`);
        assert.ok(typeof d.default === 'number' && d.default >= d.min && d.default <= d.max, `${d.key} default in range`);
      }
      if (d.kind === 'select') {
        assert.ok(d.options?.length, `${d.key} options`);
        assert.ok(d.options!.some((o) => o.value === d.default), `${d.key} default is an option`);
      }
      if (d.kind === 'dpiStages') assert.ok(d.dpi && d.dpi.min < d.dpi.max);
      if (d.kind === 'colorZones') assert.ok(d.zones?.layout === 'keys' ? d.zones.board : d.zones?.zones.length, `${d.key} zones`);
      if (d.kind === 'keymap') assert.ok(d.keymap?.inputs.length && d.keymap.actions.length);
      if (d.kind === 'eq') assert.ok(d.eq && d.eq.bandCount === (d.default as { bands: unknown[] }).bands.length);
      if (!['action', 'readonly'].includes(d.kind)) {
        const r = sanitizeValue(d, d.default);
        assert.ok(!('error' in r), `${d.key}: default rejected`);
        assert.deepEqual('value' in r ? r.value : null, d.default, `${d.key}: default is already clean`);
      }
    }
  }
});

test('params change ranges, options, zones, DPI caps and polling rates', () => {
  const dpi = expandFeature({ id: 'mouse.dpi', params: { max: 30000, step: 100, maxStages: 6, colors: false } }, { category: 'mouse' }).descriptors[0];
  assert.equal(dpi.dpi?.max, 30000);
  assert.equal(dpi.dpi?.step, 100);
  assert.equal(dpi.dpi?.maxStages, 6);
  assert.equal(dpi.dpi?.colors, false);
  const lowCap = expandFeature({ id: 'mouse.dpi', params: { max: 1200 } }, { category: 'mouse' }).descriptors[0];
  assert.ok((lowCap.default as { stages: Array<{ dpi: number }> }).stages.every((s) => s.dpi <= 1200), 'default stages are clamped to the cap');
  const poll = expandFeature({ id: 'mouse.pollingRate', params: { rates: [125, 500, 1000] } }, { category: 'mouse' }).descriptors[0];
  assert.deepEqual(poll.options?.map((o) => o.value), [125, 500, 1000]);
  assert.equal(poll.default, 1000);
  const zones = expandFeature({ id: 'lighting.zones', params: { zones: [{ id: 'logo', label: 'Logo' }, { id: 'wheel', label: 'Wheel' }] } }, { category: 'mouse' }).descriptors[0];
  assert.deepEqual(zones.zones?.zones.map((z) => z.id), ['logo', 'wheel']);
  assert.deepEqual(Object.keys((zones.default as { zones: object }).zones), ['logo', 'wheel']);
  const rgb = expandFeature({ id: 'lighting.rgb', params: { colors: 2, speed: true, brightness: false } }, { category: 'keyboard' }).descriptors.map((d) => d.key);
  assert.deepEqual(rgb, ['lighting.effect', 'lighting.color1', 'lighting.color2', 'lighting.speed']);
  const mic = expandFeature({ id: 'mic.gain' }, { category: 'headset' }).descriptors[0];
  assert.equal(mic.group, 'Microphone');
  assert.equal(expandFeature({ id: 'mic.gain' }, { category: 'microphone' }).descriptors[0].group, 'Input');
});

test('overrides patch one descriptor; label and description overrides drop the i18n key; universal flags apply', () => {
  const d = expandFeature({ id: 'headset.sidetone', params: { overrides: { sidetone: { key: 'sideTone', label: 'My sidetone', max: 12 } }, experimental: true } }, { category: 'headset' }).descriptors[0];
  assert.equal(d.key, 'sideTone');
  assert.equal(d.label, 'My sidetone');
  assert.equal(d.labelKey, undefined);
  assert.ok(d.descriptionKey);
  assert.equal(d.max, 12);
  assert.equal(d.experimental, true);
  const s = expandFeature({ id: 'mic.noiseGate', params: { stubbed: true } }, { category: 'microphone' }).descriptors;
  assert.ok(s.length === 2 && s.every((x) => x.stubbed));
});

test('validation: unknown id, wrong category, bad params and overrides', () => {
  const bad = (ref: unknown, re: RegExp, cat?: DeviceCategory) => {
    const errs = validateFeatureRef(ref, cat);
    assert.ok(errs.length > 0 && errs.some((e) => re.test(e)), `${JSON.stringify(ref)} -> ${errs.join('|')}`);
  };
  bad({ id: 'mouse.nope' }, /unknown feature template/);
  bad({ id: 'mouse.dpi' }, /not available for headset/, 'headset');
  bad({ id: 'mouse.dpi', params: { max: 'big' } }, /must be a number/);
  bad({ id: 'mouse.dpi', params: { max: 50000000 } }, /at most/);
  bad({ id: 'mouse.dpi', params: { min: 5000, max: 1000 } }, /above/);
  bad({ id: 'mouse.dpi', params: { colour: true } }, /unknown param/);
  bad({ id: 'mouse.pollingRate', params: { rates: [] } }, /non-empty/);
  bad({ id: 'mouse.pollingRate', params: { rates: ['fast'] } }, /only numbers/);
  bad({ id: 'lighting.zones', params: { zones: [{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }] } }, /repeats zone id/);
  bad({ id: 'lighting.rgb', params: { defaultColor: 'red' } }, /colour/);
  bad({ id: 'lighting.rgb', params: { colors: 3 } }, /at most 2/);
  bad({ id: 'headset.sidetone', params: { overrides: { nope: { max: 1 } } } }, /not a key of this template/);
  bad({ id: 'headset.sidetone', params: { overrides: { sidetone: { colour: 1 } } } }, /unknown field/);
  bad({ id: 'headset.sidetone', params: { overrides: { sidetone: { key: 'bad key!' } } } }, /key must look like/);
  bad({ id: 'headset.sidetone', params: { overrides: { sidetone: { min: 5, max: 1 } } } }, /min above max/);
  bad({ id: 'headset.sidetone', extra: 1 }, /unknown field/);
  assert.deepEqual(validateFeatureRef({ id: 'mouse.dpi', params: { max: 26000 } }, 'mouse'), []);
  // invalid entries expand to nothing and never throw
  const r = expandFeatures([{ id: 'mouse.dpi', params: { max: 'x' } }, { id: 'mouse.dpi' }], { category: 'mouse' });
  assert.equal(r.descriptors.length, 0);
  assert.ok(r.problems.length >= 2);
  // duplicate keys across features are reported
  const dup = expandFeatures([{ id: 'mic.mute' }, { id: 'headset.sidetone', params: { overrides: { sidetone: { key: 'input.mute' } } } }], { category: 'headset' });
  assert.ok(dup.problems.some((p) => /already produced/.test(p.message)));
});

test('i18n: every feat.* key exists in en.ts and fr.ts and the English text matches the template', () => {
  const texts = featureTexts();
  assert.ok(Object.keys(texts).length > 80);
  for (const [k, v] of Object.entries(texts)) {
    assert.equal((en as Record<string, string>)[k], v, `en ${k}`);
    assert.ok(typeof (fr as Record<string, string>)[k] === 'string' && (fr as Record<string, string>)[k].length > 0, `fr ${k}`);
  }
  for (const k of Object.keys(en)) if (k.startsWith('feat.')) assert.ok(k in texts, `${k} is not produced by any template`);
});

test('docs/FEATURES.md lists every template id', () => {
  const doc = readFileSync(join(root, 'docs', 'FEATURES.md'), 'utf8');
  for (const t of FEATURE_TEMPLATES) assert.ok(doc.includes('`' + t.id + '`'), t.id);
});

/* ---------- merging into a protocol ---------- */
function proto(settings: Json[], actions?: Json[]): ProtocolDefinition {
  return {
    schema: 'tonedeck.protocol/1', id: 't', name: 'T', model: 't', category: 'mouse', vendorId: 0x1234, productIds: [1], source: 'test',
    transport: { reportLength: 32, reportId: 0 }, settings, queries: [], parsers: [], actions
  } as unknown as ProtocolDefinition;
}

test('merge: a template key without a mapping is stored only, and nothing is writable', () => {
  const r = applyFeaturesToProtocol(proto([]), [{ id: 'mouse.dpi' }, { id: 'mouse.surfaceCalibration' }, { id: 'headset.sidetone' }].slice(0, 2), 'mouse');
  const d = descriptorsFromProtocol(r.def);
  const dpi = d.find((x) => x.key === 'dpi')!;
  assert.equal(dpi.kind, 'dpiStages');
  assert.equal(dpi.stubbed, true);
  assert.ok(dpi.dpi && dpi.keymap === undefined);
  assert.equal(dpi.labelKey, 'feat.mouse.dpi');
  const act = d.find((x) => x.key === 'action:calibrateSurface')!;
  assert.equal(act.kind, 'action');
  assert.equal(act.stubbed, true);
  for (const s of r.def.settings) assert.ok(!s.write?.length);
});

test('merge: the protocol overrides only the fields it sets; the rest comes from the template', () => {
  const write = [{ bytes: [1, '{value}'], transform: { type: 'identity', clamp: [0, 10] } }];
  const r = applyFeaturesToProtocol(proto([{ key: 'sidetone', max: 8, write, inferred: true }]), [{ id: 'headset.sidetone', params: { max: 10, default: 3 } }], 'headset');
  const d = descriptorsFromProtocol(r.def).find((x) => x.key === 'sidetone')!;
  assert.equal(d.max, 8, 'protocol max wins');
  assert.equal(d.default, 3, 'template default kept');
  assert.equal(d.kind, 'slider');
  assert.equal(d.group, 'Microphone');
  assert.equal(d.label, 'Sidetone');
  assert.equal(d.labelKey, 'feat.headset.sidetone');
  assert.equal(d.stubbed, false);
  assert.equal(d.experimental, true);
  const lab = applyFeaturesToProtocol(proto([{ key: 'sidetone', label: 'Own label', write }]), [{ id: 'headset.sidetone' }], 'headset');
  const l = descriptorsFromProtocol(lab.def).find((x) => x.key === 'sidetone')!;
  assert.equal(l.label, 'Own label');
  assert.equal(l.labelKey, undefined);
  assert.ok(l.descriptionKey, 'description still translated');
});

test('merge: kind conflicts, incomplete settings and warnings', () => {
  assert.throws(() => applyFeaturesToProtocol(proto([{ key: 'sidetone', kind: 'toggle', label: 'x', group: 'g', default: false }]), [{ id: 'headset.sidetone' }], 'headset'), /toggle in protocol\.json/);
  assert.throws(() => applyFeaturesToProtocol(proto([{ key: 'mystery', write: [{ bytes: [1] }] }]), [{ id: 'headset.sidetone' }], 'headset'), /has no label/);
  const w = applyFeaturesToProtocol(proto([]), [{ id: 'headset.sidetone' }], 'headset');
  assert.ok(w.unmapped.some((p) => /no write mapping/.test(p)));
  assert.deepEqual(w.problems, []);
  const bad = applyFeaturesToProtocol(proto([]), [{ id: 'mouse.dpi' }], 'headset');
  assert.ok(bad.problems.length > 0 && bad.def.settings.length === 0, 'a template of another category adds nothing');
  assert.equal(applyFeaturesToProtocol(proto([]), undefined, 'mouse').def.settings.length, 0);
});

/* ---------- bundled packs and simulated devices ---------- */
test('Nova 3X pack: features expand and keep their keys, limits and write mappings', () => {
  const { packs, rejected } = loadPacks(join(root, 'devices'), 'bundled');
  assert.deepEqual(rejected, []);
  const nova = packs.find((p) => p.id === 'arctis-nova-3x-wireless')!;
  assert.ok(nova.manifest.features?.length);
  const d = descriptorsFromProtocol(nova.protocol!);
  const by = (k: string) => d.find((x) => x.key === k)!;
  for (const k of ['sidetone', 'micVolume', 'inactivityTimer', 'eq', 'volumeLimiter', 'extendedRange']) assert.ok(by(k), k);
  assert.equal(by('sidetone').max, 10);
  assert.equal(by('sidetone').default, 3);
  assert.equal(by('micVolume').max, 15);
  assert.equal(by('inactivityTimer').default, 30);
  assert.equal(by('eq').eq?.bandCount, 10);
  assert.equal(by('eq').label, '2.4 GHz');
  assert.equal(by('extendedRange').scope, 'global');
  assert.equal(by('sidetone').experimental, true);
  assert.equal(by('sidetone').stubbed, false);
  assert.equal(by('volumeLimiter').stubbed, true, 'no mapping yet');
  assert.ok(nova.protocol!.settings.find((s) => s.key === 'sidetone')!.write?.length);
});

test('Kraken pack declares the same features as its driver', () => {
  const dev = JSON.parse(readFileSync(join(root, 'devices', 'razer', 'kraken-v3-pro', 'device.json'), 'utf8'));
  assert.deepEqual(dev.features, JSON.parse(JSON.stringify(KRAKEN_FEATURES)));
  const { descriptors, problems } = expandFeatures(KRAKEN_FEATURES, { category: 'headset' });
  assert.deepEqual(problems, []);
  assert.deepEqual(descriptors.map((x) => x.key).sort(), ['autoOff', 'chromaBrightness', 'chromaColor1', 'chromaColor2', 'chromaEffect', 'hapticIntensity', 'haptics', 'sidetone', 'thxSpatial']);
  const rest = descriptors.filter((x) => x.key !== 'thxSpatial');
  assert.ok(rest.every((x) => x.experimental), 'serial settings stay experimental');
  assert.equal(descriptors.find((x) => x.key === 'thxSpatial')!.stubbed, true);
});

test('simulated devices come from templates and keep their keys and defaults', () => {
  const keys = (d: SettingDescriptor[]) => d.map((x) => x.key);
  assert.deepEqual(keys(VECTOR_M1.descriptors).sort(), ['buttons', 'dpi', 'angleSnapping', 'liftOff', 'lighting.brightness', 'lighting.color', 'lighting.effect', 'pollingRate', 'power.lowBattery', 'power.sleep'].sort());
  assert.ok(VECTOR_M1.descriptors.every((d) => d.feature));
  assert.equal(VECTOR_M1.descriptors.find((d) => d.key === 'lighting.effect')!.default, 'dpi');
  assert.equal(SLATE_K1.descriptors.find((d) => d.key === 'actuation')!.experimental, true);
  assert.equal(SLATE_K1.descriptors.find((d) => d.key === 'keys.remap')!.stubbed, true);
  assert.equal(PILLAR_MIC.descriptors.find((d) => d.key === 'filter.noiseGate')!.stubbed, true);
  assert.equal(PILLAR_MIC.descriptors.find((d) => d.key === 'monitor.mix')!.group, 'Input');
  assert.ok(getTemplate('mouse.dpi'));
});

/* ---------- validator script ---------- */
function fixture(mutate?: (dev: Json, proto: Json) => void): string {
  const base = mkdtempSync(join(tmpdir(), 'td-feat-'));
  tmps.push(base);
  const dir = join(base, 'steelseries', 'arctis-nova-3x-wireless');
  mkdirSync(dir, { recursive: true });
  for (const f of ['device.json', 'protocol.json', 'README.md']) cpSync(join(NOVA, f), join(dir, f));
  if (mutate) {
    const dev = JSON.parse(readFileSync(join(dir, 'device.json'), 'utf8'));
    const p = JSON.parse(readFileSync(join(dir, 'protocol.json'), 'utf8'));
    mutate(dev, p);
    writeFileSync(join(dir, 'device.json'), JSON.stringify(dev, null, 2));
    if (existsSync(join(dir, 'protocol.json'))) writeFileSync(join(dir, 'protocol.json'), JSON.stringify(p, null, 2));
  }
  return base;
}
function run(base: string) {
  const r = spawnSync(process.execPath, [join(root, 'scripts', 'validate-devices.mjs'), '--root', base], { encoding: 'utf8', cwd: root });
  return { code: r.status, out: r.stdout + r.stderr };
}

test('validator accepts the migrated Nova pack and warns about unmapped template keys', () => {
  const r = run(fixture());
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /"volumeLimiter" has no write mapping/);
});

const badFixtures: Array<[string, (dev: Json, p: Json) => void, RegExp]> = [
  ['unknown template id', (dev) => { dev.features.push({ id: 'mouse.nope' }); }, /unknown feature template "mouse\.nope"/],
  ['template of another category', (dev) => { dev.features.push({ id: 'mouse.dpi' }); }, /not available for headset/],
  ['invalid params', (dev) => { dev.features[0].params.max = 'ten'; }, /"max" must be a number/],
  ['unknown param', (dev) => { dev.features[0].params.colour = 1; }, /unknown param "colour"/],
  ['duplicate template', (dev) => { dev.features.push({ ...dev.features[0] }); }, /declared twice/],
  ['features is not a list', (dev) => { dev.features = { id: 'headset.eq' }; }, /must be array/],
  ['template key vs protocol kind', (_dev, p) => { p.settings.find((s: Json) => s.key === 'sidetone').kind = 'toggle'; }, /is a toggle in protocol\.json/],
  ['protocol key without a template or fields', (_dev, p) => { p.settings.push({ key: 'mystery', write: [{ bytes: [1] }] }); }, /has no label/],
  ['two features produce the same key', (dev) => { dev.features.push({ id: 'mic.mute', params: { overrides: { 'input.mute': { key: 'sidetone' } } } }); }, /also produced by/]
];
for (const [name, mutate, re] of badFixtures) {
  test(`validator rejects: ${name}`, () => {
    const r = run(fixture(mutate));
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, re);
  });
}
