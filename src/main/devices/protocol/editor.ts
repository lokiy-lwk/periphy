// Pure developer tool: parses a pasted protocol document, validates it and previews the
// reports a setting would produce. No HID access, no filesystem paths, no code execution.
//
// The lint pass mirrors the intrinsic checks from scripts/validate-devices.mjs. Cross-pack
// checks (device.json USB ids, feature templates, README evidence) are deliberately absent:
// the editor only sees the protocol document, never the surrounding pack.

import type { SettingValue } from '../../../shared/types';
import {
  PROTOCOL_JSON_MAX_BYTES, PROTOCOL_PREVIEW_MAX_REPORT_BYTES, PROTOCOL_SETTING_KEY_MAX_LENGTH,
  PROTOCOL_VALUE_MAX_BYTES, utf8ByteLength,
  type ProtocolDefinitionSummary, type ProtocolFramePreview, type ProtocolIssue,
  type ProtocolPreviewRequest, type ProtocolPreviewResult, type ProtocolSettingSummary,
  type ProtocolValidateResult
} from '../../../shared/protocol-editor';
import { encodeSetting, toHex, validateDefinition } from './engine';
import { loadProtocolJson } from './import';
import type { ProtocolDefinition, ProtocolSetting } from './schema';

const FORBIDDEN_PAGES = [0x01, 0x0c];
const DANGEROUS = /firmware|bootloader|dfu|flash/i;
const FORMAT_WIDTH: Record<string, number> = {
  u8: 1, s8: 1, u16le: 2, u16be: 2, s16le: 2, s16be: 2
};

function error(where: string, message: string): ProtocolIssue {
  return { severity: 'error', where, message };
}

function warning(where: string, message: string): ProtocolIssue {
  return { severity: 'warning', where, message };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isObjectNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** V8 puts the position (and newer line/column) in the JSON.parse message. */
function jsonLocation(message: string): string {
  const m = /at position (\d+)(?: \(line (\d+) column (\d+)\))?/.exec(message);
  if (m?.[2]) return `JSON line ${m[2]}, column ${m[3]}`;
  return m ? `JSON byte ${m[1]}` : 'JSON';
}

/* ------------------------------- lint ---------------------------------- */

function checkByteToken(
  token: unknown, where: string, write: Record<string, unknown> | null,
  setting: Record<string, unknown> | null, issues: ProtocolIssue[]
): void {
  if (typeof token === 'number') {
    if (!Number.isInteger(token) || token < 0 || token > 255) {
      issues.push(error(where, `byte ${token} is out of range 0..255`));
    }
    return;
  }
  if (typeof token !== 'string') {
    issues.push(error(where, 'a byte token must be a number or a string'));
    return;
  }
  const t = token.trim();
  if (/^0[xX][0-9a-fA-F]+$/.test(t)) {
    if (parseInt(t, 16) > 255) issues.push(error(where, `byte "${token}" is out of range (max 0xff)`));
    return;
  }
  if (/^[0-9]+$/.test(t)) {
    if (Number(t) > 255) issues.push(error(where, `byte "${token}" is out of range (max 255)`));
    return;
  }
  const m = /^\{([A-Za-z_]\w*)(?::([A-Za-z0-9_]+))?\}$/.exec(t);
  if (!m) {
    issues.push(error(where, `unknown byte token "${token}"`));
    return;
  }
  const name = m[1];
  const arg = m[2];
  if (name === 'value') {
    if (arg && !(arg in FORMAT_WIDTH)) issues.push(error(where, `unknown value format "${arg}"`));
  } else if (name === 'rgb') {
    // {rgb} expands a #rrggbb colour into three bytes.
  } else if (name === 'eq') {
    if (!setting || !asRecord(setting.eqEncoding)) {
      issues.push(error(where, '"eq" needs "eqEncoding" on the setting'));
    }
  } else if (name === 'param') {
    if (!arg) {
      issues.push(error(where, '"param" needs a name, e.g. "{param:channel}"'));
    } else {
      const params = asRecord(write?.params);
      if (!params || !(arg in params)) {
        issues.push(error(where, `token "${token}" needs "params": { "${arg}": <number> } on the same write`));
      }
    }
  } else {
    issues.push(error(where, `unknown byte token "${token}"`));
  }
}

/** Number of bytes a template adds, or null when {eq} makes it depend on the encoding. */
function templateLength(tokens: unknown[]): number | null {
  let n = 0;
  for (const token of tokens) {
    if (typeof token !== 'string') { n += 1; continue; }
    const t = token.trim();
    if (t === '{eq}') return null;
    if (t === '{rgb}') { n += 3; continue; }
    const m = /^\{value:(\w+)\}$/.exec(t);
    n += m ? (FORMAT_WIDTH[m[1]] ?? 1) : 1;
  }
  return n;
}

function checkWrite(
  raw: unknown, where: string, setting: Record<string, unknown> | null,
  issues: ProtocolIssue[], reportLength: number | null
): void {
  const write = asRecord(raw);
  if (!write) {
    issues.push(error(where, 'a write must be an object'));
    return;
  }
  if (write.method !== undefined && write.method !== 'output' && write.method !== 'feature') {
    issues.push(error(where, 'method must be "output" or "feature"'));
  }
  const bytes = asArray(write.bytes);
  if (bytes.length === 0) issues.push(warning(where, 'write has no "bytes"'));
  bytes.forEach((token, i) => checkByteToken(token, `${where}.bytes[${i}]`, write, setting, issues));
  const n = templateLength(bytes);
  if (reportLength !== null && n !== null && n > reportLength) {
    issues.push(error(where, `${n} bytes do not fit reportLength ${reportLength}`));
  }
}

/** Intrinsic validator-style lint for one protocol document. */
export function lintProtocolDefinition(def: ProtocolDefinition): ProtocolIssue[] {
  const issues: ProtocolIssue[] = [];
  const transport = asRecord(def.transport);
  const reportLength = asNumber(transport?.reportLength);
  const usagePage = asNumber(transport?.usagePage);

  if (!transport) {
    issues.push(error('transport', 'missing transport'));
  } else {
    if (transport.method !== 'output' && transport.method !== 'feature') {
      issues.push(error('transport.method', 'method must be "output" or "feature"'));
    }
    if (usagePage === null) {
      issues.push(error('transport.usagePage', 'usagePage is required; the driver opens a vendor-defined page'));
    } else if (FORBIDDEN_PAGES.includes(usagePage)) {
      issues.push(error('transport.usagePage', `0x${usagePage.toString(16)} is forbidden: it could open a keyboard or mouse collection`));
    } else if (usagePage < 0xff00) {
      issues.push(error('transport.usagePage', `0x${usagePage.toString(16)} is not a vendor-defined page (0xff00-0xffff)`));
    }
    if (usagePage !== null && asArray(transport.denyUsagePages).includes(usagePage)) {
      issues.push(error('transport.denyUsagePages', 'denyUsagePages must not contain the usagePage the driver opens'));
    }
  }

  const settingKeys = new Set<string>();
  for (const [i, raw] of asArray(def.settings).entries()) {
    const s = asRecord(raw);
    if (!s) { issues.push(error(`settings[${i}]`, 'a setting must be an object')); continue; }
    const key = typeof s.key === 'string' ? s.key.trim() : '';
    const where = `settings[${i}]${key ? ` (${key})` : ''}`;
    if (!key) issues.push(error(where, 'missing "key"'));
    else if (settingKeys.has(key)) issues.push(error(where, `duplicate setting key "${key}"`));
    else settingKeys.add(key);

    for (const field of ['label', 'group', 'kind'] as const) {
      const value = s[field];
      if (typeof value !== 'string' || !value.trim()) {
        issues.push(warning(where, `missing "${field}" (a device.json feature template can supply it)`));
      }
    }
    if (s.default === undefined) {
      issues.push(warning(where, 'missing "default" (a device.json feature template can supply it)'));
    }

    const kind = typeof s.kind === 'string' ? s.kind : '';
    if (kind === 'slider' && (!isObjectNumber(s.min) || !isObjectNumber(s.max))) {
      issues.push(error(where, 'sliders need "min" and "max"'));
    }
    if (kind === 'select' && asArray(s.options).length === 0) {
      issues.push(error(where, 'selects need a non-empty "options" list'));
    }
    if (kind === 'eq') {
      if (!asRecord(s.eq)) issues.push(error(where, 'an EQ setting needs "eq" capabilities'));
      if (asArray(s.write).length && !asRecord(s.eqEncoding)) {
        issues.push(error(where, 'an EQ setting that writes needs "eqEncoding"'));
      }
    }

    const writes = asArray(s.write);
    if (writes.length && DANGEROUS.test(`${key} ${String(s.label ?? '')}`)) {
      issues.push(error(where, 'firmware, bootloader, DFU and flash writes are not allowed'));
    }
    if (writes.length && kind === 'slider' && !writes.some((w) => asRecord(asRecord(w)?.transform)?.clamp !== undefined)) {
      issues.push(warning(where, 'slider writes have no "clamp" transform'));
    }
    writes.forEach((write, j) => checkWrite(write, `${where}.write[${j}]`, s, issues, reportLength));
  }

  const queryIds = new Set<string>();
  for (const [i, raw] of asArray(def.queries).entries()) {
    const q = asRecord(raw);
    if (!q) { issues.push(error(`queries[${i}]`, 'a query must be an object')); continue; }
    const id = typeof q.id === 'string' ? q.id.trim() : '';
    const where = `queries[${i}]${id ? ` (${id})` : ''}`;
    if (!id) issues.push(error(where, 'missing "id"'));
    else if (queryIds.has(id)) issues.push(error(where, `duplicate query id "${id}"`));
    else queryIds.add(id);
    if (q.input === true) continue;
    const request = asArray(q.request);
    request.forEach((token, j) => checkByteToken(token, `${where}.request[${j}]`, null, null, issues));
    const n = templateLength(request);
    if (reportLength !== null && n !== null && n > reportLength) {
      issues.push(error(where, `request has ${n} bytes, more than reportLength ${reportLength}`));
    }
  }

  const parserIds = new Set<string>();
  for (const [i, raw] of asArray(def.parsers).entries()) {
    const p = asRecord(raw);
    if (!p) { issues.push(error(`parsers[${i}]`, 'a parser must be an object')); continue; }
    const id = typeof p.id === 'string' ? p.id.trim() : '';
    const where = `parsers[${i}]${id ? ` (${id})` : ''}`;
    if (!id) issues.push(error(where, 'missing "id"'));
    else if (parserIds.has(id)) issues.push(error(where, `duplicate parser id "${id}"`));
    else parserIds.add(id);
    if (reportLength === null) continue;

    asArray(p.match).forEach((m, j) => {
      const match = asRecord(m);
      const offset = asNumber(match?.offset);
      if (offset === null || offset < 0 || offset >= reportLength) {
        issues.push(error(`${where}.match[${j}]`, `offset ${String(match?.offset)} is outside reportLength ${reportLength}`));
      }
    });
    asArray(p.fields).forEach((f, j) => {
      const field = asRecord(f);
      const offset = asNumber(field?.offset);
      const format = typeof field?.format === 'string' ? field.format : 'u8';
      const width = FORMAT_WIDTH[format] ?? 1;
      if (!(format in FORMAT_WIDTH)) issues.push(error(`${where}.fields[${j}]`, `unknown format "${format}"`));
      if (offset === null || offset < 0 || offset + width > reportLength) {
        issues.push(error(`${where}.fields[${j}]`, `offset ${String(field?.offset)} (+${width - 1}) is outside reportLength ${reportLength}`));
      }
    });
  }

  const actionIds = new Set<string>();
  for (const [i, raw] of asArray(def.actions).entries()) {
    const a = asRecord(raw);
    if (!a) { issues.push(error(`actions[${i}]`, 'an action must be an object')); continue; }
    const id = typeof a.id === 'string' ? a.id.trim() : '';
    const where = `actions[${i}]${id ? ` (${id})` : ''}`;
    if (!id) issues.push(error(where, 'missing "id"'));
    else if (actionIds.has(id)) issues.push(error(where, `duplicate action id "${id}"`));
    else actionIds.add(id);
    if (DANGEROUS.test(`${id} ${String(a.label ?? '')}`)) {
      issues.push(error(where, 'firmware, bootloader, DFU and flash actions are not allowed'));
    }
    asArray(a.write).forEach((write, j) => checkWrite(write, `${where}.write[${j}]`, null, issues, reportLength));
  }

  asArray(def.commit).forEach((write, i) => checkWrite(write, `commit[${i}]`, null, issues, reportLength));

  for (const [i, raw] of asArray(def.handshake).entries()) {
    const step = asRecord(raw);
    if (!step) { issues.push(error(`handshake[${i}]`, 'a handshake step must be an object')); continue; }
    if (step.kind !== 'write' && step.kind !== 'readFeature') continue;
    const bytes = asArray(step.bytes);
    bytes.forEach((token, j) => checkByteToken(token, `handshake[${i}].bytes[${j}]`, null, null, issues));
    const n = templateLength(bytes);
    if (reportLength !== null && n !== null && n > reportLength) {
      issues.push(error(`handshake[${i}]`, `${n} bytes do not fit reportLength ${reportLength}`));
    }
  }

  return uniqueIssues(issues);
}

function uniqueIssues(issues: ProtocolIssue[]): ProtocolIssue[] {
  const seen = new Set<string>();
  const out: ProtocolIssue[] = [];
  for (const issue of issues) {
    const key = `${issue.severity}\u0000${issue.where}\u0000${issue.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(issue);
  }
  return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1));
}

/* ----------------------------- analysis -------------------------------- */

interface Analysis {
  def: ProtocolDefinition | null;
  issues: ProtocolIssue[];
}

/** Caps that keep a hostile pasted document from allocating unbounded arrays. */
const MAX_ENCODED_WRITES = 4096;
const MAX_WRITES_PER_SETTING = 256;
const MAX_EQ_BANDS = 64;

function encodingBudgetProblems(def: ProtocolDefinition): ProtocolIssue[] {
  const issues: ProtocolIssue[] = [];
  const transport = asRecord(def.transport);
  const inherited = asNumber(transport?.reportLength);
  if (inherited !== null && inherited > PROTOCOL_PREVIEW_MAX_REPORT_BYTES) {
    issues.push(error('transport.reportLength', `${inherited} exceeds the editor preview limit of ${PROTOCOL_PREVIEW_MAX_REPORT_BYTES} bytes`));
  }
  const checkOverride = (value: unknown, where: string) => {
    const n = asNumber(value);
    if (n !== null && n > PROTOCOL_PREVIEW_MAX_REPORT_BYTES) {
      issues.push(error(where, `${n} exceeds the editor preview limit of ${PROTOCOL_PREVIEW_MAX_REPORT_BYTES} bytes`));
    }
  };
  let totalWrites = 0;
  const checkWrites = (writes: unknown, where: string) => {
    const list = asArray(writes);
    totalWrites += list.length;
    if (list.length > MAX_WRITES_PER_SETTING) {
      issues.push(error(where, `${list.length} writes exceed the editor limit of ${MAX_WRITES_PER_SETTING}`));
    }
    list.forEach((raw, i) => {
      const write = asRecord(raw);
      if (write) checkOverride(write.reportLength, `${where}[${i}].reportLength`);
    });
  };
  const checkEqEncoding = (raw: unknown, where: string) => {
    const encoding = asRecord(raw);
    if (!encoding) return;
    const bandCount = asNumber(encoding.bandCount);
    if (bandCount !== null && (bandCount < 0 || bandCount > MAX_EQ_BANDS)) {
      issues.push(error(`${where}.bandCount`, `${bandCount} bands exceed the editor limit of ${MAX_EQ_BANDS}`));
    }
    const layout = asArray(encoding.band).length;
    if (layout > MAX_EQ_BANDS) {
      issues.push(error(`${where}.band`, `${layout} band fields exceed the editor limit of ${MAX_EQ_BANDS}`));
    }
  };
  for (const [i, raw] of asArray(def.settings).entries()) {
    const setting = asRecord(raw);
    const key = typeof setting?.key === 'string' ? ` (${setting.key})` : '';
    const where = `settings[${i}]${key}`;
    checkWrites(setting?.write, `${where}.write`);
    checkEqEncoding(setting?.eqEncoding, `${where}.eqEncoding`);
  }
  for (const [i, raw] of asArray(def.actions).entries()) checkWrites(asRecord(raw)?.write, `actions[${i}].write`);
  checkWrites(def.commit, 'commit');
  for (const [i, raw] of asArray(def.queries).entries()) checkOverride(asRecord(raw)?.reportLength, `queries[${i}].reportLength`);
  for (const [i, raw] of asArray(def.handshake).entries()) checkOverride(asRecord(raw)?.reportLength, `handshake[${i}].reportLength`);
  if (totalWrites > MAX_ENCODED_WRITES) {
    issues.push(error('document', `${totalWrites} writes exceed the editor limit of ${MAX_ENCODED_WRITES}`));
  }
  return uniqueIssues(issues);
}

function analyzeProtocolText(text: string, sourceLabel: string): Analysis {
  if (text.trim().length === 0) {
    return { def: null, issues: [error('JSON', 'Paste a protocol definition first.')] };
  }
  const size = utf8ByteLength(text);
  if (size > PROTOCOL_JSON_MAX_BYTES) {
    return {
      def: null,
      issues: [error('JSON', `protocol JSON is ${size} bytes; the editor limit is ${PROTOCOL_JSON_MAX_BYTES} bytes`)]
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    const message = (e as Error).message;
    return { def: null, issues: [error(jsonLocation(message), `invalid JSON: ${message}`)] };
  }
  if (!asRecord(parsed)) {
    return { def: null, issues: [error('document', 'the protocol must be a JSON object')] };
  }

  let def: ProtocolDefinition;
  try {
    def = loadProtocolJson(parsed, sourceLabel);
  } catch (e) {
    return { def: null, issues: [error('document', (e as Error).message)] };
  }

  const issues: ProtocolIssue[] = [...encodingBudgetProblems(def)];
  if (issues.length === 0) {
    try {
      for (const message of validateDefinition(def)) issues.push(error('definition', message));
    } catch (e) {
      issues.push(error('definition', `validation failed: ${(e as Error).message}`));
    }
  }
  try {
    issues.push(...lintProtocolDefinition(def));
  } catch (e) {
    issues.push(warning('lint', `lint skipped: ${(e as Error).message}`));
  }
  return { def, issues: uniqueIssues(issues) };
}

function summarizeDefinition(def: ProtocolDefinition): ProtocolDefinitionSummary {
  const transport = asRecord(def.transport);
  return {
    id: typeof def.id === 'string' ? def.id : '',
    name: typeof def.name === 'string' ? def.name : '',
    model: typeof def.model === 'string' ? def.model : '',
    source: typeof def.source === 'string' ? def.source : '',
    reportId: asNumber(transport?.reportId),
    reportLength: asNumber(transport?.reportLength),
    method: typeof transport?.method === 'string' ? transport.method : null,
    settingCount: asArray(def.settings).length,
    queryCount: asArray(def.queries).length,
    parserCount: asArray(def.parsers).length
  };
}

function summarizeSettings(def: ProtocolDefinition): ProtocolSettingSummary[] {
  const out: ProtocolSettingSummary[] = [];
  for (const raw of asArray(def.settings)) {
    const s = asRecord(raw);
    if (!s || typeof s.key !== 'string') continue;
    const summary: ProtocolSettingSummary = {
      key: s.key,
      label: typeof s.label === 'string' && s.label ? s.label : s.key,
      group: typeof s.group === 'string' ? s.group : '',
      kind: typeof s.kind === 'string' ? s.kind : 'unknown',
      inferred: s.inferred === true,
      stubbed: s.stubbed === true || asArray(s.write).length === 0,
      hasWrite: asArray(s.write).length > 0
    };
    if (s.default !== undefined) summary.default = s.default;
    out.push(summary);
  }
  return out;
}

/** Validate a pasted protocol document. Warnings never clear `ok`. */
export function validateProtocolText(text: unknown, sourceLabel = 'pasted protocol'): ProtocolValidateResult {
  if (typeof text !== 'string') {
    return {
      ok: false,
      issues: [error('JSON', 'the protocol document must be a string')],
      definition: null,
      settings: []
    };
  }
  const analysis = analyzeProtocolText(text, sourceLabel);
  return {
    ok: !analysis.issues.some((issue) => issue.severity === 'error'),
    issues: analysis.issues,
    definition: analysis.def ? summarizeDefinition(analysis.def) : null,
    settings: analysis.def ? summarizeSettings(analysis.def) : []
  };
}

function previewFailure(issues: ProtocolIssue[], usedDefault = false): ProtocolPreviewResult {
  return { ok: false, issues: uniqueIssues(issues), frames: [], usedDefault };
}

/** Encode one setting value exactly as the driver would, without sending it. */
export function previewProtocolText(request: ProtocolPreviewRequest): ProtocolPreviewResult {
  const issues: ProtocolIssue[] = [];
  if (!request || typeof request !== 'object') {
    return previewFailure([error('preview', 'missing preview request')]);
  }
  if (typeof request.json !== 'string') {
    return previewFailure([error('JSON', 'the protocol document must be a string')]);
  }
  if (typeof request.setting !== 'string' || !request.setting.trim()) {
    return previewFailure([error('setting', 'choose a setting to preview')]);
  }
  if (request.setting.length > PROTOCOL_SETTING_KEY_MAX_LENGTH) {
    return previewFailure([error('setting', `setting key is longer than ${PROTOCOL_SETTING_KEY_MAX_LENGTH} characters`)]);
  }
  if (typeof request.value !== 'string') {
    return previewFailure([error('value', 'the value must be JSON text')]);
  }
  if (utf8ByteLength(request.value) > PROTOCOL_VALUE_MAX_BYTES) {
    return previewFailure([error('value', `value JSON is larger than ${PROTOCOL_VALUE_MAX_BYTES} bytes`)]);
  }

  const analysis = analyzeProtocolText(request.json, 'pasted protocol');
  if (!analysis.def) return previewFailure(analysis.issues);

  const transport = asRecord(analysis.def.transport);
  const inheritedLength = asNumber(transport?.reportLength);
  const setting = asArray(analysis.def.settings)
    .find((raw): raw is ProtocolSetting => asRecord(raw)?.key === request.setting) ?? null;
  if (!setting) return previewFailure([error('setting', `unknown setting "${request.setting}"`)]);

  let usedDefault = false;
  let value: SettingValue;
  if (request.value.trim() === '') {
    if (setting.default === undefined) {
      return previewFailure([error('value', 'this setting has no default; enter a JSON value')]);
    }
    value = setting.default;
    usedDefault = true;
  } else {
    try {
      value = JSON.parse(request.value) as SettingValue;
    } catch (e) {
      return previewFailure([error('value', `value is not valid JSON: ${(e as Error).message}`)], usedDefault);
    }
  }

  const writes = asArray(setting.write);
  if (writes.length === 0) {
    issues.push(warning(`setting "${setting.key}"`, 'this setting has no write command (stubbed)'));
    return { ok: true, issues: uniqueIssues(issues), frames: [], usedDefault };
  }
  if (writes.length > MAX_WRITES_PER_SETTING) {
    return previewFailure([
      ...issues,
      error(`setting "${setting.key}"`, `${writes.length} writes exceed the editor limit of ${MAX_WRITES_PER_SETTING}`)
    ], usedDefault);
  }
  const eqEncoding = asRecord(setting.eqEncoding);
  const eqBandCount = asNumber(eqEncoding?.bandCount);
  if ((eqBandCount !== null && (eqBandCount < 0 || eqBandCount > MAX_EQ_BANDS))
    || asArray(eqEncoding?.band).length > MAX_EQ_BANDS) {
    return previewFailure([
      ...issues,
      error(`setting "${setting.key}"`, `EQ encoding exceeds the editor limit of ${MAX_EQ_BANDS} bands`)
    ], usedDefault);
  }

  let lengthError = false;
  const checkLength = (length: unknown, where: string) => {
    const n = asNumber(length);
    if (n === null || !Number.isInteger(n) || n < 1) {
      issues.push(error(where, `invalid report length ${String(length)}`));
      lengthError = true;
    } else if (n > PROTOCOL_PREVIEW_MAX_REPORT_BYTES) {
      issues.push(error(where, `${n} exceeds the editor preview limit of ${PROTOCOL_PREVIEW_MAX_REPORT_BYTES} bytes`));
      lengthError = true;
    }
  };
  if (inheritedLength === null) checkLength(transport?.reportLength, 'transport.reportLength');
  for (const [i, raw] of writes.entries()) {
    const write = asRecord(raw);
    checkLength(write?.reportLength ?? inheritedLength, `setting "${setting.key}".write[${i}].reportLength`);
  }
  if (lengthError) return previewFailure(issues, usedDefault);

  const inferred = setting.inferred === true;
  try {
    const encoded = encodeSetting(analysis.def, setting, value);
    if (encoded.length === 0) {
      issues.push(warning(`setting "${setting.key}"`, 'no write applies to this value (check write[].when)'));
      return { ok: true, issues: uniqueIssues(issues), frames: [], usedDefault };
    }
    const frames: ProtocolFramePreview[] = encoded.map((write) => ({
      method: write.method === 'feature' ? 'feature' : 'output',
      reportId: write.reportId,
      reportLength: write.reportLength,
      totalLength: write.report.length,
      bytes: [...write.report],
      hex: toHex(write.report),
      inferred
    }));
    return { ok: true, issues: uniqueIssues(issues), frames, usedDefault };
  } catch (e) {
    issues.push(error(`setting "${setting.key}"`, (e as Error).message));
    return previewFailure(issues, usedDefault);
  }
}
