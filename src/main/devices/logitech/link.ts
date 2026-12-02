// HID++ 2.0 transport for Logitech receivers, mice and keyboards.
//
// Only the vendor-defined HID++ control collection is ever opened: usage page 0xFF00-0xFFFF, with a 7-byte
// (report 0x10) or 20-byte (report 0x11) report pair. Generic desktop (0x01), consumer control (0x0c) and any
// page below 0xFF00 are skipped and never written.
//
// Windows: HidD_SetFeature / HidD_GetFeature on the vendor collection (mice and keyboards refuse full read/write
// access, and HID++ 2.0 requests are SET_FEATURE / GET_FEATURE reports). Linux/macOS: node-hid (hidraw) on the
// vendor collection.
//
// Requests are serialised by the driver. A request is retried when the device reports HID++ error 0x05 (busy).
import type { HidInterfaceInfo } from '../driver';
import { hidModule } from '../hid';
import { isBadHandle, win32, win32Error } from '../../system/win32';
import { ERROR_BUSY, FRAME_LONG, FRAME_SHORT, errorFromReply, functionOf, parseFrame, type HidppFrame } from './hidpp';

export const HIDPP_VENDOR_PAGE_MIN = 0xff00;
const GENERIC_RW = 0xc0000000;
const SHARE_RW = 3;
const OPEN_EXISTING = 3;
const RETRIES = 3;
const REPLY_GAP_MS = 12;

/** True for a collection this driver is allowed to open: a vendor page >= 0xFF00. */
export function isVendorCollection(i: HidInterfaceInfo): boolean {
  const page = i.usagePage ?? 0;
  return page >= HIDPP_VENDOR_PAGE_MIN && page <= 0xffff;
}

/** A connected HID++ endpoint. The driver only talks to devices through this. */
export interface HidppLink {
  /** Human-readable endpoint (hidraw path or product name), for logs. */
  readonly endpoint: string;
  /** Send one request frame and wait for its reply (same device index and feature index; error replies included). */
  request(bytes: Uint8Array): Promise<HidppFrame>;
  close(): Promise<void>;
}

/** A reply belongs to a request when it comes from the same device and names the same feature. */
export function matchingReply(req: HidppFrame, reply: HidppFrame | null): HidppFrame | null {
  if (!reply || reply.devIndex !== req.devIndex) return null;
  // HID++ 2.0 error reply: feature index 0xff, then the requested feature index and fnSw.
  if (reply.featureIndex === 0xff) {
    return reply.fnSw === req.featureIndex && reply.params[0] === req.fnSw ? reply : null;
  }
  // HID++ 1.0 register error reply: third byte 0x8f, then the request id and the error (Solaar base.py).
  if (reply.featureIndex === 0x8f) {
    return reply.fnSw === req.featureIndex && reply.params[0] === req.fnSw ? reply : null;
  }
  return reply.featureIndex === req.featureIndex && functionOf(reply.fnSw) === functionOf(req.fnSw) ? reply : null;
}

function isTransient(reply: HidppFrame): boolean {
  return errorFromReply(reply) === ERROR_BUSY;
}

/* ------------------------------------------------------------------------------------------ */
/* Windows                                                                                      */
/* ------------------------------------------------------------------------------------------ */

interface WinCollection { handle: unknown; feature: number; featureLengths: number[] }

function capsOf(h: unknown): { feature: number; featureLengths: number[] } {
  const w = win32()!;
  let feature = 0;
  const featureLengths: number[] = [];
  const pp = [0];
  if (w.HidD_GetPreparsedData(h, pp)) {
    const caps = Buffer.alloc(64);
    // HIDP_CAPS: Usage(2) UsagePage(2) InputReportByteLength(2) OutputReportByteLength(2)
    //           FeatureReportByteLength(2)  -> offsets 0,2,4,6,8
    if ((w.HidP_GetCaps(pp[0], caps) >>> 0) === 0x00110000) {
      const len = caps.readUInt16LE(8);
      if (len > 0) { feature = len; featureLengths.push(len); }
    }
    w.HidD_FreePreparsedData(pp[0]);
  }
  return { feature, featureLengths };
}

function openWindowsPath(path: string): WinCollection | null {
  const w = win32();
  if (!w) throw new Error(`Win32 HID API unavailable: ${win32Error()}`);
  let h = w.CreateFileW(path, GENERIC_RW, SHARE_RW, null, OPEN_EXISTING, 0, 0);
  if (isBadHandle(h)) h = w.CreateFileW(path, 0, SHARE_RW, null, OPEN_EXISTING, 0, 0);
  if (isBadHandle(h)) return null;
  return { handle: h, ...capsOf(h) };
}

class WinFeatureLink implements HidppLink {
  readonly endpoint: string;
  constructor(private vendor: WinCollection, endpoint: string) { this.endpoint = endpoint; }
  async request(bytes: Uint8Array): Promise<HidppFrame> {
    const w = win32()!;
    const req = parseFrame(bytes);
    if (!req) throw new Error('HID++: request frame too short');
    const len = bytes[0] === 0x11 ? FRAME_LONG : FRAME_SHORT;
    // The collection must offer a feature report of this length (7 or 20 bytes).
    const buf = Buffer.alloc(this.vendor.feature || len);
    for (let attempt = 0; attempt < RETRIES; attempt++) {
      if (!w.HidD_SetFeature(this.vendor.handle, Buffer.from(bytes), bytes.length)) throw new Error('HID++: SET_FEATURE rejected by the device');
      for (let i = 0; i < RETRIES; i++) {
        buf.fill(0);
        buf[0] = bytes[0];
        if (!w.HidD_GetFeature(this.vendor.handle, buf, buf.length)) break;
        const r = matchingReply(req, parseFrame(buf.subarray(0, len)));
        if (r && !isTransient(r)) return r;
      }
      await new Promise((r) => setTimeout(r, REPLY_GAP_MS * (attempt + 1)));
    }
    throw new Error(`HID++: no reply to feature 0x${req.featureIndex.toString(16)} fn ${functionOf(req.fnSw)}`);
  }
  async close(): Promise<void> {
    try { win32()?.CloseHandle(this.vendor.handle); } catch { /* ignore */ }
  }
}

/** The subset of node-hid's HIDAsync device this transport uses. */
interface HidDevice { write(bytes: Buffer): Promise<unknown>; read(timeoutMs?: number): Promise<Buffer | undefined>; close(): Promise<void> }

class HidNodeLink implements HidppLink {
  readonly endpoint: string;
  constructor(private dev: HidDevice, endpoint: string) { this.endpoint = endpoint; }
  async request(bytes: Uint8Array): Promise<HidppFrame> {
    const req = parseFrame(bytes);
    if (!req) throw new Error('HID++: request frame too short');
    for (let attempt = 0; attempt < RETRIES; attempt++) {
      await this.dev.write(Buffer.from(bytes));
      for (let i = 0; i < RETRIES; i++) {
        let r: Buffer | undefined;
        try { r = await this.dev.read(REPLY_GAP_MS * 4); } catch { r = undefined; }
        if (!r) break;
        const reply = matchingReply(req, parseFrame(r));
        if (reply && !isTransient(reply)) return reply;
      }
      await new Promise((r) => setTimeout(r, REPLY_GAP_MS * (attempt + 1)));
    }
    throw new Error(`HID++: no reply to feature 0x${req.featureIndex.toString(16)} fn ${functionOf(req.fnSw)}`);
  }
  async close(): Promise<void> { try { await this.dev.close(); } catch { /* ignore */ } }
}

function hasHidppFeatureReport(c: WinCollection): boolean {
  return c.feature === FRAME_LONG || c.feature === FRAME_SHORT;
}

/** Open the HID++ control collection of a Logitech receiver / wired device on Windows (feature reports only). */
async function openWindows(ifaces: HidInterfaceInfo[]): Promise<HidppLink> {
  const vendor = ifaces.filter(isVendorCollection);
  if (!vendor.length) throw new Error('HID++: no vendor collection (usage page 0xFF00-0xFFFF) on this device');
  for (const p of vendor) {
    let c: WinCollection | null = null;
    try { c = openWindowsPath(p.path); } catch { c = null; }
    if (!c) continue;
    if (hasHidppFeatureReport(c)) return new WinFeatureLink(c, p.product ?? p.path);
    win32()!.CloseHandle(c.handle);
  }
  throw new Error('HID++: the vendor collection has no 7- or 20-byte feature report (is another app holding the device?)');
}

/* ------------------------------------------------------------------------------------------ */
/* Linux / macOS                                                                               */
/* ------------------------------------------------------------------------------------------ */

async function openHidraw(ifaces: HidInterfaceInfo[], iface: number | null): Promise<HidppLink> {
  const hid = hidModule();
  if (!hid) throw new Error('node-hid unavailable');
  const vendor = ifaces.filter(isVendorCollection);
  const target = vendor.find((i) => iface !== null && i.interface === iface) ?? vendor[0];
  if (!target) throw new Error('HID++: no vendor collection (usage page 0xFF00-0xFFFF) on this device');
  const dev = await hid.HIDAsync.open(target.path);
  return new HidNodeLink(dev, target.path);
}

/** Open the HID++ control collection. Generic-desktop and consumer-control collections are never opened. */
export async function openHidppLink(ifaces: HidInterfaceInfo[], iface: number | null): Promise<HidppLink> {
  if (process.platform === 'win32') return openWindows(ifaces);
  return openHidraw(ifaces, iface);
}
