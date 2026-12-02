// Logitech HID++ 1.0: register framing, battery/DPI/firmware decoders, the write allowlist, the driver's gates
// and the legacy pack set. No hardware: a fake HidppLink answers hand-built register replies.
//
// Framing under test (Solaar hidpp10.py / base.py, libratbag hidpp10.c):
//   read  [0x10, device, 0x81|reg hi, reg lo, params...]   request id 0x8100 | register
//   write [0x10, device, 0x80|reg hi, reg lo, value...]    request id 0x8000 | register
//   error [0x10, device, 0x8f, request hi, request lo, error code]
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFrame, type HidppFrame } from '../src/main/devices/logitech/hidpp';
import {
  DPI_MAX, DPI_MIN, DPI_STEP, REGISTERS, batteryChargeReading10, batteryStatusReading10, dpiFromRegisterValue,
  encodeDpiRegister, registerErrorFromReply, registerRead, registerWrite
} from '../src/main/devices/logitech/hidpp10';
import {
  LogitechHidpp10Driver, logitechHidpp10Factories, parseLogitechHidpp10Options
} from '../src/main/devices/drivers/logitech-hidpp10-driver';
import { matchingReply } from '../src/main/devices/logitech/link';
import type { DetectedHardware, DriverContext } from '../src/main/devices/driver';
import { loadPacks } from '../src/main/devices/packs/load';
import { builtinFactories } from '../src/main/devices/packs/builtins';
import { expandFeatures, validateFeatureRef, type FeatureRef } from '../src/shared/features';
import type { DpiStagesValue } from '../src/shared/types';

/* ---------------------------------------------------------------- framing */

test('HID++ 1.0 framing: read request 0x8100|reg, write request 0x8000|reg, 7-byte report 0x10', () => {
  assert.deepEqual([...registerRead(0, REGISTERS.BATTERY_STATUS)], [0x10, 0x00, 0x81, 0x07, 0, 0, 0]);
  assert.deepEqual([...registerRead(1, REGISTERS.MOUSE_DPI)], [0x10, 0x01, 0x81, 0x63, 0, 0, 0]);
  // A long register keeps its high byte in the request id (0x2B5 -> 0x83B5).
  assert.deepEqual([...registerRead(0xff, 0x2b5, [0x51])], [0x10, 0xff, 0x83, 0xb5, 0x51, 0, 0]);
  assert.deepEqual([...registerWrite(0, REGISTERS.MOUSE_DPI, [0x85])], [0x10, 0x00, 0x80, 0x63, 0x85, 0, 0]);
  assert.throws(() => registerRead(0, 0x300), /register/);
  assert.throws(() => registerRead(0, 0x07, [1, 2, 3, 4]), /at most 3/);
  assert.throws(() => registerWrite(0, REGISTERS.BATTERY_STATUS, [1]), /read-only|undocumented/);
  assert.throws(() => registerWrite(0, REGISTERS.MOUSE_DPI, []), /at least one/);
  assert.throws(() => registerWrite(0, REGISTERS.MOUSE_DPI, [1, 2, 3, 4]), /at most 3/);
  assert.throws(() => registerRead(256, 0x07), /device index/);
});

test('HID++ 1.0 error reply: byte 2 is 0x8f, the code follows the echoed request id', () => {
  const error = parseFrame([0x10, 0x00, 0x8f, 0x80, 0x63, 0x02, 0])!;
  assert.equal(registerErrorFromReply(error), 0x02);
  const normal = parseFrame([0x10, 0x00, 0x81, 0x63, 0x85, 0, 0])!;
  assert.equal(registerErrorFromReply(normal), null);
});

test('link: the shared HID++ matcher accepts 1.0 read and write replies, and rejects another request id', () => {
  const read = parseFrame(registerRead(0, REGISTERS.MOUSE_DPI))!;
  assert.ok(matchingReply(read, parseFrame([0x10, 0x00, 0x81, 0x63, 0x85, 0, 0])!));
  const write = parseFrame(registerWrite(0, REGISTERS.MOUSE_DPI, [0x85]))!;
  assert.ok(matchingReply(write, parseFrame([0x10, 0x00, 0x80, 0x63, 0x85, 0, 0])!));
  assert.ok(matchingReply(write, parseFrame([0x10, 0x00, 0x8f, 0x80, 0x63, 0x02, 0])!));
  assert.equal(matchingReply(write, parseFrame([0x10, 0x00, 0x8f, 0x81, 0x63, 0x02, 0])!), null);
  assert.equal(matchingReply(read, parseFrame([0x10, 0x00, 0x81, 0x07, 7, 0, 0])!), null, 'another register');
});

/* ---------------------------------------------------------------- battery */

test('battery register 0x07: level enum, charging flags and the no-level charging case', () => {
  assert.deepEqual(batteryStatusReading10([7, 0x00, 0]), { percent: 90, charging: false, state: 'discharging' });
  assert.deepEqual(batteryStatusReading10([5, 0x21, 0]), { percent: 50, charging: true, state: 'recharging' });
  assert.deepEqual(batteryStatusReading10([3, 0x22, 0]), { percent: 20, charging: false, state: 'charge complete' });
  assert.deepEqual(batteryStatusReading10([1, 0x00, 0]), { percent: 5, charging: false, state: 'discharging' });
  assert.deepEqual(batteryStatusReading10([0, 0x21, 0]), { percent: null, charging: true, state: 'recharging' }, 'charging without a level');
  assert.deepEqual(batteryStatusReading10([0, 0x55, 0]), { percent: null, charging: null, state: 'status 0x55' }, 'a charging flag without a level reports no percentage');
  assert.deepEqual(batteryStatusReading10([0, 0x10, 0]), { percent: 0, charging: null, state: 'status 0x10' });
});

test('battery register 0x0D: raw percent and the high-nibble status', () => {
  assert.deepEqual(batteryChargeReading10([87, 0, 0x30]), { percent: 87, charging: false, state: 'discharging' });
  assert.deepEqual(batteryChargeReading10([100, 0, 0x50]), { percent: 100, charging: true, state: 'recharging' });
  assert.deepEqual(batteryChargeReading10([50, 0, 0x90]), { percent: 50, charging: false, state: 'charge complete' });
  assert.deepEqual(batteryChargeReading10([101, 0, 0x30]), { percent: null, charging: false, state: 'discharging' }, 'above 100 is not a level');
  assert.deepEqual(batteryChargeReading10([50, 0, 0x00]), { percent: 50, charging: null, state: 'status 0x00' });
});

/* ---------------------------------------------------------------- DPI */

test('DPI register 0x63: 0x81..0x8E = 100..1400 DPI, clamped and rounded the same way', () => {
  assert.deepEqual([DPI_MIN, DPI_MAX, DPI_STEP], [100, 1400, 100]);
  assert.equal(dpiFromRegisterValue(0x81), 100);
  assert.equal(dpiFromRegisterValue(0x85), 500);
  assert.equal(dpiFromRegisterValue(0x8e), 1400);
  assert.equal(dpiFromRegisterValue(0x80), null);
  assert.equal(dpiFromRegisterValue(0x8f), null);
  assert.equal(dpiFromRegisterValue(Number.NaN), null);
  assert.equal(encodeDpiRegister(0), 0x81);
  assert.equal(encodeDpiRegister(123), 0x81);
  assert.equal(encodeDpiRegister(150), 0x82);
  assert.equal(encodeDpiRegister(999_999), 0x8e);
  assert.equal(encodeDpiRegister(Number.NaN), 0x81);
  assert.equal(dpiFromRegisterValue(encodeDpiRegister(850)), 900);
});

/* ---------------------------------------------------------------- driver */

const DEVICE: DetectedHardware = {
  key: '046d:c068:0', vendorId: 0x046d, productId: 0xc068, serial: '', product: 'G500',
  interfaces: [{ vendorId: 0x046d, productId: 0xc068, path: 'fake', interface: 1, usagePage: 0xff00 }]
};
const FEATURES: FeatureRef[] = [
  { id: 'mouse.dpi', params: { min: 100, max: 1400, step: 100, minStages: 1, maxStages: 1, colors: false, stages: [{ dpi: 800, color: '#ffffff' }], active: 0 } },
  { id: 'status.battery', params: {} },
  { id: 'status.firmware', params: {} }
];

/** Short HID++ 1.0 reply, padded to the 7-byte register report. */
const replyBytes = (req: HidppFrame, params: number[]): HidppFrame => {
  const out = [0x10, req.devIndex, req.featureIndex, req.fnSw, ...params.slice(0, 3)];
  while (out.length < 7) out.push(0);
  return parseFrame(out)!;
};
const errorBytes = (req: HidppFrame, code: number): HidppFrame =>
  parseFrame([0x10, req.devIndex, 0x8f, req.featureIndex, req.fnSw, code, 0])!;

/** Scripted HID++ 1.0 device. Reads answer from a small register map; writes only update 0x63. */
class FakeRegisterLink {
  readonly endpoint = 'fake';
  readonly sent: Uint8Array[] = [];
  dpiRaw = 0x85;
  constructor(private unsupported: Set<number> = new Set()) {}
  async request(bytes: Uint8Array): Promise<HidppFrame> {
    this.sent.push(Uint8Array.from(bytes));
    const req = parseFrame(bytes)!;
    const register = req.fnSw;
    if (req.featureIndex === 0x80) {
      if (register === REGISTERS.MOUSE_DPI) {
        this.dpiRaw = bytes[4] ?? this.dpiRaw;
        return replyBytes(req, [this.dpiRaw]);
      }
      return errorBytes(req, 0x02);
    }
    if (this.unsupported.has(register)) return errorBytes(req, 0x02);
    if (register === REGISTERS.BATTERY_STATUS) return replyBytes(req, [7, 0x00, 0]);
    if (register === REGISTERS.BATTERY_CHARGE) return replyBytes(req, [87, 0, 0x30]);
    if (register === REGISTERS.MOUSE_DPI) return replyBytes(req, [this.dpiRaw]);
    if (register === REGISTERS.FIRMWARE) return replyBytes(req, bytes[4] === 0x01 ? [1, 0x12, 0x34] : [2, 0xab, 0xcd]);
    return errorBytes(req, 0x02);
  }
  async close(): Promise<void> { /* nothing */ }
}

function driver(link: FakeRegisterLink, experimental: boolean, options: Record<string, unknown> = {}) {
  const ctx: DriverContext = { experimental: () => experimental, log: () => undefined };
  return new LogitechHidpp10Driver(
    { id: 'g500', name: 'G500', model: 'logitech_g500', category: 'mouse', features: FEATURES },
    DEVICE, ctx, parseLogitechHidpp10Options(options), async () => link
  );
}

const writes = (l: FakeRegisterLink) => l.sent.filter((b) => b[2] === 0x80);

test('driver: connect probes read-only registers and adopts battery, DPI and firmware', async () => {
  const link = new FakeRegisterLink();
  const d = driver(link, false);
  await d.connect();
  const s = d.getSettings();
  assert.equal((s.dpi as DpiStagesValue).stages[0].dpi, 500);
  assert.equal(s['status.firmware'], '12.34.BABCD');
  assert.equal(d.peekStatus().battery, 90);
  assert.equal(d.peekStatus().charging, false);
  assert.equal(d.peekStatus().extra.batteryState, 'discharging');
  assert.equal(d.peekStatus().extra.protocol, 'HID++ 1.0');
  assert.equal(d.peekStatus().extra.deviceIndex, 0);
  assert.equal(writes(link).length, 0, 'connect never writes');
  for (const b of link.sent) {
    assert.equal(b.length, 7, `frame length ${b.length}`);
    assert.equal(b[0], 0x10);
    assert.ok([0x81, 0x80].includes(b[2]), `request high byte ${b[2]}`);
  }
});

test('driver: Experimental off stores a DPI change but sends no register write', async () => {
  const link = new FakeRegisterLink();
  const d = driver(link, false);
  await d.connect();
  const r = await d.setSetting('dpi', { stages: [{ dpi: 800, color: '#ffffff' }], active: 0 });
  assert.equal(r.ok, true);
  assert.equal(r.deferred, true);
  assert.match(r.note ?? '', /Experimental/);
  assert.equal(writes(link).length, 0);
});

test('driver: Experimental on writes one clamped byte to register 0x63', async () => {
  const link = new FakeRegisterLink();
  const d = driver(link, true);
  await d.connect();
  const hi = await d.setSetting('dpi', { stages: [{ dpi: 99_999, color: '#ffffff' }], active: 0 });
  assert.equal(hi.ok, true, hi.error);
  assert.equal(hi.written![0], '10 00 80 63 8e 00 00');
  assert.equal(link.dpiRaw, 0x8e);
  assert.equal((d.getSettings().dpi as DpiStagesValue).stages[0].dpi, 1400);
  const low = await d.setSetting('dpi', { stages: [{ dpi: 0, color: '#ffffff' }], active: 0 });
  assert.equal(low.ok, true, low.error);
  assert.equal(link.dpiRaw, 0x81);
  assert.equal((d.getSettings().dpi as DpiStagesValue).stages[0].dpi, 100);
  const mid = await d.setSetting('dpi', { stages: [{ dpi: 850, color: '#ffffff' }], active: 0 });
  assert.equal(mid.ok, true, mid.error);
  assert.equal(link.dpiRaw, 0x89, '850 rounds to 900 = 0x89');
  assert.equal(writes(link).length, 3);
});

test('driver: an absent DPI register hides the control and refuses the write', async () => {
  const link = new FakeRegisterLink(new Set([REGISTERS.MOUSE_DPI]));
  const d = driver(link, true);
  await d.connect();
  assert.equal(d.describe().find((x) => x.key === 'dpi')?.hidden, true);
  const r = await d.setSetting('dpi', { stages: [{ dpi: 800, color: '#ffffff' }], active: 0 });
  assert.equal(r.ok, false);
  assert.match(r.error ?? '', /0x63/);
  assert.equal(writes(link).length, 0);
});

test('driver: battery falls back to register 0x0D, and a device with neither register still connects', async () => {
  const charge = new FakeRegisterLink(new Set([REGISTERS.BATTERY_STATUS]));
  const d1 = driver(charge, false);
  await d1.connect();
  assert.equal(d1.peekStatus().battery, 87);
  assert.deepEqual([...charge.sent.find((b) => b[2] === 0x81 && b[3] === REGISTERS.BATTERY_CHARGE)!].slice(0, 5), [0x10, 0, 0x81, 0x0d, 0]);
  assert.ok(charge.sent.some((b) => b[3] === REGISTERS.BATTERY_STATUS), '0x07 was tried first');

  const none = new FakeRegisterLink(new Set([REGISTERS.BATTERY_STATUS, REGISTERS.BATTERY_CHARGE]));
  const d2 = driver(none, false);
  await d2.connect();
  assert.equal(d2.peekStatus().connected, true);
  assert.equal(d2.peekStatus().battery, null);
});

test('driver: a device with no answering HID++ 1.0 register is reported unavailable, not falsely controllable', async () => {
  const link = new FakeRegisterLink(new Set([REGISTERS.BATTERY_STATUS, REGISTERS.BATTERY_CHARGE, REGISTERS.MOUSE_DPI, REGISTERS.FIRMWARE]));
  const d = driver(link, false);
  await d.connect();
  assert.equal(d.peekStatus().connected, true);
  assert.equal(d.peekStatus().battery, null);
  assert.match(String(d.peekStatus().extra.control), /unavailable/);
  assert.equal(writes(link).length, 0);
});

test('driver: non-DPI settings are read-only and unsupported keys are refused', async () => {
  const d = driver(new FakeRegisterLink(), true);
  await d.connect();
  const fw = await d.setSetting('status.firmware', 'x');
  assert.equal(fw.ok, false);
  assert.match(fw.error ?? '', /read-only/);
  const poll = await d.setSetting('pollingRate', 1000);
  assert.equal(poll.ok, false);
  assert.match(poll.error ?? '', /unknown setting/);
});

test('driver: options default to wired index 0, wireless index 1, and reject out-of-range values', () => {
  assert.deepEqual(parseLogitechHidpp10Options({}), { deviceIndex: 0, wireless: false, interface: null });
  assert.deepEqual(parseLogitechHidpp10Options({ wireless: true }), { deviceIndex: 1, wireless: true, interface: null });
  assert.equal(parseLogitechHidpp10Options({ deviceIndex: 6, interface: 2 }).deviceIndex, 6);
  assert.throws(() => parseLogitechHidpp10Options({ deviceIndex: 7 }), /0-6/);
  assert.throws(() => parseLogitechHidpp10Options({ deviceIndex: -1 }), /0-6/);
  assert.throws(() => parseLogitechHidpp10Options({ wireless: 'yes' }), /wireless/);
  assert.throws(() => parseLogitechHidpp10Options({ interface: -1 }), /interface/);
});

test('factory: needs the vendor collection and only carries Logitech ids', () => {
  const opts = parseLogitechHidpp10Options({});
  const [f] = logitechHidpp10Factories({ id: 'g500', name: 'G500', model: 'logitech_g500', category: 'mouse', features: [] }, [{ vendorId: 0x046d, productId: 0xc068 }], opts);
  assert.equal(f.driverId, 'builtin:logitech-hidpp10:g500');
  assert.equal(f.detect(DEVICE), true);
  assert.equal(f.detect({ ...DEVICE, interfaces: [{ ...DEVICE.interfaces[0], usagePage: 0x01 }] }), false);
  assert.deepEqual(logitechHidpp10Factories({ id: 'x', name: 'X', model: 'x', category: 'mouse', features: [] }, [{ vendorId: 0x1532, productId: 1 }], opts), []);
});

/* ---------------------------------------------------------------- packs */

test('packs: every HID++ 1.0 pack is experimental, Logitech-only and resolves to this driver', () => {
  const { packs, rejected } = loadPacks(join(process.cwd(), 'devices'), 'bundled');
  assert.deepEqual(rejected.filter((r) => r.dir.split(/[\\/]/).includes('logitech')), []);
  const legacy = packs.filter((p) => p.manifest.driver.type === 'builtin' && p.manifest.driver.id === 'builtin:logitech-hidpp10');
  assert.deepEqual(legacy.map((p) => p.manifest.id).sort(), ['g5', 'g500', 'g500s', 'g7', 'g700', 'g700s', 'g9', 'g9x', 'g9x-mw3', 'illuminated-keyboard']);

  const seen = new Set<string>();
  const batteryPacks: string[] = [];
  for (const p of legacy) {
    const m = p.manifest;
    assert.equal(m.vendor, 'Logitech', p.id);
    assert.ok(m.category === 'mouse' || m.category === 'keyboard', p.id);
    assert.equal(m.support, 'experimental', p.id);
    assert.ok((m.sources ?? []).length >= 2, `${p.id}: needs Solaar and libratbag sources`);
    for (const s of m.sources) {
      assert.ok(s.title && s.url && s.license, `${p.id}: source with title/url/license`);
    }
    const opts = parseLogitechHidpp10Options(m.driver.type === 'builtin' ? m.driver.options : undefined);
    if (m.usb.some((u) => u.role === 'dongle')) assert.equal(opts.wireless, true, `${p.id}: receiver pack marks wireless`);
    for (const u of m.usb) {
      assert.equal(u.vendorId, 0x046d, p.id);
      const key = `${u.vendorId}:${u.productId}`;
      assert.equal(seen.has(key), false, `${p.id}: duplicate USB id ${key}`);
      seen.add(key);
    }
    if (m.category === 'mouse') {
      const dpi = m.features?.find((f) => f.id === 'mouse.dpi');
      assert.ok(dpi, `${p.id}: DPI feature`);
      const params = dpi.params as { min: number; max: number; step: number };
      assert.deepEqual([params.min, params.max, params.step], [100, 1400, 100], `${p.id}: register 0x63 range`);
    }
    assert.ok(m.features?.some((f) => f.id === 'status.firmware'), `${p.id}: firmware feature`);
    if (m.features.some((f) => f.id === 'status.battery')) batteryPacks.push(p.id);
    for (const f of m.features) assert.deepEqual(validateFeatureRef(f, m.category), [], `${p.id}: ${f.id}`);

    const factories = builtinFactories(m);
    assert.equal(factories.length, m.usb.length, `${p.id}: one factory per USB id`);
    for (const factory of factories) {
      assert.match(factory.driverId, /^builtin:logitech-hidpp10:/, p.id);
      const id = factory.ids[0];
      const hw: DetectedHardware = {
        key: 'probe', vendorId: id.vendorId, productId: id.productId, serial: '', product: p.id,
        interfaces: [{ vendorId: id.vendorId, productId: id.productId, path: 'probe', interface: 0, usagePage: 0xff00 }]
      };
      assert.equal(factory.detect(hw), true, p.id);
    }
    assert.ok((p.manifest.features ?? []).length > 0);
    assert.ok(readFileSync(join(process.cwd(), 'devices', 'logitech', p.id, 'README.md'), 'utf8').includes('Evidence'));
  }
  assert.deepEqual(batteryPacks.sort(), ['g7', 'g700', 'g700s'], 'only the wireless-capable models claim a battery register');
});

test('packs: the legacy driver never declares lighting, lift-off, polling or name features', () => {
  const { packs } = loadPacks(join(process.cwd(), 'devices'), 'bundled');
  const legacy = packs.filter((p) => p.manifest.driver.type === 'builtin' && p.manifest.driver.id === 'builtin:logitech-hidpp10');
  for (const p of legacy) {
    const ids = new Set((p.manifest.features ?? []).map((f) => f.id));
    for (const absent of ['lighting.rgb', 'mouse.liftOff', 'mouse.pollingRate', 'device.name', 'mouse.angleSnapping', 'mouse.debounce']) {
      assert.equal(ids.has(absent), false, `${p.id}: HID++ 1.0 has no fact for ${absent}`);
    }
    const expanded = expandFeatures(p.manifest.features ?? [], { category: p.manifest.category });
    assert.deepEqual(expanded.problems, [], p.id);
  }
});
