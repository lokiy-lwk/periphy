// Pure analysis of a HID capture (`hid-capture.ts`). No I/O, no timers: give it
// a snapshot (or an array of captured reports) and it derives the facts a
// Diagnostics UI needs to explain a device: which devices talked, on which
// report ids, how often, which frames repeated, which writes look like they
// were answered by an input report, and what changed between two frames.
import type { CaptureSnapshot, CapturedReport, ReportDirection } from './hid-capture';

export const ANALYSIS_SCHEMA = 'periphy.hid-analysis/1';

export interface DirectionCounts {
  in: number;
  out: number;
  feature: number;
}

export interface DeltaStats {
  samples: number;
  minMs: number | null;
  maxMs: number | null;
  meanMs: number | null;
  medianMs: number | null;
}

export interface CaptureDeviceSummary {
  key: string;
  name: string;
  reports: number;
  bytes: number;
  directions: DirectionCounts;
  /** Distinct report lengths in ascending order. */
  lengths: Array<{ length: number; count: number }>;
  reportIds: number[];
}

export interface ReportIdSummary {
  reportId: number;
  direction: ReportDirection;
  count: number;
  bytes: number;
  lengths: number[];
  devices: string[];
}

export interface LengthBucket {
  length: number;
  count: number;
  bytes: number;
  directions: ReportDirection[];
  reportIds: number[];
}

export interface ReportStat {
  deviceKey: string;
  deviceName: string;
  direction: ReportDirection;
  reportId: number;
  length: number;
  count: number;
  bytes: number;
  firstAt: number;
  lastAt: number;
  /** Average frames per second between the first and last frame (null for a single frame). */
  frequencyHz: number | null;
  interval: DeltaStats;
  uniqueFrames: number;
  /** Extra occurrences beyond the first for duplicated frames in this group. */
  repeatedOccurrences: number;
  commonHex: string;
}

export interface RepeatedFrame {
  deviceKey: string;
  direction: ReportDirection;
  reportId: number;
  length: number;
  count: number;
  firstAt: number;
  lastAt: number;
  hex: string;
}

export interface RequestReplyPair {
  deviceKey: string;
  reportId: number;
  requestDirection: 'out' | 'feature';
  replyDirection: 'in';
  requests: number;
  replies: number;
  matched: number;
  unmatchedRequests: number;
  latency: DeltaStats;
  exampleRequestHex: string | null;
  exampleReplyHex: string | null;
}

export interface CaptureAnalysis {
  schema: typeof ANALYSIS_SCHEMA;
  reports: number;
  bytes: number;
  firstAt: number | null;
  lastAt: number | null;
  durationMs: number;
  /** Reports the recorder discarded; a non-zero value means the analysis is partial. */
  dropped: number;
  directions: DirectionCounts;
  devices: CaptureDeviceSummary[];
  reportIds: ReportIdSummary[];
  lengths: LengthBucket[];
  perReport: ReportStat[];
  repeatedFrames: RepeatedFrame[];
  pairs: RequestReplyPair[];
}

export interface AnalyzeOptions {
  /** Max request->reply latency to consider a match. Default 500 ms. */
  pairWindowMs?: number;
  /** Minimum occurrences for a frame to count as repeated. Default 2, clamped to >= 2. */
  repeatedMin?: number;
}

export interface HexDiffRow {
  offset: number;
  a: number | null;
  b: number | null;
  aHex: string | null;
  bHex: string | null;
  changed: boolean;
}

export interface HexDiff {
  lengthA: number;
  lengthB: number;
  equal: boolean;
  changedOffsets: number[];
  rows: HexDiffRow[];
  summary: string;
}

const DIRECTION_ORDER: Record<ReportDirection, number> = { in: 0, out: 1, feature: 2 };

const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byteHex = (b: number) => b.toString(16).padStart(2, '0');

function isByte(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 255;
}

function normalizeBytes(input: ArrayLike<number>, what: string): number[] {
  if (input === null || input === undefined || typeof (input as ArrayLike<number>).length !== 'number') {
    throw new TypeError(`${what}: expected an array-like of bytes`);
  }
  const out = new Array<number>(input.length);
  for (let i = 0; i < input.length; i++) {
    const b = input[i];
    if (!isByte(b)) throw new RangeError(`${what}: byte ${i} is not an integer 0-255`);
    out[i] = b;
  }
  return out;
}

/** Hex for display; long frames are truncated with a byte count. */
export function toHex(bytes: ArrayLike<number>, maxBytes = 32): string {
  const data = normalizeBytes(bytes, 'frame');
  const shown = Math.min(data.length, Math.max(0, Math.trunc(maxBytes)));
  const text = data.slice(0, shown).map(byteHex).join(' ');
  return shown < data.length ? `${text} … (${data.length} bytes)` : text;
}

function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function stats(deltas: readonly number[]): DeltaStats {
  if (!deltas.length) return { samples: 0, minMs: null, maxMs: null, meanMs: null, medianMs: null };
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const d of deltas) {
    if (d < min) min = d;
    if (d > max) max = d;
    sum += d;
  }
  return {
    samples: deltas.length,
    minMs: min,
    maxMs: max,
    meanMs: sum / deltas.length,
    medianMs: median(deltas)
  };
}

function deltasOf(times: readonly number[]): number[] {
  const sorted = times.slice().sort((a, b) => a - b);
  const out: number[] = [];
  for (let i = 1; i < sorted.length; i++) out.push(sorted[i] - sorted[i - 1]);
  return out;
}

interface DeviceBucket {
  key: string;
  name: string;
  reports: number;
  bytes: number;
  directions: DirectionCounts;
  reportIds: Set<number>;
  lengths: Map<number, number>;
}

interface ReportIdBucket {
  reportId: number;
  direction: ReportDirection;
  count: number;
  bytes: number;
  lengths: Set<number>;
  devices: Set<string>;
}

interface LengthBucketMutable {
  length: number;
  count: number;
  bytes: number;
  directions: Set<ReportDirection>;
  reportIds: Set<number>;
}

interface ReportGroup {
  deviceKey: string;
  deviceName: string;
  direction: ReportDirection;
  reportId: number;
  length: number;
  count: number;
  bytes: number;
  times: number[];
  frames: Map<string, number>;
}

interface RepeatBucket {
  deviceKey: string;
  direction: ReportDirection;
  reportId: number;
  length: number;
  count: number;
  firstAt: number;
  lastAt: number;
  hex: string;
}

/**
 * Summarize a capture. `source` may be a snapshot or a bare report array
 * (hand-built frames are fine); the input is never mutated.
 */
export function analyzeCapture(
  source: CaptureSnapshot | readonly CapturedReport[],
  options: AnalyzeOptions = {}
): CaptureAnalysis {
  const isSnapshot = !Array.isArray(source);
  const input = isSnapshot ? (source as CaptureSnapshot).reports : (source as readonly CapturedReport[]);
  const dropped = isSnapshot ? (source as CaptureSnapshot).dropped ?? 0 : 0;
  const pairWindowMs = options.pairWindowMs ?? 500;
  if (!Number.isFinite(pairWindowMs) || pairWindowMs < 0) throw new RangeError('pairWindowMs must be a non-negative number');
  const repeatedMin = Math.max(2, Math.trunc(options.repeatedMin ?? 2));

  const directions: DirectionCounts = { in: 0, out: 0, feature: 0 };
  const devices = new Map<string, DeviceBucket>();
  const reportIds = new Map<string, ReportIdBucket>();
  const lengths = new Map<number, LengthBucketMutable>();
  const groups = new Map<string, ReportGroup>();
  const repeats = new Map<string, RepeatBucket>();
  const replies = new Map<string, CapturedReport[]>();
  const requests = new Map<string, { deviceKey: string; reportId: number; direction: 'out' | 'feature'; frames: CapturedReport[] }>();

  let bytes = 0;
  let firstAt: number | null = null;
  let lastAt: number | null = null;

  for (const frame of input) {
    const { at, deviceKey, deviceName, direction, reportId, length } = frame;
    bytes += length;
    directions[direction]++;
    if (firstAt === null || at < firstAt) firstAt = at;
    if (lastAt === null || at > lastAt) lastAt = at;

    let device = devices.get(deviceKey);
    if (!device) {
      device = { key: deviceKey, name: deviceName, reports: 0, bytes: 0, directions: { in: 0, out: 0, feature: 0 }, reportIds: new Set(), lengths: new Map() };
      devices.set(deviceKey, device);
    }
    device.reports++;
    device.bytes += length;
    device.directions[direction]++;
    device.reportIds.add(reportId);
    device.lengths.set(length, (device.lengths.get(length) ?? 0) + 1);

    const idKey = `${direction}\u0000${reportId}`;
    let idBucket = reportIds.get(idKey);
    if (!idBucket) {
      idBucket = { reportId, direction, count: 0, bytes: 0, lengths: new Set(), devices: new Set() };
      reportIds.set(idKey, idBucket);
    }
    idBucket.count++;
    idBucket.bytes += length;
    idBucket.lengths.add(length);
    idBucket.devices.add(deviceKey);

    let lengthBucket = lengths.get(length);
    if (!lengthBucket) {
      lengthBucket = { length, count: 0, bytes: 0, directions: new Set(), reportIds: new Set() };
      lengths.set(length, lengthBucket);
    }
    lengthBucket.count++;
    lengthBucket.bytes += length;
    lengthBucket.directions.add(direction);
    lengthBucket.reportIds.add(reportId);

    const groupKey = `${deviceKey}\u0000${direction}\u0000${reportId}\u0000${length}`;
    let group = groups.get(groupKey);
    if (!group) {
      group = { deviceKey, deviceName, direction, reportId, length, count: 0, bytes: 0, times: [], frames: new Map() };
      groups.set(groupKey, group);
    }
    group.count++;
    group.bytes += length;
    group.times.push(at);
    const hex = frame.bytes.map(byteHex).join(' ');
    group.frames.set(hex, (group.frames.get(hex) ?? 0) + 1);

    const repeatKey = `${groupKey}\u0000${hex}`;
    const repeat = repeats.get(repeatKey);
    if (repeat) {
      repeat.count++;
      if (at < repeat.firstAt) repeat.firstAt = at;
      if (at > repeat.lastAt) repeat.lastAt = at;
    } else {
      repeats.set(repeatKey, {
        deviceKey, direction, reportId, length,
        count: 1, firstAt: at, lastAt: at, hex
      });
    }

    if (direction === 'in') {
      const key = `${deviceKey}\u0000${reportId}`;
      const list = replies.get(key);
      if (list) list.push(frame);
      else replies.set(key, [frame]);
    } else {
      const key = `${deviceKey}\u0000${reportId}\u0000${direction}`;
      const bucket = requests.get(key);
      if (bucket) bucket.frames.push(frame);
      else requests.set(key, { deviceKey, reportId, direction, frames: [frame] });
    }
  }

  const deviceSummaries: CaptureDeviceSummary[] = [...devices.values()].map((d) => ({
    key: d.key,
    name: d.name,
    reports: d.reports,
    bytes: d.bytes,
    directions: { ...d.directions },
    lengths: [...d.lengths.entries()].map(([length, count]) => ({ length, count })).sort((a, b) => a.length - b.length),
    reportIds: [...d.reportIds].sort((a, b) => a - b)
  })).sort((a, b) => b.reports - a.reports || cmpStr(a.key, b.key));

  const reportIdSummaries: ReportIdSummary[] = [...reportIds.values()].map((r) => ({
    reportId: r.reportId,
    direction: r.direction,
    count: r.count,
    bytes: r.bytes,
    lengths: [...r.lengths].sort((a, b) => a - b),
    devices: [...r.devices].sort(cmpStr)
  })).sort((a, b) => a.reportId - b.reportId || DIRECTION_ORDER[a.direction] - DIRECTION_ORDER[b.direction]);

  const lengthHistogram: LengthBucket[] = [...lengths.values()].map((l) => ({
    length: l.length,
    count: l.count,
    bytes: l.bytes,
    directions: [...l.directions].sort((a, b) => DIRECTION_ORDER[a] - DIRECTION_ORDER[b]),
    reportIds: [...l.reportIds].sort((a, b) => a - b)
  })).sort((a, b) => a.length - b.length);

  const perReport: ReportStat[] = [...groups.values()].map((g) => {
    const sortedTimes = g.times.slice().sort((a, b) => a - b);
    const first = sortedTimes[0];
    const last = sortedTimes[sortedTimes.length - 1];
    const span = last - first;
    let commonHex = '';
    let commonCount = 0;
    for (const [hex, count] of g.frames) {
      if (count > commonCount) {
        commonHex = hex;
        commonCount = count;
      }
    }
    return {
      deviceKey: g.deviceKey,
      deviceName: g.deviceName,
      direction: g.direction,
      reportId: g.reportId,
      length: g.length,
      count: g.count,
      bytes: g.bytes,
      firstAt: first,
      lastAt: last,
      frequencyHz: g.count > 1 && span > 0 ? ((g.count - 1) * 1000) / span : null,
      interval: stats(deltasOf(sortedTimes)),
      uniqueFrames: g.frames.size,
      repeatedOccurrences: g.count - g.frames.size,
      commonHex
    };
  }).sort((a, b) =>
    cmpStr(a.deviceKey, b.deviceKey)
    || DIRECTION_ORDER[a.direction] - DIRECTION_ORDER[b.direction]
    || a.reportId - b.reportId
    || a.length - b.length
  );

  const repeatedFrames: RepeatedFrame[] = [...repeats.values()]
    .filter((r) => r.count >= repeatedMin)
    .sort((a, b) =>
      b.count - a.count
      || cmpStr(a.deviceKey, b.deviceKey)
      || DIRECTION_ORDER[a.direction] - DIRECTION_ORDER[b.direction]
      || a.reportId - b.reportId
      || cmpStr(a.hex, b.hex)
    );

  const pairs: RequestReplyPair[] = [];
  for (const request of requests.values()) {
    const replyList = (replies.get(`${request.deviceKey}\u0000${request.reportId}`) ?? []).slice().sort((a, b) => a.at - b.at);
    const requestList = request.frames.slice().sort((a, b) => a.at - b.at);
    let matched = 0;
    const latencies: number[] = [];
    let exampleRequestHex: string | null = null;
    let exampleReplyHex: string | null = null;
    let replyIndex = 0;
    for (const req of requestList) {
      while (replyIndex < replyList.length && replyList[replyIndex].at < req.at) replyIndex++;
      if (replyIndex >= replyList.length) break;
      const reply = replyList[replyIndex];
      const latency = reply.at - req.at;
      if (latency > pairWindowMs) continue;
      matched++;
      latencies.push(latency);
      if (exampleRequestHex === null) {
        exampleRequestHex = req.bytes.map(byteHex).join(' ');
        exampleReplyHex = reply.bytes.map(byteHex).join(' ');
      }
      replyIndex++;
    }
    pairs.push({
      deviceKey: request.deviceKey,
      reportId: request.reportId,
      requestDirection: request.direction,
      replyDirection: 'in',
      requests: requestList.length,
      replies: replyList.length,
      matched,
      unmatchedRequests: requestList.length - matched,
      latency: stats(latencies),
      exampleRequestHex,
      exampleReplyHex
    });
  }
  pairs.sort((a, b) =>
    b.matched - a.matched
    || b.requests - a.requests
    || cmpStr(a.deviceKey, b.deviceKey)
    || a.reportId - b.reportId
    || DIRECTION_ORDER[a.requestDirection] - DIRECTION_ORDER[b.requestDirection]
  );

  return {
    schema: ANALYSIS_SCHEMA,
    reports: input.length,
    bytes,
    firstAt,
    lastAt,
    durationMs: firstAt === null || lastAt === null ? 0 : lastAt - firstAt,
    dropped,
    directions,
    devices: deviceSummaries,
    reportIds: reportIdSummaries,
    lengths: lengthHistogram,
    perReport,
    repeatedFrames,
    pairs
  };
}

/** Byte-by-byte diff of two frames, including a missing-byte change at a differing length. */
export function diffFrames(a: ArrayLike<number>, b: ArrayLike<number>): HexDiff {
  const left = normalizeBytes(a, 'frame A');
  const right = normalizeBytes(b, 'frame B');
  const count = Math.max(left.length, right.length);
  const rows: HexDiffRow[] = [];
  const changedOffsets: number[] = [];
  let differences = 0;
  for (let offset = 0; offset < count; offset++) {
    const av = offset < left.length ? left[offset] : null;
    const bv = offset < right.length ? right[offset] : null;
    const changed = av !== bv;
    if (changed) {
      changedOffsets.push(offset);
      differences++;
    }
    rows.push({
      offset,
      a: av,
      b: bv,
      aHex: av === null ? null : byteHex(av),
      bHex: bv === null ? null : byteHex(bv),
      changed
    });
  }
  const equal = differences === 0;
  return {
    lengthA: left.length,
    lengthB: right.length,
    equal,
    changedOffsets,
    rows,
    summary: equal
      ? `identical (${left.length} bytes)`
      : `${differences} difference(s) across ${count} byte(s) (${left.length} vs ${right.length} bytes)`
  };
}

/** Multi-line rendering of a diff for a log or a text export. */
export function formatHexDiff(diff: HexDiff): string {
  const lines = ['offset  A   B'];
  for (const row of diff.rows) {
    lines.push(`${row.offset.toString(16).padStart(4, '0')}    ${row.aHex ?? '--'}  ${row.bHex ?? '--'}${row.changed ? '  *' : ''}`);
  }
  lines.push(diff.summary);
  return lines.join('\n');
}
