// Corsair and HyperX headset packs: real loader validation, write framing through the protocol
// engine (a fake HID transport applies the same reportLength/reportId rules), and status decoders
// checked against hand-built replies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { loadPacks } from '../src/main/devices/packs/load';
import { decodeReport, encodeSetting, encodeWrites, frame, expandTemplate, toHex, validateDefinition } from '../src/main/devices/protocol/engine';
import { expandFeatures } from '../src/shared/features';
import type { ProtocolDefinition, ProtocolSetting } from '../src/main/devices/protocol/schema';
import type { SettingValue } from '../src/shared/types';

const ROOT = process.cwd();
const VENDOR_NAMES: Record<string, true> = { corsair: true, hyperx: true };
const EXPECTED = [
  'cloud-3',
  'cloud-alpha-2-wireless',
  'cloud-alpha-s',
  'cloud-alpha-wireless',
  'cloud-flight-wireless',
  'cloud-ii-wireless',
  'cloud-ii-wireless-kingston',
  'virtuoso-xt',
  'void-headset',
  'void-wireless-v2'
];

const loaded = loadPacks(join(ROOT, 'devices'), 'bundled');
const ours = loaded.packs.filter((p) => VENDOR_NAMES[p.manifest.vendor.toLowerCase()]);

const defOf = (id: string): ProtocolDefinition => {
  const p = ours.find((x) => x.id === id);
  assert.ok(p, `pack ${id} did not load; rejected: ${JSON.stringify(loaded.rejected)}`);
  assert.ok(p.protocol, `${id} has no protocol`);
  return p.protocol;
};

/** A fake HID transport: frames the payload exactly as node-hid/HIDAPI would receive it. */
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
  return [s.default];
}

test('every Corsair/HyperX pack loads through the real loader and validates', () => {
  const rejected = loaded.rejected.filter((r) => /[\\/](corsair|hyperx)[\\/]/i.test(r.dir));
  assert.deepEqual(rejected, [], 'no Corsair/HyperX pack may be rejected');
  assert.deepEqual(ours.map((p) => p.id).sort(), [...EXPECTED].sort());

  for (const p of ours) {
    assert.deepEqual(validateDefinition(p.protocol!), [], `${p.id}: validateDefinition`);
    assert.deepEqual(p.problems, [], `${p.id}: loader problems`);
    const d = p.protocol!;
    assert.ok(d.transport.usagePage >= 0xff00, `${p.id}: vendor usage page`);
    assert.ok(![0x01, 0x0c].includes(d.transport.usagePage), `${p.id}: forbidden page`);
    assert.ok(d.transport.reportLength > 0, `${p.id}: reportLength`);
    assert.ok(d.transport.reportId >= 0 && d.transport.reportId <= 255, `${p.id}: reportId`);
  }
});

test('every declared standard feature maps to a write, a parser, or an explicit stubbed marker', () => {
  const failures: string[] = [];
  for (const p of ours) {
    const d = p.protocol!;
    const { descriptors } = expandFeatures(p.manifest.features, { category: p.manifest.category });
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

test('every setting write frames exactly reportLength bytes through a fake HID transport', () => {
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
      const payload = expandTemplate(q.request, 0, {});
      const framed = fakeHid(d, payload, reportId, reportLength);
      assert.equal(framed.report.length, reportLength + 1, `${p.id}/${q.id}: query frame length`);
    }
  }
});

test('representative writes carry the confirmed bytes', () => {
  const first = (id: string, key: string, v: SettingValue) => {
    const def = defOf(id);
    const s = def.settings.find((x) => x.key === key);
    assert.ok(s, `setting ${key} missing in ${id}`);
    return encodeSetting(def, s, v);
  };

  // Corsair Virtuoso XT: 64-byte report 0x02, MODE 2 ... MODE 1.
  const side = first('virtuoso-xt', 'sidetone', 4).map((w) => toHex(w.report.slice(0, 7)));
  assert.deepEqual(side, ['02 09 01 03 00 02 00', '02 09 01 46 00 01 00', '02 09 01 47 00 1f 00', '02 09 01 03 00 01 00']);
  for (const w of first('virtuoso-xt', 'sidetone', 4)) assert.equal(w.report.length, 64);
  const sleep = first('virtuoso-xt', 'power.autoOff', 30).map((w) => toHex(w.report.slice(0, 9)));
  assert.deepEqual(sleep, ['02 09 01 03 00 02 00 00 00', '02 09 01 0d 00 01 00 00 00', '02 09 01 0e 00 40 77 1b 00', '02 09 01 03 00 01 00 00 00']);

  // Corsair Void: battery request is report 0xC9 + payload 0x64; the query pins a 5-byte payload.
  const voidDef = defOf('void-headset');
  const voidReq = encodeWrites(voidDef, [{ bytes: [0x64], reportId: 201, reportLength: 5 }])[0].report;
  assert.equal(toHex(voidReq), 'c9 64 00 00 00 00');
  const voidQuery = voidDef.queries.find((q) => q.id === 'getBattery')!;
  assert.equal(voidQuery.reportId, 201);
  assert.equal(voidQuery.reportLength, 5);

  // Corsair V2W: 64-byte frames on report 0x02; sidetone 0 enables ANC+sidetone and zeroes the level.
  const v2 = first('void-wireless-v2', 'sidetone', 0).map((w) => toHex(w.report.slice(0, 8)));
  assert.equal(v2.length, 8);
  assert.equal(v2[0], '02 08 02 13 00 00 00 00');
  assert.equal(v2[5], '02 09 01 d1 00 01 00 00');
  assert.equal(v2[6], '02 09 01 46 00 01 00 00');
  assert.equal(v2[7], '02 09 01 47 00 00 00 00');
  for (const w of first('void-wireless-v2', 'sidetone', 128)) assert.equal(w.report.length, 64);

  // HyperX Cloud 3: SET_FEATURE report 0x20, payload starts 0x86.
  const c3 = first('cloud-3', 'sidetone', 1);
  assert.deepEqual(c3.map((w) => w.method), ['feature']);
  assert.equal(c3[0].report.length, 62);
  assert.equal(toHex(c3[0].report.slice(0, 3)), '20 86 01');

  // HyperX Cloud Alpha Wireless: report 0x21, payload starts 0xbb.
  const alpha = first('cloud-alpha-wireless', 'sidetone', 64).map((w) => toHex(w.report.slice(0, 4)));
  assert.deepEqual(alpha, ['21 bb 10 01', '21 bb 11 40']);
  for (const w of first('cloud-alpha-wireless', 'sidetone', 64)) assert.equal(w.report.length, 31);

  // HyperX Cloud Alpha 2: battery query is report 0x50 + 0x02.
  const a2 = encodeWrites(defOf('cloud-alpha-2-wireless'), [{ bytes: [2] }])[0].report;
  assert.equal(a2.length, 64);
  assert.equal(toHex(a2.slice(0, 3)), '50 02 00');

  // HyperX Cloud Flight: report 0x21 + ff 05 00, 20 bytes.
  const flight = encodeWrites(defOf('cloud-flight-wireless'), [{ bytes: [255, 5, 0] }])[0].report;
  assert.equal(flight.length, 20);
  assert.equal(toHex(flight.slice(0, 4)), '21 ff 05 00');

  // HyperX Cloud II (HP): report 0x06 + ff bb 22 <minutes> 00, 52 bytes.
  const c2 = first('cloud-ii-wireless', 'power.autoOff', 15)[0].report;
  assert.equal(c2.length, 52);
  assert.equal(toHex(c2.slice(0, 6)), '06 ff bb 22 0f 00');

  // HyperX Cloud II (Kingston): report 0x06 + the 17-byte preamble, 62 bytes.
  const king = first('cloud-ii-wireless-kingston', 'sidetone', 1)[0].report;
  assert.equal(king.length, 62);
  assert.equal(toHex(king.slice(0, 17)), '06 00 02 00 9a 00 00 68 4a 8e 0a 00 00 00 bb 19 01');
});

test('status decoders read hand-built replies', () => {
  // Virtuoso XT: reply report ID 0x01, relay 0x01, GET echo 0x02, status 0, u16le tenths.
  const vz = defOf('virtuoso-xt');
  assert.equal(decodeReport(vz.parsers, [1, 1, 2, 0, 0x2c, 0x01])!.status.battery, 30);
  assert.equal(decodeReport(vz.parsers, [1, 1, 2, 0, 1])!.status.charging, true);
  assert.equal(decodeReport(vz.parsers, [1, 0, 2, 0, 1]), null, 'wrong relay must not decode');

  // Void: report 100, level bit 7 = mic up, status 1 normal / 5 charging.
  const vd = defOf('void-headset');
  const v = decodeReport(vd.parsers, [100, 0, 55 | 0x80, 0xb1, 1])!;
  assert.equal(v.status.battery, 55);
  assert.equal(v.status.charging, false);
  assert.equal(v.status.extra!.micMuted, 1);
  assert.equal(v.status.extra!.linkStatus, 1);
  assert.equal(decodeReport(vd.parsers, [100, 0, 40, 0xb1, 5])!.status.charging, true);

  // V2W: reply report 0x01 + 01 02 00, u16le tenths at offset 4.
  const v2 = defOf('void-wireless-v2');
  const b = decodeReport(v2.parsers, [1, 1, 2, 0, 0x88, 0x03])!;
  assert.equal(b.status.battery, 90);
  assert.equal(b.status.connected, true);
  assert.equal(decodeReport(v2.parsers, [1, 1, 2, 0, 1])!.status.extra!.micMuted, true);

  // Alpha 2: reply report ID 0x51 + 0x02, level at 2, charging at 3, voltage u16le at 6.
  const a2 = defOf('cloud-alpha-2-wireless');
  const ab = decodeReport(a2.parsers, [81, 2, 76, 0, 0, 0, 0x0f, 0x0a])!;
  assert.equal(ab.status.battery, 76);
  assert.equal(ab.status.charging, false);
  assert.equal(ab.status.extra!.voltageMv, 2575);
  assert.equal(decodeReport(a2.parsers, [81, 2, 76, 1, 0, 0, 0, 0])!.status.charging, true);

  // Alpha Wireless: echoed header bb <cmd>, value at 2.
  const aw = defOf('cloud-alpha-wireless');
  assert.equal(decodeReport(aw.parsers, [187, 11, 87])!.status.battery, 87);
  assert.equal(decodeReport(aw.parsers, [187, 3, 1])!.status.connected, false);
  assert.equal(decodeReport(aw.parsers, [187, 3, 1])!.status.connection, 'offline');
  assert.equal(decodeReport(aw.parsers, [187, 3, 2])!.status.connected, true);
  assert.equal(decodeReport(aw.parsers, [187, 12, 1])!.status.charging, true);

  // Cloud Flight: 21 ff 05 are stripped with the report ID; voltage mV big-endian at 2.
  const fl = defOf('cloud-flight-wireless');
  const f = decodeReport(fl.parsers, [255, 5, 0x0f, 0x00])!;
  assert.equal(f.status.extra!.voltageMv, 3840);
  assert.equal(f.status.battery, 60);
  assert.equal(f.status.extra!.chargingLikely, false);
  const fc = decodeReport(fl.parsers, [255, 5, 0x10, 0x00])!;
  assert.equal(fc.status.extra!.chargingLikely, true);
  assert.equal(decodeReport(fl.parsers, [255, 9, 0, 0]), null);

  // Cloud II (HP): ff bb <cmd>, level at 6, voltage big-endian at 4.
  const c2 = defOf('cloud-ii-wireless');
  const h = decodeReport(c2.parsers, [255, 187, 2, 0, 0x0f, 0xa0, 64])!;
  assert.equal(h.status.battery, 64);
  assert.equal(h.status.extra!.voltageMv, 4000);
  assert.equal(decodeReport(c2.parsers, [255, 187, 3, 1])!.status.charging, true);

  // Cloud II (Kingston): reply report ID 0x0b is kept, bb 02 at offsets 2-3, level at 7.
  const kg = defOf('cloud-ii-wireless-kingston');
  assert.equal(decodeReport(kg.parsers, [11, 0, 187, 2, 0, 0, 0, 73])!.status.battery, 73);
  assert.equal(decodeReport(kg.parsers, [11, 0, 187, 3, 1])!.status.charging, true);
  assert.equal(decodeReport(kg.parsers, [11, 0, 187, 4, 0, 0, 0, 0]), null);
});
