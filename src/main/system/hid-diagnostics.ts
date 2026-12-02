// Read-only HID diagnostics.
//
// Lists every HID top-level collection for a VID/PID together with its
// capabilities (usage pages, report IDs, report sizes, value/button fields and
// link collections), reconstructed from the Windows HID parser
// (HidD_GetPreparsedData / HidP_* in hid.dll).
//
// SAFETY: the device handle is opened with desired access 0 ("query only").
// With that access Windows does not allow reads or writes at all, so no input,
// output or feature report is ever exchanged with the device.
import type { HidCollectionInfo, HidDiagnostics, HidFieldInfo } from '../../shared/types';
import { detectCategory } from '../devices/category';
import { hidModule } from '../devices/hid';
import { isBadHandle, utf16, win32, win32Error } from './win32';

const OPEN_EXISTING = 3;
const FILE_SHARE_READ_WRITE = 3;
const HIDP_STATUS_SUCCESS = 0x00110000;
const REPORT_TYPES = [['input', 0], ['output', 1], ['feature', 2]] as const;
const CAPS_STRUCT = 72;

function hex4(n: number): string { return `0x${n.toString(16).padStart(4, '0')}`; }

function parseValueCaps(buf: Buffer, count: number, kind: HidFieldInfo['report']): HidFieldInfo[] {
  const out: HidFieldInfo[] = [];
  for (let i = 0; i < count; i++) {
    const o = i * CAPS_STRUCT;
    const isRange = buf[o + 12] !== 0;
    out.push({
      report: kind, field: 'value',
      usagePage: hex4(buf.readUInt16LE(o)), reportId: buf[o + 2],
      linkCollection: buf.readUInt16LE(o + 6),
      usage: isRange ? `${hex4(buf.readUInt16LE(o + 56))}..${hex4(buf.readUInt16LE(o + 58))}` : hex4(buf.readUInt16LE(o + 56)),
      bitSize: buf.readUInt16LE(o + 18), reportCount: buf.readUInt16LE(o + 20),
      logicalMin: buf.readInt32LE(o + 40), logicalMax: buf.readInt32LE(o + 44),
      absolute: buf[o + 15] !== 0
    });
  }
  return out;
}

function parseButtonCaps(buf: Buffer, count: number, kind: HidFieldInfo['report']): HidFieldInfo[] {
  const out: HidFieldInfo[] = [];
  for (let i = 0; i < count; i++) {
    const o = i * CAPS_STRUCT;
    const isRange = buf[o + 12] !== 0;
    out.push({
      report: kind, field: 'button',
      usagePage: hex4(buf.readUInt16LE(o)), reportId: buf[o + 2],
      linkCollection: buf.readUInt16LE(o + 6),
      usage: isRange ? `${hex4(buf.readUInt16LE(o + 56))}..${hex4(buf.readUInt16LE(o + 58))}` : hex4(buf.readUInt16LE(o + 56)),
      bitSize: 1, reportCount: buf.readUInt16LE(o + 16), logicalMin: 0, logicalMax: 1,
      absolute: buf[o + 15] !== 0
    });
  }
  return out;
}

const COLLECTION_TYPES: Record<number, string> = { 0: 'physical', 1: 'application', 2: 'logical', 3: 'report', 4: 'named array', 5: 'usage switch', 6: 'usage modifier' };

function inspectPath(path: string): Omit<HidCollectionInfo, 'path' | 'interface' | 'usagePage' | 'usage' | 'product'> {
  const w = win32();
  if (!w) return { error: `Win32 HID API unavailable: ${win32Error() ?? 'unknown'}` };
  const h = w.CreateFileW(path, 0 /* query-only access: no reads/writes possible */, FILE_SHARE_READ_WRITE, null, OPEN_EXISTING, 0, 0);
  if (isBadHandle(h)) return { error: 'could not open collection for query (access denied or removed)' };
  try {
    const pstr = Buffer.alloc(512);
    const productString = w.HidD_GetProductString(h, pstr, 512) ? utf16(pstr) : undefined;
    const ppOut = [0];
    if (!w.HidD_GetPreparsedData(h, ppOut)) return { error: 'HidD_GetPreparsedData failed', productString };
    const pp = ppOut[0];
    try {
      const caps = Buffer.alloc(64);
      if ((w.HidP_GetCaps(pp, caps) >>> 0) !== HIDP_STATUS_SUCCESS) return { error: 'HidP_GetCaps failed', productString };
      const u16 = (i: number) => caps.readUInt16LE(i);
      const lengths = { input: u16(4), output: u16(6), feature: u16(8) };
      // after Reserved[17] (offset 10..43): NumberLinkCollectionNodes @44, then per-type counts
      const nodesCount = u16(44);
      const counts = {
        input: { button: u16(46), value: u16(48) },
        output: { button: u16(52), value: u16(54) },
        feature: { button: u16(58), value: u16(60) }
      };
      const fields: HidFieldInfo[] = [];
      for (const [kind, type] of REPORT_TYPES) {
        const c = counts[kind];
        if (c.value) {
          const buf = Buffer.alloc(CAPS_STRUCT * c.value); const len = [c.value];
          if ((w.HidP_GetValueCaps(type, buf, len, pp) >>> 0) === HIDP_STATUS_SUCCESS) fields.push(...parseValueCaps(buf, len[0], kind));
        }
        if (c.button) {
          const buf = Buffer.alloc(CAPS_STRUCT * c.button); const len = [c.button];
          if ((w.HidP_GetButtonCaps(type, buf, len, pp) >>> 0) === HIDP_STATUS_SUCCESS) fields.push(...parseButtonCaps(buf, len[0], kind));
        }
      }
      const collections: HidCollectionInfo['collections'] = [];
      if (nodesCount) {
        const NODE = 24; // x64 layout incl. PVOID UserContext
        const buf = Buffer.alloc(NODE * nodesCount); const len = [nodesCount];
        if ((w.HidP_GetLinkCollectionNodes(buf, len, pp) >>> 0) === HIDP_STATUS_SUCCESS) {
          for (let i = 0; i < len[0]; i++) {
            const o = i * NODE;
            collections.push({
              index: i, usage: hex4(buf.readUInt16LE(o)), usagePage: hex4(buf.readUInt16LE(o + 2)),
              parent: buf.readUInt16LE(o + 4), type: COLLECTION_TYPES[buf[o + 12]] ?? String(buf[o + 12])
            });
          }
        }
      }
      const reportIds = [...new Set(fields.map((f) => f.reportId))].sort((a, b) => a - b);
      return {
        productString, reportLengths: lengths, reportIds, fields, collections,
        descriptorNote: 'Reconstructed from the Windows HID parser (preparsed data). Raw descriptor bytes are not exposed by Windows without a kernel-mode driver.'
      };
    } finally {
      w.HidD_FreePreparsedData(pp);
    }
  } finally {
    w.CloseHandle(h);
  }
}

export async function hidDiagnostics(vendorId: number, productId: number): Promise<HidDiagnostics> {
  const hid = hidModule();
  if (!hid) return { vendorId, productId, at: Date.now(), interfaces: [], error: 'node-hid unavailable' };
  const list = (await hid.devicesAsync()).filter((d) => d.vendorId === vendorId && d.productId === productId);
  const interfaces: HidCollectionInfo[] = list.map((d) => ({
    path: d.path ?? '',
    interface: d.interface,
    usagePage: d.usagePage !== undefined ? hex4(d.usagePage) : null,
    usage: d.usage !== undefined ? hex4(d.usage) : null,
    product: d.product ?? '',
    ...(process.platform === 'win32' && d.path ? inspectPath(d.path) : { error: 'capability query only implemented on Windows' })
  }));
  const suggestedCategory = detectCategory(list.map((d) => ({ interface: d.interface, usagePage: d.usagePage, usage: d.usage, product: d.product })));
  return { vendorId, productId, at: Date.now(), interfaces, readOnly: true, suggestedCategory };
}
