import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCollections } from '../src/main/system/report-analysis';

// Real collections of a Logitech G815 (046d:c33f) on Windows, 2026-12-01.
const G815 = [
  { interface: 1, usagePage: '0x0001', usage: '0x0006', reportLengths: { input: 21, output: 0, feature: 0 }, reportIds: [1] },
  { interface: 0, usagePage: '0x0001', usage: '0x0006', reportLengths: { input: 9, output: 2, feature: 0 }, reportIds: [0] },
  { interface: 1, usagePage: '0x000c', usage: '0x0001', reportLengths: { input: 2, output: 0, feature: 0 }, reportIds: [3] },
  { interface: 1, usagePage: '0xff43', usage: '0x0604', reportLengths: { input: 64, output: 64, feature: 0 }, reportIds: [0x12] },
  { interface: 1, usagePage: '0xff43', usage: '0x0602', reportLengths: { input: 20, output: 20, feature: 0 }, reportIds: [0x11] }
];

test('report advice picks the 20-byte HID++ collection of a G815 and never an input collection', () => {
  const a = analyzeCollections(0x046d, G815);
  assert.equal(a.transport?.usage, '0x0602');
  assert.equal(a.transport?.reportId, 0x11);
  assert.equal(a.transport?.method, 'output');
  assert.equal(a.candidates.length, 2);
  assert.ok(a.collections.filter((c) => c.kind === 'input').every((c) => /never written/.test(c.write)));
  assert.match(a.family?.family ?? '', /HID\+\+/);
  assert.ok(a.warnings.some((w) => /2 writable vendor collections/.test(w)));
});

test('report advice explains devices without a vendor collection', () => {
  const a = analyzeCollections(0x1234, [{ interface: 0, usagePage: '0x000c', usage: '0x0001', reportLengths: { input: 2, output: 0, feature: 0 } }]);
  assert.equal(a.transport, null);
  assert.match(a.warnings[0], /No vendor-defined HID collection/);
});
