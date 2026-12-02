// Feature-report transport for SinoWealth mice.
//
// Windows splits the vendor interface into one HID collection per report: the 520-byte config report
// (id 0x04) and the 6-byte command report (id 0x05) live on different paths. node-hid's Windows backend
// fails or truncates the 520-byte GET_FEATURE, so on Windows we call HidD_GetFeature/HidD_SetFeature
// directly with the exact length from HidP_GetCaps. Elsewhere (Linux hidraw) one node carries both
// reports and node-hid works.
//
// SAFETY: only collections on a vendor-defined usage page (>= 0xff00) are ever opened on Windows.
import type { HidInterfaceInfo } from '../driver';
import { hidModule } from '../hid';
import { isBadHandle, win32, win32Error } from '../../system/win32';
import { SINO } from './config';

export interface SinoLink {
  /** Send a 6-byte command report (id 0x05). */
  command(bytes: Uint8Array): Promise<void>;
  /** GET_FEATURE of the 6-byte command report; returns the 6-byte reply starting with the report id. */
  readCommand(): Promise<Uint8Array>;
  /** GET_FEATURE of the config report; returns 520 bytes starting with the report id. */
  readConfig(): Promise<Uint8Array>;
  /** SET_FEATURE of the full 520-byte config report. */
  writeConfig(bytes: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

const GENERIC_RW = 0xc0000000;
const SHARE_RW = 3;
const OPEN_EXISTING = 3;
const HIDP_STATUS_SUCCESS = 0x00110000;

const isVendorPage = (i: HidInterfaceInfo) => (i.usagePage ?? 0) >= 0xff00;

class WinLink implements SinoLink {
  constructor(private cfg: unknown, private cmd: unknown) {}
  private w() { const w = win32(); if (!w) throw new Error(`Win32 HID API unavailable: ${win32Error()}`); return w; }
  async command(bytes: Uint8Array): Promise<void> {
    const buf = Buffer.from(bytes);
    if (!this.w().HidD_SetFeature(this.cmd, buf, buf.length)) throw new Error('command report rejected by the mouse');
  }
  async readCommand(): Promise<Uint8Array> {
    const buf = Buffer.alloc(SINO.cmdSize);
    buf[0] = SINO.reportCmd;
    if (!this.w().HidD_GetFeature(this.cmd, buf, buf.length)) throw new Error('command read failed');
    return new Uint8Array(buf);
  }
  async readConfig(): Promise<Uint8Array> {
    const buf = Buffer.alloc(SINO.configReportSize);
    buf[0] = SINO.reportConfig;
    if (!this.w().HidD_GetFeature(this.cfg, buf, buf.length)) throw new Error('config read failed');
    return new Uint8Array(buf);
  }
  async writeConfig(bytes: Uint8Array): Promise<void> {
    const buf = Buffer.from(bytes);
    if (buf.length !== SINO.configReportSize) throw new Error('config write must be 520 bytes');
    if (!this.w().HidD_SetFeature(this.cfg, buf, buf.length)) throw new Error('config write rejected by the mouse');
  }
  async close(): Promise<void> {
    const w = win32();
    for (const h of [this.cfg, this.cmd]) { try { w?.CloseHandle(h); } catch { /* ignore */ } }
  }
}

/** Feature report length (incl. report id) of a collection, or null if it cannot be opened. */
function openWithFeatureLength(path: string): { handle: unknown; featureLength: number } | null {
  const w = win32();
  if (!w) return null;
  const h = w.CreateFileW(path, GENERIC_RW, SHARE_RW, null, OPEN_EXISTING, 0, 0);
  if (isBadHandle(h)) return null;
  const pp = [0];
  let featureLength = 0;
  if (w.HidD_GetPreparsedData(h, pp)) {
    const caps = Buffer.alloc(64);
    if ((w.HidP_GetCaps(pp[0], caps) >>> 0) === HIDP_STATUS_SUCCESS) featureLength = caps.readUInt16LE(8);
    w.HidD_FreePreparsedData(pp[0]);
  }
  return { handle: h, featureLength };
}

function openWindows(ifaces: HidInterfaceInfo[]): SinoLink {
  let cfg: unknown = null, cmd: unknown = null;
  const w = win32();
  if (!w) throw new Error(`Win32 HID API unavailable: ${win32Error()}`);
  for (const i of ifaces.filter(isVendorPage)) {
    const o = openWithFeatureLength(i.path);
    if (!o) continue;
    if (!cfg && o.featureLength === SINO.configReportSize) cfg = o.handle;
    else if (!cmd && o.featureLength === SINO.cmdSize) cmd = o.handle;
    else w.CloseHandle(o.handle);
  }
  if (!cfg || !cmd) {
    for (const h of [cfg, cmd]) if (h) w.CloseHandle(h);
    throw new Error('SinoWealth config/command collections not found (is another app holding the mouse?)');
  }
  return new WinLink(cfg, cmd);
}

async function openHidraw(ifaces: HidInterfaceInfo[], iface: number): Promise<SinoLink> {
  const hid = hidModule();
  if (!hid) throw new Error('node-hid unavailable');
  const target = ifaces.find((i) => i.interface === iface);
  if (!target) throw new Error(`HID interface ${iface} not found`);
  const dev = await hid.HIDAsync.open(target.path);
  return {
    command: async (b) => { await dev.sendFeatureReport(Buffer.from(b)); },
    readCommand: async () => {
      const r = await dev.getFeatureReport(SINO.reportCmd, SINO.cmdSize);
      const out = new Uint8Array(SINO.cmdSize);
      out.set(r.subarray(0, SINO.cmdSize));
      return out;
    },
    readConfig: async () => {
      const r = await dev.getFeatureReport(SINO.reportConfig, SINO.configReportSize);
      const out = new Uint8Array(SINO.configReportSize);
      out.set(r.subarray(0, SINO.configReportSize));
      return out;
    },
    writeConfig: async (b) => { await dev.sendFeatureReport(Buffer.from(b)); },
    close: async () => { try { await dev.close(); } catch { /* ignore */ } }
  };
}

export async function openSinoLink(ifaces: HidInterfaceInfo[], iface: number): Promise<SinoLink> {
  return process.platform === 'win32' ? openWindows(ifaces) : openHidraw(ifaces, iface);
}
