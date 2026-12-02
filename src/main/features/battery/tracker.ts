// Battery centre: per-device history kept in memory as a ring buffer, lightly persisted (last 24 h,
// one point per change or 5 min). Also derives stats (min/max/avg, discharge rate, time-to-empty,
// charge timestamps and inferred charge cycles) from the same samples.
import { join } from 'node:path';
import type {
  BatteryEntry, BatteryOverview, BatteryPoint, BatteryStats, ChargeCycleBasis, ChargeCycleInfo
} from '../../../shared/app-features';
import type { DeviceSummary } from '../../../shared/types';
import { JsonFile } from '../../store/json-file';

export const HISTORY_MS = 24 * 3600 * 1000;
export const DEFAULT_CAP = 600;
export const MIN_GAP_MS = 5 * 60 * 1000;
/** Minimum span between two discharge samples before a rate is trusted. */
export const MIN_ESTIMATE_SPAN_MS = 10 * 60 * 1000;

// Charge-cycle inference. A cycle is counted when a charging session starts low and reaches full.
const CYCLE_LOW_PCT = 25;
const CYCLE_FULL_PCT = 95;
const CYCLE_LOW_MV = 3500;
const CYCLE_FULL_MV = 4100;
const MIN_VOLTAGE_MV = 2000;
const MAX_VOLTAGE_MV = 6000;

/** A stored sample. `voltageMv` is optional: only drivers that expose it report it. */
export interface BatterySample extends BatteryPoint { voltageMv?: number }

export type { ChargeCycleBasis, ChargeCycleInfo, BatteryStats, BatteryOverview };

export interface BatteryTrackerOptions {
  now?: () => number;
  /** Maximum samples kept per device (ring buffer capacity). */
  cap?: number;
  historyMs?: number;
  minGapMs?: number;
}

interface File { version: 1; history: Record<string, BatterySample[]>; names: Record<string, { name: string; model: string }> }

/** Fixed-capacity FIFO. Oldest samples are evicted once `capacity` is reached. */
export class RingBuffer<T> {
  private items: Array<T | undefined>;
  private head = 0;
  private count = 0;

  constructor(private readonly cap: number) {
    if (!Number.isInteger(cap) || cap < 1) throw new RangeError('RingBuffer capacity must be a positive integer');
    this.items = new Array<T | undefined>(cap);
  }

  get capacity(): number { return this.cap }
  get size(): number { return this.count }

  /** Most recently pushed value, if any. */
  get last(): T | undefined {
    return this.count ? this.items[(this.head + this.count - 1) % this.cap] : undefined;
  }

  push(value: T): void {
    if (this.count < this.cap) {
      this.items[(this.head + this.count) % this.cap] = value;
      this.count++;
    } else {
      this.items[this.head] = value;
      this.head = (this.head + 1) % this.cap;
    }
  }

  /** Oldest to newest. */
  values(): T[] {
    const out: T[] = [];
    for (let i = 0; i < this.count; i++) out.push(this.items[(this.head + i) % this.cap] as T);
    return out;
  }

  clear(): void {
    this.items = new Array<T | undefined>(this.cap);
    this.head = 0;
    this.count = 0;
  }

  /** Replace the contents, keeping at most `capacity` newest values. */
  reset(values: readonly T[] = []): void {
    this.clear();
    for (const v of values.slice(-this.cap)) this.push(v);
  }
}

function clampPct(n: number): number { return Math.max(0, Math.min(100, Math.round(n))); }

function sanitizeSample(raw: unknown): BatterySample | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<BatterySample>;
  if (typeof r.t !== 'number' || !Number.isFinite(r.t)) return null;
  if (typeof r.level !== 'number' || !Number.isFinite(r.level)) return null;
  const s: BatterySample = { t: r.t, level: clampPct(r.level), charging: r.charging === true };
  if (typeof r.voltageMv === 'number' && Number.isFinite(r.voltageMv) && r.voltageMv >= MIN_VOLTAGE_MV && r.voltageMv <= MAX_VOLTAGE_MV) {
    s.voltageMv = Math.round(r.voltageMv);
  }
  return s;
}

/** mV from driver `extra` values (Logitech/Razer expose `batteryVoltage`, others `voltageMv`). */
function voltageOf(d: DeviceSummary): number | undefined {
  const extra = d.status.extra ?? {};
  for (const key of ['batteryVoltage', 'batteryVoltageMv', 'voltageMv', 'voltage']) {
    const raw = extra[key];
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= MIN_VOLTAGE_MV && n <= MAX_VOLTAGE_MV) return Math.round(n);
  }
  return undefined;
}

function cycleInfo(samples: BatterySample[]): ChargeCycleInfo {
  let count = 0;
  let lastAt: number | null = null;
  let percent = false;
  let voltage = false;
  let start: BatterySample | null = null;
  let full = false;
  let fullPercent = false;
  let fullVoltage = false;

  for (const s of samples) {
    if (s.charging) {
      if (!start) {
        start = s;
        full = fullPercent = fullVoltage = false;
      }
      if (s.level >= CYCLE_FULL_PCT) { full = true; fullPercent = true; }
      if (s.voltageMv !== undefined && s.voltageMv >= CYCLE_FULL_MV) { full = true; fullVoltage = true; }
      continue;
    }
    if (!start) continue;
    const lowPercent = start.level <= CYCLE_LOW_PCT;
    const lowVoltage = start.voltageMv !== undefined && start.voltageMv <= CYCLE_LOW_MV;
    if ((lowPercent || lowVoltage) && full) {
      count++;
      lastAt = s.t;
      percent ||= lowPercent || fullPercent;
      voltage ||= lowVoltage || fullVoltage;
    }
    start = null;
    full = fullPercent = fullVoltage = false;
  }

  const basis: ChargeCycleBasis = percent && voltage ? 'mixed' : percent ? 'percent' : voltage ? 'voltage' : 'none';
  return { count, inferred: true, basis, lastAt };
}

function computeStats(deviceId: string, samples: BatterySample[]): BatteryStats {
  if (samples.length === 0) {
    return {
      deviceId, samples: 0, min: null, max: null, avg: null, dischargePerHour: null,
      timeToEmptyMin: null, lastChargeAt: null, lastFullAt: null,
      cycles: { count: 0, inferred: true, basis: 'none', lastAt: null }
    };
  }

  const levels = samples.map((s) => s.level);
  const sum = levels.reduce((a, b) => a + b, 0);

  let dischargePerHour: number | null = null;
  let timeToEmptyMin: number | null = null;

  // Time-to-empty only makes sense for the current (latest) discharge run and needs a real span.
  const latest = samples[samples.length - 1];
  if (latest.charging === false) {
    let first = latest;
    for (let i = samples.length - 2; i >= 0; i--) {
      const s = samples[i];
      if (s.charging !== false) break;
      first = s;
    }
    const span = latest.t - first.t;
    const drop = first.level - latest.level;
    if (span >= MIN_ESTIMATE_SPAN_MS && drop > 0) {
      const perHour = drop / (span / 3600000);
      const minutes = (latest.level / perHour) * 60;
      if (Number.isFinite(perHour) && perHour > 0 && Number.isFinite(minutes)) {
        dischargePerHour = Math.round(perHour * 100) / 100;
        timeToEmptyMin = Math.max(0, Math.round(minutes));
      }
    }
  }

  let lastChargeAt: number | null = null;
  let lastFullAt: number | null = null;
  for (let i = samples.length - 1; i >= 0; i--) {
    const s = samples[i];
    if (s.level >= 100 && lastFullAt === null) lastFullAt = s.t;
    if (!s.charging) continue;
    let start = i;
    while (start > 0 && samples[start - 1].charging) start--;
    lastChargeAt = samples[start].t;
    break;
  }

  return {
    deviceId,
    samples: samples.length,
    min: Math.min(...levels),
    max: Math.max(...levels),
    avg: Math.round((sum / samples.length) * 10) / 10,
    dischargePerHour,
    timeToEmptyMin,
    lastChargeAt,
    lastFullAt,
    cycles: cycleInfo(samples)
  };
}

export class BatteryTracker {
  private file: JsonFile<File>;
  private lastSeen = new Map<string, DeviceSummary>();
  private buffers = new Map<string, RingBuffer<BatterySample>>();
  private readonly now: () => number;
  private readonly cap: number;
  private readonly historyMs: number;
  private readonly minGapMs: number;

  constructor(dir: string, nowOrOptions: BatteryTrackerOptions | (() => number) = {}) {
    const opts: BatteryTrackerOptions = typeof nowOrOptions === 'function' ? { now: nowOrOptions } : nowOrOptions;
    this.now = opts.now ?? Date.now;
    this.cap = opts.cap ?? DEFAULT_CAP;
    this.historyMs = opts.historyMs ?? HISTORY_MS;
    this.minGapMs = opts.minGapMs ?? MIN_GAP_MS;
    if (!Number.isInteger(this.cap) || this.cap < 1) throw new RangeError('BatteryTracker cap must be a positive integer');

    this.file = new JsonFile<File>(join(dir, 'battery-history.json'), () => ({ version: 1, history: {}, names: {} }), (raw) => {
      const r = raw as Partial<File>;
      const h: Record<string, BatterySample[]> = {};
      for (const [k, v] of Object.entries(r?.history ?? {})) {
        if (!Array.isArray(v)) continue;
        const kept: BatterySample[] = [];
        for (const p of v.slice(-this.cap)) {
          const s = sanitizeSample(p);
          if (s) kept.push(s);
        }
        if (kept.length) h[k] = kept;
      }
      return { version: 1, history: h, names: r?.names && typeof r.names === 'object' ? r.names : {} };
    });

    for (const [id, history] of Object.entries(this.file.data.history)) {
      const buf = new RingBuffer<BatterySample>(this.cap);
      buf.reset(history);
      this.buffers.set(id, buf);
    }
    this.prune();
  }

  private bufferFor(id: string): RingBuffer<BatterySample> {
    let buf = this.buffers.get(id);
    if (!buf) { buf = new RingBuffer<BatterySample>(this.cap); this.buffers.set(id, buf); }
    return buf;
  }

  private prune(): void {
    const cut = this.now() - this.historyMs;
    for (const [id, buf] of this.buffers) {
      const kept = buf.values().filter((p) => p.t >= cut);
      if (kept.length) buf.reset(kept); else this.buffers.delete(id);
    }
  }

  private syncFile(): void {
    const history: Record<string, BatterySample[]> = {};
    for (const [id, buf] of this.buffers) {
      const values = buf.values();
      if (values.length) history[id] = values;
    }
    this.file.data.history = history;
  }

  /** Feed a fresh device list. Records a point when the level/charging changed or 5 min passed. */
  record(list: DeviceSummary[]): void {
    const t = this.now();
    let dirty = false;
    this.lastSeen = new Map(list.map((d) => [d.id, d]));
    for (const d of list) {
      this.file.data.names[d.id] = { name: d.name, model: d.model };
      const b = d.status.battery;
      if (b === null || !Number.isFinite(b) || !d.status.connected) continue;
      const level = clampPct(b);
      const charging = d.status.charging === true;
      const voltageMv = voltageOf(d);
      const buf = this.bufferFor(d.id);
      const last = buf.last;
      if (!last || last.level !== level || last.charging !== charging || t - last.t >= this.minGapMs) {
        const sample: BatterySample = { t, level, charging };
        if (voltageMv !== undefined) sample.voltageMv = voltageMv;
        buf.push(sample);
        dirty = true;
      }
    }
    if (dirty) {
      this.prune();
      this.syncFile();
      this.file.save(2000);
    }
  }

  snapshot(thresholds: Record<string, number>, fallbackThreshold: number): BatteryEntry[] {
    this.prune();
    const ids = new Set([...this.lastSeen.keys(), ...this.buffers.keys()]);
    return [...ids].map((id): BatteryEntry => {
      const d = this.lastSeen.get(id);
      const meta = this.file.data.names[id];
      const level = d?.status.battery;
      return {
        deviceId: id, name: d?.name ?? meta?.name ?? id, model: d?.model ?? meta?.model ?? '',
        connected: !!d?.status.connected, level: typeof level === 'number' && Number.isFinite(level) ? level : null, charging: d?.status.charging ?? null,
        threshold: thresholds[id] ?? fallbackThreshold, history: this.buffers.get(id)?.values() ?? []
      };
    }).filter((e) => this.lastSeen.has(e.deviceId) || e.history.length > 0);
  }

  /** Derived stats for one device, or null when nothing has been recorded. */
  stats(deviceId: string): BatteryStats | null {
    this.prune();
    const buf = this.buffers.get(deviceId);
    if (!buf || buf.size === 0) return null;
    return computeStats(deviceId, buf.values());
  }

  /** Batteries page payload: entries plus stats. `snapshot` keeps the original IPC shape. */
  overview(thresholds: Record<string, number>, fallbackThreshold: number): BatteryOverview[] {
    return this.snapshot(thresholds, fallbackThreshold).map((entry) => ({ ...entry, stats: this.stats(entry.deviceId) }));
  }

  flush(): void {
    this.syncFile();
    this.file.flush();
  }
}
