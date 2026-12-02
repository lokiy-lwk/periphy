// Generic HID driver that executes a ProtocolDefinition (tonedeck.protocol/1).
import type { HIDAsync } from 'node-hid';
import type { DeviceCategory, DeviceImageKey, DeviceStatus, SetResult, SettingDescriptor, SettingValue } from '../../../shared/types';
import { DEFAULT_IMAGE_KEY, isDeviceCategory } from '../../../shared/categories';
import {
  Emitter, FORBIDDEN_WRITE_PAGES, VENDOR_PAGE_MIN, Watcher, offlineStatus, vendorAllowed, gateMessage, type DetectedHardware, type DeviceDriver, type DriverContext, type DriverEvent,
  type DriverFactory, type HidInterfaceInfo
} from '../driver';
import { hidModule } from '../hid';
import { decodeReport, decodeWith, encodeSetting, encodeWrites, frame, expandTemplate, toHex, type DecodeResult, type EncodedWrite } from '../protocol/engine';
import { runHandshake, type HandshakeIO } from '../protocol/handshake';
import { InputReportQueue, matchesInputReport } from '../protocol/input';
import type { ProtocolDefinition, ProtocolQuery, ProtocolSetting } from '../protocol/schema';

export function descriptorsFromProtocol(def: ProtocolDefinition): SettingDescriptor[] {
  const out: SettingDescriptor[] = def.settings.map((s) => ({
    key: s.key, label: s.label, group: s.group, kind: s.kind, min: s.min, max: s.max, step: s.step, unit: s.unit,
    options: s.options, default: s.default, description: s.description, order: s.order, eq: s.eq,
    experimental: !!s.inferred, stubbed: !!s.stubbed || !s.write?.length,
    scope: s.scope, noLiveDeploy: s.noLiveDeploy, hidden: s.hidden, confirmOnSave: s.confirmOnSave,
    ...(s.feature ? { feature: s.feature, labelKey: s.labelKey, descriptionKey: s.descriptionKey, dpi: s.dpi, zones: s.zones, keymap: s.keymap } : {})
  }));
  for (const a of def.actions ?? []) {
    out.push({
      key: `action:${a.id}`, label: a.label, group: a.id === 'restoreFactorySettings' ? 'Factory reset' : (a.group ?? 'Device'), kind: 'action', default: '',
      description: a.description, experimental: !!a.inferred, stubbed: !a.write.length
    });
  }
  return out;
}

/** Category and illustration of a protocol definition (defaults to an over-ear headset). */
export function protocolCategory(def: ProtocolDefinition): { category: DeviceCategory; imageKey: DeviceImageKey } {
  const category = isDeviceCategory(def.category) ? def.category : 'headset';
  return { category, imageKey: def.imageKey ?? DEFAULT_IMAGE_KEY[category] };
}

export function protocolIsExperimental(def: ProtocolDefinition): boolean {
  return def.settings.some((s) => s.inferred) || def.queries.some((q) => q.inferred) || def.parsers.some((p) => p.inferred) || !!def.commitInferred;
}

export function pickInterface(def: ProtocolDefinition, ifaces: HidInterfaceInfo[]): HidInterfaceInfo | null {
  const t = def.transport;
  // Safety: a data-driven protocol only ever opens a vendor-defined collection, never keyboard/mouse/media input.
  if (t.usagePage === undefined || t.usagePage < VENDOR_PAGE_MIN || FORBIDDEN_WRITE_PAGES.includes(t.usagePage)) return null;
  const allowed = ifaces.filter((i) => !(i.usagePage !== undefined && (t.denyUsagePages?.includes(i.usagePage) || FORBIDDEN_WRITE_PAGES.includes(i.usagePage))));
  // Usage page/usage identify the collection reliably on Windows; the interface number is a tiebreaker.
  if (t.usagePage !== undefined && allowed.some((i) => i.usagePage !== undefined)) {
    const byUsage = allowed.filter((i) => i.usagePage === t.usagePage && (t.usage === undefined || i.usage === t.usage));
    return byUsage.find((i) => t.interface === undefined || i.interface === t.interface) ?? byUsage[0] ?? null;
  }
  return allowed.find((i) => t.interface === undefined || i.interface === t.interface) ?? null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, Math.max(0, ms));
    signal?.addEventListener('abort', done, { once: true });
  });
}

interface PendingWait {
  parsers: string[];
  lenient: boolean;
  /** Optional raw reply shape; undefined entries accept any report. */
  reportId?: number;
  reportLength?: number;
  resolve: (ok: boolean) => void;
}

/** Raw report check for a handshake wait. Mirrors the input-query rule: a nonzero report ID is
 *  part of the buffer; report ID 0 means node-hid already stripped it. */
function matchesWaitReport(buf: ArrayLike<number>, wait: PendingWait, def: ProtocolDefinition): boolean {
  if (wait.reportId === undefined && wait.reportLength === undefined) return true;
  const reportId = wait.reportId ?? def.transport.reportId;
  const reportLength = wait.reportLength ?? def.transport.reportLength;
  return reportId === 0
    ? buf.length === reportLength
    : buf.length === reportLength + 1 && buf[0] === reportId;
}

export class JsonHidDriver implements DeviceDriver {
  readonly id: string;
  readonly driverId: string;
  readonly name: string;
  readonly model: string;
  readonly vendorId: number;
  readonly productId: number;
  readonly mock = false;
  readonly experimental: boolean;
  readonly protocolSource: string;
  readonly category: DeviceCategory;
  readonly imageKey: DeviceImageKey;

  private dev: HIDAsync | null = null;
  private status: DeviceStatus = offlineStatus();
  private settings: Record<string, SettingValue> = {};
  private events = new Emitter<DriverEvent>();
  private waiters: PendingWait[] = [];
  private inputs = new InputReportQueue();
  private readonly hasInputQueries: boolean;
  private handshakeAbort: AbortController | null = null;
  private lastWrite = 0;
  private queue: Promise<unknown> = Promise.resolve();
  /** Runs "watch" queries every second (state changed on the device, e.g. the DPI button). */
  private watcher = new Watcher(() => this.runQueries((q) => !!q.watch), (m) => this.events.emit({ type: 'error', message: `live watch: ${m}` }));

  constructor(private def: ProtocolDefinition, private hw: DetectedHardware, private ctx: DriverContext) {
    this.id = hw.key;
    this.driverId = `json:${def.id}`;
    this.name = def.name;
    this.model = def.model;
    this.vendorId = hw.vendorId;
    this.productId = hw.productId;
    this.experimental = protocolIsExperimental(def);
    this.protocolSource = def.source;
    ({ category: this.category, imageKey: this.imageKey } = protocolCategory(def));
    this.hasInputQueries = def.queries.some((q) => !!q.input);
    for (const s of def.settings) this.settings[s.key] = s.default;
  }

  private gated(): string | null {
    return vendorAllowed(this.def.vendorId, this.ctx.vendorWritesAllowed) ? null : gateMessage(this.def.vendorId);
  }

  private async runHandshake(): Promise<void> {
    const ctl = new AbortController();
    this.handshakeAbort = ctl;
    try {
      const result = await runHandshake(this.def, this.handshakeIO(ctl.signal), ctl.signal);
      if (result.ok) this.events.emit({ type: 'log', message: `handshake: ${result.steps} step(s) complete` });
      else if (result.aborted) this.events.emit({ type: 'log', message: 'handshake: aborted' });
      else this.events.emit({ type: 'error', message: `handshake step ${result.failedStep}: ${result.error}` });
    } finally {
      if (this.handshakeAbort === ctl) this.handshakeAbort = null;
    }
  }

  private handshakeIO(signal: AbortSignal): HandshakeIO {
    return {
      send: (w) => this.send(w),
      wait: (expect, timeoutMs, s, report) => this.waitFor(expect, false, timeoutMs, s, report?.reportId, report?.reportLength),
      readFeature: async (reportId, reportLength, expect, timeoutMs, s) => {
        if (!this.dev || s.aborted) return false;
        const got = expect.length ? this.waitFor(expect, false, timeoutMs, s) : null;
        const buf = await this.dev.getFeatureReport(reportId, reportLength + 1);
        this.onReport(Buffer.from(buf));
        return got ? await got : !s.aborted;
      },
      sleep: (ms, s) => sleepAbortable(ms, s)
    };
  }

  /** Register a parser waiter, removed on match, timeout or abort. */
  private waitFor(parsers: string[], lenient: boolean, timeoutMs: number, signal?: AbortSignal, reportId?: number, reportLength?: number): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      let waiter: PendingWait;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.waiters = this.waiters.filter((w) => w !== waiter);
        resolve(ok);
      };
      const onAbort = () => finish(false);
      waiter = { parsers, lenient, reportId, reportLength, resolve: finish };
      this.waiters.push(waiter);
      timer = setTimeout(() => finish(false), Math.max(0, timeoutMs));
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  async connect(): Promise<void> {
    const g = this.gated();
    if (g) throw new Error(g);
    const hid = hidModule();
    if (!hid) throw new Error('node-hid unavailable');
    const iface = pickInterface(this.def, this.hw.interfaces);
    if (!iface) throw new Error('no matching HID interface for protocol transport');
    this.dev = await hid.HIDAsync.open(iface.path);
    this.dev.on('data', (buf: Buffer) => this.onReport(buf));
    this.dev.on('error', (err: Error) => {
      this.events.emit({ type: 'error', message: err.message });
    });
    this.ctx.log(`opened ${iface.path} for ${this.def.id}`);
    // Connect-time handshake (e.g. Poly HELLO sessions) runs once before any query. It is part
    // of connecting, not a user setting write, so Experimental mode does not gate it.
    if (this.def.handshake?.length) await this.runHandshake();
    if (this.def.queries.some((q) => q.watch)) this.watcher.start();
    // No status query/parser: the HID device is present; treat as connected so it appears in the UI.
    const hasStatus = this.def.queries.length > 0 || this.def.parsers.some((p) => p.fields.some((f) => f.target === 'connected' || f.target === 'battery' || f.target === 'connection'));
    this.status = hasStatus
      ? { connected: false, connection: 'unknown', battery: null, charging: null, extra: { receiver: 'present' }, updatedAt: Date.now() }
      : { connected: true, connection: 'usb', battery: null, charging: null, extra: {}, updatedAt: Date.now() };
  }

  async disconnect(): Promise<void> {
    this.handshakeAbort?.abort();
    this.handshakeAbort = null;
    this.watcher.stop();
    this.inputs.clear();
    const d = this.dev;
    this.dev = null;
    try { await d?.close(); } catch { /* ignore */ }
    this.status = offlineStatus();
    this.events.clear();
  }

  peekStatus(): DeviceStatus { return this.status; }
  describe(): SettingDescriptor[] { return descriptorsFromProtocol(this.def); }
  getSettings(): Record<string, SettingValue> { return { ...this.settings }; }
  onEvent(l: (e: DriverEvent) => void): () => void { return this.events.on(l); }

  private onReport(buf: Buffer): void {
    // An input query owns this report when its ID and wire length match; do not decode it twice.
    if (this.hasInputQueries && this.inputs.push(buf, this.def)) return;

    // node-hid strips the report ID on Windows only when the device uses report ID 0;
    // parsers address the payload, so strip a matching leading report ID. Input queries may
    // carry a report ID other than transport.reportId, so recognise those too.
    const rid = this.def.transport.reportId;
    let payload = buf;
    if (rid !== 0 && buf[0] === rid) {
      payload = buf.subarray(1);
    } else if (this.hasInputQueries && this.def.queries.some((q) => q.input && (q.reportId ?? rid) !== 0 && matchesInputReport(this.def, q, buf))) {
      payload = buf.subarray(1);
    }
    let res = decodeReport(this.def.parsers, payload);
    if (!res) {
      const lenient = this.waiters.find((w) => w.lenient);
      const parser = lenient && this.def.parsers.find((p) => p.id === lenient.parsers[0]);
      if (parser) {
        res = decodeWith(parser, payload);
        this.events.emit({ type: 'log', message: `rx (${parser.id}, echo byte did not match; decoded leniently) ${toHex(payload.subarray(0, 8))}` });
      }
    }
    if (!res) {
      this.events.emit({ type: 'log', message: `rx ${toHex(payload.subarray(0, 16))}` });
      return;
    }
    this.applyDecode(res, payload);
    const hit = res.parserId;
    this.waiters = this.waiters.filter((w) => {
      if (w.parsers.includes(hit) && matchesWaitReport(buf, w, this.def)) { w.resolve(true); return false; }
      return true;
    });
  }

  /** Update status/settings from a decoded report, honouring Experimental mode. */
  private applyDecode(res: DecodeResult, payload: Buffer): void {
    if (res.inferred && !this.ctx.experimental()) {
      this.events.emit({ type: 'log', message: `rx (${res.parserId}, inferred parser ignored) ${toHex(payload.subarray(0, 16))}` });
      return;
    }
    const { extra: rawExtra, ...rest } = res.status;
    const extra = normalizeMic(rawExtra);
    const next: DeviceStatus = { ...this.status, ...rest, extra: { ...this.status.extra, ...extra }, updatedAt: Date.now() };
    if (rest.battery !== undefined || rest.connection !== undefined) next.connected = rest.connected ?? (next.connection !== 'offline');
    this.status = next;
    this.events.emit({ type: 'status', status: next });
    for (const [k, v] of Object.entries(res.settings)) {
      this.settings[k] = v;
      this.events.emit({ type: 'setting', key: k, value: v, source: 'device' });
    }
  }

  /** Decode a report that an input query matched by report ID and length. */
  private consumeInputReport(q: ProtocolQuery, report: Buffer): void {
    const rid = q.reportId ?? this.def.transport.reportId;
    const payload = rid === 0 ? report : report.subarray(1);
    const expected = this.def.parsers.filter((p) => q.expect.includes(p.id));
    let res = decodeReport(expected, payload);
    if (!res && q.lenient && expected[0]) res = decodeWith(expected[0], payload);
    if (!res) {
      this.events.emit({ type: 'log', message: `rx (input ${q.id}, no parser matched) ${toHex(payload.subarray(0, 16))}` });
      return;
    }
    this.applyDecode(res, payload);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => undefined);
    return p;
  }

  private async send(w: EncodedWrite): Promise<void> {
    const g = this.gated();
    if (g) throw new Error(g);
    if (!this.dev) throw new Error('device not open');
    const gap = this.def.transport.writeGapMs ?? 10;
    const wait = this.lastWrite + gap - Date.now();
    if (wait > 0) await sleep(wait);
    if (w.method === 'feature') await this.dev.sendFeatureReport(w.report);
    else await this.dev.write(w.report);
    this.lastWrite = Date.now();
    this.events.emit({ type: 'log', message: `tx ${toHex(w.report.slice(0, 24))}` });
  }

  async getStatus(): Promise<DeviceStatus> {
    await this.runQueries((q) => !!q.poll).catch((e: Error) => this.events.emit({ type: 'error', message: e.message }));
    return this.status;
  }

  private async runQueries(pick: (q: ProtocolDefinition['queries'][number]) => boolean): Promise<void> {
    if (!this.dev || this.gated()) return;
    await this.serial(async () => {
      for (const q of this.def.queries.filter(pick)) {
        if (q.inferred && !this.ctx.experimental()) continue;
        const reportId = q.reportId ?? this.def.transport.reportId;
        const reportLength = q.reportLength ?? this.def.transport.reportLength;
        if (q.input) {
          const report = await this.inputs.takeOrWait(this.def, q, this.def.transport.responseTimeoutMs ?? 500);
          if (report) this.consumeInputReport(q, Buffer.from(report));
          continue;
        }
        const report = frame(this.def, expandTemplate(q.request, 0, {}), reportId, reportLength);
        if (q.readFeature) {
          if (q.request.length) await this.send({ method: 'feature', report, reportId, reportLength });
          const buf = await this.dev!.getFeatureReport(reportId, reportLength + 1);
          this.onReport(Buffer.from(buf));
          continue;
        }
        const got = this.waitFor(q.expect, !!q.lenient, this.def.transport.responseTimeoutMs ?? 500);
        await this.send({ method: q.method ?? this.def.transport.method, report, reportId, reportLength });
        await got;
      }
    });
  }

  async setSetting(key: string, value: SettingValue): Promise<SetResult> {
    const s: ProtocolSetting | undefined = this.def.settings.find((x) => x.key === key);
    if (!s) return { ok: false, error: `unknown setting ${key}` };
    this.settings[key] = value;
    const g = this.gated();
    if (g) return { ok: true, deferred: true, note: g };
    if (s.stubbed) return { ok: true, deferred: true, note: 'stubbed: requires virtual audio driver' };
    if (!s.write?.length) return { ok: true, deferred: true, note: 'no known device command' };
    if (s.inferred && !this.ctx.experimental()) return { ok: true, deferred: true, note: 'inferred command; enable experimental mode to send' };
    if (!this.dev) return { ok: true, deferred: true, note: 'device offline; will apply on reconnect' };
    try {
      const writes = encodeSetting(this.def, s, value);
      const commit = this.def.commit && (!this.def.commitInferred || this.ctx.experimental()) ? encodeWrites(this.def, this.def.commit) : [];
      await this.serial(async () => { for (const w of [...writes, ...commit]) await this.send(w); });
      return { ok: true, written: [...writes, ...commit].map((w) => toHex(w.report)) };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  async runAction(actionId: string): Promise<SetResult> {
    const a = this.def.actions?.find((x) => x.id === actionId);
    if (!a) return { ok: false, error: `unknown action ${actionId}` };
    const g = this.gated();
    if (g) return { ok: false, error: g };
    if (a.inferred && !this.ctx.experimental()) return { ok: false, error: 'inferred action; enable experimental mode' };
    if (!this.dev) return { ok: false, error: 'device offline' };
    try {
      const writes = encodeWrites(this.def, a.write);
      await this.serial(async () => { for (const w of writes) await this.send(w); });
      return { ok: true, written: writes.map((w) => toHex(w.report)) };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
}

export function jsonHidFactory(def: ProtocolDefinition, vendorPolicy?: (vendorId: number) => boolean): DriverFactory {
  return {
    driverId: `json:${def.id}`,
    label: def.name,
    ...protocolCategory(def),
    ids: def.productIds.map((productId) => ({ vendorId: def.vendorId, productId })),
    // Gated vendors are not claimed unless opted in, so the HID-free fallback driver keeps the device.
    detect: (hw) => vendorAllowed(def.vendorId, vendorPolicy) && pickInterface(def, hw.interfaces) !== null,
    create: (hw, ctx) => new JsonHidDriver(def, hw, ctx)
  };
}

/** Map vendor mic-status field names onto the ones the UI reads (micAttached, micMuted). */
function normalizeMic(extra?: DeviceStatus['extra']): DeviceStatus['extra'] | undefined {
  if (!extra) return extra;
  const out = { ...extra };
  if ('micJackConnected' in out && !('micAttached' in out)) out.micAttached = Boolean(out.micJackConnected);
  if ('micEnabled' in out && !('micMuted' in out)) out.micMuted = !out.micEnabled;
  return out;
}
