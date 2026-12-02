// Fake peripheral harness proof: drives the real Logitech HID++ driver over `FakeHidTransport` and the real
// Razer `SerialLink` over `FakeSerialBus`. No hardware is opened and no Electron is involved; HID traffic stays
// in-process. The serial half needs the test build to keep `serialport` external (the private test command does);
// when a build inlines it, that one test skips with an explanation instead of touching real ports.
//
// The Logitech driver covers connect -> read -> gated write -> disconnect end to end, including a Lightspeed
// receiver (soft device index 2 behind index 0xff) and the Experimental-mode write gate. The serial half covers
// findPort enumeration, open, request/reply matching, chunked frame reassembly, recorded writes and close.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as immediate } from 'node:timers/promises';
import {
  FakeHidTransport,
  serializeReports,
  scriptFeatureIndexes
} from './helpers/fake-hid';
import { FakeSerialBus, serializeSerialWrites, type FakeSerialReply } from './helpers/fake-serial';
import { SerialLink, findPort, type PortInfo } from '../src/main/devices/serial/serial-link';
import * as nxp from '../src/main/devices/serial/razer-nxp';
import { LogitechHidppDriver, parseLogitechHidppOptions } from '../src/main/devices/drivers/logitech-hidpp-driver';
import type { DetectedHardware, DriverContext, HidInterfaceInfo } from '../src/main/devices/driver';
import type { DpiStagesValue } from '../src/shared/types';
import type { FeatureRef } from '../src/shared/features';
import { RECEIVER_INDEX, REPORT_LONG, REPORT_SHORT, frame, parseFrame } from '../src/main/devices/logitech/hidpp';

/* ------------------------------------------------------------------ Logitech HID++ device */

const PATH = 'fake://logitech/g502';
const DEV_INDEX = 2;
const DEVICE_NAME = 'Fake Mouse';

const IFACE: HidInterfaceInfo = {
  vendorId: 0x046d, productId: 0xc08b, path: PATH, product: 'G502 Hero', interface: 1, usagePage: 0xff00
};
const HW: DetectedHardware = {
  key: 'fake-046d-c08b', vendorId: 0x046d, productId: 0xc08b, serial: '', product: 'G502 Hero', interfaces: [IFACE]
};
const PACK: FeatureRef[] = [
  { id: 'mouse.dpi', params: { min: 100, max: 25600, step: 50, minStages: 1, maxStages: 1, colors: false, stages: [{ dpi: 800, color: '#ffffff' }], active: 0 } },
  { id: 'mouse.pollingRate', params: { rates: [125, 500, 1000], default: 1000 } },
  { id: 'status.battery', params: {} },
  { id: 'device.name', params: {} }
];
const IDENT = { id: 'g502-fake', name: 'G502 Hero', model: 'logitech_g502_hero', category: 'mouse' as const, features: PACK };

/** Feature id -> feature index the scripted device reports from its root feature. */
const FEATURE_INDEXES: Record<number, number> = { 0x0001: 1, 0x0005: 2, 0x1004: 4, 0x2201: 7, 0x8060: 8 };

function logitechRig(experimental: boolean) {
  const transport = new FakeHidTransport([{ info: IFACE }]);
  const device = transport.device(PATH);

  // Receiver: root fn 0 with 0xff 0xff returns the connected-soft-index bitmap (bit 1 = device 2).
  device.onHidpp({ reportId: REPORT_SHORT, deviceIndex: RECEIVER_INDEX, featureIndex: 0x00, fn: 0x00 }, (req) => {
    if (req.params[0] === 0xff && req.params[1] === 0xff) return { params: [0, 1 << (DEV_INDEX - 1), 0] };
    return null;
  });
  scriptFeatureIndexes(device, { deviceIndex: DEV_INDEX, indexes: FEATURE_INDEXES });

  const at = (featureIndex: number, fn: number) => ({ deviceIndex: DEV_INDEX, featureIndex, fn });
  // 0x0001 FEATURE_SET fn 0: protocol version.
  device.onHidpp(at(1, 0), () => ({ params: [4, 5, 0] }));
  // 0x0005 DEVICE_NAME fn 0: byte count; fn 1: three UTF-8 bytes from the requested offset.
  device.onHidpp(at(2, 0), () => ({ params: [DEVICE_NAME.length, 0, 0] }));
  device.onHidpp(at(2, 1), (req) => ({
    params: [...DEVICE_NAME.slice(req.params[0], req.params[0] + 3)].map((c) => c.charCodeAt(0))
  }));
  // 0x1004 UNIFIED_BATTERY fn 1: 55%; fn 3: charging, 30 minutes to full.
  device.onHidpp(at(4, 1), () => ({ params: [55, 0x04, 0] }));
  device.onHidpp(at(4, 3), () => ({ params: [0x01, 0x00, 0x1e] }));
  // 0x2201 ADJUSTABLE_DPI fn 1: list 800..25600 step 1; fn 2: [sensor, X, default] = 1600 DPI; fn 3: accept writes.
  device.onHidpp(at(7, 1), () => ({ params: [0, 0x03, 0x20, 0x64, 0x00, 0, 0] }));
  device.onHidpp(at(7, 2), () => ({ params: [0, 0x06, 0x40, 0x06, 0x40] }));
  device.onHidpp(at(7, 3), () => ({ params: [] }));
  // 0x8060 REPORT_RATE fn 0: 1000/500/250 Hz; fn 1: 1 ms (1000 Hz); fn 2: accept writes.
  device.onHidpp(at(8, 0), () => ({ params: [0b1011, 0, 0] }));
  device.onHidpp(at(8, 1), () => ({ params: [1, 0, 0] }));
  device.onHidpp(at(8, 2), () => ({ params: [] }));

  const ctx: DriverContext = { experimental: () => experimental, log: () => undefined };
  const opts = parseLogitechHidppOptions({ wireless: true }, 'mouse');
  const driver = new LogitechHidppDriver(IDENT, HW, ctx, opts, async () => transport.link(PATH));
  return { driver, device, transport };
}

test('logitech driver over fake HID: receiver discovery, reads and the Experimental gate', async () => {
  const { driver, device, transport } = logitechRig(false);
  await driver.connect();

  assert.equal(transport.devices().length, 1);
  assert.equal(driver.peekStatus().connected, true);
  assert.equal(driver.peekStatus().extra.deviceIndex, DEV_INDEX, 'found the paired device behind the receiver');
  assert.equal(driver.peekStatus().extra.deviceName, DEVICE_NAME);
  assert.match(String(driver.peekStatus().extra.protocol), /HID\+\+ 2\.0 \(4\.5\)/);
  assert.equal(driver.peekStatus().battery, 55);
  assert.equal(driver.peekStatus().charging, true);
  const dpi = driver.getSettings().dpi as DpiStagesValue;
  assert.equal(dpi.stages[0].dpi, 1600, 'the driver adopts the DPI the fake reports');
  assert.equal(driver.getSettings().pollingRate, 1000);

  // The handshake is addressed to the receiver; feature traffic goes to the paired device's soft index.
  assert.ok(device.hidppRequests({ deviceIndex: RECEIVER_INDEX }).length >= 1);
  assert.ok(device.hidppRequests({ deviceIndex: DEV_INDEX, featureIndex: 7, fn: 2 }).length >= 1);
  assert.equal(device.hidppRequests({ featureIndex: 7, fn: 3 }).length, 0, 'discovery/read sent no DPI setter');
  assert.equal(device.hidppRequests({ featureIndex: 8, fn: 2 }).length, 0, 'discovery/read sent no rate setter');

  // An absent feature (0x2202, probed during discovery) gets a HID++ 2.0 error reply.
  const absentLookup = device.reports.find((report) => {
    const request = parseFrame(report.bytes);
    return !!request && request.devIndex === DEV_INDEX && request.featureIndex === 0
      && ((request.params[0] << 8) | request.params[1]) === 0x2202;
  });
  assert.ok(absentLookup, 'the driver probed 0x2202');
  const absentReply = parseFrame(absentLookup.reply ?? []);
  assert.ok(absentReply, 'the fake answered the unknown feature');
  assert.equal(absentReply.featureIndex, 0xff, 'error replies carry feature index 0xff');
  assert.equal(absentReply.fnSw, 0x00, 'the echoed request feature index (root, 0) sits in the function byte');
  assert.deepEqual([...absentReply.params.subarray(0, 2)], [0x00, 0x0b], 'requested fnSw, then error code');

  // Experimental off: the value is kept, nothing is written.
  const before = device.reports.length;
  const result = await driver.setSetting('dpi', { stages: [{ dpi: 3200, color: '#ffffff' }], active: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.deferred, true);
  assert.equal(device.reports.length, before, 'a gated write produces no outbound report');
  assert.equal((driver.getSettings().dpi as DpiStagesValue).stages[0].dpi, 3200);

  await driver.disconnect();
  assert.equal(driver.peekStatus().connected, false);
  assert.equal(device.closed, true);
});

test('logitech driver over fake HID: allowed writes carry the clamped values', async () => {
  const { driver, device } = logitechRig(true);
  await driver.connect();

  const dpi = await driver.setSetting('dpi', { stages: [{ dpi: 999_999, color: '#ffffff' }], active: 0 });
  assert.equal(dpi.ok, true, dpi.error);
  const write = device.hidppRequests({ deviceIndex: DEV_INDEX, featureIndex: 7, fn: 3 }).at(-1);
  assert.ok(write, 'a setSensorDpi frame reached the transport');
  assert.equal(write.reportId, REPORT_SHORT);
  // The fake reports 800..25600 step 1, so 999999 clamps to 0x6400 and is sent as [sensor, X].
  assert.deepEqual([...write.params], [0x00, 0x64, 0x00]);
  assert.match(serializeReports([device.reports.at(-1)!])[0], /^write 10 02 07 30 00 64 00/);

  const rate = await driver.setSetting('pollingRate', 500);
  assert.equal(rate.ok, true, rate.error);
  assert.deepEqual(device.reports.at(-1)!.bytes, [0x10, 0x02, 0x08, 0x20, 0x02, 0x00, 0x00]);

  const refused = await driver.setSetting('pollingRate', 4000);
  assert.equal(refused.ok, false);
  assert.match(refused.error ?? '', /does not list 4000 Hz/);
  await driver.disconnect();
});

/* ------------------------------------------------------------------ raw HID handle */

test('fake HID: feature reports, data events, disconnected/IO-error modes and unplug', async () => {
  const transport = new FakeHidTransport([{ info: IFACE }]);
  const device = transport.device(PATH);

  device.onFeatureReport(0x05, () => [0x05, 0xaa, 0xbb, 0xcc, 0xdd]);
  assert.deepEqual([...await device.getFeatureReport(0x05, 4)], [0x05, 0xaa, 0xbb, 0xcc]);

  // SET_FEATURE then GET_FEATURE is what the Windows HID++ transport does.
  device.onHidpp({ reportId: REPORT_LONG, featureIndex: 0x0a, fn: 1 }, () => ({ params: [0xde, 0xad, 0xbe, 0xef] }));
  await device.sendFeatureReport(frame(1, 0x0a, 1, [0, 0, 0, 0]));
  const featureReply = await device.getFeatureReport(REPORT_LONG, 20);
  assert.deepEqual([...featureReply.subarray(0, 8)], [0x11, 0x01, 0x0a, 0x10, 0xde, 0xad, 0xbe, 0xef]);
  assert.equal(device.reportsOf('feature').length, 1);

  // A written HID++ request answers through the data event as well as through read().
  const seen: Buffer[] = [];
  device.on('data', (chunk) => seen.push(chunk));
  device.onHidpp({ featureIndex: 0x0b, fn: 0 }, () => ({ params: [1, 2, 3] }));
  await device.write(frame(1, 0x0b, 0, []));
  await immediate();
  assert.equal(seen.length, 1);
  assert.deepEqual([...seen[0]], [0x10, 0x01, 0x0b, 0x00, 0x01, 0x02, 0x03]);

  device.setMode('disconnected');
  await assert.rejects(device.write(frame(1, 0x0b, 0, [])), /disconnected/);
  assert.ok(device.reports.at(-1)?.error, 'a refused call is still recorded');
  device.setMode('io-error');
  await assert.rejects(device.sendFeatureReport([0x05, 0x00]), /I\/O error/);
  device.setMode('ok');

  const other = new FakeHidTransport([{ info: IFACE }]);
  assert.equal(other.devices().length, 1);
  other.unplug(PATH);
  assert.equal(other.devices().length, 0);
  await assert.rejects(other.open(PATH), /not present/);
});

/* ------------------------------------------------------------------ Razer serial */

const SERIAL_PATH = 'COM9';
const SERIAL_PNP = 'USB\\VID_1532&PID_052C&MI_04';

/** Build a 0x04-prefixed reply whose length byte matches FrameSplitter's `len + 3` rule. */
function commandReply(target: number, dir: number, cmd: number, data: number[]): number[] {
  const bytes = new Array<number>(10 + data.length).fill(0);
  bytes[0] = 0x04;
  bytes[2] = (bytes.length - 3) & 0xff;
  bytes[7] = target;
  bytes[8] = dir;
  bytes[9] = cmd;
  data.forEach((b, i) => { bytes[10 + i] = b; });
  return bytes;
}

/** Scripted headset: link status, battery, sidetone reads and sidetone-write acknowledgements. */
function krakenResponder(written: Uint8Array): FakeSerialReply | null {
  if (written[1] === 0x9a) return { bytes: [0x04, 0x00, 0x05, 0x00, 0x9a, 0x00, 0x00, 0x01] };
  const target = written[4], dir = written[5], cmd = written[6];
  if (cmd === nxp.CMD.battery) return { bytes: commandReply(target, dir, cmd, [5, 0x10, 0x04, 87]), chunkSize: 1 };
  if (cmd === nxp.CMD.sidetone) return { bytes: commandReply(target, dir, cmd, [1, 2]) };
  return null;
}

test('Razer serial link over fake serial: enumeration, request/reply, writes and close', async (t) => {
  const bus = new FakeSerialBus([{ path: SERIAL_PATH, pnpId: SERIAL_PNP, respond: krakenResponder }]);
  bus.install();
  try {
    // `SerialLink` resolves `serialport` lazily. With `--external:serialport` the loader patch below answers;
    // when a test build inlines serialport, `findPort` reaches the real module and the fake cannot participate.
    let found: PortInfo | null = null;
    try {
      found = await findPort(0x1532, 0x052c, 4);
    } catch {
      found = null;
    }
    if (found?.path !== SERIAL_PATH) {
      t.skip('serialport is bundled in this test build; run the test with --external:serialport');
      return;
    }

    const link = new SerialLink(SERIAL_PATH, 115200, 50);
    await assert.rejects(link.request(nxp.get(nxp.CMD.battery)), /port not open/);
    await link.open();
    assert.equal(link.isOpen, true);

    const status = await link.request(nxp.LINK_STATUS_REQUEST);
    assert.deepEqual(status, { kind: 'link', state: 1 });

    // The battery reply is emitted one byte at a time; FrameSplitter reassembles it.
    const battery = await link.request(nxp.get(nxp.CMD.battery));
    assert.ok(battery && battery.kind === 'cmd');
    assert.equal(nxp.decodeBattery(battery.frame).percent, 87);
    assert.equal(nxp.decodeBattery(battery.frame).voltage, 4100);
    assert.equal(nxp.decodeBattery(battery.frame).charging, true);

    const sidetone = await link.request(nxp.get(nxp.CMD.sidetone));
    assert.ok(sidetone && sidetone.kind === 'cmd');
    assert.equal(nxp.decodeSidetone(sidetone.frame), 3);

    const set = await link.request(nxp.setSidetone(4));
    assert.ok(set && set.kind === 'cmd');

    const port = bus.port(SERIAL_PATH);
    assert.ok(port, 'the fake module created the port');
    assert.equal(port.writes.length, 4);
    assert.deepEqual([...port.writes[0]], nxp.LINK_STATUS_REQUEST);
    assert.deepEqual([...port.writes[1]], nxp.get(nxp.CMD.battery));
    assert.deepEqual([...port.writes[3]], nxp.setSidetone(4));
    assert.equal(serializeSerialWrites(port)[0], '01 9a fc 00');

    await link.close();
    assert.equal(link.isOpen, false);
    await assert.rejects(link.request(nxp.get(nxp.CMD.battery)), /port not open/);
  } finally {
    bus.restore();
  }
});
