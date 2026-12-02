// Talk to one HID collection of a device, one report at a time, to confirm a protocol on real hardware.
//
//   npm run probe -- --vid 0x046d --pid 0xc33f                         list collections and their report lengths
//   npm run probe -- --vid 0x046d --pid 0xc33f --page 0xff43 --usage 0x602 --send "11 ff 00 0a 00 03"
//   npm run probe -- ... --feature --send "06 01 02"                    send as a feature report (SET_FEATURE)
//   npm run probe -- ... --get-feature 0x04 --length 64                 read a feature report (GET_FEATURE)
//   options: --wait 500 (ms to collect input reports after sending), --pad (pad the report to the collection length)
//
// Safety: only vendor-defined collections (usage page 0xFF00-0xFFFF) can be written; 0x01/0x0C are refused. You decide what
// you send: start with read-only requests (version, battery, feature lookup) from documented sources, and never send
// firmware, bootloader, DFU or flash commands. If a command switches the device into a "software mode", send the command
// that switches it back too.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const has = (n) => args.includes(n);
const num = (s) => (s === undefined ? undefined : Number.parseInt(String(s), String(s).startsWith('0x') ? 16 : 10));
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' ');
const fail = (m) => { console.error(m); process.exit(1); };

let HID;
try { HID = require('node-hid'); } catch (e) { fail(`node-hid is not available: ${e.message}`); }
const vid = num(opt('--vid')), pid = num(opt('--pid'));
if (!vid || pid === undefined) fail('Usage: npm run probe -- --vid 0x1234 --pid 0x5678 [--page 0xff00 --usage 0x01 --send "00 01 02"]');

const all = HID.devices().filter((d) => d.vendorId === vid && d.productId === pid);
if (!all.length) fail(`No HID collection for ${hex([vid >> 8, vid & 0xff]).replace(' ', '')}:${hex([pid >> 8, pid & 0xff]).replace(' ', '')}. Is it plugged in?`);

// Report lengths (Windows HidP_GetCaps) through the app's own diagnostics, when koffi is available.
let lengths = new Map();
try {
  const { buildSync } = require('esbuild');
  const { join, dirname } = require('node:path');
  const repo = join(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const out = buildSync({ entryPoints: [join(repo, 'src', 'main', 'system', 'hid-diagnostics.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['node-hid', 'koffi', 'electron'], logLevel: 'silent' });
  const m = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(m, m.exports, require);
  const diag = await m.exports.hidDiagnostics(vid, pid);
  for (const i of diag.interfaces) lengths.set(`${i.interface}|${i.usagePage}|${i.usage}`, { rl: i.reportLengths, ids: i.reportIds });
} catch { /* lengths are optional */ }

const h4 = (n) => `0x${(n ?? 0).toString(16).padStart(4, '0')}`;
console.log('Collections:');
for (const d of all) {
  const l = lengths.get(`${d.interface}|${h4(d.usagePage)}|${h4(d.usage)}`);
  const page = d.usagePage ?? 0;
  const kind = page >= 0xff00 ? 'vendor' : page === 0x01 || page === 0x0c ? 'input (never written)' : 'other';
  const rl = l?.rl ? `in/out/feature ${l.rl.input}/${l.rl.output}/${l.rl.feature} bytes` : 'lengths unknown';
  console.log(`  interface ${d.interface}  page ${h4(d.usagePage)}  usage ${h4(d.usage)}  ${kind}  ${rl}${l?.ids?.length ? `  report ids ${l.ids.map((x) => '0x' + x.toString(16)).join(',')}` : ''}`);
}

const page = num(opt('--page')), usage = num(opt('--usage'));
if (page === undefined) { console.log('\nAdd --page/--usage and --send or --get-feature to talk to one collection.'); process.exit(0); }
if (page < 0xff00 || page > 0xffff) fail('Refused: only vendor-defined collections (usage page 0xFF00-0xFFFF) can be probed.');
const target = all.find((d) => d.usagePage === page && (usage === undefined || d.usage === usage) && (opt('--interface') === undefined || d.interface === num(opt('--interface'))));
if (!target) fail('No collection matches --page/--usage/--interface.');
const tl = lengths.get(`${target.interface}|${h4(target.usagePage)}|${h4(target.usage)}`)?.rl;

const dev = await HID.HIDAsync.open(target.path);
const replies = [];
dev.on('data', (b) => replies.push(Buffer.from(b)));
dev.on('error', (e) => console.log(`error: ${e.message}`));
const wait = num(opt('--wait')) ?? 500;
try {
  const gf = opt('--get-feature');
  if (gf !== undefined) {
    const len = num(opt('--length')) ?? tl?.feature ?? 64;
    const r = await dev.getFeatureReport(num(gf), len);
    console.log(`\nGET_FEATURE ${gf} (${len} bytes):\n  ${hex(r)}`);
  }
  const send = opt('--send');
  if (send !== undefined) {
    let bytes = send.trim().split(/[\s,]+/).map((x) => Number.parseInt(x, 16));
    if (!bytes.length || bytes.some((b) => !Number.isInteger(b) || b < 0 || b > 255)) fail('--send takes hex bytes, e.g. "11 ff 00 0a 00 03"');
    const feature = has('--feature');
    const want = feature ? tl?.feature : tl?.output;
    if (has('--pad') && want && bytes.length < want) bytes = [...bytes, ...new Array(want - bytes.length).fill(0)];
    if (want && bytes.length !== want) console.log(`note: this collection takes ${want}-byte ${feature ? 'feature' : 'output'} reports (report id included); you send ${bytes.length}. Add --pad or use the collection whose length matches.`);
    if (want === 0) console.log(`note: this collection does not accept ${feature ? 'feature' : 'output'} reports on this OS.`);
    try {
      if (feature) await dev.sendFeatureReport(bytes); else await dev.write(bytes);
      console.log(`\nsent (${feature ? 'feature' : 'output'}, ${bytes.length} bytes): ${hex(bytes)}`);
    } catch (e) {
      console.log(`\nsend failed: ${e.message}${want ? '' : ' (this collection may not accept this report type or length; try another collection of the same page)'}`);
    }
    await new Promise((r) => setTimeout(r, wait));
    console.log(replies.length ? `replies (${replies.length}):\n${replies.map((r) => '  ' + hex(r)).join('\n')}` : `no input report within ${wait} ms`);
  }
} finally {
  await dev.close();
}
