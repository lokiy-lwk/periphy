// Turns raw HID collection data into advice for whoever writes the device pack (a person or an AI):
// which collections can be written and with which report length, which one is the likely control channel,
// a ready-to-paste transport, and what is already known about the vendor's protocol family. Pure: no I/O.
//
// Lesson behind this (Logitech G815, 2026-12-01): on Windows one USB interface is split into one HID collection per
// top-level usage, each with its own report lengths. A write must go to the collection whose OUTPUT (or FEATURE)
// length equals the report you send, or Windows rejects it ("Cannot write to hid device"). The same protocol can sit on
// two vendor collections (G815: 0xFF43/0x0602 takes 20-byte reports, 0xFF43/0x0604 64-byte ones).

export interface CollectionIn {
  interface: number;
  usagePage: string | null;
  usage: string | null;
  reportLengths?: { input: number; output: number; feature: number };
  reportIds?: number[];
}

export interface CollectionAdvice {
  interface: number;
  usagePage: string | null;
  usage: string | null;
  /** 'vendor' (0xFF00-0xFFFF, may be used by packs), 'input' (keyboard/mouse/media: never written), 'other'. */
  kind: 'vendor' | 'input' | 'other';
  /** Lengths include the report-id byte, as Windows reports them. 0 = cannot be written that way. */
  outputLength: number;
  featureLength: number;
  inputLength: number;
  reportIds: number[];
  /** Short human summary, e.g. "write: output 20 bytes (report id 0x11)". */
  write: string;
}

export interface FamilyHint { vendorId: number; family: string; how: string; sources: string[] }

export interface ReportAdvice {
  collections: CollectionAdvice[];
  /** Vendor collections that accept writes, best candidate first. */
  candidates: CollectionAdvice[];
  /** transport for driver.js / protocol.json from the best candidate (null when none can be written). */
  transport: { usagePage: string; usage: string; interface: number; method: 'output' | 'feature'; reportLength: number; reportId: number } | null;
  family: FamilyHint | null;
  warnings: string[];
}

const hexNum = (s: string | null | undefined) => (s ? parseInt(s, 16) : NaN);
const h2 = (n: number) => `0x${n.toString(16).padStart(2, '0')}`;

/** What is already known per vendor (all sources are open and licence-compatible, see docs/SOURCES.md). */
export const FAMILIES: FamilyHint[] = [
  { vendorId: 0x046d, family: 'Logitech HID++ 2.0',
    how: 'Reports 0x10 (7 bytes, 3 params) and 0x11 (20 bytes, 16 params): [id, deviceIndex (0xFF wired, 1-6 behind a receiver), featureIndex, function<<4 | swId, params]. Find feature indexes with ROOT (index 0, function 0). Send on the vendor collection whose output length is 20. Lighting: 0x8071 RGB effects, 0x8081 per-key (take control with 0x8100 host mode + 0x8071 SetSWControl, give it back on disconnect). Example pack: devices/logitech/g815 (driver.js).',
    sources: ['Solaar (GPL-2.0-or-later): lib/logitech_receiver', 'libratbag (MIT): src/hidpp20.c'] },
  { vendorId: 0x1532, family: 'Razer 90-byte feature reports',
    how: 'Mice and keyboards: 90-byte feature reports handled by the builtin driver builtin:razer-hid (needs driver.options.transactionId). Headsets: see HeadsetControl. Writes stay behind "Allow Razer device writes".',
    sources: ['OpenRazer (GPL-2.0, facts only)', 'HeadsetControl (GPL-3.0)'] },
  { vendorId: 0x1038, family: 'SteelSeries',
    how: 'Mice: short output reports on a vendor collection (rivalcfg lists every command). Headsets: 64-byte reports (HeadsetControl). Reference pack: devices/steelseries/arctis-nova-3x-wireless.',
    sources: ['rivalcfg (WTFPL): rivalcfg/devices/*.py', 'HeadsetControl (GPL-3.0): lib/devices/steelseries_*.hpp'] },
  { vendorId: 0x1b1c, family: 'Corsair', how: 'Headsets: HeadsetControl documents battery, sidetone and lights. iCUE mice/keyboards use the "bragi" protocol (64/128/1024-byte packets): use a driver.js script pack.',
    sources: ['HeadsetControl (GPL-3.0): lib/devices/corsair_*.hpp', 'OpenRGB (GPL-2.0, facts only)'] },
  { vendorId: 0x0951, family: 'HyperX (Kingston)', how: 'Headsets: HeadsetControl lib/devices/hyperx_*.hpp.', sources: ['HeadsetControl (GPL-3.0)'] },
  { vendorId: 0x03f0, family: 'HyperX (HP)', how: 'Headsets: HeadsetControl lib/devices/hyperx_*.hpp.', sources: ['HeadsetControl (GPL-3.0)'] },
  { vendorId: 0x258a, family: 'SinoWealth (Glorious and many clones)', how: 'Config feature report read-modify-write: builtin:sinowealth-mouse (check the config size first).', sources: ['libratbag (MIT): src/driver-sinowealth.c'] }
];

export function analyzeCollections(vendorId: number, cols: CollectionIn[]): ReportAdvice {
  const collections: CollectionAdvice[] = cols.map((c) => {
    const page = hexNum(c.usagePage);
    const kind: CollectionAdvice['kind'] = page >= 0xff00 ? 'vendor' : page === 0x01 || page === 0x0c ? 'input' : 'other';
    const rl = c.reportLengths ?? { input: 0, output: 0, feature: 0 };
    const ids = c.reportIds ?? [];
    const idText = ids.length ? ` (report id ${ids.map(h2).join(', ')})` : '';
    const parts = [rl.output ? `output ${rl.output} bytes` : '', rl.feature ? `feature ${rl.feature} bytes` : ''].filter(Boolean);
    const write = kind === 'input' ? 'never written by Periphy (keyboard/mouse/media channel)'
      : parts.length ? `write: ${parts.join(', ')}${idText}` : `read only (input ${rl.input} bytes)${idText}`;
    return { interface: c.interface, usagePage: c.usagePage, usage: c.usage, kind, outputLength: rl.output, featureLength: rl.feature, inputLength: rl.input, reportIds: ids, write };
  });
  // Best candidate: a writable vendor collection; prefer the shortest output report (command channel) over bulk ones.
  const candidates = collections.filter((c) => c.kind === 'vendor' && (c.outputLength > 0 || c.featureLength > 0))
    .sort((a, b) => (a.outputLength || a.featureLength) - (b.outputLength || b.featureLength));
  const best = candidates[0];
  const transport = best ? {
    usagePage: best.usagePage ?? '0xff00', usage: best.usage ?? '0x0001', interface: best.interface,
    method: (best.outputLength ? 'output' : 'feature') as 'output' | 'feature',
    // Windows lengths include the report-id byte; protocol.json reportLength counts the bytes after it.
    reportLength: Math.max(1, (best.outputLength || best.featureLength) - 1),
    reportId: best.reportIds[0] ?? 0
  } : null;
  const warnings: string[] = [];
  if (!collections.some((c) => c.kind === 'vendor')) warnings.push('No vendor-defined HID collection: this device may be controlled over another interface (USB audio, serial port, vendor bulk endpoint) or not at all. Check osInterfaces and serialPorts.');
  else if (!candidates.length) warnings.push('Vendor collections exist but none accepts output or feature reports on this OS.');
  if (candidates.length > 1) warnings.push(`${candidates.length} writable vendor collections: the same protocol may answer on several. Send each report to the collection whose output/feature length equals its size (lengths include the report-id byte), and confirm on hardware with "npm run probe".`);
  if (collections.some((c) => !c.outputLength && !c.featureLength && !c.inputLength)) warnings.push('Report lengths are missing for some collections (they are only read on Windows).');
  return { collections, candidates, transport, family: FAMILIES.find((f) => f.vendorId === vendorId) ?? null, warnings };
}
