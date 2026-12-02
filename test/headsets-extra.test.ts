// Additional headset packs: Audeze, FIFINE, MCHOSE, Lenovo, Logitech/ASTRO and Jabra.
// Loads every pack through the real loader, checks the protocol lint and feature mapping,
// frames representative writes through the protocol engine with a fake HID transport, and
// decodes hand-built status replies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { loadPacks } from '../src/main/devices/packs/load';
import {
  decodeReport, encodeSetting, expandTemplate, frame, toHex, validateDefinition
} from '../src/main/devices/protocol/engine';
import { expandFeatures } from '../src/shared/features';
import type { ProtocolDefinition, ProtocolSetting } from '../src/main/devices/protocol/schema';
import type { SettingValue } from '../src/shared/types';

const ROOT = process.cwd();
const EXPECTED = [
  'maxwell',
  'maxwell-2',
  'ht6',
  'x9',
  'v9-pro',
  'wireless-voip',
  'g930',
  'astro-a50-gen5',
  'a50-gen4',
  'link-390',
  'link-380',
  'evolve2-65-flex',
  'evolve3-75'
];

const loaded = loadPacks(join(ROOT, 'devices'), 'bundled');
const ours = EXPECTED.map((id) => {
  const pack = loaded.packs.find((p) => p.id === id);
  assert.ok(pack, `pack ${id} did not load; rejected: ${JSON.stringify(loaded.rejected.filter((r) => r.reason !== undefined))}`);
  return pack;
});

function defOf(id: string): ProtocolDefinition {
  const pack = ours.find((p) => p.id === id);
  assert.ok(pack, `pack ${id} missing`);
  assert.ok(pack.protocol, `${id} has no protocol`);
  return pack.protocol;
}

/** Frame a payload exactly as node-hid/HIDAPI would receive it. */
function fakeHid(def: ProtocolDefinition, payload: number[], reportId = def.transport.reportId, reportLength = def.transport.reportLength): { report: number[]; method: string } {
  const report = frame(def, payload, reportId, reportLength);
  assert.equal(report.length, reportLength + 1, 'wire report length must be reportLength + 1');
  assert.equal(report[0], reportId, 'wire byte 0 must be the declared report ID');
  for (const b of report) assert.ok(Number.isInteger(b) && b >= 0 && b <= 255, `invalid byte ${b}`);
  return { report, method: def.transport.method };
}

function valuesFor(s: ProtocolSetting): SettingValue[] {
  if (s.kind === 'slider') {
    const out: SettingValue[] = [];
    if (typeof s.min === 'number') out.push(s.min);
    if (typeof s.max === 'number') out.push(s.max);
    out.push(s.default);
    return [...new Set(out)];
  }
  if (s.kind === 'toggle') return [true, false];
  if (s.kind === 'select') return (s.options ?? []).map((o) => o.value);
  if (s.kind === 'color') return ['#0a84ff'];
  return [s.default];
}

/** A fixed-length payload with selected bytes replaced. */
function payload(length: number, entries: Record<number, number>): number[] {
  const out = new Array<number>(length).fill(0);
  for (const [i, v] of Object.entries(entries)) out[Number(i)] = v;
  return out;
}

test('every new headset pack loads and validates', () => {
  const rejected = loaded.rejected.filter((r) => EXPECTED.some((id) => r.dir.includes(id)));
  assert.deepEqual(rejected, [], 'no new pack may be rejected');
  assert.equal(ours.length, EXPECTED.length);

  for (const p of ours) {
    assert.deepEqual(p.problems, [], `${p.id}: loader problems`);
    assert.ok(p.protocol, `${p.id}: protocol missing`);
    assert.deepEqual(validateDefinition(p.protocol!), [], `${p.id}: validateDefinition`);
    const d = p.protocol!;
    assert.equal(p.manifest.category, 'headset');
    assert.equal(p.manifest.support, 'experimental');
    assert.ok(d.transport.usagePage >= 0xff00, `${p.id}: vendor usage page`);
    assert.ok(![0x01, 0x0c].includes(d.transport.usagePage), `${p.id}: forbidden page`);
    assert.ok(d.transport.reportLength > 0, `${p.id}: reportLength`);
    assert.ok(d.transport.reportId >= 0 && d.transport.reportId <= 255, `${p.id}: reportId`);
  }
});

test('every declared standard feature maps to a write, a parser, or an explicit stored-only setting', () => {
  const failures: string[] = [];
  for (const p of ours) {
    const d = p.protocol!;
    const { descriptors, problems } = expandFeatures(p.manifest.features, { category: p.manifest.category });
    assert.deepEqual(problems, [], `${p.id}: feature problems`);
    const parserTargets = new Set<string>();
    for (const parser of d.parsers) for (const f of parser.fields) parserTargets.add(f.target);

    for (const desc of descriptors) {
      if (desc.kind === 'action') {
        const id = desc.key.replace(/^action:/, '');
        if (!(d.actions ?? []).some((a) => a.id === id)) failures.push(`${p.id}: action ${id} is missing`);
        continue;
      }
      const s = d.settings.find((x) => x.key === desc.key);
      if (!s) {
        failures.push(`${p.id}: feature ${desc.feature} setting "${desc.key}" is missing`);
        continue;
      }
      if (!d.settings.some((x) => x.feature === desc.feature)) {
        failures.push(`${p.id}: feature ${desc.feature} produced no setting`);
      }
      if (s.stubbed) {
        if (s.write?.length) failures.push(`${p.id}: ${s.key} is stubbed but has a write`);
        continue;
      }
      const parsed = parserTargets.has(`setting:${s.key}`) || (s.key === 'status.battery' && parserTargets.has('battery'));
      if (!s.write?.length && !parsed) {
        failures.push(`${p.id}: ${s.key} (feature ${desc.feature}) has no write, no parser and is not stubbed`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('every setting write and query frames exactly its declared report length', () => {
  for (const p of ours) {
    const d = p.protocol!;
    for (const s of d.settings) {
      if (!s.write?.length) continue;
      for (const v of valuesFor(s)) {
        const writes = encodeSetting(d, s, v);
        assert.ok(writes.length > 0, `${p.id}/${s.key}: no write for value ${String(v)}`);
        for (const w of writes) {
          const framed = fakeHid(d, w.report.slice(1), w.reportId, w.reportLength);
          assert.deepEqual(framed.report, w.report, `${p.id}/${s.key}: frame() must match the sent report`);
          assert.ok(w.method === 'output' || w.method === 'feature', `${p.id}/${s.key}: bad method`);
        }
      }
    }
    for (const q of d.queries) {
      if (q.input) continue;
      const reportId = q.reportId ?? d.transport.reportId;
      const reportLength = q.reportLength ?? d.transport.reportLength;
      const framed = fakeHid(d, expandTemplate(q.request, 0, {}), reportId, reportLength);
      assert.equal(framed.report.length, reportLength + 1, `${p.id}/${q.id}: query frame length`);
    }
  }
});

test('representative writes carry the documented bytes', () => {
  const first = (id: string, key: string, value: SettingValue) => {
    const def = defOf(id);
    const s = def.settings.find((x) => x.key === key);
    assert.ok(s, `${id}: setting ${key} missing`);
    const [w] = encodeSetting(def, s, value);
    assert.ok(w, `${id}/${key}: no write for ${String(value)}`);
    return w;
  };

  // Audeze Maxwell: 0x06 output report, [len][route 0x80][05 5a 05 00][00 09 2c 00 value].
  const maxwellSide = first('maxwell', 'sidetone', 128);
  assert.equal(maxwellSide.reportId, 6);
  assert.equal(maxwellSide.report.length, 62);
  assert.equal(toHex(maxwellSide.report.slice(0, 12)), '06 09 80 05 5a 05 00 00 09 2c 00 1f');

  // FIFINE: auto-off 0 is the 0xff "never" byte.
  const fifineOff = first('ht6', 'power.autoOff', 0);
  assert.equal(fifineOff.reportId, 0x55);
  assert.equal(toHex(fifineOff.report.slice(0, 4)), '55 23 01 ff');

  // Lenovo: feature report 0x24, sidetone 128 -> device level 5.
  const lenovoSide = first('wireless-voip', 'sidetone', 128);
  assert.equal(lenovoSide.method, 'feature');
  assert.equal(lenovoSide.reportId, 0x24);
  assert.equal(toHex(lenovoSide.report.slice(0, 4)), '24 0e 01 05');
  assert.equal(lenovoSide.report.length, 61);

  // ASTRO A50 Gen 5: GET battery frame.
  const a50q = defOf('astro-a50-gen5').queries.find((q) => q.id === 'battery')!;
  assert.equal(toHex(frame(defOf('astro-a50-gen5'), a50q.request).slice(0, 6)), '02 0c 03 00 06 0c');
  assert.equal(a50q.request.length, 5);

  // Jabra Link 390: GET battery 12/02 with host sequence 0.
  const jabraQ = defOf('link-390').queries.find((q) => q.id === 'battery')!;
  const jabraReport = frame(defOf('link-390'), jabraQ.request);
  assert.equal(toHex(jabraReport.slice(0, 7)), '05 04 00 00 46 12 02');

  // G930 uses report ID 0xff and feature reports.
  const g930 = first('g930', 'sidetone', 64);
  assert.equal(g930.method, 'feature');
  assert.equal(g930.reportId, 0xff);
  assert.equal(g930.report.length, 64);
});

test('status replies decode into battery, charging and link state', () => {
  // Audeze Maxwell battery result frame: 05 5d 05 00 d6 0c 00 00 <percent>.
  const maxwell = payload(61, { 0: 9, 1: 128, 2: 5, 3: 0x5d, 4: 5, 5: 0, 6: 0xd6, 7: 0x0c, 10: 87 });
  assert.equal(decodeReport(defOf('maxwell').parsers, maxwell)?.status.battery, 87);

  // Audeze Maxwell ChatMix parameter reply, raw 2 -> inverted slider 18 of 20.
  const chatmix = payload(61, { 0: 9, 1: 128, 2: 5, 3: 0x5b, 4: 6, 5: 0, 6: 0x83, 7: 0x2c, 8: 0, 9: 11, 10: 0, 11: 2 });
  assert.equal(decodeReport(defOf('maxwell').parsers, chatmix)?.settings.chatMix, 18);

  // FIFINE state reply: 55 65 <percent> <status>.
  const fifine = payload(63, { 0: 0x65, 1: 64, 2: 3 });
  const fifineStatus = decodeReport(defOf('ht6').parsers, fifine);
  assert.equal(fifineStatus?.status.battery, 64);
  assert.equal(fifineStatus?.status.charging, true);

  // MCHOSE reply: 55 65 <percent> 02.
  const mchose = decodeReport(defOf('x9').parsers, payload(63, { 0: 0x65, 1: 50, 2: 2 }));
  assert.equal(mchose?.status.battery, 50);

  // Lenovo status reply: command 0x01, error 0, battery at byte 6.
  const lenovo = decodeReport(defOf('wireless-voip').parsers, payload(60, { 0: 1, 1: 0, 6: 55 }));
  assert.equal(lenovo?.status.battery, 55);
  assert.equal(lenovo?.status.connected, true);
  assert.equal(lenovo?.status.connection, 'wireless');

  // ASTRO A50 Gen 5 battery reply: 02 0c 06 00 06 0c <percent> 00 <dock>.
  const a50 = decodeReport(defOf('astro-a50-gen5').parsers, payload(63, { 0: 0x0c, 3: 6, 5: 80, 7: 1 }));
  assert.equal(a50?.status.battery, 80);
  assert.equal(a50?.status.charging, true);

  // ASTRO A50 Gen 4 battery reply: 02 02 <len> <bit7 charging | percent>.
  const gen4 = decodeReport(defOf('a50-gen4').parsers, payload(63, { 0: 2, 2: 0x80 | 66 }));
  assert.equal(gen4?.status.battery, 66);
  assert.equal(gen4?.status.charging, true);

  // Jabra GNP battery response: dst src seq len cmd sub flags level.
  const jabra = decodeReport(defOf('link-390').parsers, payload(63, { 0: 0, 1: 4, 2: 0, 3: 0xc6, 4: 0x12, 5: 0x02, 6: 1, 7: 77 }));
  assert.equal(jabra?.status.battery, 77);
  assert.equal(jabra?.status.charging, true);

  // G930 battery feature reply: raw 70 maps from 44..91 onto 0..100.
  const g930 = decodeReport(defOf('g930').parsers, payload(63, { 0: 9, 12: 70 }));
  assert.equal(g930?.status.battery, 55);
});

test('every new pack avoids the forbidden usage pages and duplicate USB ids', () => {
  const seen = new Map<string, string>();
  for (const p of ours) {
    for (const u of p.manifest.usb) {
      const key = `${String(u.vendorId).toLowerCase()}:${String(u.productId).toLowerCase()}`;
      const prev = seen.get(key);
      assert.equal(prev, undefined, `${p.id}: USB id ${key} already used by ${prev}`);
      seen.set(key, p.id);
    }
  }
});
