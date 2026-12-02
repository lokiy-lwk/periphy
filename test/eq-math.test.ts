// RBJ cookbook cross-check of src/renderer/src/lib/eq-math.ts (eq-spec.md section 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bandResponseDb, responseDb, logFreqs, gainUsed, FS } from '../src/renderer/src/lib/eq-math';
import type { EqBand } from '../src/shared/types';

/** Independent digital biquad magnitude (RBJ Audio EQ Cookbook). */
function rbj(type: EqBand['type'], f0: number, gainDb: number, Q: number, f: number): number {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * f0) / FS, cw = Math.cos(w0), sw = Math.sin(w0), al = sw / (2 * Q);
  let b: number[], a: number[];
  const sq = 2 * Math.sqrt(A) * al;
  switch (type) {
    case 'peaking': b = [1 + al * A, -2 * cw, 1 - al * A]; a = [1 + al / A, -2 * cw, 1 - al / A]; break;
    case 'lowPass': b = [(1 - cw) / 2, 1 - cw, (1 - cw) / 2]; a = [1 + al, -2 * cw, 1 - al]; break;
    case 'highPass': b = [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2]; a = [1 + al, -2 * cw, 1 - al]; break;
    case 'notch': b = [1, -2 * cw, 1]; a = [1 + al, -2 * cw, 1 - al]; break;
    case 'lowShelf': b = [A * ((A + 1) - (A - 1) * cw + sq), 2 * A * ((A - 1) - (A + 1) * cw), A * ((A + 1) - (A - 1) * cw - sq)]; a = [(A + 1) + (A - 1) * cw + sq, -2 * ((A - 1) + (A + 1) * cw), (A + 1) + (A - 1) * cw - sq]; break;
    case 'highShelf': b = [A * ((A + 1) + (A - 1) * cw + sq), -2 * A * ((A - 1) + (A + 1) * cw), A * ((A + 1) + (A - 1) * cw - sq)]; a = [(A + 1) - (A - 1) * cw + sq, 2 * ((A - 1) - (A + 1) * cw), (A + 1) - (A - 1) * cw - sq]; break;
    default: throw new Error(type);
  }
  const w = (2 * Math.PI * f) / FS;
  const re = (c: number[]) => c[0] + c[1] * Math.cos(w) + c[2] * Math.cos(2 * w);
  const im = (c: number[]) => -(c[1] * Math.sin(w) + c[2] * Math.sin(2 * w));
  const m2 = (c: number[]) => re(c) ** 2 + im(c) ** 2;
  return 10 * Math.log10(m2(b) / m2(a));
}

const mk = (type: EqBand['type'], frequency: number, gain: number, q: number): EqBand => ({ enabled: true, type, frequency, gain, q });
const types: EqBand['type'][] = ['peaking', 'lowPass', 'highPass', 'notch', 'lowShelf', 'highShelf'];

test('matches RBJ cookbook for all 6 filter types (bilinear prewarp at f0)', () => {
  for (const t of types) {
    for (const [f0, g, q] of [[1000, 6, 1.414], [250, -9, 0.707], [4000, 12, 3], [100, 4, 0.5]] as const) {
      for (const f of [30, 100, 250, 1000, 3000, 8000, 15000]) {
        const got = bandResponseDb(mk(t, f0, g, q), f);
        const want = rbj(t, f0, g, q, f);
        if (want < -60) continue; // notch null is floored at -100 dB by the spec
        assert.ok(Math.abs(got - want) < 0.05, `${t} f0=${f0} g=${g} q=${q} f=${f}: got ${got} want ${want}`);
      }
    }
  }
});

test('peaking: +gain at centre, ~0 far away, symmetric in sign', () => {
  assert.ok(Math.abs(bandResponseDb(mk('peaking', 1000, 6, 1.414), 1000) - 6) < 1e-6);
  assert.ok(Math.abs(bandResponseDb(mk('peaking', 1000, -6, 1.414), 1000) + 6) < 1e-6);
  assert.ok(Math.abs(bandResponseDb(mk('peaking', 1000, 6, 1.414), 20)) < 0.1);
});

test('shelves reach full gain in their pass region, half gain at f0', () => {
  const ls = mk('lowShelf', 1000, 8, 0.707), hs = mk('highShelf', 1000, 8, 0.707);
  assert.ok(Math.abs(bandResponseDb(ls, 20) - 8) < 0.1);
  assert.ok(Math.abs(bandResponseDb(ls, 1000) - 4) < 0.1);
  assert.ok(Math.abs(bandResponseDb(hs, 20000) - 8) < 0.3);
  assert.ok(Math.abs(bandResponseDb(hs, 1000) - 4) < 0.1);
});

test('LP/HP/notch ignore gain; LP/HP -3 dB at f0 when Q=0.7071', () => {
  for (const t of ['lowPass', 'highPass', 'notch'] as const) {
    assert.ok(Math.abs(bandResponseDb(mk(t, 2000, 12, 1), 700) - bandResponseDb(mk(t, 2000, -12, 1), 700)) < 1e-9, t);
  }
  assert.ok(Math.abs(bandResponseDb(mk('lowPass', 1000, 0, 0.70711), 1000) + 3.01) < 0.02);
  assert.ok(Math.abs(bandResponseDb(mk('highPass', 1000, 0, 0.70711), 1000) + 3.01) < 0.02);
  assert.ok(bandResponseDb(mk('notch', 1000, 0, 1), 1000) <= -60);
  assert.ok(bandResponseDb(mk('notch', 1000, 0, 1), 1000) >= -100);
});

test('disabled band contributes 0; total is sum in dB', () => {
  const a = mk('peaking', 500, 5, 1), b = mk('highShelf', 4000, -3, 0.7);
  assert.equal(bandResponseDb({ ...a, enabled: false }, 500), 0);
  const fs = logFreqs(20, 20000, 50);
  const total = responseDb([a, b, { ...a, enabled: false }], fs);
  fs.forEach((f, i) => assert.ok(Math.abs(total[i] - (bandResponseDb(a, f) + bandResponseDb(b, f))) < 1e-9));
});

test('flat EQ is 0 dB everywhere; extreme inputs stay finite', () => {
  const flat = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000].map((f) => mk('peaking', f, 0, 1.414));
  for (const v of responseDb(flat, logFreqs(16.67, 24000, 100))) assert.ok(Math.abs(v) < 1e-6);
  for (const t of types) for (const f of [0, 1, 24000, 30000]) assert.ok(Number.isFinite(bandResponseDb(mk(t, 1000, 6, 1), f)), `${t}@${f}`);
  assert.ok(Number.isFinite(bandResponseDb(mk('peaking', 20001, 6, 1), 1000)));
  assert.ok(Number.isFinite(bandResponseDb(mk('peaking', 1000, 6, 0), 1000)));
});

test('logFreqs endpoints and monotonic; gainUsed', () => {
  const f = logFreqs(20, 20000, 5);
  assert.ok(Math.abs(f[0] - 20) < 1e-9 && Math.abs(f[4] - 20000) < 1e-6);
  for (let i = 1; i < f.length; i++) assert.ok(f[i] > f[i - 1]);
  assert.deepEqual(types.map(gainUsed), [true, false, false, false, true, true]);
});
