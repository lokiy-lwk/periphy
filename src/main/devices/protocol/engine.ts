// Pure protocol engine: turns setting values into HID reports and decodes
// incoming reports into status/setting updates, using a ProtocolDefinition.
// No I/O here so it can be unit-tested and reused by the mock driver.

import type { DeviceStatus, EqBand, EqState, SettingValue } from '../../../shared/types';
import type {
  ByteToken, ChecksumSpec, EqEncoding, FieldSpec, HandshakeStep, ProtocolDefinition,
  ProtocolSetting, ReportParser, Transform, WriteSpec
} from './schema';

export class ProtocolError extends Error {}

export function parseByte(tok: number | string): number {
  const n = typeof tok === 'number' ? tok : Number(tok);
  if (!Number.isInteger(n) || n < 0 || n > 255) throw new ProtocolError(`invalid byte token ${String(tok)}`);
  return n;
}

function roundWith(v: number, mode: 'round' | 'floor' | 'ceil' = 'round'): number {
  return mode === 'floor' ? Math.floor(v) : mode === 'ceil' ? Math.ceil(v) : Math.round(v);
}

/** Forward transform: semantic value -> raw number. */
export function applyTransform(value: SettingValue | number, t?: Transform): number {
  if (t?.clamp && t.type !== 'map' && t.type !== 'bool') {
    const [lo, hi] = t.clamp;
    value = Math.min(hi, Math.max(lo, toNumber(value)));
  }
  if (!t || t.type === 'identity') return toNumber(value);
  switch (t.type) {
    case 'linear': {
      const v = Math.min(Math.max(toNumber(value), Math.min(t.inMin, t.inMax)), Math.max(t.inMin, t.inMax));
      const r = t.outMin + ((v - t.inMin) * (t.outMax - t.outMin)) / (t.inMax - t.inMin || 1);
      return roundWith(r, t.round);
    }
    case 'scale':
      return roundWith(toNumber(value) * (t.multiply ?? 1) + (t.add ?? 0), t.round);
    case 'map': {
      const k = String(value);
      if (!(k in t.map)) throw new ProtocolError(`value "${k}" not in map`);
      return t.map[k];
    }
    case 'bool':
      return value ? (t.true ?? 1) : (t.false ?? 0);
    case 'invert':
      return t.max - toNumber(value);
  }
}

/** Inverse transform: raw number -> semantic value (best effort). */
export function invertTransform(raw: number, t?: Transform): number | string | boolean {
  if (!t || t.type === 'identity') return raw;
  switch (t.type) {
    case 'linear': {
      const v = t.inMin + ((raw - t.outMin) * (t.inMax - t.inMin)) / (t.outMax - t.outMin || 1);
      return Math.round(v * 100) / 100;
    }
    case 'scale':
      return (raw - (t.add ?? 0)) / (t.multiply ?? 1);
    case 'map': {
      const hit = Object.entries(t.map).find(([, v]) => v === raw);
      return hit ? coerceKey(hit[0]) : raw;
    }
    case 'bool':
      return raw === (t.true ?? 1);
    case 'invert':
      return t.max - raw;
  }
}

function coerceKey(k: string): string | number | boolean {
  if (k === 'true') return true;
  if (k === 'false') return false;
  const n = Number(k);
  return Number.isFinite(n) && k.trim() !== '' ? n : k;
}

function toNumber(v: SettingValue | number): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
    throw new ProtocolError(`expected number, got "${v}"`);
  }
  throw new ProtocolError('expected scalar value');
}

function pushFormatted(out: number[], raw: number, format: string): void {
  const r = Math.round(raw);
  switch (format) {
    case 'u8': out.push(r & 0xff); break;
    case 's8': out.push((r < 0 ? 256 + r : r) & 0xff); break;
    case 'u16le': out.push(r & 0xff, (r >> 8) & 0xff); break;
    case 'u16be': out.push((r >> 8) & 0xff, r & 0xff); break;
    case 's16le': { const u = r < 0 ? 0x10000 + r : r; out.push(u & 0xff, (u >> 8) & 0xff); break; }
    case 's16be': { const u = r < 0 ? 0x10000 + r : r; out.push((u >> 8) & 0xff, u & 0xff); break; }
    default: throw new ProtocolError(`unknown format ${format}`);
  }
}

export function encodeEq(eq: EqState, enc: EqEncoding): number[] {
  const out: number[] = [];
  const bands = eq.bands.slice(0, enc.bandCount ?? eq.bands.length);
  while (enc.bandCount !== undefined && bands.length < enc.bandCount) {
    bands.push({ enabled: false, type: 'peaking', frequency: 1000, gain: 0, q: 1 });
  }
  for (const src of bands) {
    const off = !src.enabled && enc.disabledBand ? enc.disabledBand : undefined;
    const band = off ? { ...src, ...off } : src;
    for (const f of enc.band) {
      let v: number;
      if (off && f.field === 'frequency' && off.frequency !== undefined) {
        // disabled-band sentinel (e.g. frequency 20001) bypasses clamping
        v = off.frequency;
      } else if (f.field === 'type') {
        const code = enc.filterTypeCodes?.[band.type];
        if (code === undefined) throw new ProtocolError(`no code for filter type ${band.type}`);
        v = code;
      } else if (f.field === 'enabled') {
        v = band.enabled ? 1 : 0;
      } else {
        v = applyTransform(band[f.field], f.transform);
      }
      pushFormatted(out, v, f.format);
    }
  }
  return out;
}

/** `{value}` is one number; a DPI-stage list contributes its active stage's DPI. */
function stageScalar(value: SettingValue): SettingValue {
  if (typeof value === 'object' && value !== null && 'stages' in value) {
    const stage = value.stages[Math.min(Math.max(0, value.active), value.stages.length - 1)];
    return stage?.dpi ?? 0;
  }
  return value;
}

export function expandTemplate(
  tokens: ByteToken[], value: SettingValue, ws: Pick<WriteSpec, 'transform' | 'params'>, setting?: ProtocolSetting
): number[] {
  const out: number[] = [];
  for (const tok of tokens) {
    if (typeof tok === 'number') { out.push(parseByte(tok)); continue; }
    const m = /^\{(\w+)(?::(\w+))?\}$/.exec(tok.trim());
    if (!m) { out.push(parseByte(tok)); continue; }
    const [, name, arg] = m;
    if (name === 'value') {
      pushFormatted(out, applyTransform(stageScalar(value), ws.transform), arg ?? 'u8');
    } else if (name === 'rgb') {
      const m = /^#([0-9a-f]{6})$/i.exec(String(value));
      if (!m) throw new ProtocolError(`{rgb} needs a #rrggbb colour (got "${String(value)}")`);
      out.push(parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16));
    } else if (name === 'eq') {
      if (!setting?.eqEncoding || typeof value !== 'object') throw new ProtocolError('{eq} token needs eqEncoding and an EQ value');
      out.push(...encodeEq(value as EqState, setting.eqEncoding));
    } else if (name === 'param') {
      if (!arg || ws.params?.[arg] === undefined) throw new ProtocolError(`missing param ${arg}`);
      out.push(parseByte(ws.params[arg]));
    } else {
      throw new ProtocolError(`unknown token ${tok}`);
    }
  }
  return out;
}

/** Number of payload bytes a checksum occupies (crc16 is two bytes). */
export function checksumWidth(type: ChecksumSpec['type']): 1 | 2 {
  return type === 'crc16' ? 2 : 1;
}

function reflectBits(value: number, width: 8 | 16): number {
  let v = value & (width === 16 ? 0xffff : 0xff);
  let out = 0;
  for (let i = 0; i < width; i++) {
    out = (out << 1) | (v & 1);
    v >>>= 1;
  }
  return out;
}

/** CRC over body[from..to] inclusive. Canonical polynomial, MSB-first loop; `refin` reflects
 *  each input byte and `refout` reflects the final register, matching the usual CRC catalogue
 *  parameter names. */
export function crcValue(
  body: ArrayLike<number>, from: number, to: number, width: 8 | 16,
  poly: number, init: number, refin = false, refout = false, xorOut = 0
): number {
  const mask = width === 16 ? 0xffff : 0xff;
  const top = width === 16 ? 0x8000 : 0x80;
  let crc = init & mask;
  for (let i = from; i <= to; i++) {
    const byte = body[i] & 0xff;
    crc ^= (refin ? reflectBits(byte, 8) : byte) << (width - 8);
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & top) ? ((crc << 1) ^ poly) : (crc << 1);
      crc &= mask;
    }
  }
  return (refout ? reflectBits(crc, width) : crc) ^ xorOut;
}

/** Resolve the checksum range against the template bytes actually used (before padding).
 *  `to: -1` is the last template byte, `at: -1` the byte after it. */
export function resolveChecksum(ck: ChecksumSpec, usedLength: number, reportLength: number): { from: number; to: number; at: number; width: 1 | 2 } {
  if (!['xor', 'sum8', 'crc8', 'crc16'].includes(ck.type)) throw new ProtocolError(`unknown checksum type ${String(ck.type)}`);
  const width = checksumWidth(ck.type);
  const crc = ck.type === 'crc8' || ck.type === 'crc16';
  if (crc) {
    const max = ck.type === 'crc8' ? 0xff : 0xffff;
    if (!Number.isInteger(ck.poly) || ck.poly! < 1 || ck.poly! > max) throw new ProtocolError(`checksum.poly must be an integer 1..${max} for ${ck.type}`);
    if (!Number.isInteger(ck.init) || ck.init! < 0 || ck.init! > max) throw new ProtocolError(`checksum.init must be an integer 0..${max} for ${ck.type}`);
    if (ck.xorOut !== undefined && (!Number.isInteger(ck.xorOut) || ck.xorOut < 0 || ck.xorOut > max)) throw new ProtocolError(`checksum.xorOut must be an integer 0..${max}`);
    if ((ck.refin !== undefined && typeof ck.refin !== 'boolean') || (ck.refout !== undefined && typeof ck.refout !== 'boolean')) throw new ProtocolError('checksum.refin/refout must be booleans');
    if (ck.endian !== undefined && ck.type !== 'crc16') throw new ProtocolError('checksum.endian is only valid for crc16');
  } else if (ck.poly !== undefined || ck.init !== undefined || ck.refin !== undefined || ck.refout !== undefined || ck.xorOut !== undefined || ck.endian !== undefined) {
    throw new ProtocolError(`checksum.poly/init/refin/refout/xorOut/endian are only valid for crc8/crc16`);
  }
  const from = ck.from;
  const to = ck.to === -1 ? usedLength - 1 : ck.to;
  const at = ck.at === -1 ? usedLength : ck.at;
  if (!Number.isInteger(from) || from < 0 || from >= reportLength) throw new ProtocolError(`checksum.from ${from} outside report (length ${reportLength})`);
  if (!Number.isInteger(to) || to < from || to >= reportLength) throw new ProtocolError(`checksum range ${from}..${to} outside report (length ${reportLength})`);
  if (!Number.isInteger(at) || at < 0 || at + width > reportLength) throw new ProtocolError(`checksum position ${at} (+${width - 1}) outside report (length ${reportLength})`);
  return { from, to, at, width };
}

/** Validate a checksum spec against a report length; returns problems (empty = OK). */
export function validateChecksum(ck: ChecksumSpec, reportLength: number): string[] {
  const errs: string[] = [];
  if (!ck || typeof ck !== 'object') return ['transport.checksum must be an object'];
  if (!['xor', 'sum8', 'crc8', 'crc16'].includes(ck.type)) {
    errs.push(`transport.checksum.type must be xor, sum8, crc8 or crc16`);
    return errs;
  }
  const int = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
  if (!int(ck.from, 0, reportLength - 1)) errs.push(`transport.checksum.from must be an integer 0..${reportLength - 1}`);
  if (!int(ck.to, -1, reportLength - 1)) errs.push(`transport.checksum.to must be -1 or an integer 0..${reportLength - 1}`);
  const width = checksumWidth(ck.type);
  if (!int(ck.at, -1, reportLength - width)) errs.push(`transport.checksum.at must be -1 or an integer 0..${reportLength - width}`);
  if (ck.to >= 0 && ck.from > ck.to) errs.push('transport.checksum.from must not be greater than to');
  if (ck.to === -1 && ck.from === -1) errs.push('transport.checksum.from may not be -1 (only to and at are variable)');

  const crc = ck.type === 'crc8' || ck.type === 'crc16';
  const crcFields = ['poly', 'init', 'refin', 'refout', 'xorOut', 'endian'] as const;
  if (!crc) {
    for (const f of crcFields) {
      if (ck[f] !== undefined) errs.push(`transport.checksum.${f} is only valid for crc8/crc16`);
    }
    return errs;
  }
  const max = ck.type === 'crc8' ? 0xff : 0xffff;
  if (!int(ck.poly, 1, max)) errs.push(`transport.checksum.poly must be an integer 1..${max} (0x${max.toString(16)})`);
  if (!int(ck.init, 0, max)) errs.push(`transport.checksum.init must be an integer 0..${max} (0x${max.toString(16)})`);
  if (ck.xorOut !== undefined && !int(ck.xorOut, 0, max)) errs.push(`transport.checksum.xorOut must be an integer 0..${max}`);
  for (const f of ['refin', 'refout'] as const) {
    if (ck[f] !== undefined && typeof ck[f] !== 'boolean') errs.push(`transport.checksum.${f} must be a boolean`);
  }
  if (ck.endian !== undefined) {
    if (ck.type !== 'crc16') errs.push('transport.checksum.endian is only meaningful for crc16');
    else if (ck.endian !== 'le' && ck.endian !== 'be') errs.push("transport.checksum.endian must be 'le' or 'be'");
  }
  return errs;
}

/** Build the full report buffer (report ID first, padded to reportLength).
 *  reportId/reportLength override transport.reportId/reportLength for per-command report IDs. */
export function frame(
  def: ProtocolDefinition,
  payload: number[],
  reportId = def.transport.reportId,
  reportLength = def.transport.reportLength
): number[] {
  if (!Number.isInteger(reportId) || reportId < 0 || reportId > 255) throw new ProtocolError(`invalid report id ${reportId} (must be 0..255)`);
  if (!Number.isInteger(reportLength) || reportLength < 1) throw new ProtocolError(`invalid report length ${reportLength} (must be >= 1)`);
  const len = reportLength;
  if (payload.length > len) throw new ProtocolError(`payload ${payload.length} > report length ${len}`);
  const pad = def.transport.padByte ?? 0;
  const body = [...payload, ...new Array(len - payload.length).fill(pad)];
  const ck = def.transport.checksum;
  if (ck) {
    const { from, to, at, width } = resolveChecksum(ck, payload.length, len);
    let v: number;
    if (ck.type === 'xor') {
      v = 0;
      for (let i = from; i <= to; i++) v ^= body[i];
    } else if (ck.type === 'sum8') {
      v = 0;
      for (let i = from; i <= to; i++) v = (v + body[i]) & 0xff;
    } else {
      v = crcValue(body, from, to, width === 2 ? 16 : 8, ck.poly!, ck.init!, ck.refin, ck.refout, ck.xorOut ?? 0);
    }
    if (width === 2) {
      const le = (ck.endian ?? 'le') === 'le';
      body[at] = le ? v & 0xff : (v >> 8) & 0xff;
      body[at + 1] = le ? (v >> 8) & 0xff : v & 0xff;
    } else {
      body[at] = v & 0xff;
    }
  }
  return [reportId, ...body];
}

export interface EncodedWrite {
  method: 'output' | 'feature';
  report: number[];
  /** Report ID actually prepended (the write override or transport.reportId). */
  reportId: number;
  /** Payload length actually used (the write override or transport.reportLength). */
  reportLength: number;
}

export function encodeSetting(def: ProtocolDefinition, setting: ProtocolSetting, value: SettingValue): EncodedWrite[] {
  if (!setting.write?.length) return [];
  const writes: EncodedWrite[] = [];
  for (const ws of setting.write) {
    if (ws.when && !ws.when.some((w) => String(w) === String(value))) continue;
    const reportId = ws.reportId ?? def.transport.reportId;
    const reportLength = ws.reportLength ?? def.transport.reportLength;
    writes.push({
      method: ws.method ?? def.transport.method,
      report: frame(def, expandTemplate(ws.bytes, value, ws, setting), reportId, reportLength),
      reportId,
      reportLength
    });
  }
  return writes;
}

export function encodeWrites(def: ProtocolDefinition, specs: WriteSpec[], value: SettingValue = 0): EncodedWrite[] {
  return specs.map((ws) => {
    const reportId = ws.reportId ?? def.transport.reportId;
    const reportLength = ws.reportLength ?? def.transport.reportLength;
    return {
      method: ws.method ?? def.transport.method,
      report: frame(def, expandTemplate(ws.bytes, value, ws), reportId, reportLength),
      reportId,
      reportLength
    };
  });
}

/** Frame one handshake step. Returns null for steps that do not write (wait/delay) and for a
 *  readFeature step without a request. */
export function encodeHandshakeStep(def: ProtocolDefinition, step: HandshakeStep): EncodedWrite | null {
  if (step.kind !== 'write' && step.kind !== 'readFeature') return null;
  const bytes = step.kind === 'readFeature' ? (step.bytes ?? []) : step.bytes;
  if (!bytes.length) return null;
  const reportId = step.reportId ?? def.transport.reportId;
  const reportLength = step.reportLength ?? def.transport.reportLength;
  return {
    method: step.kind === 'readFeature' ? 'feature' : (step.method ?? def.transport.method),
    report: frame(def, expandTemplate(bytes, 0, {}), reportId, reportLength),
    reportId,
    reportLength
  };
}

/** Validate the connect-time handshake; returns problems (empty = OK). */
export function validateHandshake(def: ProtocolDefinition): string[] {
  const hs = def.handshake;
  if (hs === undefined) return [];
  if (!Array.isArray(hs) || !hs.length) return ['handshake must be a non-empty array when present'];
  const errs: string[] = [];
  const parserIds = new Set((def.parsers ?? []).map((p) => p.id));
  const checkReportId = (value: unknown, where: string) => {
    if (value !== undefined && (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 255)) errs.push(`${where}.reportId must be an integer 0..255`);
  };
  const checkReportLength = (value: unknown, where: string) => {
    if (value !== undefined && (!Number.isInteger(value) || (value as number) < 1)) errs.push(`${where}.reportLength must be an integer >= 1`);
  };
  const checkExpect = (expect: unknown, where: string) => {
    if (expect === undefined) return;
    if (!Array.isArray(expect) || !expect.length) { errs.push(`${where}.expect must be a non-empty array of parser ids`); return; }
    for (const id of expect) {
      if (typeof id !== 'string' || !parserIds.has(id)) errs.push(`${where}.expect names unknown parser "${String(id)}"`);
    }
  };
  const checkTimeout = (timeout: unknown, where: string) => {
    if (timeout !== undefined && (!Number.isInteger(timeout) || (timeout as number) < 1 || (timeout as number) > 60000)) {
      errs.push(`${where}.timeoutMs must be an integer 1..60000`);
    }
  };

  hs.forEach((step, i) => {
    const where = `handshake[${i}]`;
    if (!step || typeof step !== 'object') { errs.push(`${where} must be an object`); return; }
    switch (step.kind) {
      case 'write': {
        if (!Array.isArray(step.bytes) || !step.bytes.length) errs.push(`${where}.bytes must be a non-empty array`);
        checkReportId(step.reportId, where);
        checkReportLength(step.reportLength, where);
        if (step.method !== undefined && step.method !== 'output' && step.method !== 'feature') errs.push(`${where}.method must be output or feature`);
        try { encodeHandshakeStep(def, step); } catch (e) { errs.push(`${where}: ${(e as Error).message}`); }
        break;
      }
      case 'wait': {
        if (i === 0 || hs[i - 1]?.kind !== 'write') errs.push(`${where}: a wait step must directly follow a write step`);
        checkExpect(step.expect, where);
        checkReportId(step.reportId, where);
        checkReportLength(step.reportLength, where);
        checkTimeout(step.timeoutMs, where);
        break;
      }
      case 'delay': {
        if (!Number.isInteger(step.ms) || step.ms < 0 || step.ms > 60000) errs.push(`${where}.ms must be an integer 0..60000`);
        break;
      }
      case 'readFeature': {
        if (step.bytes !== undefined && !Array.isArray(step.bytes)) errs.push(`${where}.bytes must be an array`);
        checkReportId(step.reportId, where);
        checkReportLength(step.reportLength, where);
        checkExpect(step.expect, where);
        checkTimeout(step.timeoutMs, where);
        try { encodeHandshakeStep(def, step); } catch (e) { errs.push(`${where}: ${(e as Error).message}`); }
        break;
      }
      default:
        errs.push(`${where}.kind must be write, wait, delay or readFeature`);
    }
  });
  return errs;
}

export function toHex(bytes: ArrayLike<number>): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

function readField(buf: ArrayLike<number>, f: FieldSpec): number | null {
  const fmt = f.format ?? 'u8';
  const need = fmt === 'u16le' || fmt === 'u16be' ? 2 : 1;
  if (f.offset + need > buf.length) return null;
  let v: number;
  switch (fmt) {
    case 'u8': v = buf[f.offset]; break;
    case 's8': v = buf[f.offset] > 127 ? buf[f.offset] - 256 : buf[f.offset]; break;
    case 'u16le': v = buf[f.offset] | (buf[f.offset + 1] << 8); break;
    case 'u16be': v = (buf[f.offset] << 8) | buf[f.offset + 1]; break;
  }
  if (f.mask !== undefined) v &= f.mask;
  if (f.shift) v >>= f.shift;
  return v;
}

export interface DecodeResult {
  parserId: string;
  status: Partial<Omit<DeviceStatus, 'extra' | 'updatedAt'>> & { extra?: DeviceStatus['extra'] };
  settings: Record<string, SettingValue>;
  inferred: boolean;
}

export function matches(p: ReportParser, buf: ArrayLike<number>): boolean {
  return p.match.every((m) => m.offset < buf.length && ((buf[m.offset] & (m.mask ?? 0xff)) === m.value));
}

export function decodeReport(parsers: ReportParser[], buf: ArrayLike<number>): DecodeResult | null {
  const p = parsers.find((x) => matches(x, buf));
  return p ? decodeWith(p, buf) : null;
}

/** Decode with a specific parser, ignoring its match rules. */
export function decodeWith(p: ReportParser, buf: ArrayLike<number>): DecodeResult {
  const res: DecodeResult = { parserId: p.id, status: {}, settings: {}, inferred: !!p.inferred };
  for (const f of p.fields) {
    const raw = readField(buf, f);
    if (raw === null) continue;
    let v: number | string | boolean = raw;
    if (f.map) v = f.map[String(raw)] ?? f.map['*'] ?? raw;
    if (f.transform && typeof v === 'number') v = invertTransform(v, f.transform);
    if (f.target === 'battery') res.status.battery = typeof v === 'number' ? Math.max(0, Math.min(100, Math.round(v))) : null;
    else if (f.target === 'charging') res.status.charging = Boolean(v);
    else if (f.target === 'connected') res.status.connected = Boolean(v);
    else if (f.target === 'connection') res.status.connection = (typeof v === 'string' ? v : 'unknown') as DeviceStatus['connection'];
    else if (f.target.startsWith('extra:')) (res.status.extra ??= {})[f.target.slice(6)] = v;
    else if (f.target.startsWith('setting:')) res.settings[f.target.slice(8)] = v;
  }
  return res;
}

/** Validate the per-write/per-query report ID and length overrides and the input-query mode.
 *  Returns a list of problems (empty = OK); the loader rejects a native protocol with any of them. */
export function validateReportOverrides(def: ProtocolDefinition): string[] {
  const errs: string[] = [];
  const checkId = (v: unknown, where: string) => {
    if (v !== undefined && (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 255)) errs.push(`${where} must be an integer 0..255`);
  };
  const checkLength = (v: unknown, where: string) => {
    if (v !== undefined && (!Number.isInteger(v) || (v as number) < 1)) errs.push(`${where} must be an integer >= 1`);
  };
  const checkWrite = (w: WriteSpec, where: string) => {
    checkId(w.reportId, `${where}.reportId`);
    checkLength(w.reportLength, `${where}.reportLength`);
  };
  for (const s of def.settings ?? []) (s.write ?? []).forEach((w, i) => checkWrite(w, `setting ${s.key} write[${i}]`));
  for (const a of def.actions ?? []) (a.write ?? []).forEach((w, i) => checkWrite(w, `action ${a.id} write[${i}]`));
  (def.commit ?? []).forEach((w, i) => checkWrite(w, `commit[${i}]`));
  for (const q of def.queries ?? []) {
    checkId(q.reportId, `query ${q.id}.reportId`);
    checkLength(q.reportLength, `query ${q.id}.reportLength`);
    if (q.input !== undefined && typeof q.input !== 'boolean') errs.push(`query ${q.id}.input must be a boolean`);
    if (q.input) {
      if (q.reportId === undefined) errs.push(`query ${q.id}: input requires an explicit reportId`);
      if (q.readFeature) errs.push(`query ${q.id}: input and readFeature are mutually exclusive`);
      if (q.request?.length) errs.push(`query ${q.id}: input queries must not send a request (set request to [])`);
    }
  }
  return errs;
}

/** Validate a definition; returns a list of problems (empty = OK). */
export function validateDefinition(def: ProtocolDefinition): string[] {
  const errs: string[] = [];
  if (def.schema !== 'tonedeck.protocol/1') errs.push('schema must be tonedeck.protocol/1');
  if (!def.id) errs.push('missing id');
  if (!Number.isInteger(def.vendorId)) errs.push('vendorId must be an integer');
  if (!def.productIds?.length) errs.push('productIds empty');
  if (!def.transport || !(def.transport.reportLength > 0)) {
    errs.push('transport.reportLength must be > 0');
  } else {
    if (!Number.isInteger(def.transport.reportLength)) errs.push('transport.reportLength must be an integer');
    if (!Number.isInteger(def.transport.reportId) || def.transport.reportId < 0 || def.transport.reportId > 255) {
      errs.push('transport.reportId must be an integer 0..255');
    }
    if (def.transport.padByte !== undefined && (!Number.isInteger(def.transport.padByte) || def.transport.padByte < 0 || def.transport.padByte > 255)) {
      errs.push('transport.padByte must be an integer 0..255');
    }
    if (def.transport.checksum && Number.isInteger(def.transport.reportLength) && def.transport.reportLength > 0) {
      errs.push(...validateChecksum(def.transport.checksum, def.transport.reportLength));
    }
  }
  errs.push(...validateReportOverrides(def));
  errs.push(...validateHandshake(def));
  const ids = new Set((def.parsers ?? []).map((p) => p.id));
  for (const q of def.queries ?? []) {
    for (const e of q.expect) if (!ids.has(e)) errs.push(`query ${q.id} expects unknown parser ${e}`);
    if (q.input) continue;
    try {
      frame(def, expandTemplate(q.request, 0, {}), q.reportId ?? def.transport?.reportId, q.reportLength ?? def.transport?.reportLength);
    } catch (e) {
      errs.push(`query ${q.id}: ${(e as Error).message}`);
    }
  }
  for (const s of def.settings ?? []) {
    try {
      encodeSetting(def, s, s.default);
    } catch (e) {
      errs.push(`setting ${s.key}: ${(e as Error).message}`);
    }
  }
  for (const a of def.actions ?? []) {
    try {
      encodeWrites(def, a.write ?? []);
    } catch (e) {
      errs.push(`action ${a.id}: ${(e as Error).message}`);
    }
  }
  if (def.commit?.length) {
    try {
      encodeWrites(def, def.commit);
    } catch (e) {
      errs.push(`commit: ${(e as Error).message}`);
    }
  }
  return errs;
}

export function defaultEqBands(freqs: number[], q: number): EqBand[] {
  return freqs.map((frequency) => ({ enabled: true, type: 'peaking', frequency, gain: 0, q }));
}
