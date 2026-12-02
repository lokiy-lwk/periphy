#!/usr/bin/env node
// analyze.mjs - infer/verify headset HID protocol bytes from tshark JSON exports.
// No dependencies. Offline only: reads files, never touches a device.
//
// Usage:
//   node analyze.mjs <file-or-dir>... [--protocol nova3x-protocol.json] [--out patch.json] [--device nova3x] [--quiet]
//
// File naming: <device>_<setting>_<label>_<value>.json  e.g. nova3x_sidetone_05.json
//   value = last "_" token; integer, "m" prefix = negative (m30 -> -30); non-numeric = preset name.
//   settings: sidetone micvol autooff eq eqband save status
//
// Offsets printed as byte[n] use the protocol JSON's `bytes` indexing: byte[0] is the HID report ID
// (not on the wire when the report ID is 0), byte[1] is the opcode.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SETTING_TO_COMMAND = {
  sidetone: 'setSidetone', micvol: 'setMicVolume', autooff: 'setInactivityTimer',
  eq: 'setParametricEq', eqband: 'setParametricEq', save: 'save', status: 'getStatus',
};

// ---------- args ----------
const args = process.argv.slice(2);
const opt = { protocol: null, out: null, device: null, quiet: false };
const inputs = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--protocol') opt.protocol = args[++i];
  else if (a === '--out') opt.out = args[++i];
  else if (a === '--device') opt.device = args[++i];
  else if (a === '--quiet') opt.quiet = true;
  else if (a === '-h' || a === '--help') { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 13).join('\n')); process.exit(0); }
  else inputs.push(a);
}
if (!inputs.length) inputs.push(path.join(here, 'fixtures', 'ok'));
const protoCandidates = [opt.protocol, path.join(here, 'nova3x-protocol.reference.json')].filter(Boolean);
const protoPath = protoCandidates.find(p => fs.existsSync(p));
if (!protoPath) { console.error('nova3x-protocol.json not found; pass --protocol'); process.exit(2); }
const proto = JSON.parse(fs.readFileSync(protoPath, 'utf8'));

// ---------- helpers ----------
const hex = (b) => Array.from(b, x => x.toString(16).padStart(2, '0')).join(' ');
const walk = (p) => fs.statSync(p).isDirectory()
  ? fs.readdirSync(p).flatMap(f => walk(path.join(p, f))) : [p];
const files = inputs.flatMap(walk).filter(f => f.endsWith('.json') && !/protocol|patch/i.test(path.basename(f))).sort();

function hexToBytes(s) {
  const clean = String(s).replace(/[^0-9a-fA-F]/g, '');
  const out = [];
  for (let i = 0; i + 1 < clean.length; i += 2) out.push(parseInt(clean.slice(i, i + 2), 16));
  return Uint8Array.from(out);
}
const first = (v) => Array.isArray(v) ? v[0] : v;

// Host->device payloads from a tshark -T json export.
function extractHostReports(frames) {
  const reports = [];
  for (const fr of frames) {
    const L = fr._source?.layers ?? fr;
    const src = first(L['usb.src']), dst = first(L['usb.dst']);
    const ep = first(L['usb.endpoint_address']) ?? first(L['usb.endpoint_number']);
    let hostToDev;
    if (src !== undefined) hostToDev = src === 'host';
    else if (ep !== undefined) hostToDev = (parseInt(ep, 16) & 0x80) === 0;
    else if (dst !== undefined) hostToDev = dst !== 'host';
    else continue;
    if (!hostToDev) continue;
    const data = ['usbhid.data', 'usb.capdata', 'usb.data_fragment', 'usb.control.Response']
      .map(k => first(L[k])).find(Boolean);
    if (!data) continue;
    const b = hexToBytes(data);
    if (b.length === 0) continue;
    reports.push({ frame: Number(first(L['frame.number']) ?? 0), bytes: b });
  }
  return reports;
}
// Report ID 0 is not sent on the wire, so wire payload = protocol bytes[1..].
// If a capture shows 65 bytes with a leading 0 (explicit report ID) strip it. Trim zero padding.
function normalise(b) {
  let a = Array.from(b);
  if (a.length === 65 && a[0] === 0) a = a.slice(1);
  while (a.length > 1 && a[a.length - 1] === 0) a.pop();
  return a;
}
function parseName(file) {
  const base = path.basename(file, '.json').replace(/\.pcapng$/, '');
  const parts = base.split('_');
  if (parts.length < 3) return null;
  const [device, setting, ...rest] = parts;
  const vtok = rest[rest.length - 1];
  let value;
  if (/^m?\d+$/.test(vtok)) value = vtok.startsWith('m') ? -parseInt(vtok.slice(1), 10) : parseInt(vtok, 10);
  return { device, setting, label: rest.join('_'), valueToken: vtok, value };
}

// ---------- load ----------
const groups = new Map(); // setting -> [{file,value,label,reports}]
for (const f of files) {
  const n = parseName(f);
  if (!n || (opt.device && n.device !== opt.device)) continue;
  let frames;
  try { frames = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { console.error(`skip ${f}: ${e.message}`); continue; }
  const reports = extractHostReports(frames).map(r => ({ frame: r.frame, wire: normalise(r.bytes) }));
  if (!groups.has(n.setting)) groups.set(n.setting, []);
  groups.get(n.setting).push({ file: path.basename(f), ...n, reports });
}

// ---------- protocol expectations ----------
const cmdByName = new Map(proto.commands.map(c => [c.name, c]));
function expectedWire(cmd, value) {
  if (!cmd?.bytes) return null;
  const tpl = cmd.bytes.slice(1);
  if (tpl.some(x => typeof x === 'string' && !/^\{(level|minutes)\}$/.test(x))) return null; // EQ etc.
  return tpl.map(x => typeof x === 'string' ? value : x);
}
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// ---------- encoding inference ----------
function fitEncoding(pairs /* [value, number] */) {
  if (new Set(pairs.map(p => p[0])).size < 2) return null;
  const [v0, y0] = pairs[0], p1 = pairs.find(p => p[0] !== v0);
  const a = (p1[1] - y0) / (p1[0] - v0), b = y0 - a * v0;
  if (Number.isInteger(a) && Number.isInteger(b) && pairs.every(([v, y]) => a * v + b === y))
    return a === 1 && b === 0 ? 'raw (byte == value)' : `linear: byte = ${a}*value ${b < 0 ? '-' : '+'} ${Math.abs(b)}`;
  const ys = pairs.map(p => p[1]);
  const mono = pairs.slice().sort((x, y) => x[0] - y[0]);
  if (new Set(ys).size === ys.length) return 'lookup table (non-linear): ' + mono.map(([v, y]) => `${v}->${y}`).join(' ');
  return 'not a function of value (unstable)';
}
function inferLayout(entries /* [{value, wire}] */) {
  const len = Math.max(...entries.map(e => e.wire.length));
  const rows = entries.map(e => ({ value: e.value, w: Array.from({ length: len }, (_, i) => e.wire[i] ?? 0) }));
  const varying = [];
  for (let i = 0; i < len; i++) if (new Set(rows.map(r => r.w[i])).size > 1) varying.push(i);
  const fields = [], used = new Set();
  for (const i of varying) {   // try u16 for adjacent varying pairs first
    if (used.has(i) || !varying.includes(i + 1)) continue;
    for (const [name, fn] of [['u16le', (r) => r.w[i] | r.w[i + 1] << 8], ['u16be', (r) => r.w[i] << 8 | r.w[i + 1]]]) {
      const enc = fitEncoding(rows.map(r => [r.value, fn(r)]));
      if (enc && !enc.startsWith('not') && !enc.startsWith('lookup')) { fields.push({ offset: i + 1, width: 2, type: name, encoding: enc }); used.add(i); used.add(i + 1); break; }
    }
  }
  for (const i of varying) {
    if (used.has(i)) continue;
    let enc = fitEncoding(rows.map(r => [r.value, r.w[i]]));
    let type = 'u8';
    if (enc && enc.startsWith('lookup')) {   // retry as two's complement
      const s8 = fitEncoding(rows.map(r => [r.value, r.w[i] > 127 ? r.w[i] - 256 : r.w[i]]));
      if (s8 && !s8.startsWith('lookup') && !s8.startsWith('not')) { enc = s8 + " (two's complement)"; type = 'i8'; }
    }
    fields.push({ offset: i + 1, width: 1, type, encoding: enc ?? 'varies (no numeric value to correlate)' });
  }
  fields.sort((a, b) => a.offset - b.offset);
  return { length: len, opcode: rows[0].w[0], varyingOffsets: varying.map(i => i + 1), fields };
}

// ---------- EQ decode ----------
function decodeEq(wire) {
  const bands = [];
  for (let b = 0; b < 10; b++) {
    const o = 1 + b * 6, g = wire[o + 3] ?? 0;
    bands.push({ band: b + 1, freq: (wire[o] ?? 0) | (wire[o + 1] ?? 0) << 8, type: wire[o + 2] ?? 0,
      gainDb: (g > 127 ? g - 256 : g) / 10, q: ((wire[o + 4] ?? 0) | (wire[o + 5] ?? 0) << 8) / 1000 });
  }
  return bands;
}
function eqValid(wire) {
  if (wire.length < 2 || wire[0] !== 0x33) return false;
  return decodeEq(wire).every(b => ((b.freq >= 20 && b.freq <= 20000) || b.freq === 20001) && b.type >= 1 && b.type <= 6 && Math.abs(b.gainDb) <= 12 && b.q >= 0.2 && b.q <= 10);
}

// ---------- analysis ----------
const results = [];
const patch = { schema: proto.schema ?? 'nova3x-protocol/1', generatedBy: 'tools/capture/analyze.mjs', commands: [] };
const saveOpcode = (() => {
  const s = groups.get('save');
  const c = s && s.flatMap(f => f.reports.map(r => r.wire)).find(w => w.length === 1);
  return c ? c[0] : (cmdByName.get('save')?.bytes?.[1] ?? 9);
})();

for (const [setting, entries] of groups) {
  const cmdName = SETTING_TO_COMMAND[setting];
  const cmd = cmdName ? cmdByName.get(cmdName) : undefined;
  const expOp = cmd?.bytes?.[1];
  const res = { setting, command: cmdName ?? null, files: entries.length, notes: [], status: 'new' };

  // Pick the report that carries the setting: the protocol's opcode if present in every file,
  // otherwise the common opcode whose payload varies most (save and polls excluded).
  const opsPerFile = entries.map(e => new Set(e.reports.map(r => r.wire[0])));
  const allOps = [...new Set(opsPerFile.flatMap(s => [...s]))].filter(op => setting === 'save' || op !== saveOpcode);
  let op;
  if (expOp !== undefined && opsPerFile.every(s => s.has(expOp))) op = expOp;
  else {
    const common = allOps.filter(o => opsPerFile.every(s => s.has(o)));
    const distinct = (o) => new Set(entries.flatMap(e => e.reports.filter(r => r.wire[0] === o).map(r => r.wire.join(',')))).size;
    op = (common.length ? common : allOps).sort((a, b) => distinct(b) - distinct(a))[0];
    if (op !== undefined && expOp !== undefined && op !== expOp) res.notes.push(`opcode 0x${op.toString(16)} observed, protocol expects 0x${expOp.toString(16)}`);
  }
  if (op === undefined) { res.status = 'no-data'; res.notes.push('no host->device reports found'); results.push(res); continue; }
  res.opcode = op;
  const picked = entries.map(e => {
    const rs = e.reports.filter(r => r.wire[0] === op);
    const last = rs[rs.length - 1];
    return { ...e, wire: last.wire, savedAfter: e.reports.some(r => r.wire.length === 1 && r.wire[0] === saveOpcode && r.frame > last.frame) };
  });
  const numeric = picked.every(p => p.value !== undefined);
  res.sweep = picked.map(p => ({ file: p.file, label: p.valueToken, hex: hex(p.wire) }));
  res.layout = inferLayout(picked.map(p => ({ value: numeric ? p.value : 0, wire: p.wire })));
  if (!numeric) res.layout.fields.forEach(f => { f.encoding = 'varies across presets'; });
  if (!['save', 'status'].includes(setting)) {
    res.saveFollows = picked.every(p => p.savedAfter);
    if (!res.saveFollows) res.notes.push(`SAVE (0x${saveOpcode.toString(16)}) not seen after every set`);
  }

  const isEq = setting === 'eq' || setting === 'eqband';
  if (!cmd || !cmd.bytes) { res.status = 'new'; res.notes.push(cmd ? 'protocol has command but bytes are unknown' : 'no matching command in protocol file'); }
  else if (isEq) {
    const ok = picked.every(p => eqValid(p.wire));
    res.status = ok ? 'match' : 'mismatch';
    res.eq = picked.map(p => ({ label: p.valueToken, bands: decodeEq(p.wire).map(b => `${b.band}:${b.freq}Hz t${b.type} ${b.gainDb >= 0 ? '+' : ''}${b.gainDb}dB q${b.q}`) }));
    if (setting === 'eqband') {
      const slots = [...new Set(res.layout.varyingOffsets.map(o => Math.floor((o - 2) / 6) + 1))];
      const flds = [...new Set(res.layout.varyingOffsets.map(o => ['freq.lo', 'freq.hi', 'type', 'gain', 'q.lo', 'q.hi'][(o - 2) % 6]))];
      res.notes.push(`changed band slot(s): ${slots.join(',')}; field(s): ${flds.join(',')}`);
      res.notes.push('whole 10-band table is resent for a single-band edit');
    }
    if (!ok) res.notes.push('payload fails EQ structure check (opcode 0x33, 10x[freq u16le, type 1-6, gain i8 x0.1dB, q u16le x0.001])');
  } else {
    const bad = [];
    for (const p of picked) {
      const exp = numeric ? expectedWire(cmd, p.value) : (cmd.bytes.length === 2 ? cmd.bytes.slice(1) : null);
      if (exp && !eq(normalise(exp), p.wire)) bad.push(`${p.file}: expected ${hex(exp)} got ${hex(p.wire)}`);
    }
    res.status = bad.length ? 'mismatch' : 'match';
    res.notes.push(...bad);
  }

  // patch entry (same schema as nova3x-protocol.json commands[])
  const base = cmd ? JSON.parse(JSON.stringify(cmd)) : { name: cmdName ?? `unknown_${setting}`, kind: 'set', reportId: 0, params: [] };
  const enc = res.layout.fields.map(x => `byte[${x.offset}]: ${x.encoding}`);
  if (res.status === 'match') {
    base.verified = true;
    base.confidence = 'observed-capture';
    base.evidence = [...(base.evidence ?? []), `capture: ${picked.map(p => p.file).join(', ')}`];
    if (!isEq && enc.length) base.observedEncoding = enc;
  } else {
    const tpl = [0, ...picked[0].wire];
    const f = res.layout.fields.find(x => x.width === 1);
    if (f && numeric && !isEq) tpl[f.offset] = '{value}';
    base.bytes = tpl;
    base.bytesHex = tpl.map(x => typeof x === 'string' ? 'VV' : x.toString(16).padStart(2, '0')).join(' ');
    base.verified = false;
    base.confidence = res.status === 'new' ? 'captured-new-unconfirmed' : 'captured-conflicts-with-external';
    base.observedEncoding = enc;
    base.evidence = [`capture: ${picked.map(p => p.file).join(', ')}`];
    if (cmd) base.previousExternalBytesHex = cmd.bytesHex;
  }
  // eq and eqband both describe setParametricEq: keep one patch entry, preferring verified
  const dup = patch.commands.findIndex(c => c.name === base.name);
  if (dup >= 0) { if (base.verified && !patch.commands[dup].verified) patch.commands[dup] = base; else if (base.verified === patch.commands[dup].verified) patch.commands[dup].evidence.push(...base.evidence.slice(-1)); }
  else patch.commands.push(base);
  results.push(res);
}

// ---------- report ----------
const tag = { match: 'MATCH', mismatch: 'MISMATCH', new: 'NEW', 'no-data': 'NO-DATA' };
console.log(`protocol: ${protoPath}\nfiles analysed: ${files.length}, settings: ${results.length}\n`);
for (const r of results) {
  console.log(`[${tag[r.status]}] ${r.setting} -> ${r.command ?? '(unmapped)'}  opcode=${r.opcode !== undefined ? '0x' + r.opcode.toString(16).padStart(2, '0') : '?'}  files=${r.files}${r.saveFollows !== undefined ? '  save-follows=' + (r.saveFollows ? 'yes' : 'NO') : ''}`);
  if (r.layout) {
    console.log(`    report length (trimmed, wire, no report ID): ${r.layout.length}`);
    for (const f of r.layout.fields.slice(0, 12)) console.log(`    byte[${f.offset}]${f.width === 2 ? '..' + (f.offset + 1) : ''} ${f.type}: ${f.encoding}`);
    if (r.layout.fields.length > 12) console.log(`    ... ${r.layout.fields.length - 12} more varying bytes`);
    if (!opt.quiet && r.sweep && !isEqName(r.setting)) for (const s of r.sweep.slice(0, 12)) console.log(`      ${s.label.padStart(4)}  ${s.hex}`);
  }
  if (r.eq && !opt.quiet && r.setting === 'eq') for (const e of r.eq) console.log(`      ${e.label}: ${e.bands.slice(0, 3).join(' | ')} ...`);
  for (const n of r.notes) console.log(`    note: ${n}`);
}
function isEqName(s) { return s === 'eq' || s === 'eqband'; }
const sum = results.reduce((m, r) => (m[r.status] = (m[r.status] ?? 0) + 1, m), {});
console.log('\nsummary:', JSON.stringify(sum));
if (opt.out) {
  fs.writeFileSync(opt.out, JSON.stringify(patch, null, 2));
  console.log(`patch written: ${opt.out} (${patch.commands.length} commands, ${patch.commands.filter(c => c.verified).length} verified)`);
} else console.log('(use --out patch.json to write the JSON patch)');
