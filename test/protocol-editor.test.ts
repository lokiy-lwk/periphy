// Protocol editor service tests (pure: no Electron, no HID).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PROTOCOL_JSON_MAX_BYTES, PROTOCOL_PREVIEW_MAX_REPORT_BYTES, PROTOCOL_VALUE_MAX_BYTES
} from '../src/shared/protocol-editor';
import { previewProtocolText, validateProtocolText } from '../src/main/devices/protocol/editor';

const root = process.cwd();

const BASE = {
  schema: 'tonedeck.protocol/1',
  id: 'editor_test',
  name: 'Editor test',
  model: 'editor_test',
  vendorId: 0x1234,
  productIds: [0x0001],
  source: 'unit test',
  transport: {
    usagePage: 0xff00,
    usage: 1,
    reportId: 0,
    reportLength: 8,
    method: 'output',
    denyUsagePages: [0x01, 0x0c]
  },
  settings: [
    {
      key: 'volume',
      label: 'Volume',
      group: 'Audio',
      kind: 'slider',
      min: 0,
      max: 10,
      default: 3,
      inferred: true,
      write: [{ bytes: [0x10, '{value}'], transform: { type: 'identity', clamp: [0, 10] } }]
    },
    {
      key: 'mute',
      label: 'Mute',
      group: 'Audio',
      kind: 'toggle',
      default: false,
      write: [{ bytes: [0x11, '{value}'] }]
    }
  ],
  queries: [],
  parsers: []
};

interface LooseWrite {
  bytes?: unknown;
  transform?: Record<string, unknown>;
  when?: unknown[];
  [key: string]: unknown;
}

interface LooseSetting {
  write?: LooseWrite[];
  [key: string]: unknown;
}

interface LooseProtocol {
  schema?: unknown;
  settings: LooseSetting[];
  transport: Record<string, unknown>;
  parsers: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

function documentWith(mutate?: (protocol: LooseProtocol) => void): string {
  const protocol: LooseProtocol = structuredClone(BASE);
  mutate?.(protocol);
  return JSON.stringify(protocol);
}

function messages(result: { issues: Array<{ message: string }> }): string {
  return result.issues.map((issue) => issue.message).join('\n');
}

test('valid protocol validates with its settings summary', () => {
  const result = validateProtocolText(documentWith());
  assert.equal(result.ok, true);
  assert.deepEqual(result.issues, []);
  assert.equal(result.definition?.id, 'editor_test');
  assert.equal(result.definition?.settingCount, 2);
  assert.deepEqual(result.settings.map((setting) => setting.key), ['volume', 'mute']);
  assert.equal(result.settings[0].inferred, true);
  assert.equal(result.settings[1].stubbed, false);
  assert.equal(result.settings[0].default, 3);
});

test('invalid JSON reports a location and no definition', () => {
  const result = validateProtocolText('{ "schema": ');
  assert.equal(result.ok, false);
  assert.equal(result.definition, null);
  assert.deepEqual(result.settings, []);
  assert.equal(result.issues[0].severity, 'error');
  assert.match(result.issues[0].where, /JSON/);
  assert.match(result.issues[0].message, /invalid JSON/);
});

test('a non-object document is rejected', () => {
  const result = validateProtocolText('[]');
  assert.equal(result.ok, false);
  assert.equal(result.definition, null);
  assert.match(messages(result), /JSON object/);
});

test('unsupported schema is rejected before conversion', () => {
  const result = validateProtocolText(documentWith((protocol) => { protocol.schema = 'unknown/2'; }));
  assert.equal(result.ok, false);
  assert.equal(result.definition, null);
  assert.match(messages(result), /unsupported protocol schema/);
});

test('oversized documents are rejected without parsing', () => {
  const result = validateProtocolText('x'.repeat(PROTOCOL_JSON_MAX_BYTES + 1));
  assert.equal(result.ok, false);
  assert.match(messages(result), /editor limit/);
});

test('lint catches duplicate keys and missing control requirements', () => {
  const duplicate = validateProtocolText(documentWith((protocol) => {
    protocol.settings.push(structuredClone(protocol.settings[0]));
  }));
  assert.equal(duplicate.ok, false);
  assert.match(messages(duplicate), /duplicate setting key "volume"/);

  const slider = validateProtocolText(documentWith((protocol) => { delete protocol.settings[0].min; }));
  assert.match(messages(slider), /sliders need "min" and "max"/);

  const select = validateProtocolText(documentWith((protocol) => {
    protocol.settings[1].kind = 'select';
    delete protocol.settings[1].options;
  }));
  assert.match(messages(select), /selects need a non-empty "options" list/);
});

test('lint checks byte tokens and report lengths', () => {
  const outOfRange = validateProtocolText(documentWith((protocol) => { protocol.settings[0].write![0].bytes = [0x100]; }));
  assert.match(messages(outOfRange), /out of range 0\.\.255/);

  const missingParam = validateProtocolText(documentWith((protocol) => {
    protocol.settings[0].write![0].bytes = ['{param:channel}'];
  }));
  assert.match(messages(missingParam), /needs "params"/);

  const tooLong = validateProtocolText(documentWith((protocol) => {
    protocol.settings[0].write![0].bytes = Array(9).fill(0);
  }));
  assert.match(messages(tooLong), /do not fit reportLength 8/);
});

test('lint checks parser offsets, safety pages and missing metadata', () => {
  const parser = validateProtocolText(documentWith((protocol) => {
    protocol.parsers = [{ id: 'state', match: [{ offset: 8, value: 1 }], fields: [{ offset: 7, format: 'u16le', target: 'battery' }] }];
  }));
  assert.match(messages(parser), /outside reportLength 8/);

  const safety = validateProtocolText(documentWith((protocol) => { protocol.transport.usagePage = 0x01; }));
  assert.match(messages(safety), /forbidden/);

  const metadata = validateProtocolText(documentWith((protocol) => { delete protocol.settings[0].label; }));
  const warning = metadata.issues.find((issue) => issue.severity === 'warning' && /missing "label"/.test(issue.message));
  assert.ok(warning);
  assert.equal(metadata.ok, true);
});

test('lint warns about unclamped sliders and forbids firmware writes', () => {
  const unclamped = validateProtocolText(documentWith((protocol) => { delete protocol.settings[0].write![0].transform; }));
  assert.ok(unclamped.issues.some((issue) => issue.severity === 'warning' && /clamp/.test(issue.message)));
  assert.equal(unclamped.ok, true);

  const firmware = validateProtocolText(documentWith((protocol) => {
    protocol.settings.push({
      key: 'firmwareUpdate', label: 'Firmware update', group: 'System', kind: 'toggle', default: false,
      write: [{ bytes: [0x20, '{value}'] }]
    });
  }));
  assert.equal(firmware.ok, false);
  assert.match(messages(firmware), /firmware, bootloader, DFU and flash/);
});

test('preview encodes a setting value as hex, length, method and inferred flag', () => {
  const result = previewProtocolText({ json: documentWith(), setting: 'volume', value: '7' });
  assert.equal(result.ok, true);
  assert.equal(result.usedDefault, false);
  assert.deepEqual(result.issues, []);
  assert.equal(result.frames.length, 1);
  const frame = result.frames[0];
  assert.equal(frame.method, 'output');
  assert.equal(frame.reportId, 0);
  assert.equal(frame.reportLength, 8);
  assert.equal(frame.totalLength, 9);
  assert.equal(frame.hex, '00 10 07 00 00 00 00 00 00');
  assert.deepEqual(frame.bytes, [0, 0x10, 7, 0, 0, 0, 0, 0, 0]);
  assert.equal(frame.inferred, true);
});

test('preview uses the setting default when the value is blank', () => {
  const result = previewProtocolText({ json: documentWith(), setting: 'volume', value: '   ' });
  assert.equal(result.ok, true);
  assert.equal(result.usedDefault, true);
  assert.equal(result.frames[0].hex, '00 10 03 00 00 00 00 00 00');
});

test('preview reports bad values and unknown settings', () => {
  const badJson = previewProtocolText({ json: documentWith(), setting: 'volume', value: 'not-json' });
  assert.equal(badJson.ok, false);
  assert.deepEqual(badJson.frames, []);
  assert.ok(badJson.issues.some((issue) => issue.where === 'value'));

  const unknown = previewProtocolText({ json: documentWith(), setting: 'nope', value: '1' });
  assert.equal(unknown.ok, false);
  assert.deepEqual(unknown.frames, []);
  assert.match(messages(unknown), /unknown setting/);

  const invalidRgb = previewProtocolText({
    json: documentWith((protocol) => {
      protocol.settings[0].kind = 'color';
      protocol.settings[0].default = '#000000';
      protocol.settings[0].write = [{ bytes: ['{rgb}'] }];
    }),
    setting: 'volume',
    value: '"red"'
  });
  assert.equal(invalidRgb.ok, false);
  assert.deepEqual(invalidRgb.frames, []);
  assert.match(messages(invalidRgb), /needs a #rrggbb colour/);

  const oversizedValue = previewProtocolText({
    json: documentWith(), setting: 'volume', value: '"' + 'x'.repeat(PROTOCOL_VALUE_MAX_BYTES) + '"'
  });
  assert.equal(oversizedValue.ok, false);
  assert.match(messages(oversizedValue), /larger than/);
});

test('preview warns for stubbed settings and non-matching when conditions', () => {
  const stubbed = previewProtocolText({
    json: documentWith((protocol) => {
      protocol.settings.push({ key: 'stub', label: 'Stub', group: 'System', kind: 'readonly', default: 0 });
    }),
    setting: 'stub',
    value: ''
  });
  assert.equal(stubbed.ok, true);
  assert.equal(stubbed.frames.length, 0);
  assert.ok(stubbed.issues.some((issue) => issue.severity === 'warning' && /stubbed/.test(issue.message)));

  const conditional = previewProtocolText({
    json: documentWith((protocol) => {
      protocol.settings[1].write![0].when = [1];
    }),
    setting: 'mute',
    value: '0'
  });
  assert.equal(conditional.ok, true);
  assert.equal(conditional.frames.length, 0);
  assert.match(messages(conditional), /no write applies/);
});

test('absurd report lengths are rejected without allocating a frame', () => {
  const json = documentWith((protocol) => { protocol.transport.reportLength = PROTOCOL_PREVIEW_MAX_REPORT_BYTES + 1; });
  const validation = validateProtocolText(json);
  assert.equal(validation.ok, false);
  assert.match(messages(validation), /editor preview limit/);
  assert.equal(validation.definition?.reportLength, PROTOCOL_PREVIEW_MAX_REPORT_BYTES + 1);

  const preview = previewProtocolText({ json, setting: 'volume', value: '1' });
  assert.equal(preview.ok, false);
  assert.deepEqual(preview.frames, []);
  assert.match(messages(preview), /editor preview limit/);
});

test('absurd EQ band counts are rejected before encoding', () => {
  const json = documentWith((protocol) => {
    protocol.settings[0].kind = 'eq';
    protocol.settings[0].eq = {};
    protocol.settings[0].eqEncoding = { band: [], bandCount: 1_000_000_000 };
    protocol.settings[0].default = { presetId: null, name: 'Custom', bands: [] };
    protocol.settings[0].write = [{ bytes: ['{eq}'] }];
  });
  const validation = validateProtocolText(json);
  assert.equal(validation.ok, false);
  assert.match(messages(validation), /bands exceed the editor limit/);

  const preview = previewProtocolText({ json, setting: 'volume', value: '' });
  assert.equal(preview.ok, false);
  assert.deepEqual(preview.frames, []);
  assert.match(messages(preview), /EQ encoding exceeds/);
});

test('the bundled pack protocol validates and previews', () => {
  const json = readFileSync(join(root, 'devices', 'razer', 'kraken-v3', 'protocol.json'), 'utf8');
  const validation = validateProtocolText(json);
  assert.equal(validation.ok, true, messages(validation));
  assert.equal(validation.definition?.id, 'razer_kraken_v3');
  assert.ok(validation.settings.some((setting) => setting.key === 'sidetone'));

  const preview = previewProtocolText({ json, setting: 'sidetone', value: '50' });
  assert.equal(preview.ok, true, messages(preview));
  assert.equal(preview.frames.length, 1);
  assert.equal(preview.frames[0].reportLength, 35);
  assert.ok(preview.frames[0].hex.startsWith('00 05 32'));
  assert.equal(preview.frames[0].inferred, true);
});

test('a vendor analysis spec is converted and previews', () => {
  const json = readFileSync(join(root, 'protocols', 'arctis-nova-3x-wireless.spec.json'), 'utf8');
  const validation = validateProtocolText(json);
  assert.equal(validation.ok, true, messages(validation));
  assert.ok(validation.settings.length > 0);

  const setting = validation.settings.find((item) => item.key === 'sidetone')!;
  const preview = previewProtocolText({ json, setting: setting.key, value: '7' });
  assert.equal(preview.ok, true, messages(preview));
  assert.equal(preview.frames.length, 1);
  assert.equal(preview.frames[0].hex.slice(0, 8), '00 39 07');
});
