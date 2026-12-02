// A deterministic virtual HID device for tests and `npm run emulate`.
//
// It plugs into the real seams — RawHid, HidOpener, HidInterfaceInfo — so a script pack, the
// JSON protocol driver or a builtin driver can talk to it without any production change. Nothing
// is timed: every operation settles immediately and faults are injected instead of sleeping.
//
// Strictness is the point (GitHub issue #4): a report sent with the wrong kind, report ID, length
// or interface fails with an explicit error and a recorded transcript entry.
import type { DetectedHardware, HidInterfaceInfo } from '../driver';
import type { HidOpener } from '../plugins/hid-broker';
import { Transcript } from './transcript';
import {
  inputBufferLength, writeBufferLength,
  type EmulatedDeviceSpec, type EmulatedHandle, type EmulatedHidModule, type EmulatedInterfaceSpec,
  type EmulatedReportSpec, type FeatureReadHandler, type FaultKind, type FaultSpec, type InputHandler,
  type ReportContext, type ReportKind, type TranscriptEntry, type WriteHandler
} from './types';

/** Base class for every emulator failure, so a test can tell device behaviour from a driver bug. */
export class EmulatorError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'EmulatorError';
  }
}

/** The report existed but its kind, ID, length or interface did not match the virtual hardware. */
export class EmulatorProtocolError extends EmulatorError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'EmulatorProtocolError';
  }
}

export class EmulatorTimeoutError extends EmulatorError {
  constructor(message: string) {
    super(message);
    this.name = 'EmulatorTimeoutError';
  }
}

export class EmulatorBusyError extends EmulatorError {
  constructor(message: string) {
    super(message);
    this.name = 'EmulatorBusyError';
  }
}

export class EmulatorDisconnectedError extends EmulatorError {
  constructor(message: string) {
    super(message);
    this.name = 'EmulatorDisconnectedError';
  }
}

interface NormReport {
  id: number;
  length: number;
  value: number[];
  label?: string;
}

interface NormInterface {
  info: HidInterfaceInfo;
  output: Map<number, NormReport>;
  feature: Map<number, NormReport>;
  input: Map<number, NormReport>;
}

interface PendingFault {
  spec: FaultSpec;
  remaining: number;
}

const hex2 = (n: number) => n.toString(16).padStart(2, '0');
const hex4 = (n: number) => n.toString(16).padStart(4, '0');
const reportName = (kind: ReportKind) => (kind === 'output' ? 'OUTPUT' : kind === 'feature' ? 'FEATURE' : 'INPUT');

function int(value: unknown, what: string, min: number, max: number): number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    throw new EmulatorProtocolError(`emulator: ${what} must be an integer ${min}-${max} (got ${String(value)})`);
  }
  return value as number;
}

function byteArray(value: unknown, what: string): number[] {
  if (!Array.isArray(value)) throw new EmulatorProtocolError(`emulator: ${what} must be an array of bytes`);
  const out: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const b = value[i];
    if (!Number.isInteger(b) || b < 0 || b > 255) throw new EmulatorProtocolError(`emulator: ${what}[${i}] = ${String(b)} is not a byte`);
    out.push(b);
  }
  return out;
}

function toBytes(data: number[] | Buffer, what: string): number[] {
  if (!data || typeof (data as ArrayLike<number>).length !== 'number') {
    throw new EmulatorProtocolError(`emulator: ${what} must be an array of bytes`);
  }
  const bytes = Array.from(data as ArrayLike<number>);
  if (!bytes.length) throw new EmulatorProtocolError(`emulator: ${what} was empty; a report buffer starts with its report ID`);
  for (const b of bytes) {
    if (!Number.isInteger(b) || b < 0 || b > 255) throw new EmulatorProtocolError(`emulator: ${what} contains a non-byte value (${String(b)})`);
  }
  return bytes;
}

function normalizeReport(raw: EmulatedReportSpec, where: string): NormReport {
  if (!raw || typeof raw !== 'object') throw new EmulatorProtocolError(`emulator: ${where} must be an object`);
  const id = int(raw.id, `${where}.id`, 0, 255);
  const length = int(raw.length, `${where}.length`, 0, 1024);
  const value = raw.value === undefined ? [] : byteArray(raw.value, `${where}.value`);
  if (value.length > length) throw new EmulatorProtocolError(`emulator: ${where}.value has ${value.length} bytes but the report payload is ${length}`);
  return { id, length, value, label: typeof raw.label === 'string' ? raw.label : undefined };
}

function normalizeReports(list: EmulatedReportSpec[] | undefined, kind: ReportKind, where: string): Map<number, NormReport> {
  const map = new Map<number, NormReport>();
  for (const [i, raw] of (list ?? []).entries()) {
    const report = normalizeReport(raw, `${where}.${kind}[${i}]`);
    if (map.has(report.id)) throw new EmulatorProtocolError(`emulator: ${where}.${kind} declares report 0x${hex2(report.id)} twice`);
    map.set(report.id, report);
  }
  return map;
}

function normalizeSpec(spec: EmulatedDeviceSpec): { spec: EmulatedDeviceSpec; ifaces: NormInterface[] } {
  if (!spec || typeof spec !== 'object') throw new EmulatorProtocolError('emulator: a device spec is required');
  const vendorId = int(spec.vendorId, 'vendorId', 0, 0xffff);
  const productId = int(spec.productId, 'productId', 0, 0xffff);
  if (!Array.isArray(spec.interfaces) || !spec.interfaces.length) throw new EmulatorProtocolError('emulator: the device needs at least one HID interface');
  const interfaces: EmulatedInterfaceSpec[] = [];
  const ifaces: NormInterface[] = [];
  const seenInterfaces = new Set<number>();
  const seenPaths = new Set<string>();
  for (const [i, raw] of spec.interfaces.entries()) {
    const where = `interfaces[${i}]`;
    if (!raw || typeof raw !== 'object') throw new EmulatorProtocolError(`emulator: ${where} must be an object`);
    const number = int(raw.interface, `${where}.interface`, 0, 255);
    if (seenInterfaces.has(number)) throw new EmulatorProtocolError(`emulator: ${where}.interface ${number} is declared twice`);
    seenInterfaces.add(number);
    const usagePage = raw.usagePage === undefined ? undefined : int(raw.usagePage, `${where}.usagePage`, 0, 0xffff);
    const usage = raw.usage === undefined ? undefined : int(raw.usage, `${where}.usage`, 0, 0xffff);
    const path = raw.path ?? `emulator://${hex4(vendorId)}:${hex4(productId)}/mi${String(number).padStart(2, '0')}${usagePage === undefined ? '' : `/up${hex4(usagePage)}`}`;
    if (typeof path !== 'string' || !path) throw new EmulatorProtocolError(`emulator: ${where}.path must be a non-empty string`);
    if (seenPaths.has(path)) throw new EmulatorProtocolError(`emulator: ${where}.path "${path}" is declared twice`);
    seenPaths.add(path);
    const info: HidInterfaceInfo = {
      vendorId, productId, path, interface: number, usagePage, usage,
      product: raw.product ?? spec.product, manufacturer: raw.manufacturer ?? spec.manufacturer,
      serialNumber: raw.serialNumber ?? spec.serialNumber
    };
    ifaces.push({
      info,
      output: normalizeReports(raw.output, 'output', where),
      feature: normalizeReports(raw.feature, 'feature', where),
      input: normalizeReports(raw.input, 'input', where)
    });
    interfaces.push({
      interface: number, usagePage, usage, path, product: info.product, manufacturer: info.manufacturer,
      serialNumber: info.serialNumber,
      output: (raw.output ?? []).map((r) => ({ ...r, value: r.value ? [...r.value] : undefined })),
      feature: (raw.feature ?? []).map((r) => ({ ...r, value: r.value ? [...r.value] : undefined })),
      input: (raw.input ?? []).map((r) => ({ ...r, value: r.value ? [...r.value] : undefined }))
    });
  }
  return {
    spec: {
      vendorId, productId, product: spec.product, manufacturer: spec.manufacturer, serialNumber: spec.serialNumber,
      key: spec.key, interfaces
    },
    ifaces
  };
}

class EmulatedHandleImpl implements EmulatedHandle {
  private dataListeners = new Set<(b: Buffer) => void>();
  private errorListeners = new Set<(e: Error) => void>();
  private dead = false;

  constructor(private readonly owner: EmulatedDevice, private readonly iface: NormInterface, readonly path: string) {}

  get interface(): number {
    return this.iface.info.interface;
  }

  get closed(): boolean {
    return this.dead;
  }

  write(data: number[] | Buffer): Promise<number> {
    return this.owner.writeReport(this, 'output', data);
  }

  sendFeatureReport(data: number[] | Buffer): Promise<number> {
    return this.owner.writeReport(this, 'feature', data);
  }

  getFeatureReport(reportId: number, length: number): Promise<Buffer> {
    return this.owner.readFeatureReport(this, reportId, length);
  }

  on(event: 'data', listener: (b: Buffer) => void): this;
  on(event: 'error', listener: (e: Error) => void): this;
  on(event: 'data' | 'error', listener: ((b: Buffer) => void) | ((e: Error) => void)): this {
    if (event === 'data') this.dataListeners.add(listener as (b: Buffer) => void);
    else this.errorListeners.add(listener as (e: Error) => void);
    return this;
  }

  close(): void {
    this.dead = true;
    this.dataListeners.clear();
    this.errorListeners.clear();
    this.owner.forgetHandle(this);
  }

  deliver(report: Buffer): void {
    for (const listener of [...this.dataListeners]) listener(report);
  }

  deliverError(error: Error): void {
    for (const listener of [...this.errorListeners]) listener(error);
  }

  markDead(): void {
    this.dead = true;
  }
}

/**
 * A virtual USB HID device made of one or more collections.
 *
 * Report lengths are HID payload lengths excluding the report-ID byte; see the helpers in types.ts.
 */
export class EmulatedDevice {
  readonly spec: EmulatedDeviceSpec;
  readonly key: string;
  readonly transcript = new Transcript();
  readonly opener: HidOpener;

  private readonly ifaces: NormInterface[];
  private readonly byPath = new Map<string, NormInterface>();
  private readonly byNumber = new Map<number, NormInterface>();
  private readonly handles = new Set<EmulatedHandleImpl>();
  private readonly handlers = new Map<string, WriteHandler | FeatureReadHandler>();
  private readonly featureState = new Map<string, number[]>();
  private readonly faults: PendingFault[] = [];
  private connected = true;
  private clock = 0;

  constructor(spec: EmulatedDeviceSpec) {
    const normalized = normalizeSpec(spec);
    this.spec = normalized.spec;
    this.ifaces = normalized.ifaces;
    this.key = spec.key ?? `${hex4(spec.vendorId)}:${hex4(spec.productId)}:emulated`;
    for (const iface of this.ifaces) {
      this.byPath.set(iface.info.path, iface);
      this.byNumber.set(iface.info.interface, iface);
    }
    this.opener = async (path: string) => this.openByPath(path);
  }

  /* -------------------------------------------------------------- device state */

  get isConnected(): boolean {
    return this.connected;
  }

  interfaces(): HidInterfaceInfo[] {
    return this.ifaces.map((i) => ({ ...i.info }));
  }

  hardware(): DetectedHardware {
    return {
      key: this.key,
      vendorId: this.spec.vendorId,
      productId: this.spec.productId,
      serial: this.spec.serialNumber ?? 'emulated',
      product: this.spec.product ?? 'Emulated HID device',
      interfaces: this.interfaces()
    };
  }

  /** Virtual clock in ms. Only transcript timestamps use it; no real timer exists. */
  now(): number {
    return this.clock;
  }

  /** Advance the virtual clock (labels phases in the transcript). Never sleeps. */
  advance(ms: number): this {
    if (!Number.isFinite(ms) || ms < 0) throw new EmulatorError(`emulator: advance(ms) needs a finite number >= 0 (got ${String(ms)})`);
    this.clock += ms;
    return this;
  }

  /* -------------------------------------------------------------- behaviour */

  onOutput(reportId: number, handler: WriteHandler, iface?: number): this {
    return this.registerHandler('output', reportId, handler, iface);
  }

  onFeatureWrite(reportId: number, handler: WriteHandler, iface?: number): this {
    return this.registerHandler('feature', reportId, handler, iface);
  }

  onFeatureRead(reportId: number, handler: FeatureReadHandler, iface?: number): this {
    return this.registerHandler('feature', reportId, handler, iface, true);
  }

  /** Called for every input report this device emits (notifications). */
  onInput(reportId: number, handler: InputHandler, iface?: number): this {
    return this.registerHandler('input', reportId, handler, iface);
  }

  private registerHandler(
    kind: ReportKind, reportId: number, handler: WriteHandler | FeatureReadHandler | InputHandler, iface: number | undefined, read = false
  ): this {
    const target = this.resolveInterface(kind, reportId, iface, `${read ? 'featureRead' : kind} handler`);
    const key = this.handlerKey(target, kind, reportId, read);
    this.handlers.set(key, handler);
    return this;
  }

  private handlerKey(iface: NormInterface, kind: ReportKind, reportId: number, read: boolean): string {
    return `${iface.info.interface}:${kind}:${read ? 'read' : 'write'}:${reportId}`;
  }

  /** Make the next matching operations fail. First registered wins; default `times` is 1. */
  fault(spec: FaultSpec): this {
    if (!spec || typeof spec !== 'object') throw new EmulatorError('emulator: fault() needs a spec');
    const kinds: FaultKind[] = ['open', 'output', 'feature', 'featureRead'];
    if (!kinds.includes(spec.kind)) throw new EmulatorError(`emulator: fault kind must be one of ${kinds.join(', ')}`);
    const errors = ['timeout', 'busy', 'io'];
    if (!errors.includes(spec.error)) throw new EmulatorError(`emulator: fault error must be one of ${errors.join(', ')}`);
    if (spec.reportId !== undefined) int(spec.reportId, 'fault.reportId', 0, 255);
    if (spec.interface !== undefined) int(spec.interface, 'fault.interface', 0, 255);
    const times = spec.times ?? 1;
    if (times !== Infinity && (!Number.isInteger(times) || times < 1)) throw new EmulatorError(`emulator: fault.times must be an integer >= 1 (got ${String(times)})`);
    this.faults.push({ spec: { ...spec }, remaining: times });
    return this;
  }

  clearFaults(): this {
    this.faults.length = 0;
    return this;
  }

  private takeFault(kind: FaultKind, iface?: NormInterface, reportId?: number): FaultSpec | null {
    for (const pending of this.faults) {
      if (pending.remaining <= 0) continue;
      if (pending.spec.kind !== kind) continue;
      if (pending.spec.interface !== undefined && pending.spec.interface !== iface?.info.interface) continue;
      if (pending.spec.reportId !== undefined && pending.spec.reportId !== reportId) continue;
      if (pending.remaining !== Infinity) pending.remaining--;
      return pending.spec;
    }
    return null;
  }

  private faultError(fault: FaultSpec, what: string): EmulatorError {
    const detail = fault.message ? `: ${fault.message}` : '';
    switch (fault.error) {
      case 'timeout': return new EmulatorTimeoutError(`emulator: ${what} timed out${detail}`);
      case 'busy': return new EmulatorBusyError(`emulator: device busy (${what})${detail}`);
      case 'io': return new EmulatorError(`emulator: I/O error during ${what}${detail}`);
    }
  }

  /* -------------------------------------------------------------- feature values */

  featureValue(reportId: number, iface?: number): number[] {
    const target = this.resolveInterface('feature', reportId, iface, 'feature value');
    const report = target.feature.get(reportId)!;
    return [...(this.featureState.get(this.stateKey(target, reportId)) ?? report.value)];
  }

  setFeatureValue(reportId: number, payload: number[], iface?: number): void {
    const target = this.resolveInterface('feature', reportId, iface, 'feature value');
    this.storeFeatureValue(target, reportId, payload);
  }

  private stateKey(iface: NormInterface, reportId: number): string {
    return `${iface.info.interface}:${reportId}`;
  }

  private storeFeatureValue(iface: NormInterface, reportId: number, payload: number[]): void {
    const report = iface.feature.get(reportId);
    if (!report) throw new EmulatorProtocolError(`emulator: interface ${iface.info.interface} has no FEATURE report 0x${hex2(reportId)}`);
    const bytes = byteArray(payload, `feature 0x${hex2(reportId)} value`);
    if (bytes.length > report.length) {
      throw new EmulatorProtocolError(`emulator: feature 0x${hex2(reportId)} value has ${bytes.length} bytes but the payload is ${report.length}`);
    }
    this.featureState.set(this.stateKey(iface, reportId), bytes);
  }

  /* -------------------------------------------------------------- open / close */

  async openByPath(path: string): Promise<EmulatedHandle> {
    const fault = this.takeFault('open');
    if (fault) throw this.faultError(fault, `opening ${path}`);
    if (!this.connected) throw new EmulatorDisconnectedError('emulator: the device is disconnected; reconnect() before opening it');
    const iface = this.byPath.get(path);
    if (!iface) {
      throw new EmulatorProtocolError(`emulator: no interface has path "${path}" (paths: ${[...this.byPath.keys()].join(', ')})`);
    }
    const handle = new EmulatedHandleImpl(this, iface, iface.info.path);
    this.handles.add(handle);
    return handle;
  }

  async openInterface(interfaceNumber: number): Promise<EmulatedHandle> {
    const iface = this.byNumber.get(interfaceNumber);
    if (!iface) throw new EmulatorProtocolError(`emulator: no interface number ${interfaceNumber}`);
    return this.openByPath(iface.info.path);
  }

  forgetHandle(handle: EmulatedHandleImpl): void {
    this.handles.delete(handle);
  }

  /** Unplug: open handles get an `error` event and every later operation fails. Reconnect to open again. */
  disconnect(reason = 'device disconnected'): void {
    if (!this.connected) return;
    this.connected = false;
    for (const handle of [...this.handles]) {
      handle.markDead();
      handle.deliverError(new EmulatorDisconnectedError(`emulator: ${reason}`));
      this.handles.delete(handle);
    }
  }

  /** Plug back in. Handles opened before the unplug stay dead, like real HID handles; open a new one. */
  reconnect(): void {
    this.connected = true;
  }

  /* -------------------------------------------------------------- device-initiated traffic */

  /** Emit one input report. `payload` excludes the report ID; unnumbered reports travel without the byte. */
  emitInput(reportId: number, payload: number[], opts: { interface?: number } = {}): void {
    if (!this.connected) throw new EmulatorDisconnectedError('emulator: cannot emit an input report while disconnected');
    const target = this.resolveInterface('input', reportId, opts.interface, 'input report');
    const report = target.input.get(reportId)!;
    const bytes = byteArray(payload, `input 0x${hex2(reportId)} payload`);
    if (bytes.length !== report.length) {
      throw new EmulatorProtocolError(
        `emulator: INPUT report 0x${hex2(reportId)} on interface ${target.info.interface} payload must be exactly ${report.length} bytes (got ${bytes.length})`
      );
    }
    const wire = reportId === 0 ? [...bytes] : [reportId, ...bytes];
    this.record(target, 'in', 'input', reportId, wire, true);
    this.notifyInput(target, reportId, bytes);
    this.deliver(target, wire);
  }

  private notifyInput(iface: NormInterface, reportId: number, payload: number[]): void {
    const handler = this.handlers.get(this.handlerKey(iface, 'input', reportId, false)) as InputHandler | undefined;
    if (!handler) return;
    handler({
      device: this,
      iface: { ...iface.info },
      interfaceNumber: iface.info.interface,
      reportId,
      payload,
      emitInput: (id, next) => this.emitInput(id, next, { interface: iface.info.interface })
    });
  }

  /** Emit a raw `data` buffer as node-hid would deliver it; matched against the declared input reports. */
  emitRawInput(data: number[] | Buffer, opts: { interface?: number } = {}): void {
    if (!this.connected) throw new EmulatorDisconnectedError('emulator: cannot emit an input report while disconnected');
    const bytes = toBytes(data, 'emitRawInput');
    const candidates = this.ifaces.filter((iface) => {
      if (opts.interface !== undefined && iface.info.interface !== opts.interface) return false;
      return [...iface.input.values()].some((r) => inputBufferLength(r.id, r.length) === bytes.length && (r.id === 0 || bytes[0] === r.id));
    });
    if (!candidates.length) {
      const declared = this.ifaces.map((i) => `interface ${i.info.interface}: ${[...i.input.values()].map((r) => `0x${hex2(r.id)} (${inputBufferLength(r.id, r.length)} bytes)`).join(', ') || 'none'}`).join('; ');
      throw new EmulatorProtocolError(`emulator: no declared INPUT report matches a ${bytes.length}-byte buffer (declared: ${declared})`);
    }
    if (candidates.length > 1) throw new EmulatorProtocolError(`emulator: ${bytes.length}-byte input is ambiguous; pass { interface } (candidates: ${candidates.map((c) => c.info.interface).join(', ')})`);
    const target = candidates[0];
    const report = [...target.input.values()].find((r) => inputBufferLength(r.id, r.length) === bytes.length && (r.id === 0 || bytes[0] === r.id))!;
    this.record(target, 'in', 'input', report.id, bytes, true);
    this.notifyInput(target, report.id, report.id === 0 ? bytes : bytes.slice(1));
    this.deliver(target, bytes);
  }

  private deliver(iface: NormInterface, bytes: number[]): void {
    const buffer = Buffer.from(bytes);
    for (const handle of [...this.handles]) if (handle.interface === iface.info.interface && !handle.closed) handle.deliver(buffer);
  }

  /* -------------------------------------------------------------- I/O used by handles */

  async writeReport(handle: EmulatedHandleImpl, kind: 'output' | 'feature', data: number[] | Buffer): Promise<number> {
    const bytes = toBytes(data, `${reportName(kind)} write`);
    const reportId = bytes[0];
    const iface = this.byNumber.get(handle.interface)!;
    const reported = (error: EmulatorError) => {
      this.record(iface, 'out', kind, reportId, bytes, false, error.message);
      return error;
    };
    const liveness = this.livenessError(handle);
    if (liveness) throw reported(liveness);
    const map = kind === 'output' ? iface.output : iface.feature;
    const report = map.get(reportId);
    if (!report) throw reported(this.kindOrIdError(iface, kind, reportId, bytes.length));
    const expected = writeBufferLength(report.length);
    if (bytes.length !== expected) throw reported(this.lengthError(iface, kind, reportId, report.length, bytes.length));
    const fault = this.takeFault(kind, iface, reportId);
    if (fault) throw reported(this.faultError(fault, this.describeOperation(iface, kind, reportId, bytes.length)));
    const entry = this.record(iface, 'out', kind, reportId, bytes, true);
    const handler = this.handlers.get(this.handlerKey(iface, kind, reportId, false)) as WriteHandler | undefined;
    if (handler) {
      const ctx: ReportContext = {
        device: this,
        iface: { ...iface.info },
        interfaceNumber: iface.info.interface,
        kind,
        reportId,
        frame: [...bytes],
        payload: bytes.slice(1),
        emitInput: (id, payload) => this.emitInput(id, payload, { interface: iface.info.interface }),
        setFeatureValue: (payload) => {
          if (kind !== 'feature') throw new EmulatorProtocolError('emulator: setFeatureValue() is only meaningful for a feature write');
          this.storeFeatureValue(iface, reportId, payload);
        }
      };
      try {
        const result: unknown = handler(ctx);
        if (typeof result === 'object' && result !== null && 'then' in result && typeof result.then === 'function') {
          throw new EmulatorProtocolError('emulator: report handlers must be synchronous (the emulator has no timers; emit input from a scenario step instead)');
        }
      } catch (e) {
        const wrapped = e instanceof EmulatorError
          ? e
          : new EmulatorProtocolError(`emulator: device rejected ${this.describeOperation(iface, kind, reportId, bytes.length)}: ${(e as Error).message}`, { cause: e });
        entry.ok = false;
        entry.error = wrapped.message;
        throw wrapped;
      }
    }
    return bytes.length;
  }

  async readFeatureReport(handle: EmulatedHandleImpl, reportId: number, length: number): Promise<Buffer> {
    const iface = this.byNumber.get(handle.interface)!;
    const reported = (error: EmulatorError) => {
      this.record(iface, 'in', 'feature', reportId, [], false, error.message, length);
      return error;
    };
    int(reportId, 'getFeatureReport(reportId)', 0, 255);
    int(length, 'getFeatureReport(length)', 1, 1025);
    const liveness = this.livenessError(handle);
    if (liveness) throw reported(liveness);
    const report = iface.feature.get(reportId);
    if (!report) throw reported(this.kindOrIdError(iface, 'feature', reportId, length));
    const expected = writeBufferLength(report.length);
    if (length !== expected) throw reported(this.lengthError(iface, 'feature', reportId, report.length, length, true));
    const fault = this.takeFault('featureRead', iface, reportId);
    if (fault) throw reported(this.faultError(fault, this.describeOperation(iface, 'feature', reportId, length)));
    const handler = this.handlers.get(this.handlerKey(iface, 'feature', reportId, true)) as FeatureReadHandler | undefined;
    let payload: number[] | void;
    try {
      payload = handler
        ? handler({
          device: this,
          iface: { ...iface.info },
          interfaceNumber: iface.info.interface,
          reportId,
          length,
          setFeatureValue: (value) => this.storeFeatureValue(iface, reportId, value)
        })
        : undefined;
    } catch (e) {
      const wrapped = e instanceof EmulatorError
        ? e
        : new EmulatorProtocolError(`emulator: device rejected GET_FEATURE 0x${hex2(reportId)} on interface ${iface.info.interface}: ${(e as Error).message}`, { cause: e });
      throw reported(wrapped);
    }
    if (payload !== undefined) {
      if (!Array.isArray(payload)) {
        throw reported(new EmulatorProtocolError(`emulator: GET_FEATURE 0x${hex2(reportId)} handler must return payload bytes or nothing`));
      }
      try { payload = byteArray(payload, `feature 0x${hex2(reportId)} payload`); } catch (e) { throw reported(e as EmulatorError); }
    }
    if (payload === undefined) payload = this.featureState.get(this.stateKey(iface, reportId)) ?? report.value;
    if (payload.length > report.length) {
      throw reported(new EmulatorProtocolError(
        `emulator: FEATURE report 0x${hex2(reportId)} on interface ${iface.info.interface} produced ${payload.length} payload bytes, declared length is ${report.length}`
      ));
    }
    const bytes = [reportId, ...payload, ...new Array(report.length - payload.length).fill(0)];
    this.record(iface, 'in', 'feature', reportId, bytes, true);
    return Buffer.from(bytes);
  }

  /* -------------------------------------------------------------- helpers */

  private livenessError(handle: EmulatedHandleImpl): EmulatorError | null {
    if (!this.connected) return new EmulatorDisconnectedError('emulator: the device is disconnected');
    if (handle.closed) return new EmulatorDisconnectedError(`emulator: handle for ${handle.path} was closed; open the interface again`);
    return null;
  }

  private describeOperation(iface: NormInterface, kind: ReportKind, reportId: number, length: number): string {
    return `${reportName(kind)} report 0x${hex2(reportId)} on interface ${iface.info.interface} (${length} bytes)`;
  }

  private kindOrIdError(iface: NormInterface, kind: 'output' | 'feature', reportId: number, _length: number): EmulatorError {
    const otherKind = kind === 'output' ? 'feature' : 'output';
    const other = (otherKind === 'feature' ? iface.feature : iface.output).get(reportId);
    if (other) {
      return new EmulatorProtocolError(
        kind === 'output'
          ? `emulator: report 0x${hex2(reportId)} on interface ${iface.info.interface} is declared FEATURE only; this device does not accept it as an OUTPUT report (use sendFeatureReport)`
          : `emulator: report 0x${hex2(reportId)} on interface ${iface.info.interface} is declared OUTPUT only; this device does not accept it as a FEATURE report (send it with write(); a SET_FEATURE fails)`
      );
    }
    const ids = [...(kind === 'output' ? iface.output : iface.feature).keys()].map((id) => `0x${hex2(id)}`);
    return new EmulatorProtocolError(
      `emulator: interface ${iface.info.interface} has no ${reportName(kind)} report 0x${hex2(reportId)} (declared: ${ids.join(', ') || 'none'})`
    );
  }

  private lengthError(iface: NormInterface, kind: 'output' | 'feature', reportId: number, payloadLength: number, got: number, read = false): EmulatorError {
    const expected = writeBufferLength(payloadLength);
    const verb = read ? 'GET_FEATURE' : reportName(kind);
    return new EmulatorProtocolError(
      `emulator: ${verb} 0x${hex2(reportId)} on interface ${iface.info.interface} must be exactly ${expected} bytes ` +
      `(${payloadLength}-byte payload + report id); got ${got}`
    );
  }

  private resolveInterface(kind: ReportKind, reportId: number, ifaceNumber: number | undefined, where: string): NormInterface {
    if (!Number.isInteger(reportId) || reportId < 0 || reportId > 255) {
      throw new EmulatorProtocolError(`emulator: ${where}: report id must be 0-255 (got ${String(reportId)})`);
    }
    if (ifaceNumber !== undefined) {
      const iface = this.byNumber.get(ifaceNumber);
      if (!iface) throw new EmulatorProtocolError(`emulator: ${where}: no interface number ${ifaceNumber}`);
      if (!iface[kind].has(reportId)) {
        throw new EmulatorProtocolError(`emulator: ${where}: interface ${ifaceNumber} has no ${reportName(kind)} report 0x${hex2(reportId)}`);
      }
      return iface;
    }
    const hits = this.ifaces.filter((i) => i[kind].has(reportId));
    if (hits.length === 1) return hits[0];
    if (!hits.length) throw new EmulatorProtocolError(`emulator: ${where}: no interface declares a ${reportName(kind)} report 0x${hex2(reportId)}`);
    throw new EmulatorProtocolError(`emulator: ${where}: report 0x${hex2(reportId)} exists on interfaces ${hits.map((h) => h.info.interface).join(', ')}; pass the interface number`);
  }

  private record(
    iface: NormInterface, direction: 'out' | 'in', kind: ReportKind, reportId: number, bytes: number[], ok: boolean, error?: string, wireLength?: number
  ): TranscriptEntry {
    return this.transcript.push({
      at: this.clock,
      interface: iface.info.interface,
      path: iface.info.path,
      direction,
      kind,
      reportId,
      length: wireLength ?? bytes.length,
      bytes: [...bytes],
      ok,
      error
    });
  }
}

/** Create an emulated device from a declarative spec. */
export function createEmulatedDevice(spec: EmulatedDeviceSpec): EmulatedDevice {
  return new EmulatedDevice(spec);
}

/** node-hid-shaped module for `hidModule()`-based drivers (the JSON protocol driver). */
export function emulatedHidModule(device: EmulatedDevice): EmulatedHidModule {
  return {
    HIDAsync: { open: (path: string) => device.openByPath(path) },
    devices: () => device.interfaces(),
    devicesAsync: async () => device.interfaces()
  };
}
