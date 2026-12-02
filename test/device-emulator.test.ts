// The device emulator: exact report kind/ID/length/collection enforcement, fault injection,
// transcript assertions, and real script-pack + protocol-pack runs against it.
//
// The regression at the centre: ASUS Aura report 0x5D is an OUTPUT report. Sending it as a
// FEATURE report (the GitHub issue #4 bug) must fail, and a 17-byte output frame must pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { JsonHidDriver } from '../src/main/devices/drivers/json-hid-driver';
import { ScriptDriver } from '../src/main/devices/drivers/script-driver';
import type { DetectedHardware, DriverContext } from '../src/main/devices/driver';
import {
  assertFrame, assertFrames, createEmulatedDevice, EmulatorBusyError, EmulatorDisconnectedError,
  EmulatorProtocolError, EmulatorTimeoutError, installEmulatedHidModule, loadPackDir, runScenario
} from '../src/main/devices/emulator';
import type { EmulatedDeviceSpec } from '../src/main/devices/emulator';
import { HidBroker, pickPluginInterface } from '../src/main/devices/plugins/hid-broker';

const ROOT = process.cwd();
const AURA = 0x5d;

const frame = (length: number, ...bytes: number[]): number[] => {
  const out = new Array<number>(length).fill(0);
  bytes.forEach((b, i) => { out[i] = b & 0xff; });
  return out;
};

/** ASUS ROG laptop keyboard: a vendor collection whose only report is OUTPUT 0x5D, 16-byte payload. */
function auraKeyboard(spec: Partial<EmulatedDeviceSpec> = {}) {
  return createEmulatedDevice({
    vendorId: 0x0b05,
    productId: 0x1866,
    product: 'ROG Laptop Keyboard (Aura)',
    ...spec,
    interfaces: spec.interfaces ?? [{
      interface: 2,
      usagePage: 0xff31,
      usage: 0x0080,
      product: 'ROG Laptop Keyboard (Aura)',
      output: [{ id: AURA, length: 16, label: 'Aura 0x5D' }]
    }]
  });
}

const ctx = (experimental = true): DriverContext => ({
  experimental: () => experimental,
  vendorWritesAllowed: () => true,
  log: () => undefined
});

test('ASUS 0x5D: a FEATURE write fails, a 17-byte OUTPUT write passes', async () => {
  const device = auraKeyboard();
  const handle = await device.openInterface(2);
  const good = frame(17, 0x5d, 0xb9);
  await handle.write(good);
  assertFrame(device.transcript.writes()[0], {
    kind: 'output', direction: 'out', reportId: AURA, length: 17, interface: 2, bytes: [0x5d, 0xb9]
  });

  // The GitHub issue #4 frame: 0x5D sent with SetFeature. Wrong kind and wrong length, and the
  // kind error must win so the author reads "this report is OUTPUT only", not "64 != 17".
  const buggy = frame(64, 0x5d, 0xb9);
  await assert.rejects(
    () => handle.sendFeatureReport(buggy),
    (e: unknown) => e instanceof EmulatorProtocolError
      && e.message === 'emulator: report 0x5d on interface 2 is declared OUTPUT only; this device does not accept it as a FEATURE report (send it with write(); a SET_FEATURE fails)'
  );
  // Even the correct length is refused as a feature report.
  await assert.rejects(() => handle.sendFeatureReport(frame(17, 0x5d, 0xb9)), /declared OUTPUT only/);

  const errors = device.transcript.errors();
  assert.equal(errors.length, 2);
  assertFrame(errors[0], { kind: 'feature', reportId: AURA, length: 64, interface: 2, ok: false });
  assert.match(errors[0].error ?? '', /OUTPUT only/);
});

test('an OUTPUT write to a FEATURE-only report is rejected, like the inverse bug', async () => {
  const device = createEmulatedDevice({
    vendorId: 0x0b05, productId: 0x19af, product: 'Aura LED Controller',
    interfaces: [{ interface: 1, usagePage: 0xff72, usage: 0xa1, feature: [{ id: 0xec, length: 64, value: [0xec, 0x02] }] }]
  });
  const handle = await device.openInterface(1);
  const reply = await handle.getFeatureReport(0xec, 65);
  assert.equal(reply.length, 65);
  assert.deepEqual([...reply.subarray(0, 3)], [0xec, 0xec, 0x02]);
  await assert.rejects(
    () => handle.write(frame(65, 0xec, 0x82)),
    (e: unknown) => e instanceof EmulatorProtocolError
      && e.message === 'emulator: report 0xec on interface 1 is declared FEATURE only; this device does not accept it as an OUTPUT report (use sendFeatureReport)'
  );
  await assert.rejects(() => handle.getFeatureReport(0xec, 64), /must be exactly 65 bytes/);
});

test('report lengths are exact for writes, feature reads and input reports', async () => {
  const device = createEmulatedDevice({
    vendorId: 0x1038, productId: 0x226d, product: 'Nova 3X',
    interfaces: [{
      interface: 3, usagePage: 0xffc0, usage: 1,
      output: [{ id: 0, length: 63 }],
      input: [{ id: 0, length: 63 }],
      feature: [{ id: 0x05, length: 31 }]
    }]
  });
  const handle = await device.openInterface(3);
  // Unnumbered output: node-hid buffers are payload + 1 byte, so 63-byte reports are 64 bytes.
  await handle.write(new Array<number>(64).fill(0));
  await assert.rejects(() => handle.write(new Array<number>(63).fill(0)), /must be exactly 64 bytes \(63-byte payload \+ report id\); got 63/);
  await assert.rejects(() => handle.write(new Array<number>(65).fill(0)), /got 65/);
  // Feature reads ask for payload + 1 and return that many bytes.
  assert.equal((await handle.getFeatureReport(0x05, 32)).length, 32);
  await assert.rejects(() => handle.getFeatureReport(0x05, 31), /must be exactly 32 bytes/);
  await assert.rejects(() => handle.getFeatureReport(0x06, 32), /has no FEATURE report 0x06/);
  // Input: an unnumbered report arrives without the ID byte (node-hid strips a zero report ID).
  assert.throws(() => device.emitInput(0, new Array<number>(62).fill(0)), /payload must be exactly 63 bytes \(got 62\)/);
  device.emitInput(0, frame(63, 0xb0, 0x03));
  assertFrame(device.transcript.inputs()[0], { kind: 'input', direction: 'in', reportId: 0, length: 63, interface: 3, bytes: [0xb0, 0x03] });
  assert.throws(() => device.emitInput(0, new Array<number>(64).fill(0)), /exactly 63 bytes/);
});

test('multi-interface selection by usage page, with per-collection report enforcement', async () => {
  const device = createEmulatedDevice({
    vendorId: 0x0b05, productId: 0x1234, product: 'Mixed device',
    interfaces: [
      { interface: 0, usagePage: 0x01, usage: 0x06, input: [{ id: 0, length: 8 }] },
      { interface: 2, usagePage: 0xff31, usage: 0x80, output: [{ id: 0x5d, length: 16 }] },
      { interface: 3, usagePage: 0xff72, usage: 0xa1, output: [{ id: 0xec, length: 64 }] }
    ]
  });
  const ifaces = device.interfaces();
  assert.equal(ifaces.length, 3);
  assert.equal(pickPluginInterface({ usagePage: 0xff31 }, ifaces)?.interface, 2);
  assert.equal(pickPluginInterface({ usagePage: 0xff31, usage: 0x80 }, ifaces)?.interface, 2);
  assert.equal(pickPluginInterface({ usagePage: 0xff31, interface: 2 }, ifaces)?.interface, 2);
  assert.equal(pickPluginInterface({ usagePage: 0xff72 }, ifaces)?.interface, 3);
  assert.equal(pickPluginInterface({ usagePage: 0x0c }, ifaces), null, 'consumer control is never selected');
  assert.equal(pickPluginInterface({ usagePage: 0xff00 }, ifaces), null, 'no such collection');

  // A handle is bound to its collection: 0x5D does not exist on interface 3 (and vice versa).
  const aura = await device.openInterface(2);
  const controller = await device.openInterface(3);
  await aura.write(frame(17, 0x5d));
  await assert.rejects(() => controller.write(frame(17, 0x5d)), /interface 3 has no OUTPUT report 0x5d \(declared: 0xec\)/);
  await assert.rejects(() => aura.write(frame(65, 0xec)), /interface 2 has no OUTPUT report 0xec \(declared: 0x5d\)/);
  assert.equal(device.transcript.writes()[0].path, ifaces[1].path);
});

test('reply matching, request timeouts, and device-initiated input through the real broker', async () => {
  const device = createEmulatedDevice({
    vendorId: 0x0b05, productId: 0x19af, product: 'Aura LED Controller',
    interfaces: [{ interface: 1, usagePage: 0xff72, usage: 0xa1, output: [{ id: 0xec, length: 64 }], input: [{ id: 0xec, length: 64 }] }]
  });
  device.onOutput(0xec, (report) => {
    if (report.payload[0] === 0x30) {
      report.emitInput(0xec, frame(64, 0x30, 0x00, 0x00, 0x03));
    }
  });
  const notifications: number[][] = [];
  device.onInput(0xec, (report) => { notifications.push([...report.payload]); });
  const broker = new HidBroker({ vendorId: 0x0b05, verified: true, experimental: () => true }, device.opener);
  const iface = await broker.open({ usagePage: 0xff72, usage: 0xa1 }, device.interfaces());
  assert.equal(iface.interface, 1);

  const reply = await broker.request(frame(65, 0xec, 0x30), { match: [0xec, 0x30], timeoutMs: 50 });
  assert.ok(reply, 'a matching reply was delivered');
  assert.deepEqual([...reply!.subarray(0, 2)], [0xec, 0x30]);
  assertFrame(device.transcript.reads()[0], { kind: 'input', direction: 'in', reportId: 0xec, length: 65, interface: 1 });
  assert.equal(notifications.length, 1, 'the per-report input handler saw the notification');
  assert.deepEqual(notifications[0].slice(0, 2), [0x30, 0x00]);
  // The request still gets exactly one write, byte-for-byte.
  assertFrame(device.transcript.writes()[0], { kind: 'output', reportId: 0xec, length: 65, bytes: [0xec, 0x30] });

  // No handler emits 0x99, so the broker's own (real, short) timeout returns null.
  const silent = await broker.request(frame(65, 0xec, 0x99), { match: [0xec, 0x99], timeoutMs: 20 });
  assert.equal(silent, null);
  await broker.close();
});

test('fault injection: busy, I/O error, open timeout, disconnect and reconnect', async () => {
  const device = auraKeyboard();
  const handle = await device.openInterface(2);
  const good = frame(17, 0x5d);
  await handle.write(good);

  device.fault({ kind: 'output', reportId: AURA, error: 'busy' });
  await assert.rejects(() => handle.write(good), (e: unknown) => e instanceof EmulatorBusyError && /device busy/.test(e.message));
  device.fault({ kind: 'output', error: 'io', times: 1 });
  await assert.rejects(() => handle.write(good), /I\/O error during OUTPUT report 0x5d/);

  device.fault({ kind: 'open', error: 'timeout', times: 1 });
  await assert.rejects(() => device.opener(device.interfaces()[0].path), (e: unknown) => e instanceof EmulatorTimeoutError && /opening .* timed out/.test(e.message));
  const reopened = await device.openInterface(2);
  await reopened.write(good);

  const errors: Error[] = [];
  reopened.on('error', (e: Error) => { errors.push(e); });
  device.disconnect('USB unplugged');
  assert.equal(device.isConnected, false);
  assert.ok(errors[0] instanceof EmulatorDisconnectedError);
  assert.match(errors[0].message, /USB unplugged/);
  await assert.rejects(() => reopened.write(good), /device is disconnected/);
  await assert.rejects(() => device.opener(device.interfaces()[0].path), /device is disconnected; reconnect\(\)/);

  device.reconnect();
  const after = await device.openInterface(2);
  await after.write(good);
  await assert.rejects(() => reopened.write(good), /was closed; open the interface again/);
  assert.equal(device.transcript.writes().filter((e) => e.ok).length, 3);
});

test('transcript assertions check kind, id, length, collection and bytes', async () => {
  const device = auraKeyboard();
  device.advance(5);
  const handle = await device.openInterface(2);
  await handle.write(frame(17, 0x5d, 0xb9));
  device.advance(10);
  await handle.write(frame(17, 0x5d, 0x05, 0x20, 0x31, 0x00, 0x08));
  assert.equal(device.transcript.writes()[1].at, 15, 'virtual time labels the frames');

  assertFrames(device.transcript.writes(), [
    { kind: 'output', reportId: 0x5d, length: 17, interface: 2, bytes: [0x5d, 0xb9] },
    { kind: 'output', reportId: 0x5d, length: 17, interface: 2, bytes: [0x5d, 0x05, 0x20, 0x31, 0x00, 0x08] }
  ]);
  assert.throws(() => device.transcript.assertFrames([{ length: 65 }]), /transcript mismatch at #0/);
  assert.throws(() => device.transcript.assertFrames([{ reportId: 0x5d }]), /expected 1 frame\(s\), transcript has 2/);
  assert.throws(
    () => assertFrames(device.transcript.writes(), [{ kind: 'feature', reportId: 0x5d }]),
    /expected: .*feature.*\n  actual:   #0 out output/
  );
  assert.throws(() => assertFrame(undefined, { reportId: AURA }, 'first write'), /first write is missing/);
  // A failed attempt is not a normal frame.
  device.transcript.clear();
  await assert.rejects(() => handle.write(frame(16, 0x5d)));
  assert.equal(device.transcript.all().length, 1);
  assert.throws(() => device.transcript.assertFrames([{ reportId: 0x5d }]), /transcript mismatch at #0/);
  assertFrame(device.transcript.all()[0], { ok: false, reportId: 0x5d, length: 16, interface: 2 });
});

test('integration: ASUS script pack writes only 17-byte OUTPUT 0x5D frames', async () => {
  const pack = loadPackDir(join(ROOT, 'devices', 'asus', 'rog-laptop-keyboard'));
  assert.ok(pack.script, 'script pack loaded');
  const device = auraKeyboard();
  const driver = new ScriptDriver(
    { manifest: pack.manifest, code: pack.script.code, file: pack.script.file, shape: pack.script.shape },
    device.hardware(), ctx(), device.opener
  );
  await driver.connect();
  const result = await driver.setSetting('lighting.effect', 'breathing');
  assert.equal(result.ok, true, result.error);
  const writes = device.transcript.writes();
  assert.equal(writes.length, 6, 'init (3 frames), set effect, apply, set');
  for (const write of writes) assertFrame(write, { kind: 'output', reportId: AURA, length: 17, interface: 2 });
  assertFrame(writes[0], { reportId: AURA, bytes: [0x5d, 0xb9] });
  assert.equal(String.fromCharCode(...writes[1].bytes.slice(1, 15)), 'ASUS Tech.Inc.');
  // Protocol-level bytes are stable; colours follow the pack's current defaults, so only the
  // opcode, mode and speed are pinned here.
  assert.deepEqual(writes[3].bytes.slice(0, 4), [0x5d, 0xb3, 0, 1]);
  assert.equal(writes[3].bytes[7], 0xeb, 'normal effect speed');
  assert.deepEqual(writes[4].bytes.slice(0, 2), [0x5d, 0xb4]);
  assert.deepEqual(writes[5].bytes.slice(0, 2), [0x5d, 0xb5]);
  assert.equal(device.transcript.errors().length, 0);
  await driver.disconnect();
});

test('integration: JSON protocol pack runs through JsonHidDriver on an emulated node-hid', async () => {
  const pack = loadPackDir(join(ROOT, 'devices', 'steelseries', 'arctis-nova-3x-wireless'));
  assert.ok(pack.protocol, 'protocol pack loaded');
  const def = pack.protocol;
  const device = createEmulatedDevice({
    vendorId: def.vendorId, productId: def.productIds[0], product: pack.manifest.name,
    interfaces: [{
      interface: def.transport.interface ?? 0,
      usagePage: def.transport.usagePage,
      usage: def.transport.usage,
      output: [{ id: def.transport.reportId, length: def.transport.reportLength }],
      input: [{ id: def.transport.reportId, length: def.transport.reportLength }]
    }]
  });
  device.onOutput(def.transport.reportId, (report) => {
    if (report.payload[0] !== 0xb0) return;
    const payload = frame(def.transport.reportLength, 0xb0, 0x03, 0, 57, 1);
    report.emitInput(def.transport.reportId, payload);
  });
  const restore = installEmulatedHidModule(device);
  try {
    const hardware: DetectedHardware = device.hardware();
    const driver = new JsonHidDriver(def, hardware, ctx());
    await driver.connect();
    const status = await driver.getStatus();
    assert.equal(status.battery, 57);
    assert.equal(status.charging, true);
    assert.equal(status.connection, 'wireless');

    const set = await driver.setSetting('sidetone', 7);
    assert.equal(set.ok, true, set.error);
    const writes = device.transcript.writes();
    const sidetone = writes.find((w) => w.bytes[1] === 0x39);
    assert.ok(sidetone, 'sidetone command was written');
    assertFrame(sidetone, {
      kind: 'output', reportId: def.transport.reportId, length: def.transport.reportLength + 1,
      interface: def.transport.interface, bytes: [0, 0x39, 7]
    });
    assertFrame(device.transcript.inputs()[0], {
      kind: 'input', direction: 'in', reportId: 0, length: def.transport.reportLength, interface: def.transport.interface, bytes: [0xb0, 0x03]
    });
    await driver.disconnect();
  } finally {
    restore();
  }
});

test('scenario runner asserts a script pack transcript exactly', async () => {
  const result = await runScenario({
    packDir: join(ROOT, 'devices', 'asus', 'rog-laptop-keyboard'),
    scenario: {
      experimental: true,
      device: {
        interfaces: [{
          interface: 2, usagePage: '0xff31', usage: '0x0080',
          output: [{ id: '0x5d', bufferLength: 17, label: 'Aura' }]
        }]
      },
      steps: [
        { step: 'connect' },
        { step: 'advance', ms: 25 },
        { step: 'set', key: 'lighting.effect', value: 'static' },
        { step: 'disconnect' }
      ],
      expect: {
        writes: [
          { kind: 'output', reportId: '0x5d', length: 17, interface: 2, bytes: ['0x5d', '0xb9'] },
          { kind: 'output', reportId: '0x5d', length: 17, interface: 2, bytes: ['0x5d', ...Buffer.from('ASUS Tech.Inc.')] },
          { kind: 'output', reportId: '0x5d', length: 17, interface: 2, bytes: ['0x5d', '0x05'] },
          { kind: 'output', reportId: '0x5d', length: 17, interface: 2, bytes: ['0x5d', '0xb3', '0x00', '0x00'] },
          { kind: 'output', reportId: '0x5d', length: 17, interface: 2, bytes: ['0x5d', '0xb4'] },
          { kind: 'output', reportId: '0x5d', length: 17, interface: 2, bytes: ['0x5d', '0xb5'] }
        ]
      }
    }
  });
  assert.equal(result.ok, true, result.failures.join('\n'));
  assert.equal(result.transcript.length, 6);
  assert.equal(result.steps.filter((s) => s.ok).length, 4);
  assert.equal(result.transcript[0].at, 25, 'advance() moved the virtual clock');
});
