import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBytes, formatDuration, hexByte, hexDump, truncateHex, topRepeatedFrames, reportIdOptions
} from '../src/renderer/src/lib/diagnostics-format';
import type { HidRepeatedFrame } from '../src/shared/app-features';

test('formatBytes uses binary units and stable digits', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(Number.NaN), '0 B');
  assert.equal(formatBytes(-4), '0 B');
  assert.equal(formatBytes(12), '12 B');
  assert.equal(formatBytes(1023), '1023 B');
  assert.equal(formatBytes(1024), '1.00 kB');
  assert.equal(formatBytes(1536), '1.50 kB');
  assert.equal(formatBytes(10 * 1024), '10.0 kB');
  assert.equal(formatBytes(200 * 1024), '200 kB');
  assert.equal(formatBytes(1024 * 1024), '1.00 MB');
  assert.equal(formatBytes(4 * 1024 * 1024), '4.00 MB');
});

test('formatDuration covers ms, seconds, minutes and hours', () => {
  assert.equal(formatDuration(null), '—');
  assert.equal(formatDuration(undefined), '—');
  assert.equal(formatDuration(-1), '—');
  assert.equal(formatDuration(0), '0 ms');
  assert.equal(formatDuration(12.6), '13 ms');
  assert.equal(formatDuration(1500), '1.50 s');
  assert.equal(formatDuration(12_000), '12.0 s');
  assert.equal(formatDuration(65_000), '1 min 05 s');
  assert.equal(formatDuration(3_600_000), '1 h 00 min');
  assert.equal(formatDuration(5_430_000), '1 h 30 min');
});

test('hexByte pads and masks to one byte', () => {
  assert.equal(hexByte(0), '00');
  assert.equal(hexByte(10), '0A');
  assert.equal(hexByte(255), 'FF');
  assert.equal(hexByte(256 + 31), '1F');
});

test('hexDump renders offsets, hex and ASCII', () => {
  const text = hexDump([0x00, 0x41, 0x42, 0x7f, 0x20, 0xff]);
  assert.equal(text, '000000  00 41 42 7F 20 FF                                |.AB. .          |');
  assert.equal(hexDump([]), '');

  const long = hexDump(Array.from({ length: 20 }, (_, i) => i), 8);
  const lines = long.split('\n');
  assert.equal(lines.length, 3);
  assert.ok(lines[0].startsWith('000000  00 01 02 03 04 05 06 07'));
  assert.ok(lines[1].startsWith('000008  08 09 0A 0B 0C 0D 0E 0F'));
  assert.ok(lines[2].startsWith('000010  10 11 12 13'));
});

test('truncateHex keeps short frames and counts omitted bytes', () => {
  assert.equal(truncateHex('01 02 03'), '01 02 03');
  assert.equal(truncateHex('  01 02 03  ', 2), '01 02 … (+1)');
  assert.equal(truncateHex('01 02 03 04', 4), '01 02 03 04');
});

test('topRepeatedFrames sorts by count then recency without mutating', () => {
  const frame = (count: number, lastAt: number, reportId: number): HidRepeatedFrame => ({
    deviceKey: 'd', direction: 'in', reportId, length: 4, count, firstAt: 0, lastAt, hex: '00 00 00 00'
  });
  const frames = [frame(2, 9, 1), frame(7, 3, 2), frame(7, 10, 3), frame(1, 99, 4)];
  const top = topRepeatedFrames(frames, 3);
  assert.deepEqual(top.map((f) => f.reportId), [3, 2, 1]);
  assert.deepEqual(frames.map((f) => f.reportId), [1, 2, 3, 4]);
  assert.deepEqual(topRepeatedFrames(frames, 0), []);
});

test('reportIdOptions dedupes and sorts', () => {
  assert.deepEqual(reportIdOptions([9, 1, 9, 3, 1]), [1, 3, 9]);
  assert.deepEqual(reportIdOptions([]), []);
});
