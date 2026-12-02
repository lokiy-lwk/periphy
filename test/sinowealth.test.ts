// SinoWealth config report: decode/encode against a real capture, and the driver's gates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEBOUNCE_READ_COMMAND, GET_CONFIG_COMMAND, SINO, SINO_EFFECT_LIST, applyLighting, debounceCommand, debounceFromReply, encodeConfig, parseConfig, parseLighting } from '../src/main/devices/sinowealth/config';
import { SinowealthMouseDriver, SINOWEALTH_MODELS } from '../src/main/devices/drivers/sinowealth-mouse-driver';
import type { SinoLink } from '../src/main/devices/sinowealth/link';
import type { DetectedHardware } from '../src/main/devices/driver';
import type { DpiStagesValue } from '../src/shared/types';

// First 131 bytes of a config read from a 258a:0036 "Wired Gaming Mouse" (2026-11-30), zero-padded to 520.
const CAPTURE_HEX =
  '041100000000000064060414f003070f1f316300000000000000000000ffff000000ffff000000ff00ff00ffffffff00000000000001410040ff00004207ff0000' +
  '00ff000000ff00ffffffff00ff00ffffffff424200ff000000ff000000ffffff0000fffffffffffa00ffff0000ff0000ff000042ff000000ff00024202ff00000100';
function capture(): Uint8Array {
  const b = new Uint8Array(SINO.configReportSize);
  b.set(Buffer.from(CAPTURE_HEX, 'hex'));
  return b;
}

test('parses the captured config: PMW3360, 1000 Hz, 4 enabled stages, first stage active', () => {
  const c = parseConfig(capture());
  assert.equal(c.sensor?.name, 'PMW3360');
  assert.equal(c.pollingRate, 1000);
  assert.equal(c.xyIndependent, false);
  assert.deepEqual(c.stages, [400, 800, 1600, 3200]);
  assert.equal(c.active, 0);
});

test('rejects replies that are not a config report', () => {
  const b = capture(); b[1] = 0x12;
  assert.throws(() => parseConfig(b), /unexpected config reply/);
});

test('polling-rate write changes only the rate nibble and the write marker', () => {
  const cur = capture();
  const out = encodeConfig(cur, { pollingRate: 500 }, 131);
  assert.equal(out.length, 520);
  assert.equal(out[3], 123);
  assert.equal(out[10], 0x03);
  const diff = [...out].map((v, i) => (v !== cur[i] ? i : -1)).filter((i) => i >= 0);
  assert.deepEqual(diff, [3, 10]);
  assert.throws(() => encodeConfig(cur, { pollingRate: 2000 }, 131), /unsupported polling rate/);
});

test('DPI write: stages, count, active and disabled mask; other bytes (lift-off at 129) untouched', () => {
  const cur = capture();
  const out = encodeConfig(cur, { stages: [800, 1600, 12000], active: 2 }, 131);
  assert.equal(out[11], (3 << 4) | 3);
  assert.equal(out[12], 0xf8);
  assert.deepEqual([...out.subarray(13, 16)], [7, 15, 119]);
  assert.equal(out[16], cur[16], 'disabled slots keep their old values');
  assert.equal(out[129], cur[129]);
  const back = parseConfig(out);
  assert.deepEqual(back.stages, [800, 1600, 12000]);
  assert.equal(back.active, 2);
  for (let i = 17; i < 520; i++) assert.equal(out[i], cur[i], `byte ${i}`);
});

test('DPI values are clamped to the sensor range and 100-DPI steps', () => {
  const out = encodeConfig(capture(), { stages: [20, 455, 99999] }, 131);
  assert.deepEqual(parseConfig(out).stages, [100, 500, 12000]);
  assert.throws(() => encodeConfig(capture(), { stages: [] }, 131), /1 to 8/);
});

test('lighting: captured config is spectrum at full brightness; RBG colour order', () => {
  const l = parseLighting(capture(), 'rbg');
  assert.deepEqual(l, { effect: 'spectrum', color: '#ff0000', brightness: 100, speed: 1 });
});

test('lighting write: static green is stored R,B,G and only lighting bytes change', () => {
  const cur = capture();
  const out = encodeConfig(cur, { lighting: { effect: 'static', color: '#00ff00', brightness: 50 } }, 131, 'rbg');
  assert.equal(out[53], 0x02);
  assert.deepEqual([...out.subarray(57, 60)], [0x00, 0x00, 0xff]);
  assert.deepEqual([...out.subarray(126, 129)], [...cur.subarray(126, 129)], 'the breathing colour is left alone');
  assert.equal(out[56], 0x20);
  const changed = [...out].map((v, i) => (v !== cur[i] ? i : -1)).filter((i) => i >= 0);
  for (const i of changed) assert.ok([3, 53, 56, 57, 58, 59].includes(i), `unexpected byte ${i}`);
  assert.deepEqual(parseLighting(out, 'rbg'), { effect: 'static', color: '#00ff00', brightness: 50, speed: 1 });
  assert.throws(() => encodeConfig(cur, { lighting: { effect: 'disco' as never } }, 131, 'rbg'), /unsupported lighting effect/);
});

test('debounce command: report 5, command 0x1a, ms / 2, clamped to 4-16 ms; GET reply decodes', () => {
  assert.deepEqual([...debounceCommand(8)], [5, 0x1a, 4, 0, 0, 0]);
  assert.equal(debounceCommand(1)[2], 2);
  assert.equal(debounceCommand(40)[2], 8);
  assert.deepEqual([...DEBOUNCE_READ_COMMAND], [5, 0x1a, 0, 0, 0, 0]);
  assert.equal(debounceFromReply(Uint8Array.from([5, 0x1a, 2, 0, 0, 0])), 4);
  assert.equal(debounceFromReply(Uint8Array.from([5, 0x1a, 8, 0, 0, 0])), 16);
  assert.throws(() => debounceFromReply(Uint8Array.from([5, 0x1a, 1, 0, 0, 0])), /outside 2-8/);
  assert.throws(() => debounceFromReply(Uint8Array.from([5, 0x11, 5, 0, 0, 0])), /unexpected debounce reply/);
  assert.throws(() => debounceFromReply(new Uint8Array(1)), /unexpected debounce reply/);
});

class FakeLink implements SinoLink {
  cfg = capture();
  commands: number[][] = [];
  writes = 0;
  closes = 0;
  /** Reply to a command GET: report id, command echo, raw debounce (5 = 10 ms). */
  cmdReply = Uint8Array.from([SINO.reportCmd, SINO.cmdDebounce, 5, 0, 0, 0]);
  async command(b: Uint8Array) {
    this.commands.push([...b]);
    if (b[1] === SINO.cmdDebounce && b[2] !== 0) this.cmdReply[2] = b[2];
  }
  async readCommand() { return Uint8Array.from(this.cmdReply); }
  async readConfig() { return Uint8Array.from(this.cfg); }
  async writeConfig(b: Uint8Array) { this.writes++; const c = Uint8Array.from(b); c[3] = 0; this.cfg = c; }
  async close() { this.closes++; }
}

const HW: DetectedHardware = { key: 'k', vendorId: 0x258a, productId: 0x0036, serial: '', product: 'Wired Gaming Mouse', interfaces: [] };
function withLink(experimental: boolean, link: SinoLink, model = SINOWEALTH_MODELS[0]) {
  return new SinowealthMouseDriver({ id: 'model-o', name: 'Glorious Model O / O-', model: 'sinowealth_model_o' },
    HW, { experimental: () => experimental, log: () => undefined }, model, async () => link);
}
function driver(experimental: boolean) {
  const link = new FakeLink();
  return { d: withLink(experimental, link), link };
}

test('driver: profile defaults come from the mouse, nothing is described before the read', async () => {
  const { d, link } = driver(false);
  assert.deepEqual(d.describe(), []);
  await d.connect();
  assert.deepEqual(link.commands[0], [...GET_CONFIG_COMMAND]);
  const desc = Object.fromEntries(d.describe().map((x) => [x.key, x]));
  assert.deepEqual((desc.dpi.default as DpiStagesValue).stages.map((s) => s.dpi), [400, 800, 1600, 3200]);
  assert.equal(desc.dpi.dpi?.max, 12000);
  assert.equal(desc.pollingRate.default, 1000);
  assert.equal(desc.debounce.scope, 'device');
  assert.equal(desc.debounce.default, 10, 'debounce is read from the mouse');
  assert.deepEqual((desc['lighting.effect'].options ?? []).map((o) => o.value), SINO_EFFECT_LIST);
  assert.equal(desc['lighting.effect'].default, 'spectrum');
  assert.equal(desc['lighting.color'].default, '#ff0000');
  assert.ok(Object.values(desc).every((x) => x.experimental));
});

test('driver: writes need Experimental mode', async () => {
  const { d, link } = driver(false);
  await d.connect();
  const r = await d.setSetting('pollingRate', 500);
  assert.equal(r.deferred, true);
  assert.equal(link.writes, 0);
});

test('driver: writes, verifies by read-back, and skips no-op writes', async () => {
  const { d, link } = driver(true);
  await d.connect();
  assert.equal((await d.setSetting('pollingRate', 1000)).written?.length, 0);
  assert.equal(link.writes, 0);
  const r = await d.setSetting('pollingRate', 250);
  assert.ok(r.ok && r.written?.length === 1);
  assert.equal(d.getSettings().pollingRate, 250);
  const dpi: DpiStagesValue = { stages: [{ dpi: 1200, color: '#fff' }, { dpi: 2400, color: '#fff' }], active: 1 };
  assert.ok((await d.setSetting('dpi', dpi)).ok);
  assert.deepEqual(parseConfig(link.cfg).stages, [1200, 2400]);
  assert.equal(link.writes, 2);
  assert.equal((await d.setSetting('pollingRate', 333)).ok, false);
  assert.ok((await d.setSetting('lighting.effect', 'wave')).ok);
  assert.ok((await d.setSetting('lighting.color', '#123456')).ok);
  assert.equal(d.getSettings()['lighting.effect'], 'wave');
  assert.equal(d.getSettings()['lighting.color'], '#123456');
  assert.equal(link.cfg[53], 0x09);
});

test('driver: reports a failed write when the mouse does not keep the config', async () => {
  const { d, link } = driver(true);
  await d.connect();
  link.writeConfig = async () => { link.writes++; };
  const r = await d.setSetting('pollingRate', 125);
  assert.equal(r.ok, false);
  assert.match(r.error ?? '', /read-back differs/);
});

test('driver: DPI-button presses on the mouse show up within a second', async () => {
  const { d, link } = driver(false);
  await d.connect();
  const seen: unknown[] = [];
  d.onEvent((e) => { if (e.type === 'setting' && e.key === 'dpi') seen.push(e.value); });
  link.cfg[11] = (3 << 4) | 4; // the mouse moved to stage 3 (1600 DPI)
  await new Promise((r) => setTimeout(r, 1300));
  await d.disconnect();
  assert.equal((d.getSettings().dpi as DpiStagesValue).active, 2);
  assert.equal(seen.length, 1);
});

test('config write keeps every byte it does not own, including lift-off at 129', () => {
  const cur = capture();
  cur.set([0xa1, 0xa2, 0xa3, 0xa4, 0xa5], 4); // unknown2
  cur[30] = 0x11; cur[52] = 0x22; cur[104] = 0x33; cur[129] = 0xff; cur[130] = 0x44; cur[519] = 0x55;
  const out = encodeConfig(cur, { pollingRate: 250, stages: [200, 400], active: 1 }, 131);
  const owned = new Set([3, 10, 11, 12, 13, 14]);
  for (let i = 0; i < SINO.configReportSize; i++) if (!owned.has(i)) assert.equal(out[i], cur[i], `byte ${i}`);
  assert.equal(out[3], 123, 'config size - 8');
  assert.equal(out[129], 0xff, 'lift-off distance untouched');
  assert.deepEqual(parseConfig(out).stages, [200, 400]);
  assert.equal(parseConfig(out).active, 1);
});

test('config guards: truncated replies, bad config sizes, short lighting buffers, all-disabled slots', () => {
  assert.throws(() => parseConfig(new Uint8Array(129)), /too short/);
  assert.throws(() => encodeConfig(capture().subarray(0, 400), { pollingRate: 250 }, 131), /truncated/);
  assert.throws(() => encodeConfig(capture(), {}, 100), /bad config size/);
  assert.throws(() => encodeConfig(capture(), {}, 168), /bad config size/);
  assert.throws(() => parseLighting(new Uint8Array(64), 'rgb'), /too short/);
  assert.throws(() => applyLighting(new Uint8Array(64), { color: '#ffffff' }, 'rgb'), /too short/);
  const none = capture(); none[12] = 0xff;
  assert.throws(() => parseConfig(none), /every DPI slot is disabled/);
});

test('polling rates: all four nibbles, unknown refused, X/Y flag preserved', () => {
  for (const [raw, hz] of [[1, 125], [2, 250], [3, 500], [4, 1000]] as const) {
    assert.equal(encodeConfig(capture(), { pollingRate: hz }, 131)[10], raw);
  }
  const xy = capture();
  xy[10] = 0x80 | 0x02; // X/Y independent, 250 Hz
  xy[13] = 3; xy[14] = 5; xy[15] = 7; xy[16] = 9;
  assert.equal(parseConfig(xy).xyIndependent, true);
  assert.deepEqual(parseConfig(xy).stages, [400, 800, 5000, 100], 'four enabled slots, X values only');
  const out = encodeConfig(xy, { pollingRate: 500 }, 131);
  assert.equal(out[10], 0x83);
  assert.equal(out[13], 3);
  assert.equal(out[14], 5, 'the Y byte of slot 0 is preserved');
  const resized = encodeConfig(xy, { stages: [800, 1000], active: 0 }, 131);
  assert.deepEqual([...resized.subarray(13, 17)], [7, 7, 9, 9], 'both X and Y are written in independent mode');
});

test('lighting records: effect id, mode byte, per-effect colour slot, clamped brightness and speed', () => {
  const table = [
    ['off', 0x00, null, 57], ['spectrum', 0x01, 54, 57], ['static', 0x02, 56, 57], ['breathing7', 0x03, 60, 62],
    ['tail', 0x04, 83, 57], ['breathingRgb', 0x05, 84, 57], ['rave', 0x07, 116, 117], ['wave', 0x09, 124, 57],
    ['breathing', 0x0a, 125, 126]
  ] as const;
  for (const [effect, id, modeOff, colorOff] of table) {
    const out = encodeConfig(capture(), { lighting: { effect, color: '#010203', brightness: 50, speed: 3 } }, 131, 'rgb');
    assert.equal(out[53], id, `${effect}: effect byte`);
    assert.deepEqual([...out.subarray(colorOff, colorOff + 3)], [1, 2, 3], `${effect}: colour`);
    if (effect === 'breathing7') assert.equal(out[61], 1, 'seven-colour breathing uses one stored colour');
    if (modeOff !== null) {
      assert.equal(out[modeOff] >> 4, 2, `${effect}: brightness 50% -> 2`);
      assert.equal(out[modeOff] & 0x0f, effect === 'static' ? 0 : 3, `${effect}: speed`);
    }
  }
  assert.deepEqual([...SINO_EFFECT_LIST].sort(), ['breathing', 'breathing7', 'breathingRgb', 'off', 'rave', 'spectrum', 'static', 'tail', 'wave'], 'random is parseable but not advertised');
  const rbg = encodeConfig(capture(), { lighting: { color: '#010203' } }, 131, 'rbg');
  assert.deepEqual([...rbg.subarray(57, 60)], [1, 3, 2], 'RBG devices store R, B, G');
  const clamped = encodeConfig(capture(), { lighting: { effect: 'wave', brightness: 1000, speed: 99 } }, 131, 'rgb');
  assert.equal(clamped[124], 0x43);
  assert.deepEqual(parseLighting(clamped, 'rgb'), { effect: 'wave', color: '#ff0000', brightness: 100, speed: 3 });
  const dim = encodeConfig(capture(), { lighting: { effect: 'tail', brightness: -5, speed: 0 } }, 131, 'rgb');
  assert.equal(dim[83], 0x01);
});

test('debounce: clamped command, deferred without Experimental mode and when offline', async () => {
  assert.throws(() => debounceCommand(Number.NaN), /bad debounce/);
  assert.equal(debounceCommand(9)[2], 5, '9 ms rounds to an even 10 ms');
  assert.deepEqual([...debounceCommand(40)], [5, 0x1a, 8, 0, 0, 0]);

  const off = driver(false);
  await off.d.connect();
  const deferred = await off.d.setSetting('debounce', 10);
  assert.equal(deferred.deferred, true);
  assert.equal(off.link.commands.filter((c) => c[1] === 0x1a && c[2] !== 0).length, 0, 'no debounce write');
  await off.d.disconnect();

  const online = driver(true);
  await online.d.connect();
  assert.equal(online.d.getSettings().debounce, 10, 'connect reads the current debounce');
  const sent = await online.d.setSetting('debounce', 1);
  assert.ok(sent.ok, sent.error);
  const writes = () => online.link.commands.filter((c) => c[1] === 0x1a && c[2] !== 0);
  assert.deepEqual(writes().at(-1), [5, 0x1a, 2, 0, 0, 0]);
  assert.equal(online.d.getSettings().debounce, 4);
  const max = await online.d.setSetting('debounce', 40);
  assert.ok(max.ok, max.error);
  assert.deepEqual(writes().at(-1), [5, 0x1a, 8, 0, 0, 0]);
  assert.equal(online.d.getSettings().debounce, 16);
  assert.deepEqual(online.link.commands.at(-1), [5, 0x1a, 0, 0, 0, 0], 'the write is followed by a read-back');
  await online.d.disconnect();

  const offline = await online.d.setSetting('debounce', 10);
  assert.equal(offline.deferred, true);
  assert.match(offline.note ?? '', /offline/);
});

test('driver: read-modify-write preserves unrelated bytes end to end', async () => {
  const { d, link } = driver(true);
  link.cfg[4] = 0xaa; link.cfg[129] = 0xff; link.cfg[300] = 0x5a;
  await d.connect();
  const r = await d.setSetting('pollingRate', 500);
  assert.ok(r.ok, r.error);
  assert.equal(link.cfg[4], 0xaa);
  assert.equal(link.cfg[129], 0xff);
  assert.equal(link.cfg[300], 0x5a);
  await d.disconnect();
});

test('driver: disconnect and reconnect re-reads the mouse and drops the stale config', async () => {
  const first = new FakeLink();
  const second = new FakeLink();
  second.cfg[10] = 0x03; // 500 Hz
  second.cfg[11] = (2 << 4) | 4; // stage 2 of 4 active
  second.cfg[13] = 0x0f; // 1600 DPI first stage
  const links = [first, second];
  let opened = 0;
  const d = new SinowealthMouseDriver({ id: 'x', name: 'X', model: 'sinowealth_x' }, HW,
    { experimental: () => true, log: () => undefined }, SINOWEALTH_MODELS[0], async () => links[opened++] ?? second);
  await d.connect();
  assert.equal(d.getSettings().pollingRate, 1000);
  await d.disconnect();
  assert.equal(d.peekStatus().connected, false);
  assert.equal(first.closes, 1);
  const off = await d.setSetting('pollingRate', 250);
  assert.equal(off.deferred, true);
  await d.connect();
  assert.equal(opened, 2);
  assert.equal(d.getSettings().pollingRate, 500);
  assert.equal((d.getSettings().dpi as DpiStagesValue).active, 1);
  await d.disconnect();
  assert.equal(second.closes, 1);
});

test('driver: device errors surface and never leave a half-open link', async () => {
  const wrong = new FakeLink();
  wrong.cfg[1] = 0x12; // not the GET_CONFIG echo
  const d1 = withLink(true, wrong);
  await assert.rejects(d1.connect(), /unexpected config reply/);
  assert.equal(wrong.closes, 1);
  assert.match(String(d1.peekStatus().extra.config), /unreadable: unexpected config reply/);
  assert.deepEqual(d1.describe(), []);

  const short = new FakeLink();
  short.readConfig = async () => new Uint8Array(100);
  const d2 = withLink(true, short);
  await assert.rejects(d2.connect(), /config read returned 100 bytes/);
  assert.equal(short.closes, 1);

  const { d, link } = driver(true);
  await d.connect();
  link.writeConfig = async () => { link.writes++; throw new Error('config write rejected by the mouse'); };
  const rejected = await d.setSetting('pollingRate', 125);
  assert.equal(rejected.ok, false);
  assert.match(rejected.error ?? '', /write rejected/);
  link.command = async () => { throw new Error('command report rejected by the mouse'); };
  const unreadable = await d.setSetting('pollingRate', 250);
  assert.equal(unreadable.ok, false);
  assert.match(unreadable.error ?? '', /command report rejected/);
  await d.disconnect();
});

test('driver: debounce read-back detects a mouse that ignores the write', async () => {
  const { d, link } = driver(true);
  await d.connect();
  assert.equal(d.getSettings().debounce, 10);
  link.command = async (b: Uint8Array) => { link.commands.push([...b]); }; // SET is accepted but never applied
  const r = await d.setSetting('debounce', 4);
  assert.equal(r.ok, false);
  assert.match(r.error ?? '', /read back 10 ms/);
  assert.equal(d.getSettings().debounce, 10, 'the slider follows what the mouse reports');
  await d.disconnect();
});

test('driver: a mouse that cannot answer the debounce read still connects and can be set', async () => {
  const { d, link } = driver(true);
  await d.connect();
  link.readCommand = async () => { throw new Error('command read failed'); };
  const r = await d.setSetting('debounce', 1);
  assert.equal(r.ok, true);
  assert.match(r.note ?? '', /read-back failed \(command read failed\)/);
  await d.disconnect();

  const silent = new FakeLink();
  silent.readCommand = async () => new Uint8Array(2);
  const d2 = withLink(true, silent);
  await d2.connect();
  assert.equal(d2.getSettings().debounce, 4, 'keeps the safe default when the read is unusable');
  await d2.disconnect();
});
