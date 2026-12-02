// Generates the Logitech HID++ 2.0 device packs in this folder (one folder per USB id group).
//
//   node devices/logitech/generate.mjs     (then: npm run validate:devices)
//
// Facts only: USB ids and product names come from Solaar (GPL-2.0-or-later, lib/logitech_receiver/
// base_usb.py, descriptors.py), libratbag (MIT, data/devices/*.device) and the local catalog
// (D:\vendor-analysis\catalog\logitech.json, built from Solaar / libratbag / OpenRGB). Protocol facts
// (feature ids, parameter encodings) are in src/main/devices/logitech/hidpp.ts.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

const SOURCES = {
  solaar: { title: 'Solaar', url: 'https://github.com/pwr-Solaar/Solaar', license: 'GPL-2.0-or-later', note: 'USB ids and product names (lib/logitech_receiver/base_usb.py, descriptors.py; commit e7304c4); HID++ 2.0 feature ids, report layout and parameter encodings (lib/logitech_receiver/hidpp20.py), adapted with attribution.' },
  libratbag: { title: 'libratbag', url: 'https://github.com/libratbag/libratbag', license: 'MIT', note: 'USB ids, device names and HID++ feature ids (data/devices/*.device, src/hidpp20.c, src/logitech.c; commit 1aec93b).' },
  openrgb: { title: 'OpenRGB', url: 'https://gitlab.com/CalcProgrammer1/OpenRGB', license: 'GPL-2.0 (facts only)', note: 'USB ids and the vendor HID interface (usage page 0xFF00) used to select the control collection. Facts only.' },
  catalog: { title: 'Periphy device catalog', url: 'local:D:/vendor-analysis/catalog/logitech.json', note: 'Aggregated USB ids with the source name for each (Solaar / libratbag / OpenRGB).' }
};

const EFFECTS = [
  { value: 'off', label: 'Off' },
  { value: 'static', label: 'Static' },
  { value: 'breathing', label: 'Breathing' },
  { value: 'spectrum', label: 'Spectrum (cycle)' },
  { value: 'wave', label: 'Wave' }
];

const RATES_125_1000 = [125, 500, 1000];

/** 0x8081 protocol facts, from the same Solaar settings that the per-key driver implements. */
const PER_KEY_SOURCE = {
  title: 'Solaar: settings_templates.py PerKeyLighting and rgb_power.py (0x8081)',
  url: 'https://github.com/pwr-Solaar/Solaar/blob/master/lib/logitech_receiver/settings_templates.py',
  license: 'GPL-2.0-or-later',
  note: 'Per-key zone bitmap (fn 0), packed (fn 1), range (fn 5), single-value (fn 6) and FrameEnd (fn 7) parameter layouts. Facts reused; no per-key read-back exists.'
};

/** USB ids/WPIDs for the 2023-2026 mice, quoted as facts from Solaar's hardware-verified PRs/issues. */
const SOLAAR_NEW_IDS = {
  title: 'Solaar: PR #3345 and issue #2207 (USB ids, WPIDs)',
  url: 'https://github.com/pwr-Solaar/Solaar/pull/3345',
  license: 'GPL-2.0-or-later',
  note: 'USB ids and WPIDs for the PRO X Superlight 2 / DEX (409B, C09B, WPID 40A9; issue #2207 logs receiver C54D), G502 X family (409A, C099), G705 (4090) and G304 X (40BC, C0A7). Facts only, no code copied.'
};

/** A mouse pack. ids entries: { pid, role, interface?, wireless? }. */
function mouse({ id, name, ids, dpiMax, dpiMin = 100, dpiStep = 50, dpiDefault = 800, lighting = null, polling = true, rates = RATES_125_1000, notes = '', extraSources = [] }) {
  const wireless = ids.filter((u) => u.wireless);
  const usb = ids.map((u) => ({ vendorId: '0x046d', productId: u.pid, role: u.role ?? 'device', ...(u.interface !== undefined ? { interface: u.interface } : {}) }));
  const features = [{
    id: 'mouse.dpi',
    params: {
      min: dpiMin, max: dpiMax, step: dpiStep, minStages: 1, maxStages: 1, colors: false,
      stages: [{ dpi: Math.min(dpiMax, Math.max(dpiMin, dpiDefault)), color: '#ffffff' }], active: 0,
      overrides: { dpi: { description: `HID++ keeps one DPI value (feature 0x2201/0x2202); the driver reads the current DPI from the mouse and writes only the value you pick. Up to ${dpiMax} DPI.` } }
    }
  }];
  // The driver discovers the real rate list from 0x8060/0x8061; this list is only the fallback before discovery.
  if (polling) features.push({ id: 'mouse.pollingRate', params: { rates, default: rates[rates.length - 1] } });
  if (lighting) features.push(lightingFeature());
  if (wireless.length) features.push({ id: 'status.battery', params: {} });
  features.push({ id: 'status.firmware', params: {} }, { id: 'device.name', params: {} });
  return {
    device: {
      $schema: '../../../schemas/device.schema.json', schema: 'tonedeck.device/1', id, name, vendor: 'Logitech', category: 'mouse', imageKey: 'mouse',
      usb, support: 'experimental',
      driver: { type: 'builtin', id: 'builtin:logitech-hidpp', options: wireless.length ? { wireless: true } : {} },
      maintainers: ['periphy-contributors'],
      sources: [SOURCES.solaar, SOURCES.libratbag, ...(lighting ? [SOURCES.openrgb] : []), ...extraSources, SOURCES.catalog],
      tested: [], features,
      notes: `HID++ 2.0 over the vendor control collection (usage page 0xFF00). Reads (DPI, polling rate, battery, firmware version, name) run on connect; writes need Experimental mode. Not tested on hardware.${notes ? ` ${notes}` : ''}`
    }
  };
}

function lightingFeature() {
  return {
    id: 'lighting.rgb',
    params: {
      effects: EFFECTS, default: 'static', colors: 1, defaultColor: '#ffffff', brightness: true, speed: true
    }
  };
}

/* ---------------------------------------------------------------------------------------- */
/* Packs                                                                                    */
/* ---------------------------------------------------------------------------------------- */

const packs = [];

// --- G502 family. 0x407f = G502 Lightspeed receiver bundle (paired Lightspeed mouse), 0xc08d = G502 Hero wired.
packs.push(mouse({
  id: 'g502-lightspeed', name: 'G502 Lightspeed',
  ids: [{ pid: '0x407f', role: 'dongle', wireless: true }, { pid: '0xc08d', role: 'device', interface: 2 }],
  dpiMax: 16000, dpiStep: 50, lighting: true,
  notes: 'Lightspeed receiver bundle 0x407f (vendor page 0xFF00, interface 2 per OpenRGB) plus the cabled id 0xc08d. HERO 16K sensor: 16000 DPI. Lighting is the LIGHTSYNC logo/DPI LEDs (0x8070); brightness (0x8040) is discovered at runtime.'
}));

// --- Wired G502 variants.
packs.push(mouse({
  id: 'g502', name: 'G502',
  ids: [{ pid: '0xc332', interface: 1 }, { pid: '0xc07d', interface: 1 }],
  dpiMax: 12000, dpiStep: 50, lighting: true,
  notes: '0xc332 = G502 Proteus Spectrum, 0xc07d = G502 Proteus Core. Both use feature 0x2201/0x2202 through the cabled HID++ control collection; the Proteus sensor is 12000 DPI.'
}));
packs.push(mouse({
  id: 'g502-hero', name: 'G502 Hero',
  ids: [{ pid: '0xc08b', interface: 1 }],
  dpiMax: 25600, dpiStep: 50, lighting: true
}));
packs.push(mouse({
  id: 'g502-x', name: 'G502 X',
  ids: [{ pid: '0xc099' }, { pid: '0x409a', role: 'dongle', wireless: true }],
  dpiMax: 25600, dpiStep: 50, lighting: true,
  notes: '0xc099 = G502 X wired, 0x409a = its Lightspeed receiver (Solaar PR #3345 lists 409A/C099 together). HERO 25K: 25600 DPI.', extraSources: [SOLAAR_NEW_IDS]
}));
packs.push(mouse({
  id: 'g502-x-lightspeed', name: 'G502 X Plus / G502 X Lightspeed',
  ids: [{ pid: '0x4099', role: 'dongle', wireless: true }, { pid: '0xc095', role: 'device' }, { pid: '0x409f', role: 'dongle', wireless: true }, { pid: '0xc098', role: 'device' }],
  dpiMax: 25600, dpiStep: 50, lighting: true,
  notes: '0x4099/0xc095 = G502 X Plus (receiver / wired), 0x409f/0xc098 = G502 X Lightspeed (receiver / wired), per libratbag. The Plus has an 8-LED cluster (0x8071); the driver hides the effect row when the device reports no lighting feature.', extraSources: [SOLAAR_NEW_IDS]
}));

// --- G Pro family.
packs.push(mouse({
  id: 'g-pro-wireless', name: 'G Pro Wireless',
  ids: [{ pid: '0x4079', role: 'dongle', wireless: true }, { pid: '0xc088', role: 'device' }],
  dpiMax: 16000, dpiStep: 50, lighting: true,
  notes: 'HERO 16K sensor: 16000 DPI. LIGHTSYNC logo lighting (0x8070).'
}));
packs.push(mouse({
  id: 'g-pro-x-superlight', name: 'G Pro X Superlight',
  ids: [{ pid: '0x4093', role: 'dongle', wireless: true }, { pid: '0xc094', role: 'device' }],
  dpiMax: 25600, dpiStep: 50,
  notes: 'HERO 25K sensor: 25600 DPI. No RGB lighting.'
}));
packs.push(mouse({
  id: 'g-pro-x-superlight-2', name: 'G Pro X Superlight 2',
  ids: [{ pid: '0x409b', role: 'dongle', wireless: true }, { pid: '0xc09b', role: 'device' }, { pid: '0xc54d', role: 'dongle', wireless: true }],
  dpiMax: 32000, dpiStep: 50, rates: [125, 250, 500, 1000, 2000],
  notes: 'HERO 2 sensor: 32000 DPI and up to 2000 Hz through 0x8061. Model/WPID 40A9, USB id C09B (Solaar issue #2207); 0x409b and 0xc54d are the receiver ids Solaar and the issue log report. No RGB lighting.', extraSources: [SOLAAR_NEW_IDS]
}));
packs.push(mouse({
  id: 'g-pro', name: 'G Pro Gaming Mouse',
  ids: [{ pid: '0xc085', interface: 1 }, { pid: '0xc08c', interface: 1 }],
  dpiMax: 12000, dpiStep: 50, lighting: true,
  notes: '0xc085/0xc08c are both listed for the wired G Pro Gaming Mouse (libratbag, OpenRGB); PMW3366 sensor, 12000 DPI.'
}));

// --- G305 (wireless, Lightspeed receiver bundle).
packs.push(mouse({
  id: 'g305', name: 'G304 / G305 Lightspeed',
  ids: [{ pid: '0x4074', role: 'dongle', wireless: true }, { pid: '0xc531', role: 'device' }],
  dpiMax: 12000, dpiStep: 50,
  notes: 'Receiver bundle 0x4074; 0xc531 is the G304/G305 mouse itself when cabled (libratbag "G305"). HERO 12K sensor: 12000 DPI, no RGB.'
}));

// --- G304 X (the 2026 refresh; the classic G304 is the cabled id of the G305 pack).
packs.push(mouse({
  id: 'g304-x', name: 'G304 X Lightspeed',
  ids: [{ pid: '0x40bc', role: 'dongle', wireless: true }, { pid: '0xc0a7', role: 'device' }],
  dpiMax: 25600, dpiStep: 50, rates: [125, 250, 500, 1000, 2000],
  notes: 'WPID 40BC, USB id C0A7 (Solaar PR #3345, verified on hardware by its author). HERO 25K: 25600 DPI. No RGB.', extraSources: [SOLAAR_NEW_IDS]
}));

// --- G403 / G703.
packs.push(mouse({
  id: 'g403', name: 'G403',
  ids: [{ pid: '0xc083', interface: 1 }],
  dpiMax: 12000, dpiStep: 50, lighting: true,
  notes: '0xc083 = G403 (Solaar, libratbag), PMW3366 sensor: 12000 DPI. The 16000 DPI G403 Hero is 0xc08f and has its own pack.'
}));
packs.push(mouse({
  id: 'g403-hero', name: 'G403 Hero',
  ids: [{ pid: '0xc08f' }],
  dpiMax: 16000, dpiStep: 50, lighting: true,
  notes: '0xc08f = G403 Hero (libratbag logitech-g403-hero.device); HERO 16K sensor: 16000 DPI.'
}));
packs.push(mouse({
  id: 'g703', name: 'G703 Lightspeed',
  ids: [{ pid: '0x4070', role: 'dongle', wireless: true }, { pid: '0xc087' }, { pid: '0x4086', role: 'dongle', wireless: true }, { pid: '0xc090' }],
  dpiMax: 16000, dpiStep: 50, lighting: true,
  notes: '0x4070/0xc087 = G703 Lightspeed, 0x4086/0xc090 = G703 Hero (receiver / wired). HERO 16K sensor: 16000 DPI; LIGHTSYNC logo lighting.'
}));

// --- G903 (no G900 id in the catalog).
packs.push(mouse({
  id: 'g903', name: 'G903 Lightspeed',
  ids: [{ pid: '0x4067', role: 'dongle', wireless: true }, { pid: '0xc086' }, { pid: '0x4087', role: 'dongle', wireless: true }, { pid: '0xc091' }],
  dpiMax: 16000, dpiStep: 50, lighting: true,
  notes: '0x4067/0xc086 = G903 Lightspeed, 0x4087/0xc091 = G903 Hero (receiver / wired). HERO 16K sensor: 16000 DPI; LIGHTSYNC logo lighting.'
}));

// --- G102 / G203.
packs.push(mouse({
  id: 'g102-g203', name: 'G102 / G203',
  ids: [{ pid: '0xc084', interface: 1 }, { pid: '0xc092' }, { pid: '0xc09d' }],
  dpiMax: 8000, dpiStep: 50, lighting: true,
  notes: '0xc084/c092/c09d = G102 / G103 / G203 (libratbag logitech-g102-g203.device). 8000 DPI; LIGHTSYNC logo/wheel zones.'
}));

// --- G705 (small wireless mouse with LIGHTSYNC).
packs.push(mouse({
  id: 'g705', name: 'G705 Lightspeed',
  ids: [{ pid: '0x4090', role: 'dongle', wireless: true }, { pid: '0xc096', role: 'device' }],
  dpiMax: 8200, dpiStep: 50, lighting: true,
  notes: '0x4090 = receiver, 0xc096 = wired G705 (libratbag logitech-g705.device; Solaar PR #3345 lists 4090). 8200 DPI, LIGHTSYNC zones.', extraSources: [SOLAAR_NEW_IDS]
}));

// --- Generic receivers: the paired device is found at runtime (HID++ 2.0 root lookup after HID++ 1.0
// pairing-register enumeration for Bolt/Unifying).
function receiverPack({ id, name, ids, receiver = null, notes = '' }) {
  const options = receiver ? { wireless: true, receiver } : { wireless: true };
  return {
    device: {
      $schema: '../../../schemas/device.schema.json', schema: 'tonedeck.device/1', id, name, vendor: 'Logitech',
      category: 'mouse', imageKey: 'generic',
      usb: ids.map((pid) => ({ vendorId: '0x046d', productId: pid, role: 'dongle', interface: 2 })),
      support: 'experimental',
      driver: { type: 'builtin', id: 'builtin:logitech-hidpp', options },
      maintainers: ['periphy-contributors'],
      sources: [SOURCES.solaar, SOURCES.libratbag, SOURCES.catalog],
      tested: [],
      features: [
        { id: 'mouse.dpi', params: { min: 100, max: 25600, step: 50, minStages: 1, maxStages: 1, colors: false, stages: [{ dpi: 800, color: '#ffffff' }], active: 0 } },
        { id: 'status.battery', params: {} }
      ],
      notes: `Generic ${receiver ?? 'Lightspeed'} receiver. The driver finds the paired device, then reports only the features that device has.${notes ? ` ${notes}` : ''}`
    }
  };
}

packs.push(receiverPack({
  id: 'receiver-bolt', name: 'Bolt Receiver', ids: ['0xc548'], receiver: 'bolt',
  notes: 'Solaar KNOWN_RECEIVERS 0xC548 (receiver_kind bolt, up to 6 devices). Paired devices are enumerated through HID++ 1.0 pairing register 0x2B5 sub 0x50+n; no pairing or unpairing is ever written.'
}));
packs.push(receiverPack({
  id: 'receiver-unifying', name: 'Unifying Receiver', ids: ['0xc52b', '0xc532'], receiver: 'unifying',
  notes: 'Solaar KNOWN_RECEIVERS 0xC52B / 0xC532 (receiver_kind unifying). Paired devices are enumerated through HID++ 1.0 pairing register 0x2B5 sub 0x20+n-1; no pairing or unpairing is ever written.'
}));

// --- Lightspeed receiver as a device on its own (the paired device is found at runtime).
packs.push(receiverPack({
  id: 'lightspeed-receiver', name: 'Lightspeed Receiver', ids: ['0xc539', '0xc53a', '0xc53d', '0xc53f', '0xc545', '0xc547'],
  notes: 'The driver asks the receiver which soft indices are connected, then confirms each with a HID++ 2.0 root lookup. Receiver ids from Solaar KNOWN_RECEIVERS; 0xC541 and 0xC54D belong to the G915 and Superlight 2 device packs.'
}));

// --- G915 keyboards (0xff00 vendor page).
function keyboard({ id, name, ids, board = 'full', notes = '', perKey = false, wireless = false, extraSources = [] }) {
  const usb = ids.map((u) => ({ vendorId: '0x046d', productId: u.pid, role: u.role ?? 'device', ...(u.interface !== undefined ? { interface: u.interface } : {}) }));
  const features = [
    { id: 'keyboard.pollingRate', params: { rates: RATES_125_1000, default: 1000 } },
    { id: 'lighting.rgb', params: { effects: EFFECTS, default: 'static', colors: 1, defaultColor: '#ffffff', brightness: true, speed: true } },
    ...(perKey ? [{ id: 'lighting.perKey', params: { board, defaultColor: '#5e5ce6', overrides: { 'lighting.keys': { description: 'Sent as HID++ 0x8081 key-zone colours when the keyboard reports the feature; hidden otherwise.' } } } }] : []),
    { id: 'status.battery', params: {} },
    { id: 'status.firmware', params: {} },
    { id: 'device.name', params: {} }
  ];
  return {
    device: {
      $schema: '../../../schemas/device.schema.json', schema: 'tonedeck.device/1', id, name, vendor: 'Logitech', category: 'keyboard', imageKey: board === 'tkl' ? 'keyboard-tkl' : 'keyboard-full',
      usb, support: 'experimental',
      driver: { type: 'builtin', id: 'builtin:logitech-hidpp', options: wireless ? { wireless: true } : {} },
      maintainers: ['periphy-contributors'],
      sources: [SOURCES.solaar, SOURCES.libratbag, SOURCES.openrgb, ...(perKey ? [PER_KEY_SOURCE] : []), ...extraSources, SOURCES.catalog],
      tested: [], features,
      notes: `HID++ 2.0. Lighting goes through feature 0x8071 RGB_EFFECTS (newer keyboards) or 0x8070 COLOR_LED_EFFECTS (zoned boards); the driver picks whichever the board reports and only offers the effects it can encode. Brightness is 0x8040.${perKey ? ' Per-key colours use 0x8081 (bitmap, packed/range writes, FrameEnd) and are hidden unless the keyboard reports key zones.' : ''} Not tested on hardware.${notes ? ` ${notes}` : ''}`
    }
  };
}
// G815 is a script pack (driver.js) and is not generated here.
packs.push(keyboard({ id: 'g915', name: 'G915', ids: [{ pid: '0xc33e', interface: 2 }], perKey: true, notes: 'Cabled id 0xc33e (usage page 0xFF00, interface 2).' }));
packs.push(keyboard({ id: 'g915-lightspeed', name: 'G915 Lightspeed', ids: [{ pid: '0xc541', role: 'dongle' }], wireless: true, perKey: true, notes: 'Lightspeed receiver id 0xc541 for the wireless G915 (interface 2, usage page 0xFF00). The other G915 receiver id, 0xc547, is also the generic Lightspeed receiver id, so it is owned by the lightspeed-receiver pack, which finds whichever device is paired instead.' }));
packs.push(keyboard({ id: 'g915-tkl', name: 'G915 TKL', ids: [{ pid: '0xc343' }], board: 'tkl', perKey: true, notes: 'Cabled id 0xc343 (libratbag logitech-g915-tkl.device; Bluetooth id b35f is not listed because this driver needs the USB vendor collection). The Lightspeed TKL pairs to the generic 0xc547/c539 receiver packs.' }));

/* ---------------------------------------------------------------------------------------- */

const TEMPLATE = readFileSync(join(here, '_readme.template.md'), 'utf8');
const H4 = (s) => s.toLowerCase();

function featureLines(d) {
  const out = [];
  for (const f of d.features ?? []) {
    const p = f.params ?? {};
    if (f.id === 'mouse.dpi') out.push(`- **DPI**: one value, ${p.min}-${p.max} DPI (feature 0x2201 or 0x2202; the current DPI is read from the mouse).`);
    if (f.id === 'mouse.pollingRate' || f.id === 'keyboard.pollingRate') out.push(`- **Polling rate**: ${(p.rates ?? []).join(' / ')} Hz (feature 0x8060 or 0x8061).`);
    if (f.id === 'lighting.rgb') out.push(`- **Lighting**: effect (off / static / breathing / spectrum / wave) and colour via 0x8070 (zone boards) or 0x8071 (keyboards). The device decides which one it supports.`);
    if (f.id === 'status.battery') out.push('- **Battery**: charge level and charging state (feature 0x1004 / 0x1000 / 0x1001).');
    if (f.id === 'status.firmware') out.push('- **HID++ protocol version and firmware version** (read-only, feature 0x0003; the device name comes from 0x0005/0x0007). Periphy never updates firmware.');
    if (f.id === 'device.name') out.push('- **Device name** as reported by the device (0x0005, fallback 0x0007; read-only).');
    if (f.id === 'lighting.perKey') out.push('- **Per-key colours**: sent through HID++ 0x8081 (bitmap discovery, packed/range writes, FrameEnd) when the keyboard reports key zones.');
  }
  return out.join('\n');
}

for (const p of packs) {
  const dir = join(here, p.device.id);
  mkdirSync(dir, { recursive: true });
  rmSync(join(dir, 'protocol.json'), { force: true }); // scaffold leftovers: builtin packs ignore protocol.json

  writeFileSync(join(dir, 'device.json'), JSON.stringify(p.device, null, 2) + '\n');
  const usbRows = p.device.usb.map((u) => `| \`046d:${H4(u.productId.replace(/^0x/, ''))}\` | ${u.role}${u.interface !== undefined ? `, interface ${u.interface}` : ''} | ${p.device.driver.options?.wireless && u.role === 'dongle' ? 'receiver bundle: the driver finds the paired device on this receiver' : 'the device itself, soft index 1 (or the first paired device on a receiver)'} |`).join('\n');
  const readme = TEMPLATE
    .replaceAll('{{NAME}}', p.device.name)
    .replaceAll('{{CATEGORY}}', p.device.category)
    .replaceAll('{{USB_TABLE}}', `| USB id | Role | Addressed via |\n|--------|------|---------------|\n${usbRows}`)
    .replaceAll('{{FEATURES}}', featureLines(p.device));
  writeFileSync(join(dir, 'README.md'), readme);
  console.log(`wrote ${join('devices', 'logitech', p.device.id, 'device.json')} (${p.device.usb.map((u) => u.productId).join(', ')})`);
}
