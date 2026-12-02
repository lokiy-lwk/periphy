/**
 * In-process fake HID transport for tests that must not touch hardware.
 *
 * Layers:
 *  - `FakeHidTransport` enumerates `HidInterfaceInfo` records (node-hid `devices()` shape) and opens handles
 *    by path. Paths are logical strings; nothing OS-specific is involved.
 *  - `FakeHidDevice` is a node-hid `HIDAsync` look-alike: `write`, `read`, `on('data')`, `on('error')`, `close`.
 *    It also satisfies the plugin broker's `RawHid` (`write`, `sendFeatureReport`, `getFeatureReport`, `on`, `close`).
 *  - `FakeHidppLink` adapts a device to the Logitech `HidppLink` request/reply contract (write, then read the
 *    matching reply). It is what `LogitechHidppDriver`'s opener returns in tests.
 *
 * Scripting:
 *  - `onHidpp(key, responder)` answers HID++ 2.0 frames. The key matches any subset of report id (0x10/0x11),
 *    device index, feature index and function; the most specific rule wins and later rules win ties. A responder
 *    returns `{ params }`, `{ bytes }` (a complete reply frame), an array (reply parameters), or `null` for no
 *    reply. Replies default to the request's device index, feature index, function and report length, so a short
 *    request gets a 7-byte short reply and a long request gets a 20-byte long reply unless `long` is set.
 *  - `onRawReport(reportId, responder)` answers non-HID++ writes (vendor reports); the reply bytes are emitted
 *    as a `data` event, which is how the plugin broker consumes them.
 *  - `onFeatureReport(reportId, responder)` supplies `getFeatureReport` bytes for vendor/Windows feature paths.
 *  - `scriptFeatureIndexes()` scripts the HID++ root lookup (feature index 0, function 0) from a feature-id map and
 *    answers unknown features with the standard "feature not supported" (0x0b) error reply.
 *  - `mode` = `'disconnected'` makes every I/O call reject; `'io-error'` rejects writes while recording them.
 *    `emitError()` pushes an asynchronous error to `on('error')` listeners for callers that need one.
 *
 * Every outbound report is recorded in `reports` (including failed attempts, with `error`). `serializeReports()`
 * and `hexBytes()` produce stable strings for assertions.
 *
 * These helpers import only pure modules (HID++ framing/decoding), never `node-hid`, Electron or Win32.
 */
import type { HidInterfaceInfo } from '../../src/main/devices/driver';
import type { RawHid } from '../../src/main/devices/plugins/hid-broker';
import type { HidppLink } from '../../src/main/devices/logitech/link';
import {
  FRAME_LONG,
  FRAME_SHORT,
  PAYLOAD_SHORT,
  REPORT_LONG,
  REPORT_SHORT,
  functionOf,
  parseFrame,
  swIdOf,
  type HidppFrame
} from '../../src/main/devices/logitech/hidpp';

/** HID++ error code "feature not supported" (libratbag hidpp20.h / Solaar exceptions.py). */
export const HIDPP_ERROR_ABSENT_FEATURE = 0x0b;

export type FakeHidMode = 'ok' | 'disconnected' | 'io-error';
export type FakeHidReportKind = 'write' | 'feature';

/** One outbound report, as delivered (or attempted) by the fake device. */
export interface FakeHidReport {
  kind: FakeHidReportKind;
  bytes: number[];
  /** Reply bytes the script produced, when any. */
  reply?: number[];
  /** Set when the call was refused by the harness (disconnected, I/O error, closed). */
  error?: string;
}

/** Which HID++ requests a rule answers. Omitted fields are wildcards. */
export interface HidppRequestKey {
  reportId?: number;
  deviceIndex?: number;
  featureIndex?: number;
  fn?: number;
}

/** A HID++ reply. `bytes` is a complete frame; `params` is padded to the chosen report length. */
export interface HidppReplySpec {
  params?: ArrayLike<number>;
  bytes?: ArrayLike<number>;
  deviceIndex?: number;
  featureIndex?: number;
  fn?: number;
  /** Full third header byte (function << 4 | swId); overrides `fn`/`swId`. Error replies echo a feature index here. */
  fnSw?: number;
  swId?: number;
  /** Force a 20-byte reply even when the request was short and `params` fits 3 bytes. */
  long?: boolean;
}

/**
 * Answers one HID++ request. Return an array to use it as reply parameters, `{ bytes }` for a complete frame,
 * `{ params }` for parameters, or `null`/`undefined` to stay silent (the caller sees a read timeout).
 */
export type HidppResponder = (req: Readonly<HidppFrame>) => HidppReplySpec | ArrayLike<number> | null | undefined;

/** Answers a non-HID++ written report; returned bytes are emitted as a `data` event. */
export type RawReportResponder = (bytes: Readonly<Uint8Array>) => ArrayLike<number> | null | undefined;

/** Supplies a feature report for `getFeatureReport(reportId, length)`. */
export type FeatureResponder = (reportId: number, length: number) => ArrayLike<number> | null | undefined;

export interface FakeHidDeviceOptions {
  /** How long `read()` waits for a reply before resolving `undefined`. Default 10 ms. */
  readTimeoutMs?: number;
  /** Default endpoint label used by `FakeHidppLink`. Defaults to the interface product or path. */
  endpoint?: string;
}

interface HidppRule {
  key: HidppRequestKey;
  responder: HidppResponder;
  order: number;
}

interface RawRule {
  reportId: number;
  responder: RawReportResponder;
}

interface FeatureRule {
  reportId: number;
  responder: FeatureResponder;
}

/** Error reply: feature index 0xff, the requested feature index as the third header byte, then
 *  [requested fnSw, error code] (Solaar base.py, libratbag hidpp20_request_command_allow_error). */
export function hidppErrorReply(req: Readonly<HidppFrame>, code: number): HidppReplySpec {
  return { featureIndex: 0xff, fnSw: req.featureIndex, params: [req.fnSw, code] };
}

function toBytes(data: ArrayLike<number>, what: string): number[] {
  const out = Array.from(data);
  for (const b of out) {
    if (!Number.isInteger(b) || b < 0 || b > 0xff) throw new Error(`${what}: ${String(b)} is not a byte`);
  }
  return out;
}

function normalizeReply(reply: HidppReplySpec | ArrayLike<number> | null | undefined): HidppReplySpec | null {
  if (reply === null || reply === undefined) return null;
  if (Array.isArray(reply) || ArrayBuffer.isView(reply)) return { params: reply as ArrayLike<number> };
  return reply as HidppReplySpec;
}

function buildReply(req: Readonly<HidppFrame>, spec: HidppReplySpec): Buffer {
  if (spec.bytes) return Buffer.from(Array.from(spec.bytes));
  const params = spec.params ? Array.from(spec.params) : [];
  const long = spec.long ?? (req.reportId === REPORT_LONG || params.length > PAYLOAD_SHORT);
  const length = long ? FRAME_LONG : FRAME_SHORT;
  if (params.length > length - 4) throw new Error(`HID++ reply carries at most ${length - 4} parameter bytes (got ${params.length})`);
  const out = Buffer.alloc(length);
  out[0] = long ? REPORT_LONG : REPORT_SHORT;
  out[1] = spec.deviceIndex ?? req.devIndex;
  out[2] = spec.featureIndex ?? req.featureIndex;
  const fn = spec.fn ?? functionOf(req.fnSw);
  const swId = spec.swId ?? swIdOf(req.fnSw);
  if (spec.fnSw !== undefined) out[3] = spec.fnSw & 0xff;
  else {
    if (fn < 0 || fn > 0x0f || swId < 0 || swId > 0x0f) throw new Error(`HID++ reply function/soft id out of range: ${fn}/${swId}`);
    out[3] = (fn << 4) | swId;
  }
  params.forEach((b, i) => { out[4 + i] = b & 0xff; });
  return out;
}

function keyScore(key: HidppRequestKey): number {
  let score = 0;
  if (key.reportId !== undefined) score++;
  if (key.deviceIndex !== undefined) score++;
  if (key.featureIndex !== undefined) score++;
  if (key.fn !== undefined) score++;
  return score;
}

function keyMatches(key: HidppRequestKey, frame: HidppFrame): boolean {
  if (key.reportId !== undefined && key.reportId !== frame.reportId) return false;
  if (key.deviceIndex !== undefined && key.deviceIndex !== frame.devIndex) return false;
  if (key.featureIndex !== undefined && key.featureIndex !== frame.featureIndex) return false;
  if (key.fn !== undefined && key.fn !== functionOf(frame.fnSw)) return false;
  return true;
}

/** One fake HID interface: a node-hid HIDAsync handle plus a scriptable HID++ device behind it. */
export class FakeHidDevice implements RawHid {
  readonly path: string;
  readonly info: HidInterfaceInfo;
  readonly reports: FakeHidReport[] = [];
  readonly options: FakeHidDeviceOptions;
  /** `'disconnected'` rejects every call; `'io-error'` rejects writes and feature reports. */
  mode: FakeHidMode = 'ok';
  closed = false;

  private queue: Buffer[] = [];
  private waiters: Array<(value: Buffer | undefined) => void> = [];
  private dataListeners = new Set<(b: Buffer) => void>();
  private errorListeners = new Set<(e: Error) => void>();
  private hidppRules: HidppRule[] = [];
  private rawRules: RawRule[] = [];
  private featureRules: FeatureRule[] = [];
  private lastFeatureReply: number[] | null = null;
  private order = 0;

  constructor(info: HidInterfaceInfo, options: FakeHidDeviceOptions = {}) {
    this.info = { ...info };
    this.path = info.path;
    this.options = options;
  }

  /* ------------------------------------------------------------------ scripting */

  /** Answer HID++ requests matching `key`. The most specific rule wins; the later rule wins a tie. */
  onHidpp(key: HidppRequestKey, responder: HidppResponder): this {
    this.hidppRules.push({ key: { ...key }, responder, order: this.order++ });
    return this;
  }

  /** Answer non-HID++ written reports whose first byte is `reportId`; the reply is emitted as a `data` event. */
  onRawReport(reportId: number, responder: RawReportResponder): this {
    this.rawRules.push({ reportId, responder });
    return this;
  }

  /** Supply `getFeatureReport(reportId, length)` bytes for feature-path transports. */
  onFeatureReport(reportId: number, responder: FeatureResponder): this {
    this.featureRules.push({ reportId, responder });
    return this;
  }

  setMode(mode: FakeHidMode): this {
    this.mode = mode;
    return this;
  }

  /* ------------------------------------------------------------------ outbound */

  async write(data: ArrayLike<number>): Promise<number> {
    const bytes = toBytes(data, 'fake HID write');
    const report: FakeHidReport = { kind: 'write', bytes };
    this.reports.push(report);
    this.refuse(report);
    const reply = await this.answer(bytes, true);
    if (reply) {
      report.reply = [...reply];
      this.enqueueInput(reply);
    }
    return bytes.length;
  }

  async sendFeatureReport(data: ArrayLike<number>): Promise<number> {
    const bytes = toBytes(data, 'fake HID sendFeatureReport');
    const report: FakeHidReport = { kind: 'feature', bytes };
    this.reports.push(report);
    this.refuse(report);
    const reply = await this.answer(bytes, false);
    if (reply) {
      report.reply = [...reply];
      this.lastFeatureReply = [...reply];
    }
    return bytes.length;
  }

  async getFeatureReport(reportId: number, length: number): Promise<Buffer> {
    if (this.closed) throw new Error(`fake HID ${this.path}: device is closed`);
    if (this.mode === 'disconnected') throw new Error(`fake HID ${this.path}: device disconnected`);
    if (this.mode === 'io-error') throw new Error(`fake HID ${this.path}: I/O error`);
    if (!Number.isInteger(length) || length < 1) throw new Error(`fake HID getFeatureReport: bad length ${length}`);
    const rule = [...this.featureRules].reverse().find((r) => r.reportId === reportId);
    const scripted = rule ? rule.responder(reportId, length) : null;
    const bytes = scripted ? Array.from(scripted) : this.lastFeatureReply;
    if (!bytes) throw new Error(`fake HID ${this.path}: feature report 0x${reportId.toString(16)} is not scripted`);
    const out = Buffer.alloc(length);
    Buffer.from(bytes.slice(0, Math.min(bytes.length, length))).copy(out);
    return out;
  }

  /* ------------------------------------------------------------------ inbound */

  /** node-hid `HIDAsync.read`: the next reply, or `undefined` after the timeout. */
  async read(timeoutMs = this.options.readTimeoutMs ?? 10): Promise<Buffer | undefined> {
    if (this.queue.length) return this.queue.shift();
    if (this.closed || this.mode === 'disconnected') return undefined;
    const { promise, resolve } = Promise.withResolvers<Buffer | undefined>();
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const waiter = (value: Buffer | undefined): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const i = this.waiters.indexOf(waiter);
      if (i >= 0) this.waiters.splice(i, 1);
      resolve(undefined);
    }, Math.max(0, timeoutMs));
    this.waiters.push(waiter);
    return promise;
  }

  on(event: 'data', listener: (b: Buffer) => void): this;
  on(event: 'error', listener: (e: Error) => void): this;
  on(event: 'data' | 'error', listener: ((b: Buffer) => void) | ((e: Error) => void)): this {
    if (event === 'data') this.dataListeners.add(listener as (b: Buffer) => void);
    else this.errorListeners.add(listener as (e: Error) => void);
    return this;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const w of this.waiters.splice(0)) w(undefined);
  }

  /* ------------------------------------------------------------------ inspection */

  /** Parsed HID++ frames among the delivered write reports, optionally filtered. */
  hidppRequests(filter: HidppRequestKey = {}): HidppFrame[] {
    const out: HidppFrame[] = [];
    for (const report of this.reports) {
      if (report.error || report.kind !== 'write') continue;
      const frame = parseFrame(report.bytes);
      if (frame && keyMatches(filter, frame)) out.push(frame);
    }
    return out;
  }

  /** Reports of one kind (defaults to every report). */
  reportsOf(kind?: FakeHidReportKind): FakeHidReport[] {
    return kind ? this.reports.filter((r) => r.kind === kind) : [...this.reports];
  }

  /* ------------------------------------------------------------------ internals */

  private refuse(report: FakeHidReport): void {
    let message: string | null = null;
    if (this.closed) message = `fake HID ${this.path}: device is closed`;
    else if (this.mode === 'disconnected') message = `fake HID ${this.path}: device disconnected`;
    else if (this.mode === 'io-error') message = `fake HID ${this.path}: I/O error`;
    if (message) {
      report.error = message;
      throw new Error(message);
    }
  }

  private async answer(bytes: number[], emitRaw: boolean): Promise<Buffer | null> {
    const frame = parseFrame(bytes);
    if (frame) {
      const rule = this.pickHidppRule(frame);
      if (!rule) return null;
      const spec = normalizeReply(await rule.responder(frame));
      return spec ? buildReply(frame, spec) : null;
    }
    if (!emitRaw) return null;
    const rule = [...this.rawRules].reverse().find((r) => r.reportId === bytes[0]);
    if (!rule) return null;
    const reply = rule.responder(Uint8Array.from(bytes));
    return reply ? Buffer.from(Array.from(reply)) : null;
  }

  private pickHidppRule(frame: HidppFrame): HidppRule | undefined {
    let best: HidppRule | undefined;
    let bestScore = -1;
    for (const rule of this.hidppRules) {
      if (!keyMatches(rule.key, frame)) continue;
      const score = keyScore(rule.key);
      if (score >= bestScore) { best = rule; bestScore = score; }
    }
    return best;
  }

  private enqueueInput(reply: Buffer): void {
    const waiter = this.waiters.shift();
    if (waiter) waiter(reply);
    else this.queue.push(reply);
    if (this.dataListeners.size) {
      setImmediate(() => {
        if (this.closed) return;
        for (const listener of this.dataListeners) listener(Buffer.from(reply));
      });
    }
  }

  /** Used by `setMode` callers and the transport's unplug helper. */
  emitError(message: string): void {
    setImmediate(() => {
      if (this.closed) return;
      for (const listener of this.errorListeners) listener(new Error(message));
    });
  }
}

/** Adapter from a fake HID handle to the Logitech HID++ request/reply contract. */
export class FakeHidppLink implements HidppLink {
  readonly endpoint: string;
  readonly device: FakeHidDevice;
  private readonly timeoutMs: number;
  private readonly attempts: number;

  constructor(device: FakeHidDevice, options: { timeoutMs?: number; attempts?: number } = {}) {
    this.device = device;
    this.endpoint = device.options.endpoint ?? device.info.product ?? device.path;
    this.timeoutMs = options.timeoutMs ?? 10;
    this.attempts = Math.max(1, options.attempts ?? 1);
  }

  async request(bytes: Uint8Array): Promise<HidppFrame> {
    const req = parseFrame(bytes);
    if (!req) throw new Error('HID++: request frame too short');
    for (let attempt = 0; attempt < this.attempts; attempt++) {
      await this.device.write(Buffer.from(bytes));
      for (let i = 0; i < 3; i++) {
        const raw = await this.device.read(this.timeoutMs);
        if (!raw) break;
        const reply = parseFrame(raw);
        if (reply && matchingReply(req, reply)) return reply;
      }
    }
    throw new Error(`HID++: no reply to feature 0x${req.featureIndex.toString(16)} fn ${functionOf(req.fnSw)}`);
  }

  async close(): Promise<void> {
    await this.device.close();
  }
}

/** A reply belongs to a request when it comes from the same device and names the same feature/function. */
export function matchingReply(req: Readonly<HidppFrame>, reply: Readonly<HidppFrame> | null): HidppFrame | null {
  if (!reply || reply.devIndex !== req.devIndex || reply.featureIndex !== req.featureIndex) return null;
  if (functionOf(reply.fnSw) === 0x08) return reply as HidppFrame;
  return functionOf(reply.fnSw) === functionOf(req.fnSw) ? (reply as HidppFrame) : null;
}

export interface FakeHidInterfaceSpec {
  info: HidInterfaceInfo;
  device?: FakeHidDeviceOptions;
}

/** A small in-process HID bus: enumeration, handles by path, and unplugging. */
export class FakeHidTransport {
  private entries: Array<{ info: HidInterfaceInfo; device: FakeHidDevice }> = [];
  private removed = new Set<string>();

  constructor(specs: FakeHidInterfaceSpec[] = []) {
    for (const spec of specs) this.add(spec.info, spec.device);
  }

  /** Add one interface (and its scriptable device). */
  add(info: HidInterfaceInfo, options: FakeHidDeviceOptions = {}): FakeHidDevice {
    const device = new FakeHidDevice(info, options);
    this.entries.push({ info: { ...info }, device });
    return device;
  }

  /** node-hid `devices()` shape; absent (unplugged) interfaces are not listed. */
  devices(): HidInterfaceInfo[] {
    return this.entries.filter((e) => !this.removed.has(e.info.path)).map((e) => ({ ...e.info }));
  }

  /** The scriptable device behind `path`, without opening it (for installing responders). */
  device(path: string): FakeHidDevice {
    const entry = this.entries.find((e) => e.info.path === path);
    if (!entry) throw new Error(`fake HID: no interface at ${path}`);
    return entry.device;
  }

  /** node-hid `HIDAsync.open` equivalent. */
  async open(path: string): Promise<FakeHidDevice> {
    if (this.removed.has(path)) throw new Error(`fake HID: device ${path} is not present`);
    const device = this.device(path);
    if (device.closed) throw new Error(`fake HID: device ${path} is closed`);
    return device;
  }

  /** Opener for the Logitech driver: `async () => transport.link(path)`. */
  link(path: string, options: { timeoutMs?: number; attempts?: number } = {}): HidppLink {
    return new FakeHidppLink(this.device(path), options);
  }

  /** Simulate unplugging: the interface disappears from `devices()` and every handle starts rejecting I/O. */
  unplug(path?: string): void {
    for (const entry of this.entries) {
      if (path !== undefined && entry.info.path !== path) continue;
      this.removed.add(entry.info.path);
      entry.device.setMode('disconnected');
      void entry.device.close();
    }
  }
}

/**
 * Script the HID++ root feature lookup (index 0, function 0) for one soft device index.
 * Unknown feature ids get the standard "feature not supported" (0x0b) error reply.
 */
export function scriptFeatureIndexes(
  device: FakeHidDevice,
  script: { deviceIndex: number; indexes: Readonly<Record<number, number>> }
): void {
  device.onHidpp({ deviceIndex: script.deviceIndex, featureIndex: 0x00, fn: 0x00 }, (req) => {
    const id = (req.params[0] << 8) | req.params[1];
    // 0xffff is the receiver connection query and 0x0000 is the root feature itself: let the test script those.
    if (id === 0xffff || id === 0x0000) return null;
    const index = script.indexes[id];
    if (index) return { params: [index, 0, 0] };
    return hidppErrorReply(req, HIDPP_ERROR_ABSENT_FEATURE, [req.params[0], req.params[1]]);
  });
}

/* ------------------------------------------------------------------ serialization */

/** `10 02 07 30 ...` — lower-case hex bytes, space separated. */
export function hexBytes(bytes: ArrayLike<number>): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

/** Human-readable HID++ frame, or plain hex for reports that are not HID++ 2.0. */
export function formatHidppFrame(bytes: ArrayLike<number>): string {
  const frame = parseFrame(bytes);
  if (!frame) return hexBytes(bytes);
  const kind = frame.reportId === REPORT_LONG ? 'long' : 'short';
  return `HID++ ${kind} dev=${frame.devIndex} feature=0x${frame.featureIndex.toString(16).padStart(2, '0')} `
    + `fn=${functionOf(frame.fnSw)} sw=${swIdOf(frame.fnSw)} params=${hexBytes(frame.params)}`;
}

/** Stable one-line-per-report dump for assertions. */
export function serializeReports(reports: readonly FakeHidReport[]): string[] {
  return reports.map((r) => {
    let line = `${r.kind} ${hexBytes(r.bytes)}`;
    if (r.reply) line += ` -> ${hexBytes(r.reply)}`;
    if (r.error) line += ` ! ${r.error}`;
    return line;
  });
}
