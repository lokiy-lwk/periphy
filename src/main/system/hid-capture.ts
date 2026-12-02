// Session recorder for HID reports crossing Periphy's transports.
//
// Transports call `hidCapture.record(...)` (or `recordHidReport`) for every
// report they read or write; nothing is recorded until a capture is started.
// The recorder keeps an in-memory ring buffer bounded by both a report count
// and a byte budget, so a long session cannot grow without limit. Serial
// numbers, per-user paths and Windows HID instance ids are redacted before a
// report enters the buffer: captures are meant to be attached to bug reports.
//
// Thread safety: Node runs this JavaScript on one thread, but reports arrive
// from async HID callbacks. `record()` is synchronous and copies every byte
// array before storing it, so a caller reusing or mutating its buffer cannot
// change an already recorded frame. Reports are stored in arrival order with a
// monotonically non-decreasing `at`, which makes exports deterministic.
import { homedir, platform } from 'node:os';

export const CAPTURE_SCHEMA = 'periphy.hid-capture/1';
export const DEFAULT_MAX_REPORTS = 5000;
export const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
/** Hard ceilings so a hand-edited or community capture cannot exhaust memory. */
export const MAX_LIMIT_REPORTS = 1_000_000;
export const MAX_LIMIT_BYTES = 64 * 1024 * 1024;
/** A single HID report is at most 1 KiB on Windows; keep headroom for vendor bulk frames. */
export const MAX_FRAME_BYTES = 64 * 1024;
/** Imported device labels are display strings, not blobs. */
const MAX_DEVICE_TEXT = 1024;

export type ReportDirection = 'in' | 'out' | 'feature';

export interface CapturedReport {
  /** Monotonic wall-clock time in ms. Ties keep insertion order. */
  at: number;
  /** Periphy hardware key, e.g. "046d:c33f:ABC123" (redacted). */
  deviceKey: string;
  deviceName: string;
  direction: ReportDirection;
  /** HID report id (0 when the device does not use report ids). */
  reportId: number;
  /** Exact bytes passed to or returned by node-hid; the leading byte is the report id when the device uses report ids. */
  bytes: number[];
  /** Always `bytes.length`; duplicated so a JSON reader can filter without decoding. */
  length: number;
}

export interface CaptureLimits {
  maxReports: number;
  maxBytes: number;
}

export interface CaptureSnapshot {
  schema: typeof CAPTURE_SCHEMA;
  startedAt: number | null;
  stoppedAt: number | null;
  limits: CaptureLimits;
  totalBytes: number;
  /** Reports discarded because a single frame exceeded `maxBytes`. */
  dropped: number;
  /** Reports discarded because the count/byte cap evicted them. */
  evicted: number;
  reports: CapturedReport[];
}

export interface HidCaptureOptions {
  maxReports?: number;
  maxBytes?: number;
  /** Test hook; defaults to `Date.now`. */
  now?: () => number;
}

export class CaptureImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CaptureImportError';
  }
}

export const REPORT_DIRECTIONS: readonly ReportDirection[] = ['in', 'out', 'feature'];

const DIRECTION_SET = new Set<string>(REPORT_DIRECTIONS);

function isDirection(v: unknown): v is ReportDirection {
  return typeof v === 'string' && DIRECTION_SET.has(v);
}

function isByte(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 255;
}

function checkLimit(value: number | undefined, fallback: number, max: number, name: string): number {
  const n = value ?? fallback;
  if (!Number.isInteger(n) || n < 0 || n > max) throw new RangeError(`${name} must be an integer between 0 and ${max}`);
  return n;
}

function copyReportBytes(input: ArrayLike<number> | null | undefined): number[] {
  if (input === null || input === undefined || typeof (input as ArrayLike<number>).length !== 'number') {
    throw new TypeError('report bytes: expected an array-like of bytes');
  }
  const n = input.length;
  if (!Number.isInteger(n) || n < 0 || n > MAX_FRAME_BYTES) {
    throw new RangeError(`report bytes: length must be an integer between 0 and ${MAX_FRAME_BYTES}`);
  }
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const b = input[i];
    if (!isByte(b)) throw new RangeError(`report bytes: byte ${i} is not an integer 0-255`);
    out[i] = b;
  }
  return out;
}

function cloneReport(report: CapturedReport): CapturedReport {
  return { ...report, bytes: report.bytes.slice() };
}

const WINDOWS_DRIVE = 'A-Za-z';
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Redact serial-number-like tokens and per-machine paths from text.
 * Idempotent: markers such as `<serial>` and `<home>` survive a second pass.
 * Applied to `deviceKey` and `deviceName` on record and on import.
 */
export function redactCaptureText(input: string): string {
  let s = String(input ?? '');
  if (!s) return '';

  // The real per-machine home directory (Windows and POSIX).
  const home = homedir();
  if (home && home.length > 2 && home !== '/') {
    const flags = platform() === 'win32' ? 'gi' : 'g';
    s = s.replace(new RegExp(escapeRegExp(home), flags), '<home>');
  }
  // Generic profile paths, even when another machine's home is embedded.
  s = s.replace(new RegExp(`([${WINDOWS_DRIVE}]:\\\\Users\\\\)[^\\\\/:*?"<>|\\r\\n]+`, 'gi'), '$1<user>');
  s = s.replace(new RegExp(`([${WINDOWS_DRIVE}]:\\\\Documents and Settings\\\\)[^\\\\/:*?"<>|\\r\\n]+`, 'gi'), '$1<user>');
  s = s.replace(/(\/(?:home|Users)\/)[^/\s"']+/g, '$1<user>');

  // Windows device interface paths end in a per-machine instance/serial segment:
  //   \\?\hid#vid_046d&pid_c33f&mi_01&col01#7&2a3b4c5d&0&0000#{...}
  // Keep vendor/product/interface, hide the instance id.
  s = s.replace(/((?:hid|usb)(?:#|%23)[^#]*#)[^#]+#/gi, '$1<instance>#');

  // Explicitly labelled serials: "SN: ABC123", "serial number XYZ", "s/n 1234".
  s = s.replace(
    /\b(?:serial(?:\s*(?:number|no\.?|#))?|s\/n|sn)\s*[:#=]?\s*(?=[A-Za-z0-9._-]*\d)[A-Za-z0-9][A-Za-z0-9._-]{3,}\b/gi,
    '<serial>'
  );
  // Unlabelled mixed alphanumeric tokens (serials usually mix letters and digits).
  s = s.replace(
    /\b(?=[A-Za-z0-9._-]{10,}\b)(?=[A-Za-z0-9._-]*\d)(?=[A-Za-z0-9._-]*[A-Za-z])(?!vid_|pid_|mi_|col_)[A-Za-z0-9][A-Za-z0-9._-]*[A-Za-z0-9]\b/g,
    '<serial>'
  );
  // Long all-digit serials.
  s = s.replace(/\b\d{10,}\b/g, '<serial>');
  return s;
}

/**
 * Periphy hardware keys are "vid:pid:serial". The generic token heuristic
 * needs a long serial, but a short one is still machine-specific: redact the
 * whole third segment when the key has that shape.
 */
function redactDeviceKey(key: string): string {
  const text = redactCaptureText(key);
  const match = /^([0-9a-f]{4}:[0-9a-f]{4}:)(.+)$/i.exec(text);
  if (!match) return text;
  const serial = match[2];
  if (!serial || serial === 'noserial' || serial === '<serial>') return text;
  return `${match[1]}<serial>`;
}

/**
 * In-memory report recorder. Start a session, let transports call `record`,
 * then stop and export. Creating a second instance is cheap and useful in tests.
 */
export class HidCapture {
  private records: CapturedReport[] = [];
  /** Index of the oldest live record; the prefix is evicted ring-buffer space. */
  private head = 0;
  private total = 0;
  private dropped = 0;
  private evicted = 0;
  private startedAt: number | null = null;
  private stoppedAt: number | null = null;
  private active = false;
  private lastAt = 0;
  private readonly now: () => number;
  private limits: CaptureLimits;

  constructor(options: HidCaptureOptions = {}) {
    this.now = options.now ?? Date.now;
    this.limits = {
      maxReports: checkLimit(options.maxReports, DEFAULT_MAX_REPORTS, MAX_LIMIT_REPORTS, 'maxReports'),
      maxBytes: checkLimit(options.maxBytes, DEFAULT_MAX_BYTES, MAX_LIMIT_BYTES, 'maxBytes')
    };
  }

  get isActive(): boolean { return this.active; }
  getLimits(): CaptureLimits { return { ...this.limits }; }

  /** Begin a fresh session (previous reports are discarded). */
  start(options: { maxReports?: number; maxBytes?: number } = {}): CaptureSnapshot {
    if (options.maxReports !== undefined) this.limits.maxReports = checkLimit(options.maxReports, this.limits.maxReports, MAX_LIMIT_REPORTS, 'maxReports');
    if (options.maxBytes !== undefined) this.limits.maxBytes = checkLimit(options.maxBytes, this.limits.maxBytes, MAX_LIMIT_BYTES, 'maxBytes');
    this.records = [];
    this.head = 0;
    this.total = 0;
    this.dropped = 0;
    this.evicted = 0;
    this.lastAt = 0;
    this.active = true;
    this.startedAt = this.clock();
    this.stoppedAt = null;
    return this.snapshot();
  }

  /** Stop accepting reports. Idempotent. */
  stop(): CaptureSnapshot {
    if (this.active) {
      this.active = false;
      this.stoppedAt = this.clock();
    }
    return this.snapshot();
  }

  /** Discard every recorded report and the drop/eviction counters. Session state is untouched. */
  clear(): void {
    this.records = [];
    this.head = 0;
    this.total = 0;
    this.dropped = 0;
    this.evicted = 0;
  }

  /**
   * Record one report. Returns a detached copy of the stored frame, or null
   * when no capture is running or the frame alone exceeds the byte budget.
   * Throws only on programmer error (bad direction/id/bytes), never I/O.
   */
  record(
    direction: ReportDirection,
    reportId: number,
    bytes: ArrayLike<number>,
    deviceKey = 'unknown',
    deviceName = 'unknown'
  ): CapturedReport | null {
    if (!this.active) return null;
    if (!isDirection(direction)) throw new TypeError(`direction must be one of ${REPORT_DIRECTIONS.join(', ')}`);
    if (!Number.isInteger(reportId) || reportId < 0 || reportId > 255) throw new RangeError('reportId must be an integer 0-255');
    const data = copyReportBytes(bytes);
    const at = Math.max(this.clock(), this.lastAt);

    // Strict byte cap: a frame that cannot fit is dropped instead of forcing the
    // buffer to exceed its budget. The count cap is enforced below.
    if (data.length > this.limits.maxBytes) {
      this.dropped++;
      return null;
    }
    if (this.limits.maxReports === 0) {
      this.dropped++;
      return null;
    }

    const report: CapturedReport = {
      at,
      deviceKey: redactDeviceKey(deviceKey || 'unknown'),
      deviceName: redactCaptureText(deviceName || 'unknown'),
      direction,
      reportId,
      bytes: data,
      length: data.length
    };
    this.records.push(report);
    this.total += data.length;
    this.lastAt = at;
    this.evict();
    this.compact();
    return cloneReport(report);
  }

  /** Detached, deterministic copy of the current session. */
  snapshot(): CaptureSnapshot {
    return {
      schema: CAPTURE_SCHEMA,
      startedAt: this.startedAt,
      stoppedAt: this.stoppedAt,
      limits: { ...this.limits },
      totalBytes: this.total,
      dropped: this.dropped,
      evicted: this.evicted,
      reports: this.records.slice(this.head).map(cloneReport)
    };
  }

  /** Pretty JSON suitable for saving to disk or pasting in an issue (already redacted). */
  exportJson(space = 2): string {
    return JSON.stringify(this.snapshot(), null, space);
  }

  /**
   * Replace this recorder with a parsed capture. The imported file's limits and
   * session timestamps are adopted so a round trip is byte-for-byte stable.
   * Throws CaptureImportError on any malformed field.
   */
  importJson(text: string): CaptureSnapshot {
    const parsed = parseCaptureJson(text);
    this.records = parsed.reports.map(cloneReport);
    this.head = 0;
    this.total = parsed.totalBytes;
    this.dropped = parsed.dropped;
    this.evicted = parsed.evicted;
    this.startedAt = parsed.startedAt;
    this.stoppedAt = parsed.stoppedAt;
    this.limits = { ...parsed.limits };
    this.active = false;
    this.lastAt = this.records.length ? this.records[this.records.length - 1].at : 0;
    return this.snapshot();
  }

  private clock(): number {
    const t = this.now();
    if (!Number.isFinite(t)) throw new RangeError('capture clock returned a non-finite time');
    return t;
  }

  private evict(): void {
    while (this.records.length > this.head) {
      const live = this.records.length - this.head;
      if (live <= this.limits.maxReports && this.total <= this.limits.maxBytes) break;
      const old = this.records[this.head++];
      this.total -= old.length;
      this.evicted++;
    }
  }

  private compact(): void {
    if (this.head > 1024 && this.head * 2 >= this.records.length) {
      this.records = this.records.slice(this.head);
      this.head = 0;
    }
  }
}

function readLimit(limits: unknown, name: string, max: number): number {
  if (typeof limits !== 'object' || limits === null || Array.isArray(limits) || !(name in limits)) {
    throw new CaptureImportError(`capture limits.${name} is missing`);
  }
  const n = (limits as Record<string, unknown>)[name];
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > max) {
    throw new CaptureImportError(`capture limits.${name} must be an integer between 0 and ${max}`);
  }
  return n;
}

function readCount(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new CaptureImportError(`capture ${name} must be a non-negative integer`);
  }
  return value;
}

function readTime(value: unknown, name: string): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new CaptureImportError(`capture ${name} must be null or a non-negative number`);
  }
  return value;
}

/** Parse and validate a capture JSON document. Never throws anything but CaptureImportError. */
export function parseCaptureJson(text: string): CaptureSnapshot {
  if (typeof text !== 'string') throw new CaptureImportError('capture must be a JSON string');
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (source.length > MAX_LIMIT_BYTES * 8) throw new CaptureImportError('capture JSON is too large');
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    throw new CaptureImportError('capture is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new CaptureImportError('capture must be a JSON object');
  const doc = raw as Record<string, unknown>;
  if (doc.schema !== CAPTURE_SCHEMA) throw new CaptureImportError(`unsupported capture schema (expected ${CAPTURE_SCHEMA})`);

  const startedAt = readTime(doc.startedAt, 'startedAt');
  const stoppedAt = readTime(doc.stoppedAt, 'stoppedAt');
  const limits: CaptureLimits = {
    maxReports: readLimit(doc.limits, 'maxReports', MAX_LIMIT_REPORTS),
    maxBytes: readLimit(doc.limits, 'maxBytes', MAX_LIMIT_BYTES)
  };
  const topReports = doc.reports;
  if (!Array.isArray(topReports)) throw new CaptureImportError('capture reports must be an array');
  if (topReports.length > limits.maxReports) throw new CaptureImportError('capture has more reports than its maxReports limit');
  if (topReports.length > MAX_LIMIT_REPORTS) throw new CaptureImportError('capture has too many reports');

  const reports: CapturedReport[] = [];
  let totalBytes = 0;
  for (let i = 0; i < topReports.length; i++) {
    const value = topReports[i];
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new CaptureImportError(`capture reports[${i}] is not an object`);
    const item = value as Record<string, unknown>;
    const at = item.at;
    if (typeof at !== 'number' || !Number.isFinite(at) || at < 0) throw new CaptureImportError(`capture reports[${i}].at is invalid`);
    const deviceKey = item.deviceKey;
    const deviceName = item.deviceName;
    if (typeof deviceKey !== 'string' || !deviceKey || deviceKey.length > MAX_DEVICE_TEXT) throw new CaptureImportError(`capture reports[${i}].deviceKey is invalid`);
    if (typeof deviceName !== 'string' || !deviceName || deviceName.length > MAX_DEVICE_TEXT) throw new CaptureImportError(`capture reports[${i}].deviceName is invalid`);
    const direction = item.direction;
    if (!isDirection(direction)) throw new CaptureImportError(`capture reports[${i}].direction is invalid`);
    const reportId = item.reportId;
    if (typeof reportId !== 'number' || !Number.isInteger(reportId) || reportId < 0 || reportId > 255) {
      throw new CaptureImportError(`capture reports[${i}].reportId is invalid`);
    }
    const rawBytes = item.bytes;
    if (!Array.isArray(rawBytes)) throw new CaptureImportError(`capture reports[${i}].bytes is not an array`);
    if (rawBytes.length > MAX_FRAME_BYTES) throw new CaptureImportError(`capture reports[${i}] exceeds ${MAX_FRAME_BYTES} bytes`);
    let bytes: number[];
    try {
      bytes = copyReportBytes(rawBytes);
    } catch (e) {
      throw new CaptureImportError(`capture reports[${i}].bytes is invalid: ${(e as Error).message}`);
    }
    if (!Number.isInteger(item.length) || item.length !== bytes.length) {
      throw new CaptureImportError(`capture reports[${i}].length does not match its bytes`);
    }
    totalBytes += bytes.length;
    if (totalBytes > limits.maxBytes) throw new CaptureImportError('capture exceeds its maxBytes limit');
    reports.push({
      at,
      deviceKey: redactDeviceKey(deviceKey),
      deviceName: redactCaptureText(deviceName),
      direction,
      reportId,
      bytes,
      length: bytes.length
    });
  }
  if (doc.totalBytes !== totalBytes) throw new CaptureImportError('capture totalBytes does not match its reports');

  // Deterministic order even for hand-edited files. Array.sort is stable, so
  // equal timestamps keep the file's order.
  reports.sort((a, b) => a.at - b.at);

  return {
    schema: CAPTURE_SCHEMA,
    startedAt,
    stoppedAt,
    limits,
    totalBytes,
    dropped: readCount(doc.dropped, 'dropped'),
    evicted: readCount(doc.evicted, 'evicted'),
    reports
  };
}

/** Process-wide recorder used by the HID transports. */
export const hidCapture = new HidCapture();

/** Start (or restart) the process-wide capture. */
export const startHidCapture = (options?: { maxReports?: number; maxBytes?: number }): CaptureSnapshot => hidCapture.start(options);
export const stopHidCapture = (): CaptureSnapshot => hidCapture.stop();
export const clearHidCapture = (): void => hidCapture.clear();
export const exportHidCapture = (space = 2): string => hidCapture.exportJson(space);
export const importHidCapture = (text: string): CaptureSnapshot => hidCapture.importJson(text);

/**
 * Transport-friendly wrapper: never throws, so a capture cannot break device
 * I/O. Returns the stored frame or null when nothing was recorded.
 */
export function recordHidReport(
  direction: ReportDirection,
  reportId: number,
  bytes: ArrayLike<number>,
  deviceKey = 'unknown',
  deviceName = 'unknown'
): CapturedReport | null {
  try {
    return hidCapture.record(direction, reportId, bytes, deviceKey, deviceName);
  } catch {
    return null;
  }
}
