// Creates a new device pack skeleton.
//
//   npm run new-device
//   npm run new-device -- --vendor SteelSeries --model "Arctis Nova 5" --category headset --vid 0x1038 --pid 0x2232
//   npm run new-device -- --from-report <folder or device-report.json>   (prefill identity and transport from Add a device -> Export for AI)
//   npm run new-device -- ... --driver script   (driver.js plugin: full template with every hook, see docs/PLUGINS.md)
//
// Missing values are asked interactively. Writes devices/<vendor-slug>/<model-slug>/{device.json,protocol.json,README.md}
// and then validates the pack. Pass --root <dir> to create it somewhere else (used by the tests).
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { spawnSync } from 'node:child_process';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const root = resolve(opt('--root') ?? join(repo, 'devices'));
const CATEGORIES = ['headset', 'mouse', 'keyboard', 'microphone', 'controller', 'lighting'];
const IMAGE = { headset: 'headset-over-ear', mouse: 'mouse', keyboard: 'keyboard-full', microphone: 'mic-usb', controller: 'gamepad', lighting: 'generic' };
const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const hexOk = (s) => /^0x[0-9a-fA-F]{1,4}$/.test(s ?? '');
const fail = (m) => { console.error(`\n${m}`); process.exit(1); };

const fromReport = opt('--from-report');
const reportPath = fromReport ? resolve(fromReport) : null;
const reportFile = reportPath ? (reportPath.toLowerCase().endsWith('.json') ? reportPath : join(reportPath, 'device-report.json')) : null;
let deviceReport = null;
if (reportFile) {
  if (!existsSync(reportFile)) fail(`No device-report.json at ${reportFile}. Pass the folder produced by "Add a device -> Export for AI".`);
  try { deviceReport = JSON.parse(readFileSync(reportFile, 'utf8')); } catch (e) { fail(`Cannot read ${reportFile}: ${(e && e.message) || e}`); }
  if (!deviceReport || deviceReport.schema !== 'tonedeck.device-report/1') fail(`${reportFile} is not a Periphy device report.`);
  if (deviceReport.alreadySupported && !args.includes('--force')) {
    console.log(`\nThis USB id already has a pack: ${deviceReport.alreadySupported.driver} (${deviceReport.alreadySupported.name}).`);
    console.log('Improve that pack instead; pass --force only if you need a separate skeleton.');
    process.exit(1);
  }
}
const repDevice = deviceReport?.device ?? {};
const repAdvice = deviceReport?.advice ?? {};
const repTransport = repAdvice.transport ?? null;
if (deviceReport && !repTransport) {
  const vendor = (repAdvice.candidates ?? []).filter((c) => c.kind === 'vendor');
  fail([
    `${repDevice.product ?? model}: no writable vendor-defined HID collection was found in the report.`,
    vendor.length ? `Vendor candidates: ${vendor.map((c) => `${c.usagePage}/${c.usage} iface ${c.interface}`).join(', ')}. Check the report's collection table.` : 'Only standard input pages (0x01/0x0C) or audio interfaces are present.',
    'A data-only pack cannot control this device. It needs a builtin driver (audio endpoints, serial) or a reviewed exception; run without --from-report to start a script pack if you have a vendor collection.'
  ].join('\n'));
}
const pre = {
  vendor: opt('--vendor') ?? repDevice.manufacturer,
  model: opt('--model') ?? repDevice.product,
  category: opt('--category') ?? repDevice.suggestedCategory,
  vid: opt('--vid') ?? repDevice.vendorId,
  pid: opt('--pid') ?? repDevice.productId
};
const needsInput = ['vendor', 'model', 'category', 'vid', 'pid'].some((k) => pre[k] === undefined || pre[k] === '');
const rl = needsInput && process.stdin.isTTY ? createInterface({ input: process.stdin, output: process.stdout }) : null;
async function ask(flagName, question, valid, hint, fallback) {
  let v = opt(`--${flagName}`) ?? fallback;
  while (!valid(v)) {
    if (v !== undefined) console.log(`  ${hint}`);
    if (!rl) fail(`Missing or invalid --${flagName}. ${hint}`);
    v = (await rl.question(`${question}: `)).trim();
  }
  return v;
}

console.log('Periphy: new device pack\n');
const vendor = await ask('vendor', 'Vendor name (e.g. SteelSeries)', (v) => !!v && !!slug(v), 'Enter the brand name.', pre.vendor);
const model = await ask('model', 'Model name (e.g. Arctis Nova 5)', (v) => !!v && !!slug(v), 'Enter the product name.', pre.model);
const category = await ask('category', `Category (${CATEGORIES.join('/')})`, (v) => CATEGORIES.includes(v), `Must be one of: ${CATEGORIES.join(', ')}.`, pre.category);
const vid = await ask('vid', 'USB vendor id, hex (e.g. 0x1038)', hexOk, 'Use hex like 0x1038 (Device Manager > Details > Hardware Ids shows VID_xxxx&PID_xxxx).', pre.vid);
const pid = await ask('pid', 'USB product id, hex (e.g. 0x2232)', hexOk, 'Use hex like 0x2232.', pre.pid);
rl?.close();

const driverKind = opt('--driver') ?? 'protocol';
if (!['protocol', 'script'].includes(driverKind)) fail('--driver must be "protocol" (data only) or "script" (driver.js plugin).');
// Script packs start with the standard controls of their category; delete the ones the device does not have.
const STARTER_FEATURES = {
  mouse: [{ id: 'mouse.dpi', params: { max: 26000 } }, { id: 'mouse.pollingRate', params: { rates: [125, 250, 500, 1000] } }, { id: 'lighting.rgb', params: {} }],
  keyboard: [{ id: 'lighting.rgb', params: {} }, { id: 'lighting.perKey', params: { board: 'full' } }],
  headset: [{ id: 'headset.sidetone', params: { max: 10 } }, { id: 'power.autoOff', params: {} }],
  microphone: [{ id: 'mic.gain', params: {} }, { id: 'mic.mute', params: {} }],
  controller: [{ id: 'status.battery', params: {} }],
  lighting: [{ id: 'lighting.rgb', params: {} }]
};
const vslug = slug(vendor), mslug = slug(model);
const dir = join(root, vslug, mslug);
if (existsSync(dir)) fail(`${dir} already exists. Pick another model name or edit that pack.`);
mkdirSync(dir, { recursive: true });

const vidN = parseInt(vid, 16), pidN = parseInt(pid, 16);
const hex4 = (n) => '0x' + n.toString(16).padStart(4, '0');
const j = (o) => JSON.stringify(o, null, 2) + '\n';

const reportTransport = repTransport && Number.isFinite(Number(repTransport.reportId)) ? {
  usagePage: parseInt(String(repTransport.usagePage), 16),
  ...(repTransport.usage !== undefined ? { usage: parseInt(String(repTransport.usage), 16) } : {}),
  ...(repTransport.interface !== undefined ? { interface: Number(repTransport.interface) } : {}),
  reportId: Number(repTransport.reportId),
  reportLength: Number(repTransport.reportLength),
  method: repTransport.method === 'feature' ? 'feature' : 'output',
  responseTimeoutMs: 600,
  writeGapMs: 15
} : null;
const reportPageHex = repTransport?.usagePage !== undefined
  ? '0x' + parseInt(String(repTransport.usagePage), 16).toString(16).padStart(4, '0')
  : null;
const usbEntry = {
  vendorId: hex4(vidN),
  productId: hex4(pidN),
  role: 'device',
  ...(reportPageHex ? { usagePage: reportPageHex } : {}),
  ...(repTransport?.interface !== undefined ? { interface: Number(repTransport.interface) } : {})
};
const reportNotes = [
  ...(reportTransport
    ? [`Transport prefilled from device-report.json: usage page ${reportPageHex}, interface ${repTransport.interface ?? 'n/a'}, report id ${repTransport.reportId}, ${repTransport.reportLength}-byte payload. Confirm with npm run probe before writing.`]
    : []),
  ...(repAdvice.family?.family ? [`Protocol family hint: ${repAdvice.family.family}. ${repAdvice.family.how}`] : [])
];

writeFileSync(join(dir, 'device.json'), j({
  $schema: '../../../schemas/device.schema.json',
  schema: 'tonedeck.device/1',
  id: mslug,
  name: model,
  vendor,
  category,
  imageKey: IMAGE[category],
  usb: [usbEntry],
  support: 'experimental',
  driver: driverKind === 'script' ? { type: 'script', file: 'driver.js' } : { type: 'protocol', file: 'protocol.json' },
  ...(driverKind === 'script' ? { features: STARTER_FEATURES[category] } : {}),
  maintainers: ['your-github-handle'],
  sources: [
    ...(deviceReport ? [{ title: `Device report for ${model} (exported ${deviceReport.generatedAt ?? 'unknown date'})`, url: 'local:device-report', license: 'user-owned report' }] : []),
    { title: 'TODO: where the ids and commands come from (HeadsetControl, libratbag, Solaar, rivalcfg, USB capture, ...)', url: 'https://example.com/TODO', license: 'TODO' }
  ],
  tested: [],
  notes: reportNotes.join(' ')
}));

if (driverKind === 'script') {
  writeFileSync(join(dir, 'driver.js'), readFileSync(join(repo, 'sdk', 'driver-template.js'), 'utf8').replaceAll('__NAME__', `${vendor} ${model}`));
} else writeFileSync(join(dir, 'protocol.json'), j({
  $schema: '../../../schemas/protocol.schema.json',
  schema: 'tonedeck.protocol/1',
  id: `${vslug}_${mslug}`.replace(/-/g, '_'),
  name: `${vendor} ${model}`,
  model: `${vslug}_${mslug}`.replace(/-/g, '_'),
  category,
  imageKey: IMAGE[category],
  vendorId: vidN,
  productIds: [pidN],
  source: reportTransport ? `device-report.json (${repDevice.product ?? model})` : 'TODO: describe where this protocol comes from',
  transport: reportTransport ?? {
    // Placeholder: replace with the vendor page of the control interface from device-report.json (decimal, 0xFF00-0xFFFF).
    usagePage: 0xff00,
    reportId: 0,
    reportLength: 63,
    method: 'output',
    responseTimeoutMs: 600,
    writeGapMs: 15
  },
  settings: [],
  queries: [],
  parsers: [],
  notes: [
    ...(reportTransport
      ? []
      : ['TODO: check transport.usagePage (0xFF00 is a placeholder; use the vendor page 0xFF00-0xFFFF of the control interface from device-report.json) and add transport.interface. Never 0x01 or 0x0C.']),
    ...reportNotes,
    'Add settings one at a time. Mark every command you have not confirmed on real hardware with "inferred": true.'
  ]
}));

writeFileSync(join(dir, 'README.md'), `# ${vendor} ${model}

Support level: **experimental** (TODO: change when a maintainer verifies it on hardware).

TODO: one paragraph: what the device is and what Periphy can control.

## What works

- TODO

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB ids \`${vid.replace(/^0x/, '')}:${pid.replace(/^0x/, '')}\` | TODO | observed / external / inferred |
| Command opcodes | TODO (link) | TODO |
| Value ranges | TODO | TODO |

## Not verified

- TODO: list every command or value that has not been confirmed on real hardware.

## Test log

No hardware test recorded yet. Add a \`tested\` entry to \`device.json\` after trying it.
`);

if (deviceReport) {
  const cols = (repAdvice.candidates ?? repAdvice.collections ?? [])
    .filter((c) => c.kind === 'vendor' && parseInt(String(c.usagePage), 16) >= 0xff00);
  const table = cols.map((c) => `| ${c.interface ?? '-'} | ${c.usagePage ?? '-'} | ${c.usage ?? '-'} | ${c.outputLength ?? 0} | ${c.featureLength ?? 0} | ${(c.reportIds ?? []).map((n) => '0x' + Number(n).toString(16)).join(', ') || '-'} |`).join('\n');
  appendFileSync(join(dir, 'README.md'), `\n## From the device report\n\nExport: \`${reportFile}\`${deviceReport.generatedAt ? ` (${deviceReport.generatedAt})` : ''}.\n\n${repAdvice.family?.family ? `Protocol family hint: **${repAdvice.family.family}**. ${repAdvice.family.how}\n\n` : ''}Writable vendor collections:\n\n| Interface | Usage page | Usage | Output | Feature | Report ids |\n|---|---|---|---|---|---|\n${table || '| - | - | - | - | - | - |'}\n\n${reportTransport ? `Generated transport: usage page ${reportPageHex}, interface ${repTransport.interface ?? 'n/a'}, report id ${repTransport.reportId}, ${repTransport.reportLength}-byte payload.` : 'No writable vendor collection was found: a builtin or script driver is required.'}\n\nThe report proves identity and collection sizes, not command bytes. Add each command only after confirming it.\n`);
}

console.log(`\nCreated ${dir}\n  device.json   fill in maintainers and sources\n  ${driverKind === 'script' ? 'driver.js     replace the 0x__ placeholder bytes (docs/PLUGINS.md)' : 'protocol.json add settings/queries/parsers'} (see schemas/protocol.schema.json and devices/steelseries/arctis-nova-3x-wireless)\n  README.md     replace the TODOs\n`);
console.log('Next: edit the files, then run  npm run validate:devices');
