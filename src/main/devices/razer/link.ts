// Transport for the Razer 90-byte protocol.
//
// SAFETY EXCEPTION (approved by the project owner, 2026-11-30): Razer mice and keyboards take their
// control commands as FEATURE reports on the generic-desktop collection (usage page 0x01), the page
// Periphy otherwise never writes. This file is the only place allowed to do that, and only:
//   * for vendor 0x1532 (Razer);
//   * with SET_FEATURE / GET_FEATURE of report id 0 carrying exactly one 90-byte frame;
//   * never output or input reports, never device-mode / firmware commands (see report.isForbidden);
//   * only after the caller has checked Experimental mode AND "Allow Razer device writes".
import type { HidInterfaceInfo } from '../driver';
import { hidModule } from '../hid';
import { isBadHandle, win32, win32Error } from '../../system/win32';
import { REPORT_SIZE, buildReport, isForbidden, parseReply, type RazerCommand, type RazerReply } from './report';

export const RAZER_VID = 0x1532;
/** Feature report length incl. the report-id byte. */
const FEATURE_LEN = REPORT_SIZE + 1;
const GENERIC_RW = 0xc0000000;
const SHARE_RW = 3;
const OPEN_EXISTING = 3;
const HIDP_STATUS_SUCCESS = 0x00110000;
const REPLY_DELAY_MS = 2;
const RETRIES = 5;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface RawLink { set(frame: Uint8Array): Promise<void>; get(): Promise<Uint8Array>; close(): Promise<void> }

export interface RazerLink {
  /** Send one command and return the matching reply (retries while the device reports busy). */
  request(c: RazerCommand): Promise<RazerReply>;
  close(): Promise<void>;
}

function withId(frame: Uint8Array): Buffer {
  const b = Buffer.alloc(FEATURE_LEN);
  b.set(frame, 1);
  return b;
}

function openWindows(ifaces: HidInterfaceInfo[]): RawLink {
  const w = win32();
  if (!w) throw new Error(`Win32 HID API unavailable: ${win32Error()}`);
  for (const i of ifaces) {
    // Mouse/keyboard collections refuse read/write access; feature reports still work with a query handle.
    let h = w.CreateFileW(i.path, GENERIC_RW, SHARE_RW, null, OPEN_EXISTING, 0, 0);
    if (isBadHandle(h)) h = w.CreateFileW(i.path, 0, SHARE_RW, null, OPEN_EXISTING, 0, 0);
    if (isBadHandle(h)) continue;
    let featureLength = 0;
    const pp = [0];
    if (w.HidD_GetPreparsedData(h, pp)) {
      const caps = Buffer.alloc(64);
      if ((w.HidP_GetCaps(pp[0], caps) >>> 0) === HIDP_STATUS_SUCCESS) featureLength = caps.readUInt16LE(8);
      w.HidD_FreePreparsedData(pp[0]);
    }
    if (featureLength !== FEATURE_LEN) { w.CloseHandle(h); continue; }
    return {
      async set(frame) { const b = withId(frame); if (!w.HidD_SetFeature(h, b, b.length)) throw new Error('Razer: SET_FEATURE rejected'); },
      async get() { const b = Buffer.alloc(FEATURE_LEN); if (!w.HidD_GetFeature(h, b, b.length)) throw new Error('Razer: GET_FEATURE failed'); return new Uint8Array(b.subarray(1)); },
      async close() { try { w.CloseHandle(h); } catch { /* ignore */ } }
    };
  }
  throw new Error('Razer: no HID collection with a 90-byte feature report (device busy or not a 90-byte Razer device)');
}

async function openHidraw(ifaces: HidInterfaceInfo[], iface: number | null): Promise<RawLink> {
  const hid = hidModule();
  if (!hid) throw new Error('node-hid unavailable');
  const target = ifaces.find((i) => iface === null || i.interface === iface) ?? ifaces[0];
  if (!target) throw new Error('Razer: no HID interface');
  const dev = await hid.HIDAsync.open(target.path);
  return {
    async set(frame) { await dev.sendFeatureReport(withId(frame)); },
    async get() { const r = await dev.getFeatureReport(0, FEATURE_LEN); return new Uint8Array(r.length > REPORT_SIZE ? r.subarray(r.length - REPORT_SIZE) : r); },
    async close() { try { await dev.close(); } catch { /* ignore */ } }
  };
}

/** Wrap a raw transport with framing, transaction ids and retries. Exported for tests. */
export function razerLink(raw: RawLink, transactionId: number): RazerLink {
  return {
    async request(c) {
      if (isForbidden(c)) throw new Error(`Razer: command ${c.cls.toString(16)}/${c.id.toString(16)} is not allowed`);
      const frame = buildReport(transactionId, c);
      await raw.set(frame);
      for (let i = 0; i < RETRIES; i++) {
        await sleep(REPLY_DELAY_MS * (i + 1));
        const reply = parseReply(await raw.get());
        if (reply.status === 'busy' || reply.status === 'new') continue;
        if (reply.cls !== c.cls || reply.id !== c.id) continue;
        if (reply.status !== 'ok') throw new Error(`Razer: command ${c.cls.toString(16)}/${c.id.toString(16)} ${reply.status}`);
        return reply;
      }
      throw new Error(`Razer: no reply to ${c.cls.toString(16)}/${c.id.toString(16)}`);
    },
    close: () => raw.close()
  };
}

export async function openRazerLink(vendorId: number, ifaces: HidInterfaceInfo[], transactionId: number, iface: number | null): Promise<RazerLink> {
  if (vendorId !== RAZER_VID) throw new Error('Razer link refused: not a Razer device');
  const raw = process.platform === 'win32' ? openWindows(ifaces) : await openHidraw(ifaces, iface);
  return razerLink(raw, transactionId);
}
