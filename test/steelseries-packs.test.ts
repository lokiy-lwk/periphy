// SteelSeries device packs: real loader, JSON schemas, feature mappings and
// representative HID frames through the protocol engine.
// Run with: npx esbuild test/steelseries-packs.test.ts --bundle ... && node --test ...
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { loadPacks } from '../src/main/devices/packs/load';
import { expandFeatures } from '../src/shared/features';
import { applyTransform, decodeReport, encodeSetting, encodeWrites, validateDefinition } from '../src/main/devices/protocol/engine';
import type { ProtocolDefinition, ProtocolSetting } from '../src/main/devices/protocol/schema';
import type { SettingValue } from '../src/shared/types';

const root = process.cwd();

/** Parse a pack JSON file (BOM tolerated, as the loader does). */
function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
}

type ValidateFn = ((data: unknown) => boolean) & { errors?: Array<{ instancePath?: string; message?: string }> | null };

// Ajv's ValidateFunction is structurally this; the cast only drops its generic schema parameter.
const ajv = new Ajv2020({ allErrors: true, strict: false }) as unknown as { compile: (schema: unknown) => ValidateFn };
const schemaDir = join(root, 'schemas');
const checkDevice: ValidateFn = ajv.compile(readJson(join(schemaDir, 'device.schema.json')));
const checkProtocol: ValidateFn = ajv.compile(readJson(join(schemaDir, 'protocol.schema.json')));

function schemaProblems(validate: ValidateFn, data: unknown): string[] {
  if (validate(data)) return [];
  return validate.errors?.map((e) => `${e.instancePath || '(top)'}: ${e.message ?? 'invalid'}`) ?? ['schema validation failed'];
}

const { packs, rejected } = loadPacks(join(root, 'devices'), 'bundled');
const ss = packs.filter((p) => p.manifest.vendor === 'SteelSeries');
const ssRejected = rejected.filter((r) => r.dir.includes('steelseries'));

/** One value the setting accepts; used to build a real frame. */
function sampleValue(s: ProtocolSetting): SettingValue {
  if (s.kind === 'eq') return s.default;
  if (s.kind === 'select') {
    if (s.default !== undefined) return s.default;
    return s.options?.[0]?.value ?? 0;
  }
  if (s.kind === 'toggle') return typeof s.default === 'boolean' ? s.default : true;
  if (s.kind === 'slider') {
    if (typeof s.default === 'number') return s.default;
    if (typeof s.min === 'number') return s.min;
    return 0;
  }
  return s.default;
}

/** Local fake HID transport: records every accepted report and its type. */
class FakeHid {
  out: number[][] = [];
  feature: number[][] = [];
  write(report: number[]): number { this.out.push([...report]); return report.length; }
  sendFeature(report: number[]): number { this.feature.push([...report]); return report.length; }
}

function sendTo(fake: FakeHid, method: 'output' | 'feature', report: number[]): void {
  if (method === 'feature') fake.sendFeature(report);
  else fake.write(report);
}

/** A reply buffer that satisfies a parser's match and carries a low battery level. */
function replyFor(def: ProtocolDefinition, parserId: string): number[] {
  const parser = def.parsers.find((p) => p.id === parserId);
  assert.ok(parser, `unknown parser ${parserId}`);
  const buf = new Array<number>(def.transport.reportLength).fill(0);
  for (const m of parser.match) {
    const mask = m.mask ?? 0xff;
    buf[m.offset] = (buf[m.offset] & ~mask & 0xff) | m.value;
  }
  for (const f of parser.fields) {
    if (f.target === 'battery' && (f.format ?? 'u8') === 'u8') buf[f.offset] = 4;
  }
  return buf;
}

function countWrites(def: ProtocolDefinition): number {
  let n = 0;
  for (const s of def.settings) if (s.write?.length) n += encodeSetting(def, s, sampleValue(s)).length;
  if (def.commit?.length) n += def.commit.length;
  return n;
}

test('every SteelSeries pack loads, validates and binds', () => {
  assert.deepEqual(ssRejected, [], `rejected SteelSeries packs: ${JSON.stringify(ssRejected)}`);
  assert.ok(ss.length >= 20, `expected the SteelSeries packs to load, got ${ss.length}`);
  for (const pack of ss) {
    const def = pack.protocol;
    assert.ok(def, `${pack.id}: no protocol definition`);
    assert.deepEqual(pack.problems, [], `${pack.id}: loader problems`);

    assert.deepEqual(schemaProblems(checkDevice, readJson(join(pack.dir, 'device.json'))), [], `${pack.id}/device.json schema`);
    assert.deepEqual(schemaProblems(checkProtocol, readJson(join(pack.dir, 'protocol.json'))), [], `${pack.id}/protocol.json schema`);

    // The loader's definition (templates merged) must encode its own defaults.
    assert.deepEqual(validateDefinition(def), [], `${pack.id}: validateDefinition`);

    // Binding: every protocol pid is a real, non-bootloader USB id of the manifest.
    const usb = pack.manifest.usb.filter((u) => u.role !== 'bootloader');
    const known = new Set(usb.map((u) => `${u.vendorId}:${u.productId}`));
    for (const pid of def.productIds) assert.ok(known.has(`${def.vendorId}:${pid}`), `${pack.id}: protocol pid 0x${pid.toString(16)} is not a non-bootloader USB id in device.json`);
    assert.equal(new Set(def.productIds).size, def.productIds.length, `${pack.id}: duplicate protocol product id`);

    // Safety: vendor-defined page only, deny list cannot contain it.
    assert.ok(def.transport.usagePage !== undefined && def.transport.usagePage >= 0xff00, `${pack.id}: usagePage must be vendor-defined`);
    assert.notEqual(def.transport.usagePage, 0x01);
    assert.notEqual(def.transport.usagePage, 0x0c);
    assert.ok(!(def.transport.denyUsagePages ?? []).includes(def.transport.usagePage), `${pack.id}: denyUsagePages contains the opened page`);
    const writes = [...def.settings.flatMap((s) => s.write ?? []), ...(def.commit ?? [])];
    for (const w of writes) {
      const method = w.method ?? def.transport.method;
      assert.ok(method === 'output' || method === 'feature', `${pack.id}: invalid report method`);
    }
  }
});

test('the Nova 3X protocol binds both the dongle and the headset USB port', () => {
  const pack = ss.find((p) => p.id === 'arctis-nova-3x-wireless');
  assert.ok(pack);
  assert.ok(pack.protocol);
  assert.deepEqual([...pack.protocol.productIds].sort((a, b) => a - b), [0x226b, 0x226d]);
  assert.ok(pack.manifest.usb.some((u) => u.productId === 0x226b && u.role !== 'bootloader'));
});

test('every declared feature is mapped to a write, or explicitly stored only', () => {
  for (const pack of ss) {
    const def = pack.protocol;
    assert.ok(def, `${pack.id}: no protocol definition`);
    const refs = pack.manifest.features ?? [];
    const { descriptors, problems } = expandFeatures(refs, { category: pack.manifest.category });
    assert.deepEqual(problems, [], `${pack.id}: feature expansion problems`);
    for (const d of descriptors) {
      if (d.kind === 'action') continue;
      const s = def.settings.find((x) => x.key === d.key);
      assert.ok(s, `${pack.id}: feature ${d.feature} key "${d.key}" is missing from the merged protocol`);
      if (s.write?.length) {
        assert.ok(!s.stubbed, `${pack.id}: "${d.key}" has writes but is marked stubbed`);
        continue;
      }
      const storedOnly = s.stubbed === true || s.kind === 'readonly' || s.scope === 'device';
      assert.ok(storedOnly, `${pack.id}: "${d.key}" has no write and is not explicitly stored-only (stubbed/readonly/device)`);
    }
    // A battery feature needs a decoder, not just a control.
    if (refs.some((r) => r.id === 'status.battery')) {
      const feedsBattery = def.queries.some((q) => q.expect.some((id) => {
        const parser = def.parsers.find((p) => p.id === id);
        return parser?.fields.some((f) => f.target === 'battery');
      }));
      assert.ok(feedsBattery, `${pack.id}: status.battery is declared but no query/parser reports a battery`);
    }
  }
});

test('every protocol setting is wired or explicitly stored only', () => {
  for (const pack of ss) {
    const def = pack.protocol;
    assert.ok(def, `${pack.id}: no protocol definition`);
    for (const s of def.settings) {
      if (s.write?.length) continue;
      const storedOnly = s.stubbed === true || s.kind === 'readonly' || s.scope === 'device';
      assert.ok(storedOnly, `${pack.id}/${s.key}: no write and no "stubbed": true (kind ${s.kind})`);
    }
    for (const a of def.actions ?? []) {
      const dangerous = /firmware|bootloader|dfu|flash/i.test(`${a.id} ${a.label}`);
      assert.ok(!dangerous, `${pack.id}: action ${a.id} mentions firmware/bootloader/flash`);
    }
  }
});

test('every write frames into a valid report and goes through a fake HID transport', () => {
  let framed = 0;
  for (const pack of ss) {
    const def = pack.protocol;
    assert.ok(def, `${pack.id}: no protocol definition`);
    const fake = new FakeHid();
    for (const s of def.settings) {
      if (!s.write?.length) continue;
      const value = sampleValue(s);
      const writes = encodeSetting(def, s, value);
      assert.ok(writes.length > 0, `${pack.id}/${s.key}: no write produced for ${JSON.stringify(value)}`);
      for (const w of writes) {
        assert.equal(w.report.length, w.reportLength + 1, `${pack.id}/${s.key}: report length`);
        assert.equal(w.report[0], w.reportId, `${pack.id}/${s.key}: report id`);
        for (const b of w.report) assert.ok(Number.isInteger(b) && b >= 0 && b <= 255, `${pack.id}/${s.key}: byte out of range`);
        sendTo(fake, w.method, w.report);
        framed++;
      }
    }
    if (def.commit?.length) {
      for (const w of encodeWrites(def, def.commit)) {
        assert.equal(w.report.length, w.reportLength + 1, `${pack.id}: commit length`);
        assert.equal(w.report[0], w.reportId, `${pack.id}: commit report id`);
        sendTo(fake, w.method, w.report);
        framed++;
      }
    }
    assert.equal(fake.out.length + fake.feature.length, countWrites(def), `${pack.id}: fake transport recorded a different number of writes`);
  }
  assert.ok(framed > 50, `expected many framed writes, got ${framed}`);
});

test('converted mouse packs encode the active DPI stage', () => {
  const converted = ss.filter((p) => p.protocol?.settings.some((s) => s.key === 'dpi' && s.kind === 'dpiStages'));
  assert.ok(converted.length >= 15, `expected every SteelSeries mouse to use mouse.dpi, got ${converted.length}`);

  for (const pack of converted) {
    const def = pack.protocol;
    assert.ok(def, `${pack.id}: no protocol definition`);
    const s = def.settings.find((x) => x.key === 'dpi');
    assert.ok(s, `${pack.id}: no dpi setting`);
    assert.equal(s.kind, 'dpiStages', `${pack.id}: dpi should use the standard stage editor`);
    assert.ok(s.dpi, `${pack.id}: dpi capabilities missing from the merged template`);
    assert.equal(s.write?.length, 1, `${pack.id}: expected one dpi write`);

    const step = s.dpi.step as number;
    const stages = [
      { dpi: s.dpi.min as number, color: '#ff0000' },
      { dpi: Math.min(s.dpi.max as number, (s.dpi.min as number) + 2 * step), color: '#00ff00' },
      { dpi: s.dpi.max as number, color: '#0000ff' }
    ];
    const value: SettingValue = { stages, active: 2 };
    const writes = encodeSetting(def, s, value);
    assert.equal(writes.length, 1, `${pack.id}: dpi write skipped for a stage value`);

    const spec = s.write[0];
    const tokenIndex = spec.bytes.findIndex((t) => typeof t === 'string' && /^\{value(?::\w+)?\}$/.test(t.trim()));
    assert.ok(tokenIndex >= 0, `${pack.id}: dpi write has no {value} token`);

    const format = /^\{value:(\w+)\}$/.exec(String(spec.bytes[tokenIndex]).trim())?.[1] ?? 'u8';
    const raw = applyTransform(stages[2].dpi, spec.transform);
    const at = 1 + tokenIndex;
    const report = writes[0].report;
    if (format === 'u16le') {
      assert.equal(report[at], raw & 0xff, `${pack.id}: low byte of active DPI`);
      assert.equal(report[at + 1], (raw >> 8) & 0xff, `${pack.id}: high byte of active DPI`);
    } else if (format === 'u16be') {
      assert.equal(report[at], (raw >> 8) & 0xff, `${pack.id}: high byte of active DPI`);
      assert.equal(report[at + 1], raw & 0xff, `${pack.id}: low byte of active DPI`);
    } else if (format === 's8') {
      assert.equal(report[at], raw < 0 ? raw + 256 : raw, `${pack.id}: active DPI byte`);
    } else {
      assert.equal(report[at], raw & 0xff, `${pack.id}: active DPI byte`);
    }

    // Switching the active stage must change the frame (both edges map to distinct raw values).
    const first = encodeSetting(def, s, { stages, active: 0 })[0];
    assert.notDeepEqual(first.report, report, `${pack.id}: active stage is not reflected in the write`);
  }
});

test('queries and status parsers decode real frames', () => {
  let decoded = 0;
  for (const pack of ss) {
    const def = pack.protocol;
    assert.ok(def, `${pack.id}: no protocol definition`);
    const fake = new FakeHid();
    for (const q of def.queries) {
      const [w] = encodeWrites(def, [{ bytes: q.request, method: q.method, reportId: q.reportId, reportLength: q.reportLength }]);
      assert.equal(w.report.length, w.reportLength + 1, `${pack.id}/${q.id}: request length`);
      assert.equal(w.report[0], w.reportId, `${pack.id}/${q.id}: request report id`);
      sendTo(fake, w.method, w.report);
      for (const parserId of q.expect) {
        const buf = replyFor(def, parserId);
        const res = decodeReport(def.parsers, buf);
        assert.ok(res, `${pack.id}/${q.id}: reply did not decode`);
        assert.equal(res.parserId, parserId, `${pack.id}/${q.id}: wrong parser`);
        const parser = def.parsers.find((p) => p.id === parserId);
        assert.ok(parser, `${pack.id}/${q.id}: unknown parser ${parserId}`);
        if (parser.fields.some((f) => f.target === 'battery')) {
          const battery = res.status.battery;
          assert.ok(typeof battery === 'number' && battery >= 0 && battery <= 100, `${pack.id}/${parserId}: battery is not a 0-100 number`);
        }
        decoded++;
      }
    }
    // An unsolicited copy of a parser reply must also decode through the normal path.
    for (const parser of def.parsers) {
      const res = decodeReport(def.parsers, replyFor(def, parser.id));
      assert.ok(res && res.parserId === parser.id, `${pack.id}/${parser.id}: parser does not decode its own reply`);
    }
  }
  assert.ok(decoded > 10, `expected several decoded query replies, got ${decoded}`);
});
