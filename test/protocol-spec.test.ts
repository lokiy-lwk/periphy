// Protocol bytes checked against gg-analysis/nova3x-protocol.json (independent of the bundled spec copy).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadProtocolJson } from '../src/main/devices/protocol/import';
import { decodeReport, encodeSetting, encodeWrites, toHex, validateDefinition, applyTransform, invertTransform, frame, ProtocolError, expandTemplate } from '../src/main/devices/protocol/engine';
import type { EqState } from '../src/shared/types';

const ANALYSIS = 'C:\\Users\\tritri\\gg-analysis\\nova3x-protocol.json';
const root = process.cwd();
const have = existsSync(ANALYSIS);
const spec = JSON.parse(readFileSync(have ? ANALYSIS : join(root, 'protocols', 'arctis-nova-3x-wireless.spec.json'), 'utf8'));
const def = loadProtocolJson(spec, 'analysis');
const S = (k: string) => def.settings.find((x) => x.key === k)!;
const first = (k: string, v: number | boolean | string | EqState) => encodeSetting(def, S(k), v)[0].report;

test('bundled spec equals analysis spec bytes', () => {
  const bundled = loadProtocolJson(JSON.parse(readFileSync(join(root, 'protocols', 'arctis-nova-3x-wireless.spec.json'), 'utf8')), 'b');
  assert.deepEqual(bundled.settings.map((s) => s.write), def.settings.map((s) => s.write));
  assert.deepEqual(bundled.commit, def.commit);
});

test('transport: report ID 0, 64-byte writes', () => {
  assert.equal(def.transport.reportId, 0);
  for (const [k, v] of [['sidetone', 3], ['micVolume', 5], ['inactivityTimer', 30]] as const) {
    const r = first(k, v);
    assert.equal(r.length, 64, k);
    assert.equal(r[0], 0, k);
  }
  assert.equal(first('eq', S('eq').default as EqState).length, 64);
});

test('sidetone 00 39 LL, range 0-10', () => {
  assert.equal(toHex(first('sidetone', 4).slice(0, 4)), '00 39 04 00');
  assert.equal(first('sidetone', 0)[2], 0);
  assert.equal(first('sidetone', 10)[2], 10);
});

test('sidetone clamps to 0..10', () => {
  assert.equal(first('sidetone', 99)[2], 10, 'sidetone 99 must clamp to 10');
  assert.equal(first('sidetone', -5)[2], 0, 'sidetone -5 must clamp to 0');
});

test('mic volume 00 37 LL, range 0-15', () => {
  assert.equal(toHex(first('micVolume', 9).slice(0, 3)), '00 37 09');
  assert.equal(first('micVolume', 15)[2], 15);
});

test('mic volume clamps to 0..15', () => {
  assert.equal(first('micVolume', 200)[2], 15, 'micVolume 200 must clamp to 15');
  assert.equal(first('micVolume', -1)[2], 0, 'micVolume -1 must clamp to 0');
});

test('auto-off 00 a3 MM for every documented value', () => {
  for (const m of [0, 1, 5, 10, 15, 30, 45, 60, 75, 90]) {
    assert.equal(toHex(first('inactivityTimer', m).slice(0, 3)), `00 a3 ${m.toString(16).padStart(2, '0')}`);
  }
  const opts = S('inactivityTimer').options!.map((o) => Number(o.value));
  assert.deepEqual(opts, [0, 1, 5, 10, 15, 30, 45, 60, 75, 90]);
  assert.equal(S('inactivityTimer').default, 30);
});

test('save is 00 09', () => {
  const w = encodeWrites(def, def.commit!);
  assert.equal(w.length, 1);
  assert.equal(toHex(w[0].report.slice(0, 3)), '00 09 00');
  assert.equal(w[0].report.length, 64);
});

function eqWith(bands: Array<Partial<EqState['bands'][number]>>): EqState {
  const e = structuredClone(S('eq').default) as EqState;
  bands.forEach((b, i) => { e.bands[i] = { ...e.bands[i], ...b }; });
  return e;
}

test('EQ: opcode 0x33 then 10 x 6 bytes; default flat', () => {
  const r = first('eq', S('eq').default as EqState);
  assert.equal(toHex(r.slice(0, 2)), '00 33');
  const freqs = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  freqs.forEach((f, i) => {
    const o = 2 + i * 6;
    assert.equal(r[o] | (r[o + 1] << 8), f, `band ${i} freq`);
    assert.equal(r[o + 2], 1);
    assert.equal(r[o + 3], 0);
    assert.equal(r[o + 4] | (r[o + 5] << 8), 1414);
  });
  assert.ok(r.slice(62).every((b) => b === 0));
});

test('EQ: filter type codes 1-6', () => {
  const types = ['peaking', 'lowPass', 'highPass', 'lowShelf', 'highShelf', 'notch'] as const;
  const r = first('eq', eqWith(types.map((type) => ({ type }))));
  types.forEach((_, i) => assert.equal(r[2 + i * 6 + 2], i + 1));
});

test('EQ: gain i8 tenths of dB incl. negatives and limits', () => {
  const gains = [12, -12, 0.1, -0.1, 3.5, -7.3];
  const r = first('eq', eqWith(gains.map((gain) => ({ gain }))));
  const got = gains.map((_, i) => { const b = r[2 + i * 6 + 3]; return b > 127 ? b - 256 : b; });
  assert.deepEqual(got, [120, -120, 1, -1, 35, -73]);
});

test('EQ: gain clamps to +-12 dB', () => {
  const r = first('eq', eqWith([{ gain: 30 }, { gain: -30 }]));
  assert.equal(r[2 + 3], 120, 'gain 30 must clamp to 12 dB');
  assert.equal(r[2 + 6 + 3], 256 - 120, 'gain -30 must clamp to -12 dB');
});

test('EQ: frequency u16le, disabled band = 20001, gain zeroed', () => {
  const r = first('eq', eqWith([{ frequency: 20000 }, { frequency: 20 }, { enabled: false, frequency: 500, gain: 9, type: 'lowShelf' }]));
  assert.equal(toHex(r.slice(2, 4)), '20 4e');
  assert.equal(toHex(r.slice(8, 10)), '14 00');
  assert.equal(toHex(r.slice(14, 16)), '21 4e');
  assert.equal(r[14 + 3], 0);
});

test('EQ: Q u16le x1000 and clamping to 0.2..10', () => {
  const q = (v: number) => { const r = first('eq', eqWith([{ q: v }])); return r[6] | (r[7] << 8); };
  assert.equal(q(1.414), 1414);
  assert.equal(q(0.707), 707);
  assert.equal(q(10), 10000);
  assert.equal(q(0.2), 200);
  assert.equal(q(50), 10000, 'Q 50 must clamp to 10');
  assert.equal(q(0.01), 200, 'Q 0.01 must clamp to 0.2');
});

test('EQ: fractional frequency rounds (31.25 -> 31)', () => {
  const r = first('eq', eqWith([{ frequency: 31.25 }, { frequency: 62.5 }]));
  assert.equal(r[2], 31);
  assert.ok([62, 63].includes(r[8]));
});

test('status 00 b0 query and parse', () => {
  assert.equal(toHex(frame(def, def.queries[0].request.map(Number)).slice(0, 3)), '00 b0 00');
  const buf = new Array(64).fill(0);
  buf[0] = 0xb0; buf[1] = 1; buf[3] = 100; buf[4] = 1;
  const d = decodeReport(def.parsers, buf)!;
  assert.equal(d.status.battery, 100);
  assert.equal(d.status.charging, true);
  assert.equal(d.status.connected, true);
  buf[3] = 0; buf[4] = 0;
  assert.equal(decodeReport(def.parsers, buf)!.status.battery, 0);
  buf[1] = 2;
  assert.equal(decodeReport(def.parsers, buf)!.status.connected, false);
});

test('status: battery > 100 clamps; short buffer and wrong echo handled', () => {
  const buf = new Array(64).fill(0);
  buf[0] = 0xb0; buf[1] = 1; buf[3] = 250;
  assert.equal(decodeReport(def.parsers, buf)!.status.battery, 100);
  assert.equal(decodeReport(def.parsers, [0xb0, 1])!.status.battery, undefined);
  assert.equal(decodeReport(def.parsers, [0x55, 1, 0, 50, 0]), null);
  assert.equal(decodeReport(def.parsers, []), null);
});

test('engine helpers: transforms and errors', () => {
  assert.equal(applyTransform(5, { type: 'linear', inMin: 0, inMax: 10, outMin: 0, outMax: 100 }), 50);
  assert.equal(applyTransform(99, { type: 'linear', inMin: 0, inMax: 10, outMin: 0, outMax: 100 }), 100);
  assert.equal(applyTransform(true, { type: 'bool' }), 1);
  assert.equal(applyTransform(4, { type: 'invert', max: 10 }), 6);
  assert.equal(invertTransform(6, { type: 'invert', max: 10 }), 4);
  assert.throws(() => applyTransform('x', { type: 'map', map: { a: 1 } }), ProtocolError);
  assert.throws(() => frame(def, new Array(70).fill(1)), ProtocolError);
  assert.throws(() => expandTemplate([300], 0, {}), ProtocolError);
  assert.throws(() => expandTemplate(['{bogus}'], 0, {}), ProtocolError);
  assert.deepEqual(validateDefinition(def), []);
});
