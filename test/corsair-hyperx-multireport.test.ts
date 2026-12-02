// Multi-report-ID protocol support: per-write/per-query report IDs, input-report queries,
// and the Corsair/HyperX packs that use them. The fake transport applies the same framing
// rules as node-hid/HIDAPI (report ID first, payload padded to the declared length).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { loadPacks } from '../src/main/devices/packs/load';
import {
  decodeReport, encodeSetting, encodeWrites, expandTemplate, frame, toHex, validateDefinition
} from '../src/main/devices/protocol/engine';
import { InputReportQueue, matchesInputReport } from '../src/main/devices/protocol/input';
import type { ProtocolDefinition, ProtocolQuery } from '../src/main/devices/protocol/schema';
import type { SettingValue } from '../src/shared/types';

const ROOT = process.cwd();
const loaded = loadPacks(join(ROOT, 'devices'), 'bundled');

function defOf(id: string): ProtocolDefinition {
  const pack = loaded.packs.find((p) => p.id === id);
  assert.ok(pack, `pack ${id} did not load; rejected: ${JSON.stringify(loaded.rejected)}`);
  assert.ok(pack.protocol, `${id} has no protocol`);
  assert.deepEqual(validateDefinition(pack.protocol), [], `${id}: validateDefinition`);
  return pack.protocol;
}

function encodedQuery(def: ProtocolDefinition, query: ProtocolQuery): number[] {
  return frame(
    def,
    expandTemplate(query.request, 0, {}),
    query.reportId ?? def.transport.reportId,
    query.reportLength ?? def.transport.reportLength
  );
}

test('every per-write/per-query report ID is a byte and frames at its declared length', () => {
  const packs = loaded.packs.filter((p) => p.protocol && /^(corsair|hyperx)$/i.test(p.manifest.vendor));
  assert.ok(packs.length >= 10);
  for (const pack of packs) {
    const def = pack.protocol!;
    for (const setting of def.settings) {
      for (const value of [setting.default, ...(setting.kind === 'toggle' || setting.kind === 'slider' ? [0, 1] : [])] as SettingValue[]) {
        for (const write of encodeSetting(def, setting, value)) {
          assert.ok(Number.isInteger(write.reportId) && write.reportId >= 0 && write.reportId <= 255, `${pack.id}/${setting.key}: reportId`);
          assert.equal(write.report[0], write.reportId, `${pack.id}/${setting.key}: wire report ID`);
          assert.equal(write.report.length, write.reportLength + 1, `${pack.id}/${setting.key}: wire length`);
        }
      }
    }
    for (const query of def.queries) {
      if (query.input) {
        assert.equal(query.request.length, 0, `${pack.id}/${query.id}: input query must not send`);
        assert.ok(query.reportId !== undefined, `${pack.id}/${query.id}: input query needs reportId`);
        continue;
      }
      const report = encodedQuery(def, query);
      assert.equal(report[0], query.reportId ?? def.transport.reportId, `${pack.id}/${query.id}: request report ID`);
      assert.equal(report.length, (query.reportLength ?? def.transport.reportLength) + 1, `${pack.id}/${query.id}: request length`);
    }
  }
});

test('Corsair Void restores sidetone (0xFF) and lights (0xC8) with their own report IDs', () => {
  const def = defOf('void-headset');
  assert.equal(def.transport.reportLength, 63);
  const battery = def.queries.find((q) => q.id === 'getBattery')!;
  assert.equal(battery.reportId, 201);
  assert.equal(battery.reportLength, 5);
  assert.equal(toHex(encodedQuery(def, battery)), 'c9 64 00 00 00 00');

  const sidetone = def.settings.find((s) => s.key === 'sidetone')!;
  assert.equal(sidetone.stubbed, undefined);
  const [s0] = encodeSetting(def, sidetone, 0);
  assert.equal(s0.method, 'feature');
  assert.equal(s0.reportId, 255);
  assert.equal(s0.report.length, 64);
  assert.equal(toHex(s0.report.slice(0, 12)), 'ff 0b 00 ff 04 0e ff 05 01 04 00 c8');
  const [s128] = encodeSetting(def, sidetone, 128);
  assert.equal(s128.report[11], 255);
  assert.equal(s128.report.length, 64);

  const lights = def.settings.find((s) => s.key === 'lights')!;
  assert.equal(lights.stubbed, undefined);
  assert.equal(toHex(encodeSetting(def, lights, true)[0].report), 'c8 00 00');
  assert.equal(toHex(encodeSetting(def, lights, false)[0].report), 'c8 01 00');
});

test('Cloud Alpha 2 frames battery, connection, audio reads and block writes', () => {
  const def = defOf('cloud-alpha-2-wireless');
  const ids = Object.fromEntries(def.queries.map((q) => [q.id, q.reportId]));
  assert.deepEqual(ids, { getConnection: 0x52, getBattery: 0x50, getAudioSettings: 0x60 });
  assert.equal(toHex(encodedQuery(def, def.queries[0]).slice(0, 2)), '52 01');
  assert.equal(toHex(encodedQuery(def, def.queries[1]).slice(0, 2)), '50 02');
  assert.equal(toHex(encodedQuery(def, def.queries[2]).slice(0, 2)), '60 02');

  const sidetone = def.settings.find((s) => s.key === 'sidetone')!;
  const at128 = encodeSetting(def, sidetone, 128);
  assert.equal(at128.length, 1);
  assert.equal(at128[0].reportId, 0x60);
  assert.equal(at128[0].report.length, 64);
  assert.equal(toHex(at128[0].report.slice(0, 14)), '60 01 00 00 00 00 01 14 00 00 80 00 00 01');
  const at0 = encodeSetting(def, sidetone, 0);
  assert.equal(at0.length, 2, 'value 0 sends the neutral level then the documented disabled block');
  assert.equal(toHex(at0[0].report.slice(0, 14)), '60 01 00 00 00 00 01 00 00 00 80 00 00 01');
  assert.equal(toHex(at0[1].report.slice(0, 14)), '60 01 00 00 00 00 00 00 00 00 80 00 00 01');

  const chatMix = def.settings.find((s) => s.key === 'chatMix')!;
  assert.equal(encodeSetting(def, chatMix, 0)[0].report[10], 0x7b);
  assert.equal(encodeSetting(def, chatMix, 100)[0].report[10], 0x85);

  const eqPreset = def.settings.find((s) => s.key === 'eqPreset')!;
  assert.equal(encodeSetting(def, eqPreset, 0)[0].report[13], 1);
  assert.equal(encodeSetting(def, eqPreset, 2)[0].report[13], 3);
});

test('Cloud Alpha 2 decodes connection and audio replies at their own report IDs', () => {
  const def = defOf('cloud-alpha-2-wireless');
  const connected = decodeReport(def.parsers, [0x53, 0x01, 1])!;
  assert.equal(connected.status.connected, true);
  assert.equal(connected.status.connection, 'wireless');
  const offline = decodeReport(def.parsers, [0x53, 0x01, 0])!;
  assert.equal(offline.status.connected, false);
  assert.equal(offline.status.connection, 'offline');

  const reply = new Array(64).fill(0);
  reply[0] = 0x61; reply[1] = 0x02;
  reply[4 + 4] = 1;    // sidetone on
  reply[4 + 5] = 10;   // device level
  reply[4 + 8] = 0x80; // balanced chat-mix
  reply[4 + 11] = 2;   // device preset 2
  const audio = decodeReport(def.parsers, reply)!;
  assert.equal(audio.settings.sidetone, 64);
  assert.equal(audio.settings.eqPreset, 1);
  assert.equal(audio.status.extra!.sidetoneEnabled, 1);
  assert.equal(audio.status.extra!.sidetoneLevel, 10);
  assert.equal(audio.status.extra!.chatMixRaw, 0x80);
  assert.equal(audio.status.extra!.eqPresetRaw, 2);
});

test('Cloud Alpha S status is an input-report query and decodes a GET_INPUT reply', async () => {
  const def = defOf('cloud-alpha-s');
  const query = def.queries.find((q) => q.id === 'getStatus')!;
  assert.equal(query.input, true);
  assert.equal(query.reportId, 6);
  assert.equal(query.reportLength, 61);
  assert.deepEqual(query.request, []);

  const reply = new Array(62).fill(0);
  reply[0] = 0x06;
  reply[2] = 0x01;
  reply[4] = 0x9b;
  reply[5] = 0x80; // acknowledgement
  reply[7] = 0x68; reply[8] = 0x4a; reply[9] = 0x8e;
  reply[10] = 0x09;
  reply[14] = 0x01;    // sidetone on
  reply[16] = 0x00; reply[17] = 0x00; // game 0 dB
  reply[20] = 0xfe; reply[21] = 0x00; // chat -2 dB (Q8.8)
  assert.equal(matchesInputReport(def, query, reply), true);
  assert.equal(matchesInputReport(def, query, [0x07, ...reply.slice(1)]), false, 'wrong report ID');
  assert.equal(matchesInputReport(def, query, reply.slice(0, 61)), false, 'wrong length');

  const decoded = decodeReport(def.parsers, reply.slice(1))!;
  assert.equal(decoded.settings.sidetone, 1);
  assert.equal(decoded.status.extra!.sidetoneOn, 1);
  assert.equal(decoded.status.extra!.micMuted, 0);
  assert.equal(decoded.status.extra!.gameAttenuationRaw, 0);
  assert.equal(decoded.status.extra!.chatAttenuationRaw, 0xfe00);

  const queue = new InputReportQueue();
  assert.equal(queue.push(reply, def), false, 'no waiter: buffered');
  assert.deepEqual(await queue.takeOrWait(def, query, 20), reply);
  assert.equal(await queue.takeOrWait(def, query, 20), null, 'timeout');
});

test('Cloud 3 stays blocked on the non-vendor page', () => {
  const def = defOf('cloud-3');
  assert.equal(def.transport.usagePage, 0xff00, 'placeholder only; the real collection is 0x01c0 and never opened');
  assert.deepEqual(def.queries, []);
});

test('JSON schema rejects out-of-range report IDs, zero lengths and input without reportId', () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const check = ajv.compile(JSON.parse(readFileSync(join(ROOT, 'schemas', 'protocol.schema.json'), 'utf8')));
  const raw = (file: string) => JSON.parse(readFileSync(join(ROOT, 'devices', file), 'utf8'));

  const voidPack = raw('corsair/void-headset/protocol.json');
  const alpha2 = raw('hyperx/cloud-alpha-2-wireless/protocol.json');
  const alphaS = raw('hyperx/cloud-alpha-s/protocol.json');
  for (const [name, protocol] of [['void', voidPack], ['alpha2', alpha2], ['alphaS', alphaS]] as const) {
    assert.equal(check(protocol), true, `${name}: schema must accept the updated pack: ${JSON.stringify(check.errors)}`);
  }

  const badWriteId = structuredClone(voidPack);
  badWriteId.settings.find((s: { key: string }) => s.key === 'lights').write[0].reportId = 256;
  assert.equal(check(badWriteId), false, 'write reportId > 255 rejected');

  const badLength = structuredClone(voidPack);
  badLength.settings.find((s: { key: string }) => s.key === 'lights').write[0].reportLength = 0;
  assert.equal(check(badLength), false, 'write reportLength 0 rejected');

  const badQueryId = structuredClone(alpha2);
  badQueryId.queries[0].reportId = -1;
  assert.equal(check(badQueryId), false, 'query reportId < 0 rejected');

  const badInput = structuredClone(alphaS);
  delete badInput.queries[0].reportId;
  assert.equal(check(badInput), false, 'input query without reportId rejected');
});
