// Protocol engine + spec import tests (run with `npm test`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadProtocolJson } from '../src/main/devices/protocol/import';
import { decodeReport, decodeWith, encodeSetting, encodeWrites, expandTemplate, frame, toHex, validateDefinition, ProtocolError } from '../src/main/devices/protocol/engine';
import { InputReportQueue, matchesInputReport } from '../src/main/devices/protocol/input';
import { pickInterface } from '../src/main/devices/drivers/json-hid-driver';
import type { DpiStagesValue, EqState } from '../src/shared/types';
import type { ProtocolQuery } from '../src/main/devices/protocol/schema';
import { responseDb, bandResponseDb } from '../src/renderer/src/lib/eq-math';

const root = process.cwd();
const spec = JSON.parse(readFileSync(join(root, 'protocols', 'arctis-nova-3x-wireless.spec.json'), 'utf8'));
const def = loadProtocolJson(spec, 'test');

test('nova3x spec converts and validates', () => {
  assert.equal(def.vendorId, 0x1038);
  assert.deepEqual(def.productIds, [0x226d]);
  assert.equal(def.model, 'arctis_nova_3x_wireless');
  assert.equal(def.transport.reportLength, 63);
  assert.equal(def.transport.usagePage, 0xffc0);
  assert.deepEqual(def.transport.denyUsagePages, [0xff00]);
  assert.deepEqual(validateDefinition(def), []);
});

test('every hardware write is experimental (external opcodes)', () => {
  for (const s of def.settings) if (s.write?.length) assert.equal(s.inferred, true, s.key);
  for (const q of def.queries) assert.equal(q.inferred, true, q.id);
  assert.equal(def.commitInferred, true);
});

test('sidetone encodes as 00 39 LL + padding', () => {
  const s = def.settings.find((x) => x.key === 'sidetone')!;
  const [w] = encodeSetting(def, s, 7);
  assert.equal(w.report.length, 64);
  assert.equal(toHex(w.report.slice(0, 4)), '00 39 07 00');
  assert.equal(toHex(encodeWrites(def, def.commit!)[0].report.slice(0, 3)), '00 09 00');
});

test('EQ encodes 10 x 6 bytes with disabled sentinel', () => {
  const s = def.settings.find((x) => x.key === 'eq')!;
  const eq = structuredClone(s.default) as EqState;
  eq.bands[0] = { enabled: true, type: 'lowShelf', frequency: 32, gain: 3.5, q: 1.414 };
  eq.bands[1] = { enabled: true, type: 'peaking', frequency: 64, gain: -1.5, q: 0.707 };
  eq.bands[9] = { ...eq.bands[9], enabled: false, gain: 5 };
  const [w] = encodeSetting(def, s, eq);
  const p = w.report.slice(1);
  assert.equal(p[0], 0x33);
  // band 1: 32 Hz LE, type 4, gain 35, q 1414 (0x0586)
  assert.equal(toHex(p.slice(1, 7)), '20 00 04 23 86 05');
  // band 2: gain -15 => 0xf1, q 707 = 0x02c3
  assert.equal(toHex(p.slice(7, 13)), '40 00 01 f1 c3 02');
  // band 10 disabled: 20001 = 0x4e21, gain 0
  assert.equal(toHex(p.slice(55, 61)), '21 4e 01 00 86 05');
  assert.equal(p.length, 63);
});

test('dpiStages values expand {value} to the active stage DPI', () => {
  const value: DpiStagesValue = { stages: [{ dpi: 800, color: '#ffffff' }, { dpi: 1600, color: '#ff0000' }], active: 1 };
  assert.deepEqual(expandTemplate([11, 0, '{value}', '{value:u16be}'], value, {}), [11, 0, 1600 & 0xff, 0x06, 0x40]);
  // An out-of-range active index uses the last stage rather than reading past the list.
  assert.deepEqual(expandTemplate(['{value:u16le}'], { ...value, active: 9 }, {}), [0x40, 0x06]);
  // The write transform still applies to the extracted DPI.
  assert.deepEqual(expandTemplate(['{value}'], value, { transform: { type: 'scale', multiply: 2 } }), [1600 * 2 & 0xff]);
});

test('{rgb} expands a #rrggbb colour into R, G, B', () => {
  assert.deepEqual(expandTemplate([7, '{rgb}'], '#12abff', {}), [7, 0x12, 0xab, 0xff]);
  assert.throws(() => expandTemplate(['{rgb}'], 'red', {}), /needs a #rrggbb colour/);
});

test('status reply decodes', () => {
  const r = new Array(64).fill(0);
  r[0] = 0xb0; r[1] = 0x03; r[3] = 57; r[4] = 1;
  const d = decodeReport(def.parsers, r)!;
  assert.equal(d.status.battery, 57);
  assert.equal(d.status.charging, true);
  assert.equal(d.status.connected, true);
  r[1] = 0x02; r[4] = 0;
  const off = decodeReport(def.parsers, r)!;
  assert.equal(off.status.connected, false);
  assert.equal(off.status.connection, 'offline');
  assert.equal(off.status.charging, false);
  // lenient decode when echo byte differs
  r[0] = 0x00; r[1] = 0x01;
  assert.equal(decodeReport(def.parsers, r), null);
  assert.equal(decodeWith(def.parsers[0], r).status.connected, true);
});

test('interface picker never selects the 0xFF00 channel', () => {
  const base = { vendorId: 0x1038, productId: 0x226d, path: '', interface: 3 };
  const ifaces = [
    { ...base, path: 'a', usagePage: 0xff00, usage: 1 },
    { ...base, path: 'b', usagePage: 0x000c, usage: 1 },
    { ...base, path: 'c', usagePage: 0xffc0, usage: 1 }
  ];
  assert.equal(pickInterface(def, ifaces)?.path, 'c');
  assert.equal(pickInterface(def, ifaces.slice(0, 2)), null);
  // Without a vendor usagePage the driver must not fall back to an interface number (it could be consumer control).
  const noPage = { ...def, transport: { ...def.transport, usagePage: undefined } };
  assert.equal(pickInterface(noPage, ifaces), null);
  const onInput = { ...def, transport: { ...def.transport, usagePage: 0x0c } };
  assert.equal(pickInterface(onInput, ifaces), null);
});

test('EQ response math (RBJ, 48 kHz)', () => {
  const pk = { enabled: true, type: 'peaking' as const, frequency: 1000, gain: 6, q: 1.414 };
  assert.ok(Math.abs(bandResponseDb(pk, 1000) - 6) < 0.01);
  assert.ok(Math.abs(bandResponseDb(pk, 20)) < 0.1);
  const lp = { enabled: true, type: 'lowPass' as const, frequency: 1000, gain: 0, q: 0.7071 };
  assert.ok(Math.abs(bandResponseDb(lp, 1000) + 3.01) < 0.05);
  const sum = responseDb([pk, { ...pk, frequency: 4000 }, { ...pk, enabled: false }], [1000]);
  assert.ok(sum[0] > 6 && sum[0] < 7);
});

test('per-write report ID and length override the transport', () => {
  const [w] = encodeWrites(def, [{ bytes: ['0x01', '{value}'], reportId: 0x40, reportLength: 4, transform: { type: 'identity', clamp: [0, 255] } }], 7);
  assert.equal(w.reportId, 0x40);
  assert.equal(w.reportLength, 4);
  assert.equal(toHex(w.report), '40 01 07 00 00');
  assert.equal(w.report.length, 5);
  const [defaults] = encodeWrites(def, [{ bytes: ['0x01'] }]);
  assert.equal(defaults.reportId, def.transport.reportId);
  assert.equal(defaults.report.length, def.transport.reportLength + 1);
  assert.throws(() => frame(def, [], 256), ProtocolError);
  assert.throws(() => frame(def, [], 0, 0), ProtocolError);
});

test('validation rejects bad report overrides and input queries without an ID', () => {
  const badId = structuredClone(def);
  badId.queries[0] = { ...badId.queries[0], reportId: 300 };
  assert.match(validateDefinition(badId).join('\n'), /reportId must be an integer 0\.\.255/);

  const badLength = structuredClone(def);
  badLength.settings[0] = { ...badLength.settings[0], write: [{ bytes: [1], reportLength: 0 }] };
  assert.match(validateDefinition(badLength).join('\n'), /reportLength must be an integer >= 1/);

  const inputNoId = structuredClone(def);
  inputNoId.queries[0] = { ...inputNoId.queries[0], input: true, request: [] };
  assert.match(validateDefinition(inputNoId).join('\n'), /input requires an explicit reportId/);

  const inputRequest = structuredClone(def);
  inputRequest.queries[0] = { ...inputRequest.queries[0], input: true, reportId: 6, request: [1] };
  assert.match(validateDefinition(inputRequest).join('\n'), /input queries must not send a request/);
});

test('input-report matching needs the declared ID and wire length', () => {
  const query: ProtocolQuery = { id: 'status', request: [], expect: [], input: true, reportId: 6, reportLength: 3 };
  assert.equal(matchesInputReport(def, query, [6, 1, 2, 3]), true);
  assert.equal(matchesInputReport(def, query, [7, 1, 2, 3]), false, 'wrong report ID');
  assert.equal(matchesInputReport(def, query, [6, 1, 2]), false, 'wrong length');
  assert.equal(matchesInputReport(def, { ...query, input: false }, [6, 1, 2, 3]), false, 'not an input query');
});

test('input-report queue serves buffered reports, waits for pushed ones, and times out', async () => {
  const query: ProtocolQuery = { id: 'status', request: [], expect: [], input: true, reportId: 6, reportLength: 3 };
  const queue = new InputReportQueue();

  assert.equal(queue.push([6, 1, 2, 3], def), false, 'no waiter yet: buffered');
  assert.deepEqual(await queue.takeOrWait(def, query, 20), [6, 1, 2, 3], 'buffered report is taken');

  const pushed = queue.takeOrWait(def, query, 100);
  assert.equal(queue.push([6, 4, 5, 6], def), true, 'waiter consumes the pushed report');
  assert.deepEqual(await pushed, [6, 4, 5, 6]);

  const missed = queue.takeOrWait(def, query, 20);
  assert.equal(queue.push([7, 1, 2, 3], def), false, 'wrong ID is not consumed');
  assert.equal(queue.push([6, 1, 2], def), false, 'wrong length is not consumed');
  assert.equal(await missed, null, 'timeout resolves null');

  const pending = queue.takeOrWait(def, query, 1000);
  queue.clear();
  assert.equal(await pending, null, 'clear fails pending waits');
});
