// The only way a script plugin reaches hardware. Enforces the AGENTS.md safety rules whatever the plugin does:
//   * only a vendor-defined HID collection (usage page 0xFF00-0xFFFF) is opened, never 0x01 / 0x0C or a denied page;
//   * the per-vendor write gate (e.g. Razer) applies to every write, including connect/read status queries;
//   * writes made while applying a setting or running an action also need Experimental mode (unless the pack is verified);
//   * every byte is an integer 0-255, reports are at most 1024 bytes, and writes are spaced (>= 2 ms).
import type { HidInterfaceInfo } from '../driver';
import { FORBIDDEN_WRITE_PAGES, VENDOR_PAGE_MIN, gateMessage, vendorAllowed } from '../driver';
import type { PluginTransport } from './api';

export const MAX_REPORT = 1024;
const MIN_GAP_MS = 2;

/** Minimal HID handle the broker needs (node-hid HIDAsync satisfies it; tests pass a fake). */
export interface RawHid {
  write(data: number[] | Buffer): Promise<number>;
  sendFeatureReport(data: number[] | Buffer): Promise<number>;
  getFeatureReport(reportId: number, length: number): Promise<Buffer>;
  on(event: 'data', l: (b: Buffer) => void): unknown;
  on(event: 'error', l: (e: Error) => void): unknown;
  close(): Promise<void> | void;
}
export type HidOpener = (path: string) => Promise<RawHid>;

export type Phase = 'query' | 'write';

export interface BrokerPolicy {
  vendorId: number;
  /** Pack support level; "verified" packs may write without Experimental mode. */
  verified: boolean;
  experimental: () => boolean;
  vendorWritesAllowed?: (vendorId: number) => boolean;
}

/** Collection the plugin may open, or null. Pure; exported for tests and the validator. */
export function pickPluginInterface(t: PluginTransport, ifaces: HidInterfaceInfo[]): HidInterfaceInfo | null {
  if (!Number.isInteger(t.usagePage) || t.usagePage < VENDOR_PAGE_MIN || t.usagePage > 0xffff) return null;
  const ok = ifaces.filter((i) => i.usagePage !== undefined && i.usagePage >= VENDOR_PAGE_MIN && !FORBIDDEN_WRITE_PAGES.includes(i.usagePage)
    && !(t.denyUsagePages ?? []).includes(i.usagePage) && i.usagePage === t.usagePage && (t.usage === undefined || i.usage === t.usage));
  return ok.find((i) => t.interface === undefined || i.interface === t.interface) ?? ok[0] ?? null;
}

function toBytes(data: number[] | Uint8Array, what: string): number[] {
  if (!data || typeof (data as ArrayLike<number>).length !== 'number') throw new Error(`${what}: expected an array of bytes`);
  const arr = Array.from(data as ArrayLike<number>);
  if (arr.length < 1 || arr.length > MAX_REPORT) throw new Error(`${what}: ${arr.length} bytes (1-${MAX_REPORT} allowed)`);
  for (const b of arr) if (!Number.isInteger(b) || b < 0 || b > 255) throw new Error(`${what}: ${String(b)} is not a byte`);
  return arr;
}

export class HidBroker {
  private dev: RawHid | null = null;
  private lastWrite = 0;
  private waiters: Array<{ match: (r: Uint8Array) => boolean; resolve: (r: Uint8Array | null) => void }> = [];
  /** Current plugin phase, set by the script driver around each hook call. */
  phase: Phase = 'query';
  onReport: (r: Uint8Array) => void = () => undefined;
  onError: (m: string) => void = () => undefined;
  readonly sent: string[] = [];

  constructor(private policy: BrokerPolicy, private opener: HidOpener) {}

  get isOpen(): boolean { return this.dev !== null; }

  async open(t: PluginTransport, ifaces: HidInterfaceInfo[]): Promise<HidInterfaceInfo> {
    const iface = pickPluginInterface(t, ifaces);
    if (!iface) throw new Error(`no vendor HID collection matches usage page 0x${(t.usagePage ?? 0).toString(16)}${t.usage !== undefined ? ` usage 0x${t.usage.toString(16)}` : ''}`);
    const dev = await this.opener(iface.path);
    dev.on('data', (b: Buffer) => {
      const r = new Uint8Array(b);
      const i = this.waiters.findIndex((w) => { try { return w.match(r); } catch { return false; } });
      if (i >= 0) { const [w] = this.waiters.splice(i, 1); w.resolve(r); return; }
      this.onReport(r);
    });
    dev.on('error', (e: Error) => this.onError(e.message));
    this.dev = dev;
    return iface;
  }

  async close(): Promise<void> {
    const d = this.dev;
    this.dev = null;
    for (const w of this.waiters.splice(0)) w.resolve(null);
    try { await d?.close(); } catch { /* ignore */ }
  }

  /** Why a write is refused right now, or null. The vendor gate applies in every phase; Experimental only to writes. */
  writeBlock(): string | null {
    const p = this.policy;
    if (!vendorAllowed(p.vendorId, p.vendorWritesAllowed)) return gateMessage(p.vendorId);
    if (this.phase !== 'write') return null;
    if (!p.verified && !p.experimental()) return 'Experimental mode is off: setting commands are not sent';
    return null;
  }

  private async beforeWrite(what: string): Promise<RawHid> {
    if (!this.dev) throw new Error('device not open');
    const why = this.writeBlock();
    if (why) throw new BlockedWrite(why);
    const wait = this.lastWrite + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    void what;
    return this.dev;
  }

  async write(data: number[] | Uint8Array): Promise<void> {
    const bytes = toBytes(data, 'hid.write');
    const d = await this.beforeWrite('write');
    await d.write(bytes);
    this.lastWrite = Date.now();
    this.sent.push(`out ${hexs(bytes)}`);
  }

  async sendFeature(data: number[] | Uint8Array): Promise<void> {
    const bytes = toBytes(data, 'hid.sendFeature');
    const d = await this.beforeWrite('feature');
    await d.sendFeatureReport(bytes);
    this.lastWrite = Date.now();
    this.sent.push(`feat ${hexs(bytes)}`);
  }

  /** Reading a feature report changes nothing, so it is allowed in every phase. */
  async getFeature(reportId: number, length: number): Promise<Uint8Array> {
    if (!this.dev) throw new Error('device not open');
    if (!Number.isInteger(reportId) || reportId < 0 || reportId > 255) throw new Error('hid.getFeature: bad report id');
    if (!Number.isInteger(length) || length < 1 || length > MAX_REPORT) throw new Error(`hid.getFeature: length 1-${MAX_REPORT}`);
    return new Uint8Array(await this.dev.getFeatureReport(reportId, length));
  }

  async request(data: number[] | Uint8Array, opts: { match?: number[] | ((r: Uint8Array) => boolean); timeoutMs?: number; feature?: boolean } = {}): Promise<Uint8Array | null> {
    const m = opts.match;
    const match = typeof m === 'function' ? m : Array.isArray(m) ? (r: Uint8Array) => m.every((b, i) => r[i] === b) : () => true;
    const timeout = Math.max(10, Math.min(5000, Number(opts.timeoutMs) || 500));
    const got = new Promise<Uint8Array | null>((resolve) => {
      const w = { match, resolve };
      this.waiters.push(w);
      setTimeout(() => { const i = this.waiters.indexOf(w); if (i >= 0) { this.waiters.splice(i, 1); resolve(null); } }, timeout);
    });
    if (opts.feature) await this.sendFeature(data); else await this.write(data);
    return got;
  }
}

/** Thrown when a write is held back by a gate; the driver turns it into a "deferred" result, not an error. */
export class BlockedWrite extends Error {}

const hexs = (b: number[]) => b.slice(0, 24).map((x) => x.toString(16).padStart(2, '0')).join(' ');
