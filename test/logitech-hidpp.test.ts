// Logitech HID++ 2.0: framing, command builders, the vendor-page transport rule and the driver's gates.
// No hardware: a fake HidppLink answers with hand-built frames.
//
// Framing under test (Solaar base.py, libratbag hidpp20.c):
//   short report 0x10 = 7 bytes  [0x10, device, feature, fn<<4|swId, p0, p1, p2]            (3 params)
//   long  report 0x11 = 20 bytes [0x11, device, feature, fn<<4|swId, p0..p15]               (16 params)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  FEATURES, PAYLOAD_LONG, PAYLOAD_SHORT, RECEIVER_INDEX, batteryStatusReading, batteryVoltageReading, brightnessInfoFromReply,
  brightnessLevelFromReply, clampDpi, classicDpiFromReply, classicReportRates, decodeNameBytes, deviceNameChunk, dpiRangeFromList,
  errorFromReply, estimatePercentFromVoltage, extendedDpiCaps, extendedDpiFromReply, extendedDpiState, extendedReportRates, featureIndexFromReply,
  firmwareEntityCount, firmwareEntityFromReply, frame, functionOf, isForbiddenFeature, ledRecord, parseDpiList, parseFrame, registerRead,
  setBrightnessLevel, setClassicReportRate, setDpi, setExtendedDpi, setExtendedReportRate, setLedControl, setRgbStaticEffect, setRgbSwControl,
  setZoneEffect, unifiedBatteryStatus, unifiedBatteryTime,
  type HidppFrame
} from '../src/main/devices/logitech/hidpp';
import { isVendorCollection, matchingReply, type HidppLink } from '../src/main/devices/logitech/link';
import { LogitechHidppDriver, logitechHidppFactories, parseLogitechHidppOptions } from '../src/main/devices/drivers/logitech-hidpp-driver';
import type { DetectedHardware, DriverContext } from '../src/main/devices/driver';
import { expandFeatures, type FeatureRef } from '../src/shared/features';
import type { DpiStagesValue } from '../src/shared/types';

// Layout fingerprint: the framing constants and helpers this file was written against.
// A mismatch here means the module or the bundle is not the one these tests describe.
test('logitech module fingerprint', () => {
  assert.deepEqual([PAYLOAD_SHORT, PAYLOAD_LONG], [3, 16]);
  assert.equal(frame(1, 2, 3)[3], 0x30, 'fnSw = function << 4 | sw id 0');
  assert.equal(FEATURES.RESET, 0x0020);
  assert.deepEqual([FEATURES.DEVICE_FW_VERSION, FEATURES.DEVICE_FRIENDLY_NAME, FEATURES.BRIGHTNESS_CONTROL], [0x0003, 0x0007, 0x8040]);
  assert.deepEqual([...setLedControl(true).subarray(3, 5)], [0x80, 1], '0x8070 fn 0x80 claims host LED control');
});

/** Build a raw reply frame from its parts; pad to the report length. */
const replyBytes = (long: boolean, dev: number, feature: number, fn: number, params: number[]): number[] => {
  const len = long ? 20 : 7;
  const out = [long ? 0x11 : 0x10, dev, feature, fn << 4, ...params.slice(0, len - 4)];
  while (out.length < len) out.push(0);
  return out;
};

/** HID++ error reply: feature index 0xff, the requested feature index and fnSw, then the error code. */
const errorBytes = (dev: number, featureIndex: number, fnSw: number, code: number): number[] =>
  [0x10, dev, 0xff, featureIndex, fnSw, code, 0];

/* ---------------------------------------------------------------- framing */

test('short report 0x10: 7 bytes, 4 header bytes and 3 parameters', () => {
  const f = frame(1, 0x05, 3, [0xaa, 0xbb, 0xcc]);
  assert.equal(PAYLOAD_SHORT, 3);
  assert.equal(f.length, 7);
  assert.deepEqual([...f], [0x10, 0x01, 0x05, 0x30, 0xaa, 0xbb, 0xcc]);
});

test('long report 0x11: 20 bytes, 4 header bytes and 16 parameters', () => {
  const f = frame(2, 0x10, 1, new Array(16).fill(0x77));
  assert.equal(PAYLOAD_LONG, 16);
  assert.equal(f.length, 20);
  assert.equal(f[0], 0x11);
  assert.equal(f[19], 0x77);
  // Four parameters do not fit in a short report: the frame becomes long, never truncated.
  assert.equal(frame(1, 1, 1, [1, 2, 3, 4])[0], 0x11);
  assert.equal(frame(1, 1, 1, [1, 2, 3, 4]).length, 20);
  assert.throws(() => frame(1, 1, 1, new Array(17).fill(0)), /at most 16/);
  assert.throws(() => frame(1, 1, 16), /function/);
  assert.throws(() => frame(1, 0x100, 1), /feature index/);
  assert.throws(() => frame(256, 1, 1), /device index/);
});

test('parseFrame: short = 3 params, long = 16 params, non-HID++ rejected', () => {
  const s = parseFrame(frame(3, 0x0c, 2, [1, 2, 3]))!;
  assert.deepEqual([s.reportId, s.devIndex, s.featureIndex, functionOf(s.fnSw)], [0x10, 3, 0x0c, 2]);
  assert.deepEqual([...s.params], [1, 2, 3]);
  const l = parseFrame(frame(3, 0x0c, 2, [1, 2, 3, 4]))!;
  assert.deepEqual([l.reportId, l.params.length], [0x11, 16]);
  assert.deepEqual([...l.params.subarray(0, 4)], [1, 2, 3, 4]);
  assert.equal(parseFrame([0x01, 0, 0, 0, 0, 0, 0]), null);
  assert.equal(parseFrame([0x10, 0, 0]), null);
  assert.equal(parseFrame([0x11, 0, 0, 0, 0, 0, 0]), null, 'a truncated long report is not a frame');
});

test('link: a reply is matched by device and feature; an error reply (feature index 0xff) also counts; another feature does not', () => {
  const req = parseFrame(frame(1, 0x0a, 3, [0, 0, 0]))!;
  assert.ok(matchingReply(req, parseFrame(replyBytes(false, 1, 0x0a, 3, [0, 0, 0]))));
  assert.ok(matchingReply(req, parseFrame(errorBytes(1, 0x0a, 0x30, 0x03))), 'error reply to the same feature');
  assert.equal(matchingReply(req, parseFrame(errorBytes(1, 0x0a, 0x20, 0x03))), null, 'error for another fnSw');
  assert.equal(matchingReply(req, parseFrame(replyBytes(false, 1, 0x0b, 3, [0, 0, 0]))), null, 'other feature');
  assert.equal(matchingReply(req, parseFrame(replyBytes(false, 2, 0x0a, 3, [0, 0, 0]))), null, 'other device');
  assert.equal(matchingReply(req, null), null);
});

/* ---------------------------------------------------------------- discovery & errors */

test('feature lookup: index reply, absent feature (error 0x0b) and error decoding', () => {
  assert.equal(featureIndexFromReply(parseFrame(replyBytes(false, 1, 0x00, 0, [0x07, 0x00, 0x00]))!), 7);
  // Root fn 0 answers an absent feature with feature index 0xff and code 0x0b.
  const err = parseFrame(errorBytes(1, 0x00, 0x00, 0x0b))!;
  assert.equal(errorFromReply(err), 0x0b);
  // A bad argument to 0x2201 fn 3 uses the same shape (feature index 0xff, echoed 0x07/0x30).
  assert.equal(errorFromReply(parseFrame(errorBytes(1, 0x07, 0x30, 0x08))!), 0x08);
  // A normal (successful) reply is not an error, whatever its last byte says.
  assert.equal(errorFromReply(parseFrame(replyBytes(true, 1, 0x07, 1, new Array(16).fill(0)))!), null);
  assert.equal(errorFromReply(parseFrame(replyBytes(false, 1, 0x00, 0, [0x07, 0x00, 0x00]))!), null);
});

test('reset / bootloader features are refused', () => {
  assert.equal(isForbiddenFeature(FEATURES.RESET), true);
  assert.equal(FEATURES.RESET, 0x0020);
  assert.equal(isForbiddenFeature(0x00c0), true);
  assert.equal(isForbiddenFeature(FEATURES.ADJUSTABLE_DPI), false);
});

/* ---------------------------------------------------------------- DPI */

test('0x2201 DPI list: 1 leading byte, big-endian values, 111-prefixed run', () => {
  // 800, 1200, then a run of 50 up to 6400.
  const f = parseFrame(replyBytes(true, 1, 0x0a, 1, [0x00, 0x03, 0x20, 0x04, 0xb0, 0xe0, 0x32, 0x19, 0x00, 0x00]))!;
  assert.deepEqual(dpiRangeFromList(f, false), { min: 800, max: 6400, step: 50 });
  const empty = parseFrame(replyBytes(true, 1, 0x0a, 1, [0, 0, 0, 0]))!;
  assert.equal(dpiRangeFromList(empty, false), null);
});

test('0x2202 DPI list: direction + count prefix (3 bytes) then the same list', () => {
  const f = parseFrame(replyBytes(true, 1, 0x0b, 2, [0x00, 0x01, 0x00, 0x03, 0x20, 0x19, 0x00, 0x00]))!;
  assert.deepEqual(dpiRangeFromList(f, true), { min: 800, max: 6400, step: 1 });
});

test('DPI replies: the sensor index is the first byte, then current and default values', () => {
  // 0x2201 fn 2: [sensor 0, X=1600, default X=800].
  const c = parseFrame(replyBytes(true, 1, 0x07, 2, [0x00, 0x06, 0x40, 0x03, 0x20, 0x00]))!;
  assert.equal(classicDpiFromReply(c), 1600);
  // X = 0 means "device default".
  assert.equal(classicDpiFromReply(parseFrame(replyBytes(true, 1, 0x07, 2, [0x00, 0x00, 0x00, 0x03, 0x20, 0x00]))!), 800);
  // 0x2202 fn 5: [sensor, X, default X, Y, default Y, LOD]; the reply from PR #3345 was 00 0fa0 0320 0fa0 0320 02.
  const e = parseFrame(replyBytes(true, 1, 0x0a, 5, [0x00, 0x0f, 0xa0, 0x03, 0x20, 0x0f, 0xa0, 0x03, 0x20, 0x02]))!;
  assert.equal(extendedDpiFromReply(e), 4000);
  assert.deepEqual(extendedDpiState(e), { x: 4000, y: 4000, lod: 2 });
  // Independent axes: X 4000, Y 1200, LOD 1; a zero current value falls back to the default.
  const axes = parseFrame(replyBytes(true, 1, 0x0a, 5, [0x00, 0x0f, 0xa0, 0x03, 0x20, 0x04, 0xb0, 0x03, 0x20, 0x01]))!;
  assert.deepEqual(extendedDpiState(axes), { x: 4000, y: 1200, lod: 1 });
  assert.deepEqual(extendedDpiState(parseFrame(replyBytes(true, 1, 0x0a, 5, [0x00, 0, 0, 0x03, 0x20, 0, 0, 0x06, 0x40, 0x00]))!), { x: 800, y: 1600, lod: 0 });
  assert.deepEqual(extendedDpiCaps(parseFrame(replyBytes(false, 1, 0x0a, 1, [0x00, 0x00, 0x03]))!), { y: true, lod: true });
  assert.deepEqual(extendedDpiCaps(parseFrame(replyBytes(false, 1, 0x0a, 1, [0x00, 0x00, 0x00]))!), { y: false, lod: false });
});

test('0x2201/0x2202 list parser: big-endian values and 111-prefixed runs, any offset', () => {
  // 800, 1200, then a run of 50 up to 6400, after a 1-byte sensor echo.
  assert.deepEqual(parseDpiList([0x00, 0x03, 0x20, 0x04, 0xb0, 0xe0, 0x32, 0x19, 0x00, 0x00], 1), { first: 800, last: 6400, step: 50 });
  assert.equal(parseDpiList([0, 0, 0], 1), null);
});

test('setDpi: classic short [sensor, X] and extended long [sensor, X, Y, LOD]; clamp keeps the sensor range', () => {
  const f = setDpi(true, 1600);
  assert.equal(f[0], 0x10);
  assert.deepEqual([...f.subarray(3, 7)], [0x30, 0, 0x06, 0x40]);
  assert.equal(functionOf(f[3]), 3);
  const e = setDpi(false, 1600, 2);
  assert.equal(e[0], 0x11);
  assert.deepEqual([...e.subarray(4, 10)], [0, 0x06, 0x40, 0x06, 0x40, 2]);
  assert.equal(functionOf(e[3]), 6);
  // Independent axes and an explicit LOD: [sensor, X, Y, LOD].
  const ax = setExtendedDpi(4000, 1200, 1);
  assert.deepEqual([...ax.subarray(4, 10)], [0, 0x0f, 0xa0, 0x04, 0xb0, 1]);
  assert.deepEqual([...setExtendedDpi(99_999, 10, 9).subarray(4, 10)], [0, 0xff, 0xff, 0x00, 0x0a, 2], 'axes clamp to 16 bits, LOD to 0-2');
  assert.deepEqual([...setDpi(false, 4000, 1, 1200).subarray(4, 10)], [0, 0x0f, 0xa0, 0x04, 0xb0, 1]);
  assert.equal(clampDpi(99_999, 100, 25600), 25600);
  assert.equal(clampDpi(10, 100, 25600), 100);
  assert.equal(clampDpi(804.9, 100, 25600, 50), 800);
  assert.equal(clampDpi(1000, 100, 0x1ffff), 1000);
  assert.equal(clampDpi(Number.NaN, 100, 25600), 100);
});

/* ---------------------------------------------------------------- polling rate ---------------------------------------------------------------- */

test('polling rate: 0x8060 is a bitmap of 1 ms..8 ms, 0x8061 a bitmap of 8 ms..125 us', () => {
  // 0x8060 bit i = (i + 1) ms (Solaar ReportRate). Bits 1, 2 and 3 set = 2 ms, 3 ms, 4 ms: 500 Hz, skipped, 250 Hz.
  assert.deepEqual(classicReportRates(parseFrame(replyBytes(false, 1, 0x0c, 0, [0b0000_1110, 0, 0]))!), [500, 250]);
  // Bit 2 is 3 ms = 333.3 Hz: not a frequency a mouse offers, so it is left out.
  assert.deepEqual(classicReportRates(parseFrame(replyBytes(false, 1, 0x0c, 0, [0b0000_0100, 0, 0]))!), []);
  // 0x8061 bit i maps to 8, 4, 2, 1, 0.5, 0.25, 0.125 ms (Solaar ExtendedReportRate): bits 3 and 6 = 1000 and 8000 Hz.
  const x = extendedReportRates(parseFrame(replyBytes(false, 1, 0x0c, 0, [0x00, 0b0100_1000, 0]))!);
  assert.deepEqual(x, [1000, 8000]);
  assert.deepEqual([...setClassicReportRate(1).subarray(3, 5)], [0x20, 1], 'setReportRate takes the period: 1 ms = 1000 Hz');
  assert.deepEqual([...setExtendedReportRate(1000).subarray(3, 5)], [0x30, 3]);
  assert.throws(() => setExtendedReportRate(333), /not an extended report rate/);
});

/* ---------------------------------------------------------------- battery */

test('battery: 0x1004 unified, 0x1000 status, 0x1001 voltage', () => {
  const u = unifiedBatteryStatus(parseFrame(replyBytes(false, 1, 0x08, 1, [0x50, 0x04, 0x00]))!);
  assert.deepEqual([u.percent, u.charging, u.state], [80, false, 'discharging']);
  const approx = unifiedBatteryStatus(parseFrame(replyBytes(false, 1, 0x08, 1, [0x00, 0x08, 0x02]))!);
  assert.deepEqual([approx.percent, approx.charging, approx.state], [100, false, 'charge complete']);
  const t = unifiedBatteryTime(parseFrame(replyBytes(false, 1, 0x08, 3, [0x01, 0x00, 0x3c]))!);
  assert.deepEqual(t, { charging: true, minutesUntilFull: 60, minutesUntilEmpty: null });
  const s = batteryStatusReading(parseFrame(replyBytes(false, 1, 0x07, 0, [0x40, 0x3c, 0x02]))!);
  assert.deepEqual([s.percent, s.charging, s.state], [64, false, 'charge complete']);
  const v = batteryVoltageReading(parseFrame(replyBytes(false, 1, 0x09, 0, [0x10, 0x68, 0x80]))!);
  assert.deepEqual([v.voltageMv, v.charging], [4200, true]);
  // Solaar's measured table: >= 4186 mV is 100 %; 3700 mV interpolates between 10 % (3671) and 20 % (3717).
  assert.equal(estimatePercentFromVoltage(4200), 100);
  assert.equal(estimatePercentFromVoltage(3700), 16);
  assert.equal(estimatePercentFromVoltage(3671), 10);
  assert.equal(estimatePercentFromVoltage(100), null);
});

/* ---------------------------------------------------------------- lighting */

test('0x8070: zone-effect record layout (libratbag internal_led) and the long setZoneEffect', () => {
  const fixed = ledRecord('static', [0x12, 0x34, 0x56]);
  assert.deepEqual([...fixed], [0x01, 0x12, 0x34, 0x56, 0x00, 0, 0, 0, 0, 0, 0]);
  const breath = ledRecord('breathing', [1, 2, 3], 2000, 50);
  assert.deepEqual([...breath.subarray(0, 8)], [0x0a, 1, 2, 3, 0x07, 0xd0, 0x00, 50]);
  const wave = ledRecord('wave', [9, 9, 9], 1000);
  assert.deepEqual([...wave.subarray(0, 9)], [0x04, 0, 0, 0, 0, 0, 0x03, 0xe8, 0]);
  assert.equal(ledRecord('off', [9, 9, 9])[0], 0);
  const f = setZoneEffect(1, fixed);
  assert.equal(f[0], 0x11, 'a zone effect is a long report');
  assert.deepEqual([...f.subarray(3, 4)], [0x30], 'function 3');
  assert.deepEqual([...f.subarray(4, 19)], [1, 1, 0x12, 0x34, 0x56, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(f[18], 0, 'persistency 0 = RAM only, onboard memory untouched');
  assert.throws(() => setZoneEffect(1, new Uint8Array(5)), /11 bytes/);
});

test('lighting: 0x8040 brightness range, 0x8070 LED control, 0x8071 SW control and static effect', () => {
  // 0x8040 getInfo: max 255, steps 0, caps 0 (no on/off), min 0.
  assert.deepEqual(brightnessInfoFromReply(parseFrame(replyBytes(true, 1, 0x0c, 0, [0x00, 0xff, 0x00, 0x00, 0x00, 0x00]))!), { min: 0, max: 255 });
  assert.deepEqual(brightnessInfoFromReply(parseFrame(replyBytes(true, 1, 0x0c, 0, [0x00, 0x64, 0x00, 0x00, 0x00, 0x0a]))!), { min: 10, max: 100 });
  assert.equal(brightnessInfoFromReply(parseFrame(replyBytes(true, 1, 0x0c, 0, [0x00, 0x00, 0x00, 0x00, 0x00, 0x00]))!), null);
  assert.equal(brightnessLevelFromReply(parseFrame(replyBytes(false, 1, 0x0c, 1, [0x00, 0x80, 0]))!), 128);
  assert.deepEqual([...setBrightnessLevel(300, 0, 255).subarray(3, 6)], [0x20, 0x00, 0xff], 'fn 2 (0x20), 16-bit level, clamped');
  assert.deepEqual([...setLedControl(true).subarray(3, 5)], [0x80, 1]);
  assert.deepEqual([...setLedControl(false).subarray(3, 5)], [0x80, 0]);
  assert.deepEqual([...setRgbSwControl(3).subarray(3, 7)], [0x50, 0x01, 0x03, 0x04]);
  assert.deepEqual([...setRgbSwControl(0).subarray(3, 7)], [0x50, 0x01, 0x00, 0x00]);
  const rgb = setRgbStaticEffect(1, 1, [0xff, 0x00, 0x80]);
  assert.equal(rgb[0], 0x11);
  assert.equal(functionOf(rgb[3]), 1);
  assert.deepEqual([...rgb.subarray(4, 10)], [1, 1, 0xff, 0x00, 0x80, 0]);
  assert.equal(rgb[16], 1, 'Solaar RGBEffectSetting suffix 0x01 (apply)');
});

/* ---------------------------------------------------------------- firmware & names */

test('0x0003 firmware: entity count and one entity reply, read-only', () => {
  assert.equal(firmwareEntityCount(parseFrame(replyBytes(false, 1, 0x0d, 0, [3, 0, 0]))!), 3);
  // Solaar get_firmware: level nibble, 3-char name, major, minor, 16-bit build.
  const main = firmwareEntityFromReply(parseFrame(replyBytes(true, 1, 0x0d, 1, [0x00, 0x4d, 0x50, 0x4d, 0x32, 0x00, 0x00, 0x12, 0x00, 0x41, 0x42]))!);
  assert.deepEqual(main, { level: 0, name: 'MPM', version: '32.00.B0012', kind: 'firmware' });
  const boot = firmwareEntityFromReply(parseFrame(replyBytes(true, 1, 0x0d, 1, [0x01, 0x42, 0x4c, 0x31, 0x47, 0x00, 0x00, 0x0c, 0x00]))!);
  assert.equal(boot.kind, 'firmware');
  const hw = firmwareEntityFromReply(parseFrame(replyBytes(true, 1, 0x0d, 1, [0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]))!);
  assert.equal(hw.kind, 'hardware');
});

test('names: 0x0005 chunks carry 3 bytes, 0x0007 echoes the offset; decoding trims NUL padding', () => {
  const chunk = parseFrame(replyBytes(false, 1, 0x02, 1, [0x46, 0x61, 0x6b]))!;
  assert.deepEqual([...deviceNameChunk(chunk)], [0x46, 0x61, 0x6b]);
  assert.equal(decodeNameBytes([0x46, 0x61, 0x6b, 0x65, 0x00, 0x00]), 'Fake');
  assert.equal(decodeNameBytes([0x47, 0x35, 0x30, 0x32]), 'G502');
});

test('HID++ 1.0 register read: request id 0x8100 | register on the receiver, 0x2B5 becomes 0x83B5', () => {
  assert.deepEqual([...registerRead(0x02)], [0x10, 0xff, 0x81, 0x02, 0, 0, 0]);
  assert.deepEqual([...registerRead(0x2b5, [0x51])], [0x10, 0xff, 0x83, 0xb5, 0x51, 0, 0]);
  assert.throws(() => registerRead(0x300), /register/);
  assert.throws(() => registerRead(0x02, [1, 2, 3, 4]), /at most 3/);
  // A HID++ 1.0 register error answers with third byte 0x8f and the request id echoed after it.
  const req = parseFrame(registerRead(0x2b5, [0x51]))!;
  const err = parseFrame([0x10, 0xff, 0x8f, 0x83, 0xb5, 0x02, 0])!;
  assert.ok(matchingReply(req, err));
});

/* ---------------------------------------------------------------- transport rule */

test('transport only opens vendor collections (usage page 0xFF00-0xFFFF)', () => {
  const base = { vendorId: 0x046d, productId: 0xc539, path: 'x', interface: 0 };
  assert.equal(isVendorCollection({ ...base, usagePage: 0xff00 }), true);
  assert.equal(isVendorCollection({ ...base, usagePage: 0xff43 }), true);
  assert.equal(isVendorCollection({ ...base, usagePage: 0xffff }), true);
  for (const page of [0x01, 0x0c, 0x00, 0xfeff, undefined]) assert.equal(isVendorCollection({ ...base, usagePage: page }), false);
});

/* ---------------------------------------------------------------- driver gates */

interface FakeOptions {
  features: Record<number, number>;
  dpi?: number;
  /** Y-axis DPI reported by 0x2202 fn 5 (defaults to `dpi`). */
  yDpi?: number;
  /** LOD byte reported by 0x2202 fn 5 (defaults to 2 = high). */
  lod?: number;
  /** Capability byte of 0x2202 fn 1 (bit 0 = Y axis, bit 1 = LOD; defaults to 3). */
  dpiCaps?: number;
  battery?: number;
  rates?: number;
  /** 0x8070 zones; 0 = the feature answers with zero zones. */
  zones?: number;
  /** 0x8040 brightness level (0-255). */
  brightness?: number;
  /** Soft index(es) the receiver reports as connected. */
  receiverConnected?: number[];
}

/** Scripted HID++ device: answers root lookups, reads and writes; records every frame it receives. */
class FakeLink implements HidppLink {
  readonly endpoint = 'fake';
  readonly sent: Uint8Array[] = [];
  constructor(private o: FakeOptions) {}
  private reply(req: HidppFrame, fi: number, fn: number, params: number[], long = req.reportId === 0x11) {
    return parseFrame(replyBytes(long, req.devIndex, fi, fn, params))!;
  }
  private error(req: HidppFrame, code: number) {
    return parseFrame([0x10, req.devIndex, 0xff, req.featureIndex, req.fnSw, code, 0])!;
  }
  private registerReply(req: HidppFrame, params: number[]) {
    const out = [0x11, req.devIndex, req.featureIndex, req.fnSw, ...params];
    while (out.length < 20) out.push(0);
    return parseFrame(out)!;
  }
  async request(bytes: Uint8Array): Promise<HidppFrame> {
    this.sent.push(Uint8Array.from(bytes));
    const req = parseFrame(bytes)!;
    if (req.featureIndex === 0x83 && req.fnSw === 0xb5) {
      // Bolt pairing register (sub 0x50+n) and Unifying pairing register (sub 0x20+n-1) for slot 1.
      const sub = req.params[0] ?? 0;
      if (sub === 0x51) return this.registerReply(req, [0, 0x02, 0x8b, 0xc0, 0, 0, 0]);
      if (sub === 0x20) return this.registerReply(req, [0, 0, 0, 0x40, 0x1b, 0, 0]);
      return parseFrame([0x10, req.devIndex, 0x8f, 0x83, 0xb5, 0x02, 0])!;
    }
    if (req.featureIndex === 0x00) {
      const id = (req.params[0] << 8) | req.params[1];
      if (id === 0xffff) {
        const m = (this.o.receiverConnected ?? [1]).reduce((acc, i) => acc | (1 << (i - 1)), 0);
        return this.reply(req, 0, functionOf(req.fnSw), [m, m, 0]);
      }
      if (id === 0x0000) return this.reply(req, 0, functionOf(req.fnSw), [0x00, 0x00, 0x00]);
      if (id === 0x0020) throw new Error('RESET must never be looked up');
      const idx = this.o.features[id];
      // An absent feature: the device answers the root lookup with error 0x0b, never with an index.
      return idx ? this.reply(req, 0, functionOf(req.fnSw), [idx, 0x00, 0x00]) : this.error(req, 0x0b);
    }
    const F = this.o.features;
    const fn = functionOf(req.fnSw);
    const ok = (params: number[]) => this.reply(req, req.featureIndex, fn, params);
    const longOk = (params: number[]) => this.reply(req, req.featureIndex, fn, params, true);
    const be = (v: number) => [v >> 8, v & 0xff];
    if (req.featureIndex === F[0x0001]) return ok([4, 5, 0]);
    if (req.featureIndex === F[0x0003]) {
      if (fn === 0) return ok([2, 0, 0]);
      // Two entities: main firmware MPM 32.00.B0012 and bootloader BL1 71.00.B000C.
      return longOk(req.params[0] === 0
        ? [0x00, 0x4d, 0x50, 0x4d, 0x32, 0x00, 0x00, 0x12, 0x00, 0x41]
        : [0x01, 0x42, 0x4c, 0x31, 0x47, 0x00, 0x00, 0x0c, 0x00]);
    }
    if (req.featureIndex === F[0x0005]) {
      if (fn === 0) return ok([10, 0, 0]);
      const at = req.params[0] ?? 0;
      return ok([...'Fake Mouse'.slice(at, at + 3).split('').map((s) => s.charCodeAt(0)), 0, 0]);
    }
    if (req.featureIndex === F[0x0007]) {
      if (fn === 0) return ok([8, 0, 0]);
      const at = req.params[0] ?? 0;
      return ok([at, ...'Friendly'.slice(at, at + 3).split('').map((s) => s.charCodeAt(0)), 0]);
    }
    if (req.featureIndex === F[0x1004]) return ok(fn === 1 ? [(this.o.battery ?? 55) & 0xff, 0x04, 0x01] : [0x01, 0x00, 0x3c]);
    if (req.featureIndex === F[0x2201]) {
      if (fn === 1) return longOk([0, ...be(800), ...be(25600), 0, 0]);
      if (fn === 2) return longOk([0, ...be(this.o.dpi ?? 800), ...be(800), 0]);
      return ok([0, 0, 0]);
    }
    if (F[0x2202] && req.featureIndex === F[0x2202]) {
      if (fn === 1) return ok([0, 0, this.o.dpiCaps ?? 0x03]);
      if (fn === 2) return longOk([0, 0, 0, ...be(100), ...be(32000), 0, 0]);
      if (fn === 5) return longOk([0, ...be(this.o.dpi ?? 800), ...be(800), ...be(this.o.yDpi ?? this.o.dpi ?? 800), ...be(800), this.o.lod ?? 2]);
      return ok([0, 0, 0]);
    }
    if (req.featureIndex === F[0x8040]) {
      if (fn === 0) return ok([0x00, 0xff, 0x00, 0x00, 0x00, 0x00]);
      if (fn === 1) return ok([0x00, (this.o.brightness ?? 128) & 0xff, 0]);
      return ok([req.params[0] ?? 0, req.params[1] ?? 0, 0]);
    }
    if (req.featureIndex === F[0x8060]) {
      // Bits 0-3: 1 ms, 2 ms, 3 ms (skipped), 4 ms = 1000, 500, 250 Hz.
      if (fn === 0) return ok([(this.o.rates ?? 0b0000_1111) & 0xff, 0, 0]);
      if (fn === 1) return ok([1, 0, 0]);
      return ok([0, 0, 0]);
    }
    if (F[0x8061] && req.featureIndex === F[0x8061]) {
      if (fn === 1) return ok([0x00, 0b0000_0111, 0]);
      if (fn === 2) return ok([3, 0, 0]);
      return ok([0, 0, 0]);
    }
    if (req.featureIndex === F[0x8070]) {
      if (fn === 0) return ok([(this.o.zones ?? 2) & 0xff, 3, 0]);
      if (fn === 7) return ok([1, 0, 0]);
      return ok([0, 0, 0]);
    }
    if (F[0x8071] && req.featureIndex === F[0x8071]) {
      if (fn === 0) return ok([0xff, 0xff, 1, 0, 0, 0]);
      if (fn === 5) return ok([req.params[0] ?? 1, req.params[1] ?? 3, 0]);
      return ok([0, 0, 0]);
    }
    return this.error(req, 0x07);
  }
  async close(): Promise<void> { /* nothing */ }
}

const FEATURES_ON: Record<number, number> = { 0x0001: 0x01, 0x0005: 0x02, 0x1004: 0x04, 0x2201: 0x07, 0x8060: 0x08, 0x8070: 0x09, 0x0003: 0x0a, 0x8040: 0x0b };
const DEVICE: DetectedHardware = {
  key: '046d:c08b:1', vendorId: 0x046d, productId: 0xc08b, serial: '', product: 'G502 Hero',
  interfaces: [{ vendorId: 0x046d, productId: 0xc08b, path: 'fake', interface: 1, usagePage: 0xff00 }]
};
const FEATURES_PACK: FeatureRef[] = [
  { id: 'mouse.dpi', params: { min: 100, max: 25600, step: 50, minStages: 1, maxStages: 1, colors: false, stages: [{ dpi: 800, color: '#ffffff' }], active: 0 } },
  { id: 'mouse.pollingRate', params: { rates: [125, 500, 1000], default: 1000 } },
  { id: 'lighting.rgb', params: { effects: [{ value: 'off', label: 'Off' }, { value: 'static', label: 'Static' }], default: 'static', colors: 1, speed: true } },
  { id: 'status.battery', params: {} },
  { id: 'status.firmware', params: {} },
  { id: 'device.name', params: {} }
];

function driver(link: FakeLink, experimental: boolean, options: Record<string, unknown> = {}) {
  const ctx: DriverContext = { experimental: () => experimental, log: () => undefined };
  return new LogitechHidppDriver({ id: 'g502-hero', name: 'G502 Hero', model: 'logitech_g502_hero', category: 'mouse', features: FEATURES_PACK }, DEVICE, ctx, parseLogitechHidppOptions(options, 'mouse'), async () => link);
}

/** Frames that are not root lookups (i.e. feature calls, reads or writes). */
const featureCalls = (l: FakeLink) => l.sent.filter((b) => b[2] !== 0x00);
/** Feature index -> feature id for the features this fake enables. */
const FEATURE_ID_BY_INDEX: Record<number, number> = Object.fromEntries(Object.entries(FEATURES_ON).map(([id, index]) => [index, Number(id)]));
/** Functions that change device state, per feature id. Everything else here is a read. */
const SETTER_FNS: Record<number, number[]> = { 0x2201: [3], 0x2202: [6], 0x8040: [2], 0x8060: [2], 0x8061: [3], 0x8070: [3, 8], 0x8071: [1, 5] };
const writes = (l: FakeLink) => featureCalls(l).filter((b) => SETTER_FNS[FEATURE_ID_BY_INDEX[b[2]]]?.includes(functionOf(b[3])) ?? false);

test('driver: reads run without Experimental mode and adopt the device values', async () => {
  const link = new FakeLink({ features: FEATURES_ON, dpi: 1600, battery: 55 });
  const d = driver(link, false);
  await d.connect();
  const s = d.getSettings();
  assert.equal((s.dpi as DpiStagesValue).stages[0].dpi, 1600);
  assert.equal(s.pollingRate, 1000);
  assert.equal(s[`lighting.brightness`], 50);
  assert.equal(d.peekStatus().battery, 55);
  assert.equal(d.peekStatus().charging, true);
  assert.match(String(d.peekStatus().extra.protocol), /HID\+\+ 2\.0 \(4\.5\)/);
  assert.equal(d.peekStatus().extra.deviceName, 'Fake Mouse');
  assert.equal(d.getSettings()['status.firmware'], 'MPM 32.00.B0012');
  assert.equal(link.sent.filter((b) => b[2] === 0x02 && functionOf(b[3]) === 1).length, 4, '10 name bytes read in 3-byte chunks (4 requests)');
  assert.equal(writes(link).length, 0, 'nothing but GET functions is sent');
  for (const b of link.sent) assert.ok(b.length === 7 || b.length === 20, `frame length ${b.length}`);
});

test('driver: Experimental off -> a write is deferred and nothing is sent', async () => {
  const link = new FakeLink({ features: FEATURES_ON });
  const d = driver(link, false);
  await d.connect();
  const before = link.sent.length;
  const r = await d.setSetting('lighting.effect', 'static');
  assert.equal(r.ok, true);
  assert.equal(r.deferred, true);
  assert.equal(link.sent.length, before);
});

test('driver: Experimental on -> DPI, polling rate and lighting are written and clamped', async () => {
  const link = new FakeLink({ features: FEATURES_ON });
  const d = driver(link, true);
  await d.connect();
  const r = await d.setSetting('dpi', { stages: [{ dpi: 999_999, color: '#ffffff' }], active: 0 });
  assert.equal(r.ok, true, r.error);
  // 999999 DPI clamped to the sensor maximum 25600 (0x6400): short report, fn 3, [sensor, X].
  assert.equal(r.written![0], '10 01 07 30 00 64 00');
  const p = await d.setSetting('pollingRate', 500);
  assert.equal(p.ok, true, p.error);
  // 0x8060 setReportRate: a short report carrying the period in ms (500 Hz = 2 ms).
  assert.deepEqual([...link.sent.at(-1)!], [0x10, 0x01, 0x08, 0x20, 2, 0, 0]);
  const n = await d.setSetting('pollingRate', 4000);
  assert.equal(n.ok, false, 'a rate the device does not list is refused');
  await d.setSetting('lighting.color', '#804020');
  const l = await d.setSetting('lighting.effect', 'static');
  assert.equal(l.ok, true, l.error);
  // Two zones, each a long setZoneEffect with the static record and persistency 0.
  assert.equal(l.written!.length, 2);
  const z = link.sent.at(-1)!;
  assert.deepEqual([...z.subarray(0, 5)], [0x11, 0x01, 0x09, 0x30, 1]);
  assert.deepEqual([...z.subarray(5, 9)], [0x01, 0x80, 0x40, 0x20]);
  const b = await d.setSetting('lighting.brightness', 60);
  assert.equal(b.ok, true, b.error);
  // 0x8040 setBrightness: fn 2 (0x20), 16-bit level. 60 % of 0..255 = 153 = 0x0099.
  assert.deepEqual([...link.sent.at(-1)!], [0x10, 0x01, 0x0b, 0x20, 0x00, 0x99, 0]);
  assert.equal(d.peekStatus().connected, true);
  await d.disconnect();
});

test('driver: a 0x8060 list with no whole frequency falls back to the pack rates', async () => {
  const d = driver(new FakeLink({ features: FEATURES_ON, rates: 0b0000_0100 }), false);
  await d.connect();
  assert.deepEqual(d.describe().find((x) => x.key === 'pollingRate')?.options?.map((o) => o.value), [125, 500, 1000]);
});

test('driver: a device without a lighting feature reports that instead of sending', async () => {
  const withoutLight = { ...FEATURES_ON }; delete (withoutLight as Record<number, number>)[0x8070];
  const d = driver(new FakeLink({ features: withoutLight }), true);
  await d.connect();
  const r = await d.setSetting('lighting.effect', 'static');
  assert.equal(r.ok, false);
  assert.match(r.error!, /no lighting feature/);
});

test('driver: unexpected report ids and features never reach the device', async () => {
  const link = new FakeLink({ features: FEATURES_ON });
  const d = driver(link, true);
  await d.connect();
  for (const b of link.sent) assert.ok(b[0] === 0x10 || b[0] === 0x11, `report id ${b[0]}`);
  // Only the pack's features (plus ROOT) are looked up.
  for (const b of link.sent) if (b[2] === 0 && functionOf(b[3]) === 0) {
    const id = (b[4] << 8) | b[5];
    // The driver probes both DPI features, both report-rate features and both lighting features.
    const alternate = id === 0x0007 || id === 0x2202 || id === 0x8061 || id === 0x8071 || id === 0x1000 || id === 0x1001;
    assert.ok(FEATURES_ON[id] !== undefined || alternate || id === 0x0000, `unexpected feature lookup 0x${id.toString(16)}`);
    assert.notEqual(id, 0x0020, 'RESET is never looked up');
  }
  assert.equal(RECEIVER_INDEX, 0xff);
});

test('driver: a receiver pack finds the connected device index', async () => {
  const link = new FakeLink({ features: FEATURES_ON, receiverConnected: [2] });
  const d = driver(link, false, { wireless: true });
  await d.connect();
  assert.equal(d.peekStatus().extra.deviceIndex, 2);
  // The first frame is the receiver question (0xff 0xff); the device is then confirmed at the index it reported.
  const first = link.sent[0];
  assert.deepEqual([...first], [0x10, 0xff, 0x00, 0x00, 0xff, 0xff, 0x00]);
  assert.deepEqual([...link.sent[1]], [0x10, 0x02, 0x00, 0x00, 0x00, 0x01, 0x00]);
  assert.equal(d.peekStatus().connected, true);
});

test('driver: 0x2202 extended DPI is read and written with the long [sensor, X, Y, LOD] layout', async () => {
  const features = { ...FEATURES_ON };
  delete (features as Record<number, number>)[0x2201];
  (features as Record<number, number>)[0x2202] = 0x0d;
  const link = new FakeLink({ features, dpi: 1600 });
  const d = driver(link, true);
  await d.connect();
  assert.equal((d.getSettings().dpi as DpiStagesValue).stages[0].dpi, 1600, 'read from fn 5, not fn 3');
  const r = await d.setSetting('dpi', { stages: [{ dpi: 4000, color: '#ffffff' }], active: 0 });
  assert.equal(r.ok, true, r.error);
  // fn 6 (0x60), [sensor 0, X hi,lo, Y hi,lo, LOD 2]: symmetric axes follow X, the device's LOD is preserved.
  assert.equal(r.written![0], '11 01 0d 60 00 0f a0 0f a0 02 00 00 00 00 00 00 00 00 00 00');
  assert.equal(link.sent.filter((b) => b[2] === 0x0d && functionOf(b[3]) === 1).length > 0, true, 'capabilities read');
  // The Y range was requested with direction 1 after the capability bit said the device reports a Y axis.
  assert.ok(link.sent.some((b) => b[2] === 0x0d && functionOf(b[3]) === 2 && b[4] === 0 && b[5] === 1), 'Y DPI list read');
});

test('driver: 0x2202 lift-off is read and written with the current X/Y, preserving an independent Y', async () => {
  const features = { ...FEATURES_ON };
  delete (features as Record<number, number>)[0x2201];
  (features as Record<number, number>)[0x2202] = 0x0d;
  const pack: FeatureRef[] = [
    { id: 'mouse.dpi', params: { min: 100, max: 32000, step: 50, minStages: 1, maxStages: 1, colors: false, stages: [{ dpi: 800, color: '#ffffff' }], active: 0 } },
    { id: 'mouse.liftOff', params: { options: [{ value: 1, label: 'Low' }, { value: 2, label: 'Medium' }, { value: 3, label: 'High' }], default: 2 } }
  ];
  const link = new FakeLink({ features, dpi: 1600, yDpi: 1200, lod: 1 });
  const ctx: DriverContext = { experimental: () => true, log: () => undefined };
  const d = new LogitechHidppDriver({ id: 'superlight', name: 'Superlight', model: 'logitech_superlight', category: 'mouse', features: pack }, DEVICE, ctx, parseLogitechHidppOptions({}, 'mouse'), async () => link);
  await d.connect();
  assert.equal((d.getSettings().dpi as DpiStagesValue).stages[0].dpi, 1600);
  assert.equal(d.getSettings().liftOff, 2, 'LOD byte 1 (medium) maps to option 2');
  assert.equal(d.describe().find((x) => x.key === 'liftOff')?.hidden, undefined, 'the control is shown when the capability bit is set');

  const lod = await d.setSetting('liftOff', 3);
  assert.ok(lod.ok, lod.error);
  // [sensor 0, X 1600, Y 1200, LOD 2]: writing LOD keeps both axes as the device reported them.
  assert.deepEqual([...link.sent.filter((b) => b[2] === 0x0d && functionOf(b[3]) === 6).at(-1)!.subarray(4, 10)], [0, 0x06, 0x40, 0x04, 0xb0, 2]);

  const dpi = await d.setSetting('dpi', { stages: [{ dpi: 4000, color: '#ffffff' }], active: 0 });
  assert.ok(dpi.ok, dpi.error);
  // Independent Y is preserved; the LOD written just before is preserved too.
  assert.deepEqual([...link.sent.filter((b) => b[2] === 0x0d && functionOf(b[3]) === 6).at(-1)!.subarray(4, 10)], [0, 0x0f, 0xa0, 0x04, 0xb0, 2]);

  const bad = await d.setSetting('liftOff', 9);
  assert.equal(bad.ok, false);
  assert.match(bad.error ?? '', /1 \(low\), 2 \(medium\) or 3 \(high\)/);
  await d.disconnect();
});

test('driver: lift-off is hidden and refused when 0x2202 lacks the LOD capability, or when only 0x2201 exists', async () => {
  const limited = { ...FEATURES_ON };
  delete (limited as Record<number, number>)[0x2201];
  (limited as Record<number, number>)[0x2202] = 0x0d;
  const pack: FeatureRef[] = [
    { id: 'mouse.dpi', params: { min: 100, max: 32000, step: 50, minStages: 1, maxStages: 1, colors: false, stages: [{ dpi: 800, color: '#ffffff' }], active: 0 } },
    { id: 'mouse.liftOff', params: { options: [1, 2, 3], default: 2 } }
  ];
  const ctx: DriverContext = { experimental: () => true, log: () => undefined };
  const noLod = new FakeLink({ features: limited, dpi: 1600, dpiCaps: 0x01 }); // Y axis only
  const d1 = new LogitechHidppDriver({ id: 'x', name: 'X', model: 'logitech_x', category: 'mouse', features: pack }, DEVICE, ctx, parseLogitechHidppOptions({}, 'mouse'), async () => noLod);
  await d1.connect();
  assert.equal(d1.describe().find((x) => x.key === 'liftOff')?.hidden, true, 'no LOD bit: the control is hidden');
  const r1 = await d1.setSetting('liftOff', 2);
  assert.equal(r1.ok, false);
  assert.match(r1.error ?? '', /capability bit 1/);
  assert.equal(noLod.sent.filter((b) => b[2] === 0x0d && functionOf(b[3]) === 6).length, 0, 'nothing is written');
  await d1.disconnect();

  const classicOnly = { ...FEATURES_ON }; // 0x2201 only
  const d2 = new LogitechHidppDriver({ id: 'y', name: 'Y', model: 'logitech_y', category: 'mouse', features: pack }, DEVICE, ctx, parseLogitechHidppOptions({}, 'mouse'), async () => new FakeLink({ features: classicOnly, dpi: 1600 }));
  await d2.connect();
  assert.equal(d2.describe().find((x) => x.key === 'liftOff')?.hidden, true);
  const r2 = await d2.setSetting('liftOff', 2);
  assert.equal(r2.ok, false);
  assert.match(r2.error ?? '', /needs HID\+\+ feature 0x2202/);
  await d2.disconnect();
});


test('driver: 0x8071-only lighting offers and writes a static colour with the apply byte', async () => {
  const features = { ...FEATURES_ON };
  delete (features as Record<number, number>)[0x8070];
  (features as Record<number, number>)[0x8071] = 0x0e;
  const link = new FakeLink({ features });
  const d = driver(link, true);
  await d.connect();
  const effect = d.describe().find((x) => x.key === 'lighting.effect');
  assert.deepEqual(effect?.options?.map((o) => o.value), ['off', 'static'], '0x8071 only takes a static colour');
  await d.setSetting('lighting.color', '#00ff40');
  const r = await d.setSetting('lighting.effect', 'static');
  assert.equal(r.ok, true, r.error);
  const frames = link.sent.filter((b) => b[2] === 0x0e);
  // SW control (fn 5, mode 3) then setEffect (fn 1) with cluster 0, static ID 1, RGB and apply 1.
  assert.deepEqual([...frames.find((b) => functionOf(b[3]) === 5)!], [0x10, 0x01, 0x0e, 0x50, 0x01, 0x03, 0x04]);
  const set = frames.find((b) => functionOf(b[3]) === 1)!;
  assert.deepEqual([...set.subarray(4, 9)], [0, 1, 0x00, 0xff, 0x40]);
  assert.equal(set[16], 1, 'apply/persistency byte');
  await d.disconnect();
  // Release is best effort after the claim.
  assert.ok(link.sent.some((b) => b[2] === 0x0e && functionOf(b[3]) === 5 && b[5] === 0x00));
});

test('driver: 0x0007 friendly name is the fallback when 0x0005 is absent', async () => {
  const features = { ...FEATURES_ON };
  delete (features as Record<number, number>)[0x0005];
  (features as Record<number, number>)[0x0007] = 0x0c;
  const d = driver(new FakeLink({ features }), false);
  await d.connect();
  assert.equal(d.getSettings()['status.deviceName'], 'Friendly');
});

test('packs: every Logitech builtin HID++ pack is accepted by the driver descriptors', () => {
  const root = join(process.cwd(), 'devices', 'logitech');
  const seen = new Set<string>();
  let checked = 0;
  for (const name of readdirSync(root)) {
    const file = join(root, name, 'device.json');
    let raw: string;
    try { raw = readFileSync(file, 'utf8'); } catch { continue; }
    const pack = JSON.parse(raw) as {
      id: string; category: 'mouse' | 'keyboard'; usb: Array<{ productId: string; role?: string }>;
      driver: { type: string; id?: string; options?: Record<string, unknown> }; features?: FeatureRef[];
    };
    if (pack.driver.type !== 'builtin' || pack.driver.id !== 'builtin:logitech-hidpp') continue;
    checked++;
    for (const u of pack.usb) {
      assert.equal(seen.has(u.productId), false, `${name}: duplicate product id ${u.productId}`);
      seen.add(u.productId);
    }
    if (pack.usb.some((u) => u.role === 'dongle')) assert.equal(pack.driver.options?.wireless, true, `${name}: receiver packs set options.wireless`);
    const ident = { id: pack.id, name: pack.id, model: `logitech_${pack.id}`, category: pack.category, features: pack.features ?? [] };
    const ctx: DriverContext = { experimental: () => false, log: () => undefined };
    const hw: DetectedHardware = {
      key: `046d:fake:${pack.id}`, vendorId: 0x046d, productId: 1, serial: '', product: pack.id,
      interfaces: [{ vendorId: 0x046d, productId: 1, path: 'fake', interface: 1, usagePage: 0xff00 }]
    };
    const d = new LogitechHidppDriver(ident, hw, ctx, parseLogitechHidppOptions(pack.driver.options, pack.category));
    const keys = d.describe().map((x) => x.key);
    const expected = expandFeatures(pack.features ?? [], { category: pack.category }).descriptors.map((x) => x.key);
    assert.deepEqual(keys, expected, `${name}: driver descriptors match the pack`);
    const dpi = pack.features?.find((f) => f.id === 'mouse.dpi')?.params as { min: number; max: number; step: number } | undefined;
    if (dpi) { assert.ok(dpi.max >= dpi.min, `${name}: DPI max >= min`); assert.ok(dpi.step > 0, `${name}: DPI step`); }
  }
  assert.ok(checked >= 20, `checked ${checked} Logitech packs`);
});

test('driver: Bolt/Unifying receivers enumerate the paired device through HID++ 1.0 registers', async () => {
  const bolt = new FakeLink({ features: FEATURES_ON });
  const b = driver(bolt, false, { wireless: true, receiver: 'bolt' });
  await b.connect();
  assert.equal(b.peekStatus().extra.deviceIndex, 1);
  assert.equal(b.peekStatus().connection, 'wireless');
  // First frame: HID++ 1.0 pairing register 0x2B5, sub 0x50+1 = 0x51, on receiver 0xff.
  assert.deepEqual([...bolt.sent[0]], [0x10, 0xff, 0x83, 0xb5, 0x51, 0, 0]);
  assert.deepEqual([...bolt.sent[1]], [0x10, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00]);

  const unifying = new FakeLink({ features: FEATURES_ON });
  const u = driver(unifying, false, { wireless: true, receiver: 'unifying' });
  await u.connect();
  assert.equal(u.peekStatus().extra.deviceIndex, 1);
  assert.deepEqual([...unifying.sent[0]], [0x10, 0xff, 0x83, 0xb5, 0x20, 0, 0], 'Unifying slot 1 is sub 0x20+n-1');
});

test('driver: a Bolt receiver with no paired device reports unavailable instead of throwing', async () => {
  // Every register read fails at the transport level.
  const offline: HidppLink = { endpoint: 'offline', request: async () => { throw new Error('no receiver'); }, close: async () => undefined };
  const ctx: DriverContext = { experimental: () => false, log: () => undefined };
  const d = new LogitechHidppDriver({ id: 'bolt', name: 'Bolt', model: 'bolt', category: 'mouse', features: FEATURES_PACK }, DEVICE, ctx, parseLogitechHidppOptions({ wireless: true, receiver: 'bolt' }, 'mouse'), async () => offline);
  await d.connect();
  assert.equal(d.peekStatus().connected, true);
  assert.match(String(d.peekStatus().extra.control), /unavailable/);
});

test('factory: needs the vendor collection and refuses bad options', () => {
  const [f] = logitechHidppFactories({ id: 'x', name: 'X', model: 'x', category: 'mouse', features: [] }, [{ vendorId: 0x046d, productId: 0xc08b }], parseLogitechHidppOptions({}, 'mouse'));
  assert.equal(f.detect(DEVICE), true);
  assert.equal(f.detect({ ...DEVICE, interfaces: [{ ...DEVICE.interfaces[0], usagePage: 0x01 }] }), false);
  assert.throws(() => parseLogitechHidppOptions({ deviceIndex: 9 }, 'mouse'), /1-6/);
  assert.throws(() => parseLogitechHidppOptions({ wireless: 'yes' }, 'mouse'), /wireless/);
  assert.deepEqual(logitechHidppFactories({ id: 'x', name: 'X', model: 'x', category: 'mouse', features: [] }, [{ vendorId: 0x1532, productId: 1 }], parseLogitechHidppOptions({}, 'mouse')), []);
});
