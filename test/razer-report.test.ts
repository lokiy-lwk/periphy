// Razer 90-byte report framing and command builders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REGION, REPORT_SIZE, ARGS_MAX, buildReport, checksum, dpiFromReply, hexToRgb, isForbidden, parseReply, setBrightness, setDpi,
  setEffect, setPollingRate, answers, GET_FIRMWARE, GET_BATTERY, GET_CHARGING, GET_DPI_STAGES, GET_POLLING2, MAX_DPI_STAGES,
  POLLING2_CODES, batteryFromReply, brightnessFromReply, chargingFromReply, dpiStagesFromReply, getBrightness,
  polling2FromReply, setDpiStages, setPollingRate2, GET_LIFT_OFF, SENSOR_STATE, liftOffFromReply, setLiftOff, setSensorState
} from '../src/main/devices/razer/report';

test('frame layout and XOR checksum over bytes 2..87', () => {
  const r = buildReport(0x1f, setEffect(REGION.logo, { kind: 'static', color: [0xff, 0x00, 0x80] }));
  assert.equal(r.length, REPORT_SIZE);
  assert.equal(r[1], 0x1f);
  assert.deepEqual([r[5], r[6], r[7]], [9, 0x0f, 0x02]);
  assert.deepEqual([...r.subarray(8, 17)], [1, 4, 1, 0, 0, 1, 0xff, 0x00, 0x80]);
  let x = 0; for (let i = 2; i < 88; i++) x ^= r[i];
  assert.equal(r[88], x);
  assert.equal(checksum(r), r[88]);
  assert.equal(r[89], 0);
});

test('short effects are padded to 6 data bytes; breathing variants', () => {
  assert.equal(buildReport(0, setEffect(REGION.all, { kind: 'spectrum' }))[5], 6);
  assert.deepEqual(setEffect(1, { kind: 'breathing', colors: [] }).args.slice(3, 6), [3, 0, 0]);
  const dual = setEffect(1, { kind: 'breathing', colors: [[1, 2, 3], [4, 5, 6]] });
  assert.deepEqual(dual.args.slice(3), [2, 0, 2, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(setEffect(1, { kind: 'wave', direction: 2 }).args, [1, 1, 4, 2, 0x28]);
});

test('reply parsing: status, checksum, request matching', () => {
  const req = buildReport(0x3f, GET_FIRMWARE);
  const rep = Uint8Array.from(req); rep[0] = 2; rep[8] = 1; rep[9] = 3; rep[88] = checksum(rep);
  const p = parseReply(rep);
  assert.equal(p.status, 'ok');
  assert.ok(p.checksumOk && answers(req, p));
  rep[1] = 0x10;
  assert.equal(answers(req, parseReply(rep)), false);
});

test('DPI, polling and brightness encodings with clamping', () => {
  assert.deepEqual(setDpi(1600).args, [1, 0x06, 0x40, 0x06, 0x40, 0, 0]);
  assert.deepEqual(setDpi(99999, 50, 1, 20000).args.slice(1, 5), [0x4e, 0x20, 0x00, 0x64]);
  const rep = new Uint8Array(REPORT_SIZE); rep[9] = 0x0c; rep[10] = 0x80; rep[11] = 0x03; rep[12] = 0x20;
  assert.deepEqual(dpiFromReply(parseReply(rep)), { x: 3200, y: 800 });
  assert.deepEqual(setPollingRate(500).args, [2]);
  assert.throws(() => setPollingRate(250), /unsupported/);
  assert.equal(setBrightness(0, 100).args[2], 255);
  assert.equal(setBrightness(0, 50).args[2], 127);
  assert.equal(setBrightness(0, 999).args[2], 255);
  assert.equal(setBrightness(0, -5).args[2], 0);

  assert.deepEqual(getBrightness(4).args, [1, 4, 0]);
  const bright = new Uint8Array(REPORT_SIZE); bright[0] = 2; bright[6] = 0x0f; bright[7] = 0x84; bright[10] = 204;
  assert.equal(brightnessFromReply(parseReply(bright)), 80);
});

test('colours and forbidden commands', () => {
  assert.deepEqual(hexToRgb('#00ff66'), [0, 255, 0x66]);
  assert.throws(() => hexToRgb('red'));
  assert.equal(isForbidden({ cls: 0, id: 4, args: [3, 0] }), true);
  assert.equal(isForbidden(setDpi(800)), false);
});

import { RAZER_KEY_MATRIX, RAZER_LAPTOP_KEY_MATRIX_COMMON, RAZER_LAPTOP_KEY_MATRIX_SPACEBAR, SHOW_CUSTOM_FRAME, perKeyCommands, setFrameRow } from '../src/main/devices/razer/report';
import { FULL_KEYS, TKL_KEYS } from '../src/renderer/src/components/art/keyboard-layout';

test('per-key: frame rows of the 6x22 matrix carry only the used columns, then the custom-frame effect', () => {
  const cmds = perKeyCommands({ w: '#ff0000', esc: '#00ff00', numenter: '#0000ff' }, '#101010', 6, 22);
  assert.equal(cmds.length, 7);
  assert.deepEqual(cmds[6], SHOW_CUSTOM_FRAME);
  const [wr, wc] = RAZER_KEY_MATRIX.w;
  const row = cmds[wr];
  // Row 2 spans columns 1..21 (column 0 is the macro-key column).
  assert.deepEqual(row.args.slice(0, 5), [0, 0, wr, 1, 21]);
  assert.deepEqual(row.args.slice(5 + (wc - 1) * 3, 8 + (wc - 1) * 3), [255, 0, 0]);
  assert.deepEqual(row.args.slice(5, 8), [16, 16, 16], 'unpainted LEDs get the fill colour');
  // Row 0 stops at the last function-row key (pause at column 17).
  assert.deepEqual(cmds[0].args.slice(2, 5), [0, 1, 17]);
  assert.ok(cmds.every((c) => c.args.length <= 80));
  // TKL boards drop the numpad columns, and row 3 stops at the Enter key.
  const tkl = perKeyCommands({}, '#000000', 6, 18);
  assert.equal(tkl[0].args.length, 5 + 17 * 3);
  assert.deepEqual(tkl[3].args.slice(2, 5), [3, 1, 14]);
  assert.throws(() => setFrameRow(0, 0, Array.from({ length: 26 }, () => [0, 0, 0] as [number, number, number])));
});

test('per-key: every mapped key exists in the layout, no two keys share an LED', () => {
  const ids = new Set(FULL_KEYS.map((k) => k.id));
  const seen = new Set<string>();
  for (const [id, [r, c]] of Object.entries(RAZER_KEY_MATRIX)) {
    assert.ok(ids.has(id), id);
    assert.ok(r < 6 && c < 22, id);
    assert.ok(!seen.has(`${r}:${c}`), `${id} collides`);
    seen.add(`${r}:${c}`);
  }
  assert.ok(Object.keys(RAZER_KEY_MATRIX).length >= 100);
});

test('laptop per-key map: 6x16 positions from OpenRGB, common and spacebar variants', () => {
  const tkl = new Set(TKL_KEYS.map((k) => k.id));
  for (const [layout, matrix] of [['common', RAZER_LAPTOP_KEY_MATRIX_COMMON], ['spacebar', RAZER_LAPTOP_KEY_MATRIX_SPACEBAR]] as const) {
    const seen = new Set<string>();
    for (const [id, [r, c]] of Object.entries(matrix)) {
      assert.ok(tkl.has(id) || id === 'power', `${layout}: ${id} is not a keyboard key`);
      assert.ok(r >= 0 && r < 6 && c >= 1 && c < 16, `${layout}: ${id} at ${r}:${c}`);
      assert.ok(!seen.has(`${r}:${c}`), `${layout}: ${id} collides`);
      seen.add(`${r}:${c}`);
    }
    assert.deepEqual(matrix.esc, [0, 1]);
    assert.deepEqual(matrix.f1, [0, 2]);
    assert.deepEqual(matrix.del, [0, 14]);
    assert.deepEqual(matrix.w, [2, 3]);
    assert.deepEqual(matrix.enter, [3, 15]);
    assert.deepEqual(matrix.rshift, [4, 15]);
    assert.deepEqual(matrix.down, [5, 15]);
    assert.ok(!Object.values(matrix).some(([, c]) => c === 0), `${layout}: column 0 is empty`);
  }
  assert.equal(RAZER_LAPTOP_KEY_MATRIX_COMMON.space, undefined);
  assert.deepEqual(RAZER_LAPTOP_KEY_MATRIX_SPACEBAR.space, [5, 7]);
});

test('battery and charging probes (class 0x07)', () => {
  const bat = buildReport(0x1f, GET_BATTERY);
  assert.deepEqual([bat[5], bat[6], bat[7]], [2, 0x07, 0x80]);
  assert.equal(bat[88], checksum(bat));
  const chg = buildReport(0x1f, GET_CHARGING);
  assert.deepEqual([chg[5], chg[6], chg[7]], [2, 0x07, 0x84]);

  const reply = (byte: number) => {
    const r = new Uint8Array(REPORT_SIZE); r[0] = 2; r[6] = 0x07; r[7] = 0x80; r[9] = byte;
    return parseReply(r);
  };
  assert.equal(batteryFromReply(reply(255)), 100);
  assert.equal(batteryFromReply(reply(128)), 50);
  assert.equal(batteryFromReply(reply(0)), 0);
  assert.equal(chargingFromReply(reply(1)), true);
  assert.equal(chargingFromReply(reply(0)), false);
});

test('DPI stage list: 0x04/0x06 layout, clamping, and reply decoding', () => {
  const c = setDpiStages([{ dpi: 800 }, { dpi: 1600 }], 1);
  assert.equal(c.size, 0x26);
  assert.deepEqual(c.args, [1, 2, 2, 0, 0x03, 0x20, 0x03, 0x20, 0, 0, 1, 0x06, 0x40, 0x06, 0x40, 0, 0]);
  assert.equal(buildReport(0x1f, c)[6], 0x04);
  assert.equal(buildReport(0x1f, c)[7], 0x06);

  // Out-of-range DPI clamps, active index is bounded to the list.
  assert.deepEqual(setDpiStages([{ dpi: 99999 }], 9, 1, 20000).args.slice(1, 3), [1, 1]);
  assert.deepEqual(setDpiStages([{ dpi: 99999 }], 0, 1, 20000).args.slice(4, 6), [0x4e, 0x20]);
  assert.deepEqual(setDpiStages([{ dpi: 50 }], 0, 1, 20000).args.slice(4, 6), [0x00, 0x64]);
  // X and Y can differ.
  assert.deepEqual(setDpiStages([{ dpi: 800, y: 1200 }], 0).args.slice(4, 8), [0x03, 0x20, 0x04, 0xb0]);
  assert.throws(() => setDpiStages([]), /DPI stages/);
  assert.throws(() => setDpiStages(Array.from({ length: MAX_DPI_STAGES + 1 }, () => ({ dpi: 800 }))), /DPI stages/);

  assert.equal(buildReport(0x1f, GET_DPI_STAGES)[5], 0x26);
  assert.deepEqual(GET_DPI_STAGES.args, [1]);

  const reply = new Uint8Array(REPORT_SIZE);
  reply[0] = 2; reply[6] = 0x04; reply[7] = 0x86;
  reply.set([1, 2, 2, 0, 0x03, 0x20, 0x03, 0x20, 0, 0, 1, 0x06, 0x40, 0x06, 0x40, 0, 0], 8);
  const decoded = dpiStagesFromReply(parseReply(reply));
  assert.deepEqual(decoded.stages, [{ dpi: 800, y: 800 }, { dpi: 1600, y: 1600 }]);
  assert.equal(decoded.active, 1);

  const empty = new Uint8Array(REPORT_SIZE); empty[0] = 2; empty[6] = 0x04; empty[7] = 0x86;
  assert.deepEqual(dpiStagesFromReply(parseReply(empty)), { stages: [], active: 0 });
});

test('hyper-polling: 0x00/0x40 bitmap, 0x00/0xc0 read, code table', () => {
  assert.deepEqual(Object.entries(POLLING2_CODES).sort((a, b) => b[0] - a[0]).map(([hz, code]) => [Number(hz), code]),
    [[8000, 0x01], [4000, 0x02], [2000, 0x04], [1000, 0x08], [500, 0x10], [250, 0x20], [125, 0x40]]);
  assert.deepEqual(setPollingRate2(8000, 0x00).args, [0, 0x01]);
  assert.deepEqual(setPollingRate2(500, 0x01).args, [1, 0x10]);
  assert.equal(setPollingRate2(125).size, 2);
  assert.throws(() => setPollingRate2(333), /unsupported/);
  const frame = buildReport(0x1f, setPollingRate2(4000, 0x01));
  assert.deepEqual([frame[5], frame[6], frame[7]], [2, 0x00, 0x40]);

  assert.deepEqual([GET_POLLING2.cls, GET_POLLING2.id], [0x00, 0xc0]);
  const reply = new Uint8Array(REPORT_SIZE); reply[0] = 2; reply[6] = 0x00; reply[7] = 0xc0;
  reply[8] = 0x00; reply[9] = 0x08;
  assert.equal(polling2FromReply(parseReply(reply)), 1000);
  reply[9] = 0x55;
  assert.equal(polling2FromReply(parseReply(reply)), null);
});

test('sensor / lift-off (class 0x0B): state first, symmetric 1-3 mm lift, read decoder', () => {
  assert.deepEqual(setSensorState(SENSOR_STATE.fixedDistance), { cls: 0x0b, id: 0x03, args: [0, 0x04, 0], size: 3 });
  assert.deepEqual(setLiftOff(1), { cls: 0x0b, id: 0x0b, args: [0, 0x04, 1, 0], size: 4 });
  assert.deepEqual(setLiftOff(3).args, [0, 0x04, 1, 2]);
  assert.throws(() => setLiftOff(4), /1, 2 or 3 mm/);
  assert.throws(() => setLiftOff(0), /1, 2 or 3 mm/);
  assert.deepEqual(GET_LIFT_OFF, { cls: 0x0b, id: 0x8b, args: [0, 0x04], size: 2 });

  const reply = (mode: number, height: number) => {
    const r = new Uint8Array(REPORT_SIZE); r[0] = 2; r[6] = 0x0b; r[7] = 0x8b; r[10] = mode; r[11] = height;
    return parseReply(r);
  };
  assert.equal(liftOffFromReply(reply(1, 0)), 1);
  assert.equal(liftOffFromReply(reply(1, 2)), 3);
  assert.equal(liftOffFromReply(reply(0, 0)), null, 'mode 0 is not a fixed distance');
  assert.equal(liftOffFromReply(reply(1, 3)), null, 'height outside 1-3 mm');
  // The 90-byte frame guard still applies to the new commands.
  const frame = buildReport(0x1f, setLiftOff(2));
  assert.equal(frame.length, REPORT_SIZE);
  assert.deepEqual([frame[5], frame[6], frame[7]], [4, 0x0b, 0x0b]);
  assert.equal(frame[88], checksum(frame));
  assert.equal(isForbidden(setLiftOff(2)), false);
});

test('frame limits and malformed replies', () => {
  assert.throws(() => buildReport(0, { cls: 0, id: 0, args: Array.from({ length: ARGS_MAX + 1 }, () => 0) }), /max 80/);
  assert.throws(() => parseReply(new Uint8Array(REPORT_SIZE - 1)), /expected 90/);
  const r = new Uint8Array(REPORT_SIZE); r[0] = 0x7f;
  const p = parseReply(r);
  assert.equal(p.status, 'unknown');
  assert.equal(p.checksumOk, checksum(r) === r[88]);
});

import {
  SHOW_STANDARD_CUSTOM_FRAME, STANDARD_EFFECT, STANDARD_LED, getStandardBrightness, getStandardLedEffect,
  setStandardBrightness, setStandardEffect, setStandardFrameRow, standardBrightnessFromReply, standardLedEffectFromReply
} from '../src/main/devices/razer/report';

test('standard matrix: effect ids and payload sizes differ from the extended family', () => {
  // Same values the extended family uses for other meanings must not leak into the standard command.
  assert.deepEqual(STANDARD_EFFECT, { off: 0x00, wave: 0x01, reactive: 0x02, breathing: 0x03, spectrum: 0x04, custom: 0x05, static: 0x06 });
  assert.deepEqual(STANDARD_LED, { backlight: 0x05, logo: 0x04 });

  const off = setStandardEffect({ kind: 'off' });
  assert.deepEqual([off.cls, off.id, off.args, off.size], [0x03, 0x0a, [0x00], 0x01]);
  assert.deepEqual(setStandardEffect({ kind: 'static', color: [0xff, 0x00, 0x80] }),
    { cls: 0x03, id: 0x0a, args: [0x06, 0xff, 0x00, 0x80], size: 0x04 });
  assert.deepEqual(setStandardEffect({ kind: 'spectrum' }), { cls: 0x03, id: 0x0a, args: [0x04], size: 0x01 });
  assert.deepEqual(setStandardEffect({ kind: 'wave', direction: 2 }), { cls: 0x03, id: 0x0a, args: [0x01, 2], size: 0x02 });
  assert.deepEqual(setStandardEffect({ kind: 'wave', direction: 9 }).args, [0x01, 2]);
  assert.deepEqual(setStandardEffect({ kind: 'reactive', color: [1, 2, 3], speed: 4 }),
    { cls: 0x03, id: 0x0a, args: [0x02, 4, 1, 2, 3], size: 0x05 });
  assert.deepEqual(setStandardEffect({ kind: 'reactive', color: [1, 2, 3], speed: 9 }).args, [0x02, 4, 1, 2, 3]);
});

test('standard matrix: breathing variants are padded to 8 data bytes', () => {
  assert.deepEqual(setStandardEffect({ kind: 'breathing', colors: [[1, 2, 3]] }),
    { cls: 0x03, id: 0x0a, args: [0x03, 1, 1, 2, 3, 0, 0, 0], size: 0x08 });
  assert.deepEqual(setStandardEffect({ kind: 'breathing', colors: [[1, 2, 3], [4, 5, 6]] }).args,
    [0x03, 2, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(setStandardEffect({ kind: 'breathing', colors: [] }).args, [0x03, 3, 0, 0, 0, 0, 0, 0]);
});

test('standard matrix: frame rows, custom-frame switch and brightness/effect decoders', () => {
  const row = setStandardFrameRow(2, 0, Array.from({ length: 16 }, (_, i) => [i, i, i] as [number, number, number]));
  assert.deepEqual([row.cls, row.id, row.size], [0x03, 0x0b, 0x46]);
  assert.deepEqual(row.args.slice(0, 4), [0xff, 2, 0, 15]);
  assert.equal(row.args.length, 4 + 16 * 3);
  assert.throws(() => setStandardFrameRow(0, 0, Array.from({ length: 23 }, () => [0, 0, 0] as [number, number, number])), /1 to 22/);
  assert.deepEqual(SHOW_STANDARD_CUSTOM_FRAME, { cls: 0x03, id: 0x0a, args: [0x05, 0x00], size: 0x02 });

  const set = setStandardBrightness(50, STANDARD_LED.logo);
  assert.deepEqual([set.cls, set.id, set.args, set.size], [0x03, 0x03, [1, 0x04, 127], 3]);
  assert.equal(setStandardBrightness(999).args[2], 255);
  assert.deepEqual([getStandardBrightness().cls, getStandardBrightness().id, getStandardBrightness().args], [0x03, 0x83, [1, 5]]);

  const bright = new Uint8Array(REPORT_SIZE); bright[0] = 2; bright[6] = 0x03; bright[7] = 0x83; bright[10] = 204;
  assert.equal(standardBrightnessFromReply(parseReply(bright)), 80);
  const effect = new Uint8Array(REPORT_SIZE); effect[0] = 2; effect[6] = 0x03; effect[7] = 0x82; effect[10] = 2;
  assert.deepEqual([getStandardLedEffect().id, standardLedEffectFromReply(parseReply(effect))], [0x82, 2]);
});

test('standard per-key: bounded 0x03/0x0B rows on the 6x16 laptop map plus the custom-frame switch', () => {
  const cmds = perKeyCommands({ w: '#ff0000' }, '#101010', 6, 16, 'standard');
  assert.equal(cmds.length, 7);
  assert.deepEqual(cmds.at(-1), SHOW_STANDARD_CUSTOM_FRAME);
  assert.ok(cmds.slice(0, 6).every((c) => c.cls === 0x03 && c.id === 0x0b && c.size === 0x46));
  for (let r = 0; r < 6; r++) {
    // Every 6x16 laptop row starts at column 1 and stops at column 15.
    assert.deepEqual(cmds[r].args.slice(0, 4), [0xff, r, 1, 15]);
    assert.equal(cmds[r].args.length, 4 + 15 * 3);
  }
  // W is at row 2, column 3; column 1 (the empty LED column) keeps the fill colour.
  const [wr, wc] = RAZER_LAPTOP_KEY_MATRIX_SPACEBAR.w;
  assert.deepEqual(cmds[wr].args.slice(4 + (wc - 1) * 3, 7 + (wc - 1) * 3), [255, 0, 0]);
  assert.deepEqual(cmds[wr].args.slice(4, 7), [16, 16, 16]);

  // The common layout has no spacebar LED.
  const common = perKeyCommands({ space: '#00ff00' }, '#000000', 6, 16, 'standard', 'common');
  assert.deepEqual(common[5].args.slice(4, 7), [0, 0, 0]);
  const spacebar = perKeyCommands({ space: '#00ff00' }, '#000000', 6, 16, 'standard', 'spacebar');
  assert.deepEqual(spacebar[5].args.slice(4 + (7 - 1) * 3, 7 + (7 - 1) * 3), [0, 255, 0]);

  // Any other standard matrix size has no confirmed key-to-LED map.
  assert.throws(() => perKeyCommands({}, '#000000', 6, 22, 'standard'), /no confirmed per-key layout/);
  assert.throws(() => perKeyCommands({}, '#000000', 6, 25, 'standard'), /no confirmed per-key layout/);
  assert.throws(() => perKeyCommands({}, '#000000', 1, 16, 'standard'), /no confirmed per-key layout/);

  // The default stays the extended family: same frames as before, class 0x0F.
  const extended = perKeyCommands({ w: '#ff0000' }, '#101010', 6, 22);
  assert.equal(extended.at(-1), SHOW_CUSTOM_FRAME);
  assert.ok(extended.slice(0, 6).every((c) => c.cls === 0x0f && c.id === 0x03));
});
