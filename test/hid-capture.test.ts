import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPTURE_SCHEMA,
  CaptureImportError,
  HidCapture,
  parseCaptureJson,
  redactCaptureText,
  type CapturedReport,
  type CaptureSnapshot,
  type ReportDirection
} from '../src/main/system/hid-capture';
import { analyzeCapture, diffFrames, toHex } from '../src/main/system/hid-analysis';

function frame(over: {
  at: number;
  direction: ReportDirection;
  reportId: number;
  bytes: number[];
  deviceKey?: string;
  deviceName?: string;
}): CapturedReport {
  return {
    at: over.at,
    deviceKey: over.deviceKey ?? '046d:c33f:noserial',
    deviceName: over.deviceName ?? 'Logitech G815',
    direction: over.direction,
    reportId: over.reportId,
    bytes: over.bytes,
    length: over.bytes.length
  };
}

function manualCapture(reports: CapturedReport[], limits = { maxReports: 100, maxBytes: 1000 }): CaptureSnapshot {
  return {
    schema: CAPTURE_SCHEMA,
    startedAt: 1,
    stoppedAt: 2,
    limits,
    totalBytes: reports.reduce((n, r) => n + r.length, 0),
    dropped: 0,
    evicted: 0,
    reports
  };
}

interface JsonCapture {
  reports: Array<Record<string, unknown>>;
  totalBytes: number;
  limits: { maxReports: number; maxBytes: number };
  [key: string]: unknown;
}

test('records reports with a detached byte copy and redacts serials and per-user paths', () => {
  let clock = 1000;
  const capture = new HidCapture({ now: () => clock++ });
  capture.start();

  const source = [0x07, 0x01, 0x02];
  const stored = capture.record(
    'out',
    0x07,
    source,
    '046d:c33f:AB12CD34EF56',
    'G815 | SN: AB12CD34EF56 | C:\\Users\\alice\\AppData\\Roaming'
  );
  assert.ok(stored);
  assert.equal(stored.direction, 'out');
  assert.equal(stored.reportId, 0x07);
  assert.deepEqual(stored.bytes, [0x07, 0x01, 0x02]);
  assert.equal(stored.length, 3);

  // Caller-owned buffers stay detached from the capture.
  source[0] = 0xff;
  assert.deepEqual(capture.snapshot().reports[0].bytes, [0x07, 0x01, 0x02]);
  stored.bytes[1] = 0xff;
  assert.deepEqual(capture.snapshot().reports[0].bytes, [0x07, 0x01, 0x02]);

  const saved = capture.snapshot().reports[0];
  assert.equal(saved.deviceKey, '046d:c33f:<serial>');
  assert.match(saved.deviceName, /<serial>/);
  assert.match(saved.deviceName, /C:\\Users\\<user>\\AppData\\Roaming/);
  assert.ok(!saved.deviceName.includes('alice'));
  assert.ok(!saved.deviceName.includes('AB12CD34'));

  // A short serial in a hardware key is still machine-specific.
  capture.record('in', 0x01, [0x01], '046d:c33f:ABC123', 'G815');
  assert.equal(capture.snapshot().reports[1].deviceKey, '046d:c33f:<serial>');

  // Windows HID instance ids and POSIX home folders are redacted too.
  assert.equal(
    redactCaptureText('\\\\?\\hid#vid_046d&pid_c33f&mi_01&col01#7&2a3b4c5d&0&0000#{4d1e55b2}'),
    '\\\\?\\hid#vid_046d&pid_c33f&mi_01&col01#<instance>#{4d1e55b2}'
  );
  assert.equal(redactCaptureText('/home/bob/.config/periphy'), '/home/<user>/.config/periphy');
});

test('count and byte caps evict the oldest reports and drain the byte budget', () => {
  let clock = 0;
  const byCount = new HidCapture({ maxReports: 2, maxBytes: 100, now: () => ++clock });
  byCount.start();
  byCount.record('in', 1, [1, 2]);
  byCount.record('in', 1, [3, 4]);
  byCount.record('in', 1, [5, 6]);
  const countSnap = byCount.snapshot();
  assert.equal(countSnap.reports.length, 2);
  assert.deepEqual(countSnap.reports.map((r) => r.bytes), [[3, 4], [5, 6]]);
  assert.equal(countSnap.evicted, 1);
  assert.equal(countSnap.totalBytes, 4);

  const byBytes = new HidCapture({ maxReports: 100, maxBytes: 10, now: () => ++clock });
  byBytes.start();
  byBytes.record('out', 2, [1, 2, 3, 4, 5, 6]);
  byBytes.record('out', 2, [7, 8, 9, 10, 11, 12]);
  let snap = byBytes.snapshot();
  assert.equal(snap.reports.length, 1);
  assert.equal(snap.totalBytes, 6);
  assert.equal(snap.evicted, 1);

  // A frame larger than the whole byte budget is dropped instead of breaking the cap.
  const dropped = byBytes.record('out', 2, new Array<number>(12).fill(1));
  assert.equal(dropped, null);
  snap = byBytes.snapshot();
  assert.equal(snap.totalBytes, 6);
  assert.equal(snap.dropped, 1);
});

test('recording is active-only, monotonic and deterministic when the clock goes backwards', () => {
  let clock = 500;
  const capture = new HidCapture({ now: () => clock });
  assert.equal(capture.record('in', 1, [1]), null);

  capture.start();
  clock = 500;
  capture.record('in', 1, [1]);
  clock = 400; // a clock adjustment must not reorder the capture
  capture.record('in', 1, [2]);
  const snap = capture.snapshot();
  assert.deepEqual(snap.reports.map((r) => r.at), [500, 500]);
  assert.deepEqual(snap.reports.map((r) => r.bytes[0]), [1, 2]);

  capture.stop();
  assert.equal(capture.record('in', 1, [3]), null);
  assert.equal(capture.snapshot().reports.length, 2);
  assert.ok(capture.snapshot().stoppedAt !== null);

  capture.clear();
  assert.equal(capture.snapshot().reports.length, 0);
  assert.equal(capture.snapshot().totalBytes, 0);
});

test('export/import round-trips byte-for-byte and redacts on import', () => {
  let clock = 10;
  const source = new HidCapture({ maxReports: 20, maxBytes: 200, now: () => (clock += 5) });
  source.start();
  source.record('in', 1, [1, 2], '046d:c33f:noserial', 'G815');
  source.record('out', 1, [1, 3], '046d:c33f:noserial', 'G815');
  source.record('feature', 4, [4, 5, 6, 7], '046d:c33f:noserial', 'G815');
  source.stop();

  const json = source.exportJson();
  const target = new HidCapture();
  const imported = target.importJson(json);
  assert.deepEqual(imported, source.snapshot());
  assert.equal(target.exportJson(), json);
  assert.equal(target.isActive, false);

  const raw = JSON.parse(json) as JsonCapture;
  raw.reports = [{
    at: 5,
    deviceKey: '046d:c33f:AB12CD34EF56',
    deviceName: 'C:\\Users\\bob\\Downloads',
    direction: 'in',
    reportId: 1,
    bytes: [1, 2],
    length: 2
  }];
  raw.totalBytes = 2;
  raw.limits = { maxReports: 10, maxBytes: 100 };
  const redacted = parseCaptureJson(JSON.stringify(raw));
  assert.equal(redacted.reports[0].deviceKey, '046d:c33f:<serial>');
  assert.equal(redacted.reports[0].deviceName, 'C:\\Users\\<user>\\Downloads');
});

test('corrupt captures are rejected with CaptureImportError', () => {
  const capture = new HidCapture({ now: () => 1 });
  capture.start();
  capture.record('in', 1, [1, 2]);
  const good = JSON.parse(capture.exportJson()) as JsonCapture;

  const cases: Array<[string, unknown]> = [
    ['not JSON', '{"schema":'],
    ['wrong schema', { ...good, schema: 'periphy.hid-capture/2' }],
    ['missing schema', { reports: [] }],
    ['reports not an array', { ...good, reports: {} }],
    ['bad direction', { ...good, reports: [{ ...good.reports[0], direction: 'sideways' }] }],
    ['bad reportId', { ...good, reports: [{ ...good.reports[0], reportId: 300 }] }],
    ['byte out of range', { ...good, reports: [{ ...good.reports[0], bytes: [1, 256] }] }],
    ['length mismatch', { ...good, reports: [{ ...good.reports[0], length: 9 }] }],
    ['total mismatch', { ...good, totalBytes: 99 }],
    ['limits too large', { ...good, limits: { maxReports: 9_999_999, maxBytes: 64 } }],
    ['more reports than cap', { ...good, limits: { maxReports: 0, maxBytes: 100 } }]
  ];

  for (const [label, value] of cases) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    assert.throws(() => parseCaptureJson(text), CaptureImportError, label);
  }
});

test('analyzer summarizes devices, report ids, lengths and per-report timing', () => {
  const reports = [
    frame({ at: 100, direction: 'out', reportId: 5, bytes: [5, 1, 2] }),
    frame({ at: 110, direction: 'in', reportId: 5, bytes: [5, 9] }),
    frame({ at: 200, direction: 'out', reportId: 5, bytes: [5, 1, 2] }),
    frame({ at: 210, direction: 'in', reportId: 5, bytes: [5, 9] }),
    frame({ at: 300, direction: 'out', reportId: 6, bytes: [6, 0] }),
    frame({ at: 310, direction: 'in', reportId: 7, bytes: [7, 0, 0, 0] })
  ];
  const analysis = analyzeCapture(manualCapture(reports));

  assert.equal(analysis.reports, 6);
  assert.equal(analysis.bytes, 3 + 2 + 3 + 2 + 2 + 4);
  assert.equal(analysis.durationMs, 210);
  assert.deepEqual(analysis.directions, { in: 3, out: 3, feature: 0 });
  assert.equal(analysis.devices.length, 1);
  assert.equal(analysis.devices[0].reports, 6);
  assert.deepEqual(analysis.devices[0].reportIds, [5, 6, 7]);
  assert.deepEqual(analysis.devices[0].lengths, [
    { length: 2, count: 3 },
    { length: 3, count: 2 },
    { length: 4, count: 1 }
  ]);

  assert.deepEqual(analysis.lengths.map((l) => [l.length, l.count]), [[2, 3], [3, 2], [4, 1]]);
  const outFive = analysis.reportIds.find((r) => r.direction === 'out' && r.reportId === 5);
  assert.equal(outFive?.count, 2);
  assert.deepEqual(outFive?.lengths, [3]);

  const outFiveStat = analysis.perReport.find((r) => r.direction === 'out' && r.reportId === 5);
  assert.ok(outFiveStat);
  assert.equal(outFiveStat.count, 2);
  assert.equal(outFiveStat.interval.samples, 1);
  assert.equal(outFiveStat.interval.meanMs, 100);
  assert.equal(outFiveStat.frequencyHz, 10);
  assert.equal(outFiveStat.uniqueFrames, 1);
  assert.equal(outFiveStat.repeatedOccurrences, 1);
  assert.equal(outFiveStat.commonHex, '05 01 02');

  const single = analysis.perReport.find((r) => r.direction === 'out' && r.reportId === 6);
  assert.equal(single?.frequencyHz, null);
  assert.equal(single?.interval.samples, 0);

  // [5,1,2] appears twice and [5,9] appears twice; the other frames are unique.
  assert.deepEqual(analysis.repeatedFrames.map((r) => [r.reportId, r.direction, r.count]), [
    [5, 'in', 2],
    [5, 'out', 2]
  ]);
});

test('analyzer pairs writes with input replies and reports latency and gaps', () => {
  const reports = [
    frame({ at: 100, direction: 'out', reportId: 0x11, bytes: [0x11, 0x01] }),
    frame({ at: 110, direction: 'in', reportId: 0x11, bytes: [0x11, 0x81] }),
    frame({ at: 120, direction: 'out', reportId: 0x11, bytes: [0x11, 0x02] }),
    frame({ at: 200, direction: 'in', reportId: 0x11, bytes: [0x11, 0x82] }),
    frame({ at: 300, direction: 'out', reportId: 0x11, bytes: [0x11, 0x03] }),
    frame({ at: 400, direction: 'feature', reportId: 0x20, bytes: [0x20, 0xaa] }),
    frame({ at: 405, direction: 'in', reportId: 0x20, bytes: [0x20, 0x01] })
  ];
  const analysis = analyzeCapture(manualCapture(reports));
  const out = analysis.pairs.find((p) => p.requestDirection === 'out' && p.reportId === 0x11);
  assert.ok(out);
  assert.equal(out.requests, 3);
  assert.equal(out.replies, 2);
  assert.equal(out.matched, 2);
  assert.equal(out.unmatchedRequests, 1);
  assert.equal(out.latency.samples, 2);
  assert.equal(out.latency.minMs, 10);
  assert.equal(out.latency.maxMs, 80);
  assert.equal(out.latency.meanMs, 45);
  assert.equal(out.latency.medianMs, 45);
  assert.equal(out.exampleRequestHex, '11 01');
  assert.equal(out.exampleReplyHex, '11 81');

  const feature = analysis.pairs.find((p) => p.requestDirection === 'feature');
  assert.ok(feature);
  assert.equal(feature.matched, 1);
  assert.equal(feature.latency.medianMs, 5);

  // A short window leaves the second reply unmatched.
  const short = analyzeCapture(manualCapture(reports), { pairWindowMs: 20 });
  const shortOut = short.pairs.find((p) => p.requestDirection === 'out' && p.reportId === 0x11);
  assert.equal(shortOut?.matched, 1);
  assert.equal(shortOut?.unmatchedRequests, 2);
});

test('hex diff reports changed bytes and length differences', () => {
  const diff = diffFrames([0x11, 0x02, 0x03], [0x11, 0x02, 0x04, 0x05]);
  assert.equal(diff.equal, false);
  assert.equal(diff.lengthA, 3);
  assert.equal(diff.lengthB, 4);
  assert.deepEqual(diff.changedOffsets, [2, 3]);
  assert.equal(diff.rows.length, 4);
  assert.equal(diff.rows[2].aHex, '03');
  assert.equal(diff.rows[2].bHex, '04');
  assert.equal(diff.rows[3].a, null);
  assert.equal(diff.rows[3].bHex, '05');
  assert.match(diff.summary, /2 difference/);

  const same = diffFrames([1, 2], [1, 2]);
  assert.equal(same.equal, true);
  assert.deepEqual(same.changedOffsets, []);
  assert.equal(toHex([0xde, 0xad, 0xbe, 0xef]), 'de ad be ef');
});

test('analysis over an imported capture keeps dropped counts and does not mutate input', () => {
  const reports = [
    frame({ at: 2, direction: 'in', reportId: 1, bytes: [1] }),
    frame({ at: 1, direction: 'in', reportId: 1, bytes: [1] })
  ];
  const snapshot = manualCapture(reports);
  snapshot.reports = [
    { ...reports[1] },
    { ...reports[1], at: 2, bytes: [2], length: 1 }
  ];
  snapshot.dropped = 3;
  const before = JSON.stringify(snapshot);
  const analysis = analyzeCapture(snapshot);
  assert.equal(JSON.stringify(snapshot), before);
  assert.equal(analysis.dropped, 3);
  assert.equal(analysis.firstAt, 1);
  assert.ok(analysis.perReport.length >= 1);
});
