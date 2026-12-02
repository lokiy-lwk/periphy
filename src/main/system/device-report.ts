// "Export for AI / issue": a read-only report with everything a contributor (or their AI assistant)
// needs to write a device pack: USB identity, every HID collection with its report layout, serial
// ports, OS-level interfaces, and what Periphy already knows about the device.
// Nothing is ever written to the device. Serial numbers and user-specific paths are redacted.
import { app, shell } from 'electron';
import { execFile } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import { join } from 'node:path';
import type { DeviceSummary, UsbDeviceBrief, DeviceReportResult } from '../../shared/types';
import { hidDiagnostics } from './hid-diagnostics';
import { analyzeCollections, type ReportAdvice } from './report-analysis';

const req = createRequire(__filename);
const hex4 = (n: number) => `0x${n.toString(16).padStart(4, '0')}`;
const REPO_ISSUE_URL = 'https://github.com/lokiy-lwk/periphy/issues/new?template=device-request.yml';

function hidModule(): { devicesAsync(): Promise<Array<Record<string, any>>> } | null {
  try { return req('node-hid'); } catch { return null; }
}

/** Every connected HID device, grouped by VID:PID (one entry per physical product). */
export async function listUsbDevices(known: DeviceSummary[]): Promise<UsbDeviceBrief[]> {
  const hid = hidModule();
  if (!hid) return [];
  const all = await hid.devicesAsync();
  const by = new Map<string, UsbDeviceBrief>();
  for (const d of all) {
    if (!d.vendorId) continue;
    const key = `${d.vendorId}:${d.productId}`;
    const cur = by.get(key) ?? {
      vendorId: d.vendorId, productId: d.productId, product: d.product || '', manufacturer: d.manufacturer || '',
      interfaces: 0, usagePages: [] as string[], supported: known.some((k) => k.vendorId === d.vendorId && k.productId === d.productId && !k.mock)
    };
    cur.interfaces += 1;
    if (d.usagePage !== undefined && !cur.usagePages.includes(hex4(d.usagePage))) cur.usagePages.push(hex4(d.usagePage));
    if (!cur.product && d.product) cur.product = d.product;
    by.set(key, cur);
  }
  // Generic input devices first? No: unsupported vendor devices first, they are what people want to add.
  return [...by.values()].sort((a, b) => Number(a.supported) - Number(b.supported) || a.manufacturer.localeCompare(b.manufacturer));
}

function run(cmd: string, args: string[], timeout = 8000): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, out) => resolve(err ? '' : String(out)));
  });
}

/** OS view of the USB device: all interfaces (audio, serial, HID, vendor), not only HID. */
async function osInterfaces(vid: number, pid: number): Promise<Array<Record<string, string>>> {
  const tag = `VID_${vid.toString(16).padStart(4, '0')}&PID_${pid.toString(16).padStart(4, '0')}`.toUpperCase();
  if (process.platform === 'win32') {
    const ps = `Get-PnpDevice -PresentOnly | Where-Object { $_.InstanceId -like '*${tag}*' } | ` +
      `Select-Object Class, FriendlyName, Service, InstanceId | ConvertTo-Json -Compress`;
    const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
    try {
      const j = JSON.parse(out || '[]');
      return (Array.isArray(j) ? j : [j]).map((r: Record<string, unknown>) => ({
        class: String(r.Class ?? ''), name: String(r.FriendlyName ?? ''), service: String(r.Service ?? ''),
        // Instance IDs end with a per-machine/serial segment: keep the interface part only.
        instance: String(r.InstanceId ?? '').split('\\').slice(0, 2).join('\\')
      }));
    } catch { return []; }
  }
  if (process.platform === 'linux') {
    const base = '/sys/bus/usb/devices';
    const rows: Array<Record<string, string>> = [];
    const read = (p: string) => { try { return readFileSync(p, 'utf8').trim(); } catch { return ''; } };
    try {
      for (const dev of readdirSync(base)) {
        const d = join(base, dev);
        if (read(join(d, 'idVendor')) !== vid.toString(16).padStart(4, '0') || read(join(d, 'idProduct')) !== pid.toString(16).padStart(4, '0')) continue;
        for (const itf of readdirSync(base).filter((x) => x.startsWith(`${dev}:`))) {
          const p = join(base, itf);
          let driver = '';
          try { driver = readdirSync(join(p, 'driver', 'module')).length ? 'module' : ''; } catch { /* none */ }
          rows.push({
            interface: read(join(p, 'bInterfaceNumber')), class: read(join(p, 'bInterfaceClass')),
            subclass: read(join(p, 'bInterfaceSubClass')), protocol: read(join(p, 'bInterfaceProtocol')),
            name: read(join(p, 'interface')), driver: existsSync(join(p, 'driver')) ? (driver || 'bound') : 'none'
          });
        }
      }
    } catch { /* sysfs unavailable */ }
    return rows;
  }
  return [];
}

async function serialPorts(vid: number, pid: number): Promise<Array<Record<string, string>>> {
  try {
    const { SerialPort } = req('serialport') as { SerialPort: { list(): Promise<Array<Record<string, string>>> } };
    const v = vid.toString(16).padStart(4, '0'), p = pid.toString(16).padStart(4, '0');
    return (await SerialPort.list())
      .filter((s) => (s.vendorId ?? '').toLowerCase() === v && (s.productId ?? '').toLowerCase() === p)
      .map((s) => ({ path: s.path, pnpId: (s.pnpId ?? '').split('\\').slice(0, 2).join('\\'), manufacturer: s.manufacturer ?? '' }));
  } catch { return []; }
}

const h2 = (n: number) => `0x${n.toString(16).padStart(2, '0')}`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'device';

export async function exportDeviceReport(vid: number, pid: number, known: DeviceSummary[], outDir?: string): Promise<DeviceReportResult> {
  const hid = await hidDiagnostics(vid, pid);
  const brief = (await listUsbDevices(known)).find((d) => d.vendorId === vid && d.productId === pid);
  const summary = known.find((k) => k.vendorId === vid && k.productId === pid && !k.mock);
  const report = {
    schema: 'tonedeck.device-report/1',
    generatedAt: new Date().toISOString(),
    periphy: { version: app.getVersion(), electron: process.versions.electron },
    os: { platform: process.platform, release: os.release(), arch: process.arch },
    device: {
      vendorId: hex4(vid), productId: hex4(pid),
      manufacturer: brief?.manufacturer ?? '', product: brief?.product ?? '',
      suggestedCategory: hid.suggestedCategory ?? null
    },
    alreadySupported: summary ? {
      driver: summary.driverId, name: summary.name, category: summary.category, experimental: summary.experimental,
      settings: summary.descriptors.map((d) => ({ key: d.key, kind: d.kind, group: d.group, experimental: !!d.experimental, stubbed: !!d.stubbed })),
      lastError: summary.lastError
    } : null,
    // Device paths can contain serial numbers: drop them; keep the interface identity.
    hidInterfaces: hid.interfaces.map(({ path: _p, ...rest }) => rest),
    // Which collection to write to, a ready transport, and what is known about this vendor's protocol.
    advice: analyzeCollections(vid, hid.interfaces),
    osInterfaces: await osInterfaces(vid, pid),
    serialPorts: await serialPorts(vid, pid),
    notes: [
      'Read-only report: Periphy did not send anything to the device to produce it.',
      'Serial numbers and per-machine instance suffixes are removed.',
      hid.interfaces[0]?.descriptorNote ?? ''
    ].filter(Boolean)
  };

  const name = slug(`${brief?.manufacturer ?? ''} ${brief?.product ?? ''}`) || `${hex4(vid)}-${hex4(pid)}`;
  const dir = outDir ?? join(app.getPath('documents'), 'Periphy reports', `${name}-${new Date().toISOString().slice(0, 10)}`);
  mkdirSync(dir, { recursive: true });
  const md = renderMarkdown(report);
  writeFileSync(join(dir, 'device-report.json'), JSON.stringify(report, null, 2));
  writeFileSync(join(dir, 'device-report.md'), md);
  writeFileSync(join(dir, 'PROMPT-FOR-AI.md'), aiPrompt(report));
  return { dir, markdown: md, issueUrl: issueUrl(report.device, md) };
}

interface Report {
  device: { vendorId: string; productId: string; manufacturer: string; product: string; suggestedCategory: string | null };
  os: { platform: string; release: string; arch: string };
  periphy: { version: string };
  hidInterfaces: Array<Record<string, unknown>>;
  osInterfaces: Array<Record<string, string>>;
  serialPorts: Array<Record<string, string>>;
  alreadySupported: Record<string, unknown> | null;
  advice: ReportAdvice;
}

/**
 * GitHub issue forms take field values from the query string (by field id). The report goes in too when the URL stays
 * well under GitHub's limit; otherwise the user pastes it (it is in the clipboard).
 */
export function issueUrl(d: Report['device'], markdown: string): string {
  const model = `${d.manufacturer} ${d.product}`.replace(/\s+/g, ' ').trim() || `${d.vendorId}:${d.productId}`;
  const q = new URLSearchParams({ template: 'device-request.yml', title: `[Device] ${model} (${d.vendorId.slice(2)}:${d.productId.slice(2)})`, model });
  const withReport = new URLSearchParams(q);
  withReport.set('report', markdown);
  const full = `${REPO_ISSUE_URL.split('?')[0]}?${withReport.toString()}`;
  return full.length <= 7000 ? full : `${REPO_ISSUE_URL.split('?')[0]}?${q.toString()}`;
}

function renderMarkdown(r: Report): string {
  const d = r.device;
  const lines = [
    `# Device report: ${d.manufacturer} ${d.product}`.trim(),
    '',
    `| Field | Value |`, `|---|---|`,
    `| USB ID | \`${d.vendorId}:${d.productId}\` |`,
    `| Manufacturer / product | ${d.manufacturer || '?'} / ${d.product || '?'} |`,
    `| Suggested category | ${d.suggestedCategory ?? 'unknown'} |`,
    `| OS | ${r.os.platform} ${r.os.release} (${r.os.arch}) |`,
    `| Periphy | ${r.periphy.version} |`,
    `| Already supported | ${r.alreadySupported ? 'yes' : 'no'} |`,
    '',
    '## HID interfaces',
    ''
  ];
  for (const h of r.hidInterfaces) {
    const rl = h.reportLengths as { input: number; output: number; feature: number } | undefined;
    lines.push(`- interface ${String(h.interface)} · usage page \`${String(h.usagePage)}\` · usage \`${String(h.usage)}\`` +
      (rl ? ` · report lengths in/out/feature ${rl.input}/${rl.output}/${rl.feature}` : '') +
      (Array.isArray(h.reportIds) && h.reportIds.length ? ` · report IDs ${h.reportIds.join(', ')}` : ''));
  }
  const a = r.advice;
  lines.push('', '## How to talk to it', '');
  lines.push('| Interface | Usage page / usage | Kind | Writes |', '|---|---|---|---|');
  for (const c of a.collections) lines.push(`| ${c.interface} | \`${c.usagePage}\` / \`${c.usage}\` | ${c.kind} | ${c.write} |`);
  lines.push('');
  if (a.transport) {
    lines.push('Likely control channel (confirm it with `npm run probe`):', '', '```js',
      `transport: { usagePage: ${a.transport.usagePage}, usage: ${a.transport.usage}, interface: ${a.transport.interface} }  // driver.js; ${a.transport.method} reports of ${a.transport.reportLength + 1} bytes incl. report id ${h2(a.transport.reportId)}`,
      '```', '');
  }
  if (a.family) lines.push(`**Known protocol family: ${a.family.family}.** ${a.family.how}`, '', `Sources: ${a.family.sources.join('; ')}.`, '');
  for (const w of a.warnings) lines.push(`> ${w}`, '');
  lines.push('## All USB interfaces (OS view)', '');
  for (const o of r.osInterfaces) lines.push(`- ${Object.entries(o).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · ')}`);
  if (!r.osInterfaces.length) lines.push('- (not available on this OS)');
  lines.push('', '## Serial ports', '');
  for (const s of r.serialPorts) lines.push(`- ${s.path} (${s.pnpId})`);
  if (!r.serialPorts.length) lines.push('- none');
  lines.push('', 'The full data (every HID field and collection) is in `device-report.json`.', '');
  return lines.join('\n');
}

function aiPrompt(r: Report): string {
  const d = r.device;
  const a = r.advice;
  const t = a.transport;
  const id = `${d.vendorId.replace(/^0x/, '')}:${d.productId.replace(/^0x/, '')}`;
  return [
    `# Add ${d.manufacturer} ${d.product} (${id}) to Periphy`.replace(/\s+/g, ' '),
    '',
    'You are adding support for this device to Periphy (open source, GPL-3.0). Work in a clone of',
    'https://github.com/lokiy-lwk/periphy (`git clone https://github.com/lokiy-lwk/periphy && cd periphy && npm install`).',
    '`device-report.json` next to this file is the ground truth (USB ids, every HID collection and its report lengths).',
    '',
    '## 1. Read first',
    '- `AGENTS.md` (safety and licensing rules: mandatory), then `docs/PLUGINS.md`.',
    '- Check `devices/` for this USB id first: improve an existing pack instead of making a new one.',
    a.family ? `- Known protocol family: **${a.family.family}**. ${a.family.how}` : '- No known protocol family for this vendor: look for open-source projects (docs/SOURCES.md) or a USB capture (docs/CAPTURE.md).',
    a.family ? `- Sources to read: ${a.family.sources.join('; ')}. Never copy code from proprietary software or GPL-2.0-only projects (facts only).` : '',
    '',
    '## 2. Pick the collection (this is where most packs go wrong)',
    'On Windows each HID collection has its own report lengths. A write only works on a collection whose output (or feature) length',
    'equals the size of the report you send, report-id byte included. From this report:',
    '',
    ...a.collections.map((c) => `- interface ${c.interface}, usage page ${c.usagePage} / usage ${c.usage}: ${c.write}`),
    '',
    t ? `Most likely control channel: usage page ${t.usagePage}, usage ${t.usage}, interface ${t.interface} (${t.method} reports of ${t.reportLength + 1} bytes, report id ${h2(t.reportId)}).` : 'No writable vendor collection was found: see the warnings in device-report.md.',
    ...a.warnings.map((w) => `> ${w}`),
    '',
    '## 3. Make the pack',
    '- Simple devices (each setting = one fixed report): `npm run new-device -- --vendor <v> --model <m> --category <c> --vid ' + d.vendorId + ' --pid ' + d.productId + '`.',
    '- Anything else (checksums, request/reply, several settings per report, per-key lighting, custom features): add `--driver script`.',
    '  It writes a complete driver.js template; replace its `0x__` placeholder bytes. Example of a real one: devices/logitech/g815/driver.js.',
    t ? `- Start the transport from: \`{ usagePage: ${t.usagePage}, usage: ${t.usage}, interface: ${t.interface} }\`.` : '',
    '- Mark every unconfirmed command `"inferred": true` / keep `"support": "experimental"`; cite every source in device.json "sources".',
    '',
    '## 4. Confirm on the real device, step by step',
    '- `npm run probe -- --vid ' + d.vendorId + ' --pid ' + d.productId + '` lists the collections; add `--page <usagePage> --usage <usage> --send "<hex bytes>"`',
    '  to send ONE report to a vendor collection and print the replies. Start with read-only requests (version, battery, feature lookup).',
    '- If the device needs "software mode" before it accepts settings (common for lighting), always switch it back on failure and',
    '  on disconnect, or the user is left with dark LEDs or a dead setting. Ask the user to watch the device and say what changed.',
    '- In the app: Settings > Experimental hardware commands on, then the device page; Settings > Diagnostics shows every report sent and every error.',
    '- No dev setup on the user side? Copy the pack folder (`<vendor>/<model>/`) into the folder that *Add a device > Test your pack >',
    '  Open my packs folder* opens, then click *Reload*: the page says whether it loaded or why it was rejected.',
    '  Script packs also need Settings > Experimental commands > "Allow device scripts from user packs".',
    '',
    '## 5. Finish',
    '- `npm run validate:devices`, `npm test`, `npm run typecheck` must pass.',
    '- Never write to usage pages 0x01 (generic desktop) or 0x0C (consumer control). Never add firmware, bootloader or DFU commands.',
    '- Open a pull request with the template and paste `device-report.md` into it.',
    ''
  ].filter((l) => l !== '').join('\n').replace(/\n(## )/g, '\n\n$1');
}

export function openReportFolder(dir: string): void { void shell.openPath(dir); }
