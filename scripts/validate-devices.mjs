// Validates every device pack under devices/ (or --root <dir>).
//
//   npm run validate:devices
//   npm run validate:devices -- --strict     fail on warnings too (useful for new packs in CI)
//   npm run validate:devices -- --index      also (re)writes <root>/README.md, the index of supported devices
//   npm run validate:devices -- --root some/dir  validate another folder (used by the tests)
//
// Checks: JSON Schemas (schemas/*.schema.json), cross-pack rules (unique ids, no duplicate USB ids),
// referenced files, evidence (sources), protocol lint, the safety rules and the feature templates
// (known ids, valid params, template key vs protocol setting kind, template keys without a write mapping).
// Exit code 1 when any ERROR is found. Warnings never fail the run. No OS-specific code.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { buildSync } from 'esbuild';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const root = resolve(opt('--root') ?? join(repo, 'devices'));
const schemaDir = resolve(opt('--schemas') ?? join(repo, 'schemas'));

const errors = [];
const warnings = [];
const shown = (p) => relative(process.cwd(), p).split('\\').join('/') || p;
const err = (file, msg, fix) => errors.push({ file: shown(file), msg, fix });
const warn = (file, msg, fix) => warnings.push({ file: shown(file), msg, fix });

const readJson = (file) => {
  try { return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { err(file, `not valid JSON: ${e.message}`, 'Check for a missing comma, quote or bracket. An editor with JSON support (VS Code) underlines the exact spot.'); return null; }
};

/* ---------- schemas ---------- */
const ajv = new Ajv2020({ allErrors: true, strict: false });
const compile = (name) => ajv.compile(JSON.parse(readFileSync(join(schemaDir, name), 'utf8')));
const checkDevice = compile('device.schema.json');
const checkProtocol = compile('protocol.schema.json');

function schemaErrors(file, validate, data) {
  if (validate(data)) return;
  const seen = new Set();
  for (const e of validate.errors ?? []) {
    // oneOf failures repeat the same problem once per branch; keep the most useful ones.
    if (e.keyword === 'oneOf' || e.keyword === 'const' && /\/(driver|transform)/.test(e.instancePath)) continue;
    const where = e.instancePath || '(top level)';
    let msg = `${where}: ${e.message}`;
    if (e.keyword === 'additionalProperties') msg = `${where}: unknown field "${e.params.additionalProperty}" (typo? see the schema for allowed fields)`;
    else if (e.keyword === 'required') msg = `${where}: missing required field "${e.params.missingProperty}"`;
    else if (e.keyword === 'enum') msg = `${where}: must be one of ${e.params.allowedValues.map((v) => JSON.stringify(v)).join(', ')}`;
    else if (e.keyword === 'pattern') msg = `${where}: "${e.data ?? ''}" has the wrong format (expected pattern ${e.params.pattern})`;
    if (seen.has(msg)) continue;
    seen.add(msg);
    err(file, msg, `Field descriptions are in schemas/${validate === checkDevice ? 'device' : 'protocol'}.schema.json.`);
  }
}

/* ---------- feature templates (single source of truth: src/shared/features, bundled on the fly) ---------- */
const featureLib = await (async () => {
  const entry = join(repo, 'src', 'main', 'devices', 'features', 'index.ts').replaceAll('\\', '/');
  const out = buildSync({ stdin: { contents: `export * from ${JSON.stringify(entry)};`, resolveDir: repo, loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent' });
  return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
})();

/* ---------- driver.js plugins (same checks as the app: src/main/devices/plugins/sandbox.ts, bundled on the fly) ---------- */
const pluginLib = await (async () => {
  const entry = join(repo, 'src', 'main', 'devices', 'plugins', 'sandbox.ts').replaceAll('\\', '/');
  const out = buildSync({ stdin: { contents: `export * from ${JSON.stringify(entry)};`, resolveDir: repo, loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent' });
  return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
})();

/* ---------- helpers ---------- */
const hex = (s) => parseInt(s, 16);
const h4 = (n) => '0x' + n.toString(16).padStart(4, '0');
const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const FORBIDDEN_PAGES = [0x01, 0x0c];
const DANGEROUS = /firmware|bootloader|dfu|flash/i;
const WIDTH = { u8: 1, s8: 1, u16le: 2, u16be: 2 };

function checkByteToken(tok, where, file, write, setting) {
  if (typeof tok === 'number') {
    if (!Number.isInteger(tok) || tok < 0 || tok > 255) err(file, `${where}: byte ${tok} is out of range 0..255`, 'Use a whole number from 0 to 255 or a hex string like "0x1f".');
    return;
  }
  if (typeof tok !== 'string') return; // reported by the schema
  const t = tok.trim();
  if (/^0[xX][0-9a-fA-F]+$/.test(t)) {
    if (parseInt(t, 16) > 255) err(file, `${where}: byte "${tok}" is out of range (max 0xff)`, 'A byte is two hex digits, at most "0xff".');
  } else if (/^[0-9]+$/.test(t)) {
    if (Number(t) > 255) err(file, `${where}: byte "${tok}" is out of range (max 255)`, 'A byte is 0..255.');
  } else {
    const m = /^\{param:([A-Za-z0-9_]+)\}$/.exec(t);
    if (m && !(write?.params && m[1] in write.params)) err(file, `${where}: token "${tok}" needs "params": { "${m[1]}": <number> } on the same write`);
    if (t === '{eq}' && !setting?.eqEncoding) err(file, `${where}: token "{eq}" needs "eqEncoding" on the setting`, 'Add eqEncoding (band layout) or remove {eq}.');
  }
}

/** Number of bytes a template adds (null when it contains {eq}, whose size depends on the encoding). */
function templateLength(tokens) {
  let n = 0;
  for (const t of tokens) {
    if (typeof t === 'string' && t.trim() === '{eq}') return null;
    if (typeof t === 'string' && t.trim() === '{rgb}') { n += 3; continue; }
    const m = typeof t === 'string' ? /^\{value:(\w+)\}$/.exec(t.trim()) : null;
    n += m ? ({ u16le: 2, u16be: 2, s16le: 2, s16be: 2 }[m[1]] ?? 1) : 1;
  }
  return n;
}

function lintProtocol(file, p, manifest) {
  const t = p.transport ?? {};
  const len = t.reportLength;
  const writes = [];
  const addWrites = (list, where, setting) => (list ?? []).forEach((w, i) => writes.push({ w, where: `${where}.write[${i}]`, setting }));

  // unique keys / ids
  const dupe = (items, what, get) => {
    const seen = new Set();
    for (const it of items ?? []) { const k = get(it); if (seen.has(k)) err(file, `duplicate ${what} "${k}"`, `Every ${what} must be unique inside protocol.json.`); seen.add(k); }
  };
  dupe(p.settings, 'setting key', (s) => s.key);
  dupe(p.queries, 'query id', (q) => q.id);
  dupe(p.parsers, 'parser id', (q) => q.id);
  dupe(p.actions, 'action id', (q) => q.id);

  (p.settings ?? []).forEach((s, i) => {
    const where = `settings[${i}] (${s.key})`;
    addWrites(s.write, where, s);
    if (s.kind === 'slider' && (s.min === undefined || s.max === undefined)) err(file, `${where}: sliders need "min" and "max"`);
    if (s.kind === 'select' && !s.options?.length) err(file, `${where}: selects need a non-empty "options" list`);
    if (s.kind === 'eq' && (!s.eq || (s.write?.length && !s.eqEncoding))) err(file, `${where}: an EQ setting needs "eq" (capabilities) and, when it writes, "eqEncoding"`);
    if (s.write?.length && DANGEROUS.test(`${s.key} ${s.label}`)) err(file, `${where}: writing settings whose key/label mention firmware, bootloader, dfu or flash is not allowed`, 'Periphy never flashes or updates firmware. Remove this setting.');
    if (s.write?.length && s.kind === 'slider' && !s.write.some((w) => w.transform?.clamp)) warn(file, `${where}: slider writes have no "clamp" transform`, 'Add "transform": {"type":"identity","clamp":[min,max]} so out-of-range values never reach the device.');
  });
  (p.actions ?? []).forEach((a, i) => {
    addWrites(a.write, `actions[${i}] (${a.id})`);
    if (DANGEROUS.test(`${a.id} ${a.label}`)) err(file, `actions[${i}] (${a.id}): firmware, bootloader, DFU and flash actions are forbidden`, 'Periphy never flashes or updates firmware. Remove this action.');
  });
  addWrites(p.commit, 'commit');
  (p.queries ?? []).forEach((q, i) => (q.request ?? []).forEach((tok, j) => checkByteToken(tok, `queries[${i}] (${q.id}).request[${j}]`, file, null, null)));

  for (const { w, where, setting } of writes) {
    (w.bytes ?? []).forEach((tok, j) => checkByteToken(tok, `${where}.bytes[${j}]`, file, w, setting));
    const n = templateLength(w.bytes ?? []);
    if (n !== null && len && n > len) err(file, `${where}: ${n} bytes do not fit transport.reportLength ${len}`, 'Shorten the template or raise reportLength (payload length without the report ID).');
  }
  for (const q of p.queries ?? []) {
    const n = templateLength(q.request ?? []);
    if (n !== null && len && n > len) err(file, `query ${q.id}: request has ${n} bytes, more than reportLength ${len}`);
  }

  // parsers
  const parserIds = new Set((p.parsers ?? []).map((x) => x.id));
  for (const q of p.queries ?? []) for (const e of q.expect ?? []) if (!parserIds.has(e)) err(file, `query "${q.id}" expects parser "${e}", which does not exist`, `Add a parser with "id": "${e}" or fix the name. Existing parsers: ${[...parserIds].join(', ') || '(none)'}.`);
  if (len) {
    (p.parsers ?? []).forEach((pr, i) => {
      (pr.match ?? []).forEach((m, j) => { if (m.offset >= len) err(file, `parsers[${i}] (${pr.id}).match[${j}]: offset ${m.offset} is outside reportLength ${len}`, 'Offsets index the payload without the report ID, so the last valid offset is reportLength-1.'); });
      (pr.fields ?? []).forEach((f, j) => { const w = WIDTH[f.format ?? 'u8'] ?? 1; if (f.offset + w > len) err(file, `parsers[${i}] (${pr.id}).fields[${j}]: offset ${f.offset} (+${w - 1}) is outside reportLength ${len}`, 'Offsets index the payload without the report ID.'); });
    });
    if (t.checksum) for (const k of ['from', 'to', 'at']) if (t.checksum[k] >= len) err(file, `transport.checksum.${k} (${t.checksum[k]}) is outside reportLength ${len}`);
  }

  // safety
  if (FORBIDDEN_PAGES.includes(t.usagePage)) err(file, `transport.usagePage 0x${t.usagePage.toString(16)} is forbidden: writes to usage page 0x01 (generic desktop) or 0x0C (consumer control) could break the keyboard or mouse`, 'Use the vendor-defined page (0xFF00-0xFFFF) of the control interface.');
  else if (t.usagePage === undefined || t.usagePage < 0xff00) err(file, `transport.usagePage ${t.usagePage === undefined ? 'is missing' : `0x${t.usagePage.toString(16)} is not a vendor-defined page`}: the driver could open a keyboard/mouse/media collection`, 'Set usagePage (and usage) to the vendor-defined page (0xFF00-0xFFFF) of the control interface.');
  if (t.usagePage !== undefined && t.denyUsagePages?.includes(t.usagePage)) err(file, 'transport.denyUsagePages must not contain the usagePage the driver opens');
  const vendorPages = new Set();
  for (const u of manifest?.usb ?? []) if (u.usagePage && hex(u.usagePage) >= 0xff00) vendorPages.add(hex(u.usagePage));
  if (t.usagePage >= 0xff00) vendorPages.add(t.usagePage);
  if (vendorPages.size > 1 && !t.denyUsagePages?.length) err(file, `the device exposes several vendor usage pages (${[...vendorPages].map((x) => '0x' + x.toString(16)).join(', ')}) but transport.denyUsagePages is missing`, 'List the pages that must never be opened (for example a firmware-update channel) in transport.denyUsagePages.');

  // consistency with device.json
  if (manifest?.usb) {
    const known = new Set(manifest.usb.filter((u) => u.role !== 'bootloader').map((u) => `${hex(u.vendorId)}:${hex(u.productId)}`));
    for (const pid of p.productIds ?? []) if (!known.has(`${p.vendorId}:${pid}`)) err(file, `protocol device ${h4(p.vendorId)}:${h4(pid)} is not listed in device.json "usb" (non-bootloader)`, 'Keep the USB ids of device.json and protocol.json (decimal numbers there) in sync.');
  }
}

/* ---------- collect packs ---------- */
const dirs = (d) => (existsSync(d) ? readdirSync(d).filter((n) => { try { return statSync(join(d, n)).isDirectory(); } catch { return false; } }).sort() : []);
const packs = [];
if (!existsSync(root)) { console.error(`Device folder not found: ${root}`); process.exit(1); }
for (const vendor of dirs(root)) {
  for (const model of dirs(join(root, vendor))) {
    const dir = join(root, vendor, model);
    const dj = join(dir, 'device.json');
    if (!existsSync(dj)) { err(dir, 'folder has no device.json', 'Every devices/<vendor>/<model>/ folder needs a device.json. Run: npm run new-device'); continue; }
    packs.push({ vendor, model, dir, dj, device: readJson(dj) });
  }
}

const idOwner = new Map();
const usbOwner = new Map();
const protoOwner = new Map();

for (const pk of packs) {
  const { dir, dj, device: d } = pk;
  if (!d) continue;
  schemaErrors(dj, checkDevice, d);
  if (typeof d !== 'object') continue;
  if (!d.$schema) warn(dj, 'no "$schema" line', 'Add  "$schema": "../../../schemas/device.schema.json"  as the first field so editors validate the file.');

  if (d.id !== pk.model) err(dj, `"id" is "${d.id}" but the folder is "${pk.model}"`, 'The id must equal the model folder name.');
  if (typeof d.vendor === 'string' && slug(d.vendor) !== pk.vendor) err(dj, `vendor "${d.vendor}" does not match the vendor folder "${pk.vendor}" (expected "${slug(d.vendor)}")`, 'Folder = lower-case kebab-case of the vendor name.');
  if (typeof d.id === 'string') {
    if (idOwner.has(d.id)) err(dj, `duplicate pack id "${d.id}" (also used by ${shown(idOwner.get(d.id))})`, 'Pack ids must be unique across all vendors.');
    else idOwner.set(d.id, dj);
  }

  // USB ids
  const local = new Set();
  for (const u of Array.isArray(d.usb) ? d.usb : []) {
    if (!u || !/^0x[0-9a-fA-F]{1,4}$/.test(u.vendorId ?? '') || !/^0x[0-9a-fA-F]{1,4}$/.test(u.productId ?? '')) continue;
    const key = `${h4(hex(u.vendorId))}:${h4(hex(u.productId))}`;
    if (local.has(key)) err(dj, `USB id ${key} is listed twice in this pack`);
    local.add(key);
    if (usbOwner.has(key) && usbOwner.get(key) !== dj) err(dj, `USB id ${key} is already claimed by ${shown(usbOwner.get(key))}`, 'One VID:PID may belong to only one pack. If it is the same product, extend the existing pack instead.');
    else usbOwner.set(key, dj);
  }

  // evidence
  if (d.support !== 'basic' && Array.isArray(d.sources) && d.sources.length === 0) err(dj, `"sources" is empty but support is "${d.support}"`, 'Cite where the ids/opcodes come from (HeadsetControl, OpenRGB, a capture, your own tests), or set support to "basic".');
  for (const s of Array.isArray(d.sources) ? d.sources : []) {
    if (/signalrgb/i.test(`${s?.title ?? ''} ${s?.url ?? ''}`)) {
      err(dj, 'SignalRGB is a prohibited source', 'Its terms forbid reverse engineering and its plugins carry no license. Use OpenRGB/libratbag/Solaar/rivalcfg/HeadsetControl facts or a user capture (docs/SOURCES.md).');
    }
  }
  if (d.support === 'verified' && !(Array.isArray(d.tested) && d.tested.length)) err(dj, 'support "verified" needs at least one "tested" entry', 'Add {"os","by","date"} for a real-hardware test, or use "experimental".');

  // README
  const readme = join(dir, 'README.md');
  if (!existsSync(readme)) err(readme, 'README.md is missing', 'Describe the device, an evidence table and what is unverified (npm run new-device creates a template).');
  else {
    const text = readFileSync(readme, 'utf8');
    if (text.trim().length < 40) err(readme, 'README.md is empty');
    else if (!/evidence/i.test(text) || !/(unverified|not verified)/i.test(text)) warn(readme, 'README should contain an "Evidence" table and a "Not verified" section');
    if (/\bTODO\b/.test(text)) warn(readme, 'README still contains TODO markers');
  }

  // eq presets
  const eqf = join(dir, 'eq-presets.json');
  if (existsSync(eqf)) {
    const eq = readJson(eqf);
    if (eq && !Array.isArray(eq.builtIn)) err(eqf, 'eq-presets.json needs a "builtIn" array of presets', 'See devices/steelseries/arctis-nova-3x-wireless/eq-presets.json for the shape.');
  }

  // feature templates
  let features = [];
  if (d.features !== undefined && Array.isArray(d.features)) {
    const ids = new Set();
    const keys = new Map();
    d.features.forEach((f, i) => {
      for (const m of featureLib.validateFeatureRef(f, d.category)) err(dj, `features[${i}]: ${m}`, 'See docs/FEATURES.md for the template ids and their params.');
      if (f && typeof f.id === 'string') {
        if (ids.has(f.id)) err(dj, `features[${i}]: ${f.id} is declared twice`);
        ids.add(f.id);
        if (featureLib.isFeatureId(f.id) && !featureLib.validateFeatureRef(f, d.category).length) {
          for (const x of featureLib.expandFeature(f, { category: d.category }).descriptors) {
            if (keys.has(x.key)) err(dj, `features[${i}]: setting key "${x.key}" is also produced by ${keys.get(x.key)}`, 'Rename one of them with params.overrides.');
            keys.set(x.key, f.id);
          }
          features.push(f);
        }
      }
    });
  }

  // driver
  if (d.driver?.type === 'protocol' && typeof d.driver.file === 'string') {
    const pf = join(dir, d.driver.file);
    if (!existsSync(pf)) err(dj, `driver.file "${d.driver.file}" does not exist in the pack folder`, 'Create it or fix the file name.');
    else {
      const p = readJson(pf);
      if (p) {
        if (!p.$schema) warn(pf, 'no "$schema" line', 'Add  "$schema": "../../../schemas/protocol.schema.json"  as the first field.');
        schemaErrors(pf, checkProtocol, p);
        if (typeof p === 'object') {
          if (typeof p.id === 'string') {
            if (protoOwner.has(p.id)) err(pf, `protocol id "${p.id}" is already used by ${shown(protoOwner.get(p.id))}`, 'Protocol ids must be unique across packs.');
            else protoOwner.set(p.id, pf);
          }
          let lintable = p;
          if (features.length && Array.isArray(p.settings) && d.category) {
            try {
              const merged = featureLib.applyFeaturesToProtocol(p, features, d.category);
              lintable = merged.def;
              for (const m of merged.unmapped) warn(pf, m, 'Map this standard key in protocol.json (settings[] with the same "key" and a "write"), or leave it: it is shown as stored only.');
              for (const m of merged.problems) if (!/is mapped by the protocol/.test(m)) err(dj, m);
            } catch (e) { err(pf, e.message, 'A template key and a protocol setting with the same key must have the same "kind". Fix the protocol entry or the feature params.'); lintable = null; }
          } else if (Array.isArray(p.settings)) {
            for (const s of p.settings) for (const f of ['label', 'group', 'kind', 'default']) if (s[f] === undefined) err(pf, `setting "${s.key}": missing "${f}"`, 'Set it, or declare a feature template for this key in device.json "features".');
          }
          try { if (lintable) lintProtocol(pf, lintable, d); } catch (e) { err(pf, `could not lint protocol (${e.message}); fix the schema errors first`); }
          if (d.category && p.category && d.category !== p.category) warn(pf, `category "${p.category}" differs from device.json "${d.category}"`);
        }
      }
    }
  } else if (d.driver?.type === 'script' && typeof d.driver.file === 'string') {
    const sf = join(dir, d.driver.file);
    if (!existsSync(sf)) err(dj, `driver.file "${d.driver.file}" does not exist in the pack folder`, 'Create it (npm run new-device -- ... --driver script writes a full template) or fix the file name.');
    else {
      try {
        const { shape } = pluginLib.instantiate(readFileSync(sf, 'utf8'), relative(root, sf));
        const pages = (d.usb ?? []).map((u) => (u.usagePage ? hex(u.usagePage) : null)).filter((x) => x !== null && x >= 0xff00);
        if (pages.length && !pages.includes(shape.transport.usagePage)) warn(sf, `transport.usagePage 0x${shape.transport.usagePage.toString(16)} is not one of the vendor pages listed in device.json "usb"`);
        if (!shape.hooks.includes('read') && !(d.features ?? []).length && !shape.settings.length) warn(sf, 'the script has no read() hook, no settings and no features: it only detects the device');
        if (/\b(bootloader|dfu|flash(?:Erase|Write|Firmware)?|(?:update|upgrade|write|erase)Firmware|firmware(?:Update|Upgrade|Write|Erase))\b/i.test(readFileSync(sf, 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, ''))) err(sf, 'has firmware-update, bootloader, DFU or flash code outside comments: such commands are forbidden', 'Remove them; Periphy never sends firmware or bootloader commands.');
      } catch (e) {
        err(sf, e.message, 'See docs/PLUGINS.md for the driver.js contract.');
      }
    }
    if (existsSync(join(dir, 'protocol.json'))) warn(dir, 'protocol.json exists but driver.type is "script", so it is ignored');
  } else if (d.driver?.type === 'builtin') {
    if (d.driver.id === 'builtin:razer-kraken-v3-pro' && !(d.usb ?? []).some((u) => /^0x1532$/i.test(u.vendorId))) err(dj, 'builtin:razer-kraken-v3-pro only works for Razer (0x1532) devices');
    if (d.driver.id === 'builtin:razer-hid') {
      if ((d.usb ?? []).some((u) => !/^0x1532$/i.test(u.vendorId))) err(dj, 'builtin:razer-hid only works for Razer (0x1532) devices');
      if (!['mouse', 'keyboard'].includes(d.category)) err(dj, 'builtin:razer-hid supports mice and keyboards only');
      if (!/^0x[0-9a-f]{1,2}$/i.test(d.driver.options?.transactionId ?? '')) err(dj, 'builtin:razer-hid needs driver.options.transactionId (hex byte, e.g. "0x1f")');
      const known = ['all', 'scrollWheel', 'dpi', 'battery', 'logo', 'backlight', 'underglow', 'sideStripe', 'rightSide', 'leftSide', 'alternateLogo', 'power', 'mouseMat', 'mouse', 'knob'];
      for (const r of d.driver.options?.regions ?? []) if (!known.includes(r)) err(dj, `builtin:razer-hid: unknown region "${r}"`);
      const fx = (d.features ?? []).find((f) => f.id === 'lighting.rgb')?.params?.effects ?? [];
      for (const e of fx) { const v = typeof e === 'object' ? e.value : e; if (!['off', 'static', 'breathing', 'spectrum', 'wave', 'reactive', 'perKey'].includes(v)) err(dj, `builtin:razer-hid cannot send lighting effect "${v}"`); }
      const mx = d.driver.options?.matrix;
      if (mx !== undefined && !(Array.isArray(mx) && mx.length === 2 && mx[0] >= 1 && mx[0] <= 9 && mx[1] >= 1 && mx[1] <= 25)) err(dj, 'builtin:razer-hid: driver.options.matrix must be [rows 1-9, columns 1-25]');
      const perKey = fx.some((e) => (typeof e === 'object' ? e.value : e) === 'perKey') || (d.features ?? []).some((f) => f.id === 'lighting.perKey');
      if (perKey && mx === undefined) err(dj, 'builtin:razer-hid: per-key lighting needs driver.options.matrix');
    }
    if (d.driver.id === 'builtin:logitech-hidpp') {
      if ((d.usb ?? []).some((u) => !/^0x046d$/i.test(u.vendorId))) err(dj, 'builtin:logitech-hidpp only works for Logitech (0x046d) devices');
      if (!['mouse', 'keyboard'].includes(d.category)) err(dj, 'builtin:logitech-hidpp supports mice and keyboards only');
      const di = d.driver.options?.deviceIndex;
      if (di !== undefined && !(Number.isInteger(di) && di >= 1 && di <= 6)) err(dj, 'builtin:logitech-hidpp: driver.options.deviceIndex must be 1-6');
    }
    if (d.driver.id === 'builtin:logitech-hidpp10') {
      if ((d.usb ?? []).some((u) => !/^0x046d$/i.test(u.vendorId))) err(dj, 'builtin:logitech-hidpp10 only works for Logitech (0x046d) devices');
      if (!['mouse', 'keyboard'].includes(d.category)) err(dj, 'builtin:logitech-hidpp10 supports mice and keyboards only');
      const di = d.driver.options?.deviceIndex;
      if (di !== undefined && !(Number.isInteger(di) && di >= 0 && di <= 6)) err(dj, 'builtin:logitech-hidpp10: driver.options.deviceIndex must be 0-6 (0 = wired)');
      if (d.driver.options?.wireless !== undefined && typeof d.driver.options.wireless !== 'boolean') err(dj, 'builtin:logitech-hidpp10: driver.options.wireless must be true or false');
    }
    if (d.driver.id === 'builtin:sinowealth-mouse' && !(d.usb ?? []).some((u) => /^0x258a$/i.test(u.vendorId))) err(dj, 'builtin:sinowealth-mouse only works for SinoWealth (0x258a) devices');
    if (d.driver.id === 'builtin:sinowealth-mouse' && d.category !== 'mouse') err(dj, 'builtin:sinowealth-mouse is a mouse driver: set "category": "mouse"');
    if (d.driver.id === 'builtin:wooting-rgb') {
      if ((d.usb ?? []).some((u) => !/^0x31e3$/i.test(u.vendorId))) err(dj, 'builtin:wooting-rgb only works for Wooting (0x31e3) devices');
      if (d.category !== 'keyboard') err(dj, 'builtin:wooting-rgb is a keyboard driver: set "category": "keyboard"');
      const pages = (d.usb ?? []).map((u) => (u.usagePage ? hex(u.usagePage) : null)).filter((x) => x !== null);
      if (!pages.includes(0xff55)) err(dj, 'builtin:wooting-rgb needs the ARM command collection: set "usagePage": "0xff55" (interface 2 when known) on the usb entry');
      const fx = (d.features ?? []).find((f) => f.id === 'lighting.rgb')?.params?.effects ?? [];
      for (const e of fx) { const v = typeof e === 'object' ? e.value : e; if (v !== 'off' && v !== 'static') err(dj, `builtin:wooting-rgb cannot send lighting effect "${v}" (only off and static have a confirmed command)`); }
    }
    if (existsSync(join(dir, 'protocol.json'))) warn(dir, 'protocol.json exists but driver.type is "builtin", so it is ignored');
  }
}

/* ---------- index ---------- */
if (flag('--index')) {
  const rows = packs.filter((p) => p.device && typeof p.device === 'object').sort((a, b) => (a.device.vendor + a.device.name).localeCompare(b.device.vendor + b.device.name));
  const ids = (d) => (d.usb ?? []).filter((u) => u.role !== 'bootloader').map((u) => `${String(u.vendorId).replace(/^0x/, '')}:${String(u.productId).replace(/^0x/, '')}`).join(', ');
  const lines = [
    '# Supported devices',
    '',
    '<!-- Generated by `npm run validate:devices -- --index`. Do not edit by hand. -->',
    '',
    'Each device is one folder of data files (`device.json`, `protocol.json`, `README.md`). See `schemas/` for the formats and run `npm run new-device` to add one.',
    '',
    '| Device | Category | Support | USB IDs | Driver |',
    '|--------|----------|---------|---------|--------|',
    ...rows.map((p) => `| [${p.device.vendor} ${p.device.name}](${p.vendor}/${p.model}/README.md) | ${p.device.category} | ${p.device.support} | ${ids(p.device)} | ${p.device.driver?.type === 'builtin' ? p.device.driver.id : 'protocol (data only)'} |`),
    ''
  ];
  writeFileSync(join(root, 'README.md'), lines.join('\n'));
  console.log(`Wrote ${shown(join(root, 'README.md'))} (${rows.length} devices)`);
}

/* ---------- report ---------- */
const fmt = (kind, x) => `${kind} ${x.file}\n  ${x.msg}${x.fix ? `\n  How to fix: ${x.fix}` : ''}`;
for (const w of warnings) console.log(fmt('warning', w) + '\n');
for (const e of errors) console.log(fmt('ERROR', e) + '\n');
console.log(`Checked ${packs.length} device pack(s): ${errors.length} error(s), ${warnings.length} warning(s).`);
if (errors.length) {
  console.log(`Fix the errors above and run  npm run validate:devices  again. Each message names the file and the field.`);
  process.exit(1);
}
if (flag('--strict') && warnings.length) {
  console.log(`${warnings.length} warning(s): --strict treats warnings as errors. Fix them or run without --strict.`);
  process.exit(1);
}
console.log('All device packs are valid.');
