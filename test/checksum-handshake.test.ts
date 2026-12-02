// Checksum variants (CRC-8/CRC-16, variable positions), the connect-time handshake,
// and the packs those two features unblock (EPOS H3PRO, Sony INZONE, Poly BT600/BT700).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  crcValue, decodeReport, encodeHandshakeStep, encodeSetting, expandTemplate, frame, toHex, validateDefinition
} from '../src/main/devices/protocol/engine';
import { runHandshake, type HandshakeIO } from '../src/main/devices/protocol/handshake';
import { loadPacks } from '../src/main/devices/packs/load';
import { JsonHidDriver } from '../src/main/devices/drivers/json-hid-driver';
import type { DetectedHardware, DriverContext } from '../src/main/devices/driver';
import type { ProtocolDefinition } from '../src/main/devices/protocol/schema';
import { FakeHidTransport, type FakeHidDevice } from './helpers/fake-hid';

const ROOT = process.cwd();

const loaded = loadPacks(join(ROOT, 'devices'), 'bundled');

function defOf(id: string): ProtocolDefinition {
  const pack = loaded.packs.find((p) => p.id === id);
  assert.ok(pack, `pack ${id} did not load: ${JSON.stringify(loaded.rejected)}`);
  assert.ok(pack.protocol, `${id} has no protocol`);
  return pack.protocol;
}

const epos = defOf('h3pro-hybrid');
const sonyH5 = defOf('inzone-h5');
const polyBt600 = defOf('bt600-voyager-8200-uc');
const polyBt700 = defOf('bt700-voyager-focus-2');

const bytes123456789 = Array.from(Buffer.from('123456789'));
const hex = (n: number, width = 2) => n.toString(16).padStart(width, '0');

test('CRC-8 and CRC-16 match published check values including reflection and xor-out', () => {
  const crc = (width: 8 | 16, poly: number, init: number, refin = false, refout = false, xorOut = 0) =>
    crcValue(bytes123456789, 0, bytes123456789.length - 1, width, poly, init, refin, refout, xorOut);
  assert.equal(hex(crc(8, 0x07, 0x00)), 'f4', 'CRC-8 poly 0x07 init 0');
  assert.equal(hex(crc(8, 0x07, 0xff)), 'fb', 'CRC-8 poly 0x07 init 0xff (EPOS)');
  assert.equal(hex(crc(8, 0x31, 0x00, true, true)), 'a1', 'CRC-8/MAXIM reflected');
  assert.equal(hex(crc(8, 0x07, 0xff, true, true)), 'd0', 'CRC-8/ROHC reflected');
  assert.equal(hex(crc(16, 0x1021, 0xffff), 4), '29b1', 'CRC-16/CCITT-FALSE');
  assert.equal(hex(crc(16, 0x1021, 0x0000), 4), '31c3', 'CRC-16/XMODEM');
  assert.equal(hex(crc(16, 0x1021, 0xffff, true, true, 0xffff), 4), '906e', 'CRC-16/X-25');
});

test('frame resolves to: -1 and at: -1 against the template bytes before padding', () => {
  const def: ProtocolDefinition = {
    schema: 'tonedeck.protocol/1', id: 'ck', name: 'ck', model: 'ck', vendorId: 1, productIds: [1], source: 'test',
    transport: { reportId: 0, reportLength: 16, method: 'output', checksum: { type: 'sum8', from: 5, to: -1, at: -1 } },
    settings: [], queries: [], parsers: []
  };
  const body = frame(def, [1, 2, 3, 4, 5, 6]).slice(1);
  assert.equal(body.length, 16);
  assert.equal(body[6], 6, 'checksum sits directly after the 6-byte template');
  assert.equal(body[7], 0, 'padding follows the checksum');
  assert.deepEqual(validateDefinition(def), []);

  // xor/sum8 at fixed offsets stays byte-identical to the pre-CRC behaviour.
  const fixed = structuredClone(def);
  fixed.transport.checksum = { type: 'xor', from: 2, to: 3, at: 4 };
  assert.equal(toHex(frame(fixed, [1, 2, 3, 4, 5]).slice(1, 7)), '01 02 03 04 07 00');
});

test('EPOS H3PRO frames carry a CRC-8 over the payload words at offset 10', () => {
  assert.deepEqual(validateDefinition(epos), []);
  const [sidetone] = encodeSetting(epos, epos.settings.find((s) => s.key === 'sidetone')!, 128);
  assert.equal(sidetone.report.length, 107);
  const body = sidetone.report.slice(1);
  const expected = crcValue(body, 12, 17, 8, 0x07, 0xff);
  assert.equal(expected, 0x8e, 'independent CRC-8/HC check of payload 0a 00 0b 00 80 00');
  assert.equal(body[10], expected, 'CRC-8 low byte');
  assert.equal(body[11], 0, 'CRC word high byte stays 0');
  assert.equal(toHex(body.slice(0, 10)), 'eb fe 01 00 04 00 05 00 06 00');
  assert.equal(toHex(body.slice(12, 18)), '0a 00 0b 00 80 00');

  const battery = frame(epos, expandTemplate(epos.queries[0].request, 0, {}));
  const b = battery.slice(1);
  assert.equal(b[10], 0xa5, 'CRC of the battery request payload 12 00 03 00');
  assert.equal(toHex(b.slice(12, 16)), '12 00 03 00');

  // Battery reply: header, then group 12/03 and one little-endian percentage word.
  const reply = [1, 0xeb, 0xfe, 1, 0, 4, 0, 0, 0, 4, 0, 0, 0, 0x12, 0, 3, 0, 60, 0];
  const decoded = decodeReport(epos.parsers, reply.slice(1))!;
  assert.equal(decoded.parserId, 'battery');
  assert.equal(decoded.status.battery, 60);
});

test('Sony INZONE checksum follows the variable payload length', () => {
  assert.deepEqual(validateDefinition(sonyH5), []);
  const query = sonyH5.queries.find((q) => q.id === 'battery')!;
  const get = frame(sonyH5, expandTemplate(query.request, 0, {}));
  const g = get.slice(1);
  assert.equal(g.length, 63);
  assert.equal(g[12], g.slice(5, 12).reduce((a, b) => (a + b) & 0xff, 0), 'GET checksum at offset 12');
  assert.equal(g[13], 0, 'GET checksum is the last written byte');

  const [sidetone] = encodeSetting(sonyH5, sonyH5.settings.find((s) => s.key === 'sidetone')!, 64);
  const s = sidetone.report.slice(1);
  assert.equal(s[12], 25, '64/128 maps onto the device 0..50 range');
  assert.equal(s[13], 0xff);
  assert.equal(s[14], s.slice(5, 14).reduce((a, b) => (a + b) & 0xff, 0), 'SET checksum moves to offset 14');
  assert.equal(s[15], 0, 'padding starts after the moved checksum');

  // HCI event replies: report ID 2, event type 0x10, charger + percent at payload[0..1].
  const event = (eventId: number, payload: number[]) => {
    const report = new Array(64).fill(0);
    report.splice(0, 13 + payload.length, 2, 12 + payload.length, 4, 0xff, 8 + payload.length, 0, 0x96, 0xc3, 0x14, eventId, 0x10, 2, 0, ...payload);
    return report;
  };
  const batteryReply = decodeReport(sonyH5.parsers, event(0x04, [1, 57]).slice(1))!;
  assert.equal(batteryReply.parserId, 'battery');
  assert.equal(batteryReply.status.battery, 57);
  assert.equal(batteryReply.status.charging, true);
  const mixReply = decodeReport(sonyH5.parsers, event(0x22, [60]).slice(1))!;
  assert.equal(mixReply.settings.chatMix, 60);
});

test('Poly BT600 handshake framing, sidetone write and battery reply', () => {
  assert.deepEqual(validateDefinition(polyBt600), []);
  assert.deepEqual(validateDefinition(polyBt700), []);
  const nudge = encodeHandshakeStep(polyBt600, polyBt600.handshake![0])!;
  assert.equal(toHex(nudge.report), '06 01');
  const hello = encodeHandshakeStep(polyBt600, polyBt600.handshake![1])!;
  assert.equal(hello.report.length, 64);
  assert.equal(toHex(hello.report.slice(0, 11)), '07 01 01 10 07 00 00 00 01 01 02');

  const [sidetone] = encodeSetting(polyBt600, polyBt600.settings.find((s) => s.key === 'sidetone')!, 2);
  assert.equal(toHex(sidetone.report.slice(0, 12)), '07 01 01 10 07 20 00 00 05 04 10 02');

  // Battery reply: level 7 of 11 levels, charging, 45 minutes to empty.
  const reply = new Array(64).fill(0);
  reply.splice(0, 17, 7, 1, 1, 0x10, 0x0b, 2, 0, 0, 3, 0x0a, 0x1a, 7, 11, 1, 0, 45, 1);
  const decoded = decodeReport(polyBt600.parsers, reply.slice(1))!;
  assert.equal(decoded.parserId, 'battery');
  assert.equal(decoded.status.battery, 70);
  assert.equal(decoded.status.charging, true);
  assert.equal(decoded.status.extra?.talkTimeMinutes, 45);
  assert.equal(decoded.status.extra?.batteryLevels, 11);

  // The BT700 differs only in the declared report length and the omitted nudge.
  assert.equal(polyBt700.transport.reportLength, 503);
  assert.equal(polyBt700.handshake![0].kind, 'write');
  const bt700Hello = encodeHandshakeStep(polyBt700, polyBt700.handshake![0])!;
  assert.equal(bt700Hello.report.length, 504);
});

test('validateDefinition rejects impossible checksum and handshake combinations', () => {
  const noPoly = structuredClone(epos);
  noPoly.transport.checksum = { type: 'crc8', from: 12, to: -1, at: 10 };
  assert.match(validateDefinition(noPoly).join('\n'), /checksum\.poly/);

  const xorWithCrc = structuredClone(epos);
  xorWithCrc.transport.checksum = { type: 'xor', from: 2, to: 3, at: 4, poly: 7 };
  assert.match(validateDefinition(xorWithCrc).join('\n'), /only valid for crc8\/crc16/);

  const outside = structuredClone(epos);
  outside.transport.checksum = { type: 'sum8', from: 0, to: 105, at: 106 };
  assert.match(validateDefinition(outside).join('\n'), /checksum\.at/);

  const crc16Edge = structuredClone(epos);
  crc16Edge.transport.checksum = { type: 'crc16', poly: 0x1021, init: 0, from: 0, to: 10, at: 105 };
  assert.match(validateDefinition(crc16Edge).join('\n'), /checksum\.at/);

  const waitFirst = structuredClone(polyBt600);
  waitFirst.handshake = [waitFirst.handshake![2], waitFirst.handshake![1]];
  assert.match(validateDefinition(waitFirst).join('\n'), /must directly follow a write step/);

  const badWaitReport = structuredClone(polyBt600);
  badWaitReport.handshake = [{ kind: 'write', bytes: [1] }, { kind: 'wait', expect: ['helloDongle'], reportId: 300 }];
  assert.match(validateDefinition(badWaitReport).join('\n'), /reportId must be an integer 0\.\.255/);

  const unknownParser = structuredClone(polyBt600);
  unknownParser.handshake = [{ kind: 'write', bytes: [1] }, { kind: 'wait', expect: ['nope'] }];
  assert.match(validateDefinition(unknownParser).join('\n'), /unknown parser/);

  const badDelay = structuredClone(polyBt600);
  badDelay.handshake = [{ kind: 'delay', ms: 60001 }];
  assert.match(validateDefinition(badDelay).join('\n'), /ms must be an integer/);

  // frame() itself rejects an impossible spec even when a caller skips validateDefinition.
  assert.throws(
    () => frame({ ...epos, transport: { ...epos.transport, checksum: { type: 'crc8', from: 0, to: 1, at: 2 } } }, [1, 2]),
    /checksum\.poly/
  );
  assert.throws(
    () => frame({ ...epos, transport: { ...epos.transport, checksum: { type: 'xor', from: 0, to: 1, at: 2, poly: 7 } } }, [1, 2]),
    /only valid for crc8\/crc16/
  );
});

interface RecordingIO extends HandshakeIO {
  events: string[];
}

function recordingIO(overrides: Partial<HandshakeIO> = {}): RecordingIO {
  const events: string[] = [];
  return {
    events,
    send: async (w) => { events.push(`send:${w.report[0]}`); },
    wait: async (expect) => { events.push(`wait:${expect.join(',')}`); return true; },
    readFeature: async () => { events.push('readFeature'); return true; },
    sleep: async () => { events.push('sleep'); },
    ...overrides
  };
}

test('runHandshake frames and sequences writes, registering waits before the preceding write', async () => {
  const io = recordingIO();
  const result = await runHandshake(polyBt600, io);
  assert.equal(result.ok, true);
  assert.equal(result.steps, polyBt600.handshake!.length);
  assert.deepEqual(io.events, [
    'send:6',
    'wait:helloDongle', 'send:7',
    'wait:helloHeadset', 'send:7'
  ]);
});

test('runHandshake forwards the wait reply report shape', async () => {
  let seen: { reportId?: number; reportLength?: number } | undefined;
  const io = recordingIO({
    wait: async (expect, timeoutMs, signal, report) => { seen = report; return true; }
  });
  const result = await runHandshake(polyBt600, io);
  assert.equal(result.ok, true);
  assert.deepEqual(seen, { reportId: 7, reportLength: 63 });
});

test('runHandshake stops on a reply timeout and reports the failing step', async () => {
  const def = structuredClone(polyBt600);
  def.handshake = [
    { kind: 'write', bytes: [1, 1, 16, 7, 0, 0, 0, 1, 1, 2] },
    { kind: 'wait', expect: ['helloDongle'], timeoutMs: 25 },
    { kind: 'write', bytes: [1, 1, 16, 7, 32, 0, 0, 1, 1, 2] }
  ];
  let sends = 0;
  const io = recordingIO({
    send: async () => { sends += 1; },
    wait: async () => false
  });
  const result = await runHandshake(def, io);
  assert.equal(result.ok, false);
  assert.equal(result.failedStep, 1);
  assert.match(result.error ?? '', /timed out after 25 ms waiting for helloDongle/);
  assert.equal(sends, 1, 'later writes must not run after a failed wait');
});

test('runHandshake reports a failed write and skips the remaining steps', async () => {
  let sends = 0;
  const io = recordingIO({
    send: async () => { sends += 1; throw new Error('stall'); }
  });
  const result = await runHandshake(polyBt600, io);
  assert.equal(result.ok, false);
  assert.equal(result.failedStep, 0);
  assert.match(result.error ?? '', /write failed: stall/);
  assert.equal(sends, 1);
});

test('runHandshake aborts during a delay or a pending wait when disconnected', async () => {
  const delayDef = structuredClone(polyBt600);
  delayDef.handshake = [{ kind: 'delay', ms: 5000 }];
  const ctl = new AbortController();
  const delayed = await runHandshake(delayDef, recordingIO({
    sleep: async () => { ctl.abort(); }
  }), ctl.signal);
  assert.equal(delayed.aborted, true);

  const waitDef = structuredClone(polyBt600);
  waitDef.handshake = [
    { kind: 'write', bytes: [1, 1, 16, 7, 0, 0, 0, 1, 1, 2] },
    { kind: 'wait', expect: ['helloDongle'], timeoutMs: 5000 }
  ];
  const ctl2 = new AbortController();
  const io = recordingIO({
    wait: (expect, timeoutMs, signal) => new Promise((resolve) => {
      signal.addEventListener('abort', () => resolve(false), { once: true });
      ctl2.abort();
    })
  });
  const waited = await runHandshake(waitDef, io, ctl2.signal);
  assert.equal(waited.ok, false);
  assert.equal(waited.aborted, true);
});

test('runHandshake readFeature accepts any read or requires the named parser', async () => {
  const def = structuredClone(polyBt600);
  def.handshake = [{ kind: 'readFeature', reportId: 7, reportLength: 63, expect: ['helloDongle'] }];
  const miss = await runHandshake(def, recordingIO({ readFeature: async () => false }));
  assert.equal(miss.ok, false);
  assert.match(miss.error ?? '', /did not decode as helloDongle/);

  const hit = await runHandshake(def, recordingIO({ readFeature: async () => true }));
  assert.equal(hit.ok, true);
});

/* ---------- real driver over the fake HID transport ---------- */

const fakeHid = (() => {
  const byPath = new Map<string, FakeHidDevice>();
  let installed = false;
  return {
    register(device: FakeHidDevice): void {
      byPath.set(device.path, device);
      if (installed) return;
      installed = true;
      const resolved = require.resolve('node-hid');
      const moduleExports = {
        HIDAsync: {
          open: async (path: string) => {
            const found = byPath.get(path);
            if (!found) throw new Error(`fake node-hid: no device at ${path}`);
            return found;
          }
        },
        devices: () => [...byPath.values()].map((d) => d.info)
      };
      (require.cache as Record<string, NodeModule>)[resolved] = {
        id: resolved, filename: resolved, loaded: true, exports: moduleExports
      } as unknown as NodeModule;
    }
  };
})();

function bt600Hardware(path: string): DetectedHardware {
  const info = { vendorId: 0x047f, productId: 0x02ee, path, interface: 3, usagePage: 0xffa2, usage: 3 };
  return { key: `json:${path}`, vendorId: 0x047f, productId: 0x02ee, serial: '', product: 'Poly BT600', interfaces: [info] };
}

const driverContext: DriverContext = { experimental: () => true, log: () => {}, vendorWritesAllowed: () => true };

test('JsonHidDriver runs the Poly session handshake before the first query', async () => {
  const transport = new FakeHidTransport();
  const info = { vendorId: 0x047f, productId: 0x02ee, path: 'poly-bt600-fake', interface: 3, usagePage: 0xffa2, usage: 3 };
  const device = transport.add(info);
  fakeHid.register(device);

  const helloAck = (addr: number) => {
    const reply = new Array(64).fill(0);
    reply.splice(0, 11, 7, 1, 1, 0x10, 6, addr, 0, 0, 8, 1, 2);
    return reply;
  };
  const batteryReply = new Array(64).fill(0);
  batteryReply.splice(0, 17, 7, 1, 1, 0x10, 0x0b, 2, 0, 0, 3, 0x0a, 0x1a, 8, 11, 0, 0, 80, 1);
  device.onRawReport(7, (report) => {
    const payload = Array.from(report).slice(1);
    if (payload[7] === 1) return helloAck(payload[4] === 0 ? 0x00 : 0x02);
    if (payload[7] === 2 && payload[8] === 0x0a && payload[9] === 0x1a) return batteryReply;
    return null;
  });

  const driver = new JsonHidDriver(polyBt600, bt600Hardware(info.path), driverContext);
  const events: string[] = [];
  driver.onEvent((e) => { if (e.type === 'error') events.push(e.message); });
  await driver.connect();
  assert.deepEqual(events, []);

  const sent = device.reports.filter((r) => r.kind === 'write').map((r) => toHex(r.bytes.slice(0, 12)));
  assert.equal(sent[0], '06 01');
  assert.equal(sent[1], '07 01 01 10 07 00 00 00 01 01 02 00');
  assert.equal(sent[2], '07 01 01 10 07 20 00 00 01 01 02 00');

  const status = await driver.getStatus();
  assert.equal(status.battery, 80);
  assert.equal(status.charging, false);
  assert.equal(status.extra?.talkTimeMinutes, 80);

  const result = await driver.setSetting('sidetone', 2);
  assert.equal(result.ok, true);
  const last = device.reports.filter((r) => r.kind === 'write').at(-1)!;
  assert.equal(toHex(last.bytes.slice(0, 12)), '07 01 01 10 07 20 00 00 05 04 10 02');
  await driver.disconnect();
});

test('JsonHidDriver reports a handshake timeout and keeps the device connected', async () => {
  const transport = new FakeHidTransport();
  const info = { vendorId: 0x047f, productId: 0x02ee, path: 'poly-bt600-silent', interface: 3, usagePage: 0xffa2, usage: 3 };
  const device = transport.add(info);
  fakeHid.register(device);

  // Real clock on purpose: the driver's wait timeout is a production timer, and the assertion is
  // that it fires and is reported; 25 ms keeps the suite fast. All sequencing/abort logic is
  // covered deterministically by the runHandshake tests above.
  const def = structuredClone(polyBt600);
  def.handshake = [
    { kind: 'write', bytes: [1, 1, 16, 7, 0, 0, 0, 1, 1, 2] },
    { kind: 'wait', expect: ['helloDongle'], timeoutMs: 25 }
  ];
  def.queries = [];
  def.parsers = [];
  const driver = new JsonHidDriver(def, bt600Hardware(info.path), driverContext);
  const errors: string[] = [];
  driver.onEvent((e) => {
    if (e.type === 'error') errors.push(e.message);
  });
  await driver.connect();
  assert.equal(errors.length, 1);
  assert.match(errors[0], /handshake step 1: timed out after 25 ms waiting for helloDongle/);
  assert.equal(driver.peekStatus().connection, 'usb');
  await driver.disconnect();
});
