// JSON scenario runner for the emulator: load one pack, drive it against a virtual device and
// assert the recorded frames. Used by `npm run emulate` and testable from node:test.
import type { DeviceDriver, DriverContext } from '../driver';
import { JsonHidDriver } from '../drivers/json-hid-driver';
import { ScriptDriver } from '../drivers/script-driver';
import type { SettingValue } from '../../../shared/types';
import { createEmulatedDevice, type EmulatedDevice } from './device';
import { installEmulatedHidModule } from './hid-module';
import { loadPackDir } from './pack';
import { assertFrames, parseFrameBytes, type EmulatorAssertionError } from './transcript';
import {
  type EmulatedDeviceSpec, type EmulatedInterfaceSpec, type EmulatedReportSpec,
  type FaultSpec, type FrameByte, type FrameExpectation, type ReportKind, type TranscriptEntry
} from './types';

export interface ScenarioDeviceDefaults {
  vendorId: number;
  productId: number;
  product: string;
}

export interface ScenarioStepResult {
  step: string;
  ok: boolean;
  message?: string;
}

export interface ScenarioResult {
  ok: boolean;
  pack: { id: string; name: string; driver: string; support: string };
  experimental: boolean;
  transcript: TranscriptEntry[];
  steps: ScenarioStepResult[];
  failures: string[];
  warnings: string[];
  /** Input reports the scenario pushed into the device. */
  inputsEmitted: number;
}

interface ReplyRule {
  kind: 'output' | 'feature';
  reportId?: number;
  interface?: number;
  matchBytes?: Array<number | null>;
  emitReportId: number;
  emitPayload: number[];
  remaining: number;
}

type Step =
  | { kind: 'connect' | 'status' | 'disconnect'; label: string; allowError: boolean }
  | { kind: 'set'; label: string; key: string; value: SettingValue; allowError: boolean }
  | { kind: 'action'; label: string; id: string; allowError: boolean }
  | { kind: 'input'; label: string; reportId: number; payload: number[]; interface?: number; allowError: boolean }
  | { kind: 'advance'; label: string; ms: number; allowError: boolean };

interface Scenario {
  spec: EmulatedDeviceSpec;
  experimental: boolean;
  vendorWritesAllowed: boolean;
  replies: ReplyRule[];
  faults: FaultSpec[];
  steps: Step[];
  expectFrames?: FrameExpectation[];
  expectWrites?: FrameExpectation[];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const where = (at: string) => `scenario${at ? `.${at}` : ''}`;

function obj(v: unknown, at: string): Record<string, unknown> {
  if (!isObj(v)) throw new Error(`${where(at)} must be an object`);
  return v;
}

function num(v: unknown, at: string, min: number, max: number): number {
  let n: number;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string' && /^(?:0x[0-9a-f]+|\d+)$/i.test(v.trim())) n = Number(v.trim());
  else throw new Error(`${where(at)} must be a number or a hex string like "0x5d" (got ${JSON.stringify(v)})`);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${where(at)} must be an integer ${min}-${max} (got ${String(v)})`);
  return n;
}

function bytes(v: unknown, at: string): number[] {
  if (!Array.isArray(v)) throw new Error(`${where(at)} must be an array of bytes`);
  return v.map((b, i) => num(b, `${at}[${i}]`, 0, 255));
}

function times(v: unknown, at: string): number {
  if (v === undefined) return 1;
  if (v === 'always' || v === -1) return Infinity;
  const n = num(v, at, 1, Number.MAX_SAFE_INTEGER);
  return n;
}

function frameBytes(v: unknown, at: string): FrameByte[] {
  if (!Array.isArray(v)) throw new Error(`${where(at)} must be an array of bytes, hex strings or null wildcards`);
  parseFrameBytes(v as FrameByte[]);
  return v as FrameByte[];
}

function parseReports(v: unknown, at: string): EmulatedReportSpec[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new Error(`${where(at)} must be a list`);
  return v.map((raw, i) => {
    const r = obj(raw, `${at}[${i}]`);
    const id = num(r.id, `${at}[${i}].id`, 0, 255);
    let length: number;
    if (r.length !== undefined && r.bufferLength !== undefined) throw new Error(`${where(`${at}[${i}]`)}: use "length" (payload) or "bufferLength" (bytes on the wire), not both`);
    if (r.bufferLength !== undefined) length = num(r.bufferLength, `${at}[${i}].bufferLength`, 2, 1025) - 1;
    else if (r.length !== undefined) length = num(r.length, `${at}[${i}].length`, 1, 1024);
    else throw new Error(`${where(`${at}[${i}]`)}: "length" (payload bytes, excluding the report id) is required`);
    const value = r.value === undefined ? undefined : bytes(r.value, `${at}[${i}].value`);
    if (value && value.length > length) throw new Error(`${where(`${at}[${i}].value`)}: ${value.length} bytes do not fit the ${length}-byte payload`);
    return { id, length, value, label: typeof r.label === 'string' ? r.label : undefined };
  });
}

function parseDevice(raw: unknown, defaults: ScenarioDeviceDefaults): EmulatedDeviceSpec {
  const d = obj(raw, 'device');
  if (!Array.isArray(d.interfaces) || !d.interfaces.length) throw new Error('scenario.device.interfaces must list at least one collection');
  const interfaces: EmulatedInterfaceSpec[] = d.interfaces.map((value, i) => {
    const at = `device.interfaces[${i}]`;
    const iface = obj(value, at);
    const interfaceNumber = iface.interface === undefined ? i : num(iface.interface, `${at}.interface`, 0, 255);
    return {
      interface: interfaceNumber,
      usagePage: iface.usagePage === undefined ? undefined : num(iface.usagePage, `${at}.usagePage`, 0, 0xffff),
      usage: iface.usage === undefined ? undefined : num(iface.usage, `${at}.usage`, 0, 0xffff),
      path: typeof iface.path === 'string' ? iface.path : undefined,
      product: typeof iface.product === 'string' ? iface.product : undefined,
      manufacturer: typeof iface.manufacturer === 'string' ? iface.manufacturer : undefined,
      serialNumber: typeof iface.serialNumber === 'string' ? iface.serialNumber : undefined,
      output: parseReports(iface.output, `${at}.output`),
      feature: parseReports(iface.feature, `${at}.feature`),
      input: parseReports(iface.input, `${at}.input`)
    };
  });
  return {
    vendorId: d.vendorId === undefined ? defaults.vendorId : num(d.vendorId, 'device.vendorId', 0, 0xffff),
    productId: d.productId === undefined ? defaults.productId : num(d.productId, 'device.productId', 0, 0xffff),
    product: typeof d.product === 'string' ? d.product : defaults.product,
    manufacturer: typeof d.manufacturer === 'string' ? d.manufacturer : undefined,
    serialNumber: typeof d.serialNumber === 'string' ? d.serialNumber : undefined,
    key: typeof d.key === 'string' ? d.key : undefined,
    interfaces
  };
}

function parseReply(raw: unknown, i: number): ReplyRule {
  const at = `replies[${i}]`;
  const r = obj(raw, at);
  const on = obj(r.on, `${at}.on`);
  const kind = on.kind === undefined ? 'output' : String(on.kind);
  if (kind !== 'output' && kind !== 'feature') throw new Error(`${where(`${at}.on.kind`)} must be "output" or "feature"`);
  const emit = obj(r.emit, `${at}.emit`);
  if (emit.id === undefined) throw new Error(`${where(`${at}.emit.id`)} is required`);
  if (emit.payload === undefined) throw new Error(`${where(`${at}.emit.payload`)} is required`);
  return {
    kind,
    reportId: on.id === undefined ? undefined : num(on.id, `${at}.on.id`, 0, 255),
    interface: on.interface === undefined ? undefined : num(on.interface, `${at}.on.interface`, 0, 255),
    matchBytes: on.match === undefined ? undefined : parseFrameBytes(frameBytes(on.match, `${at}.on.match`)),
    emitReportId: num(emit.id, `${at}.emit.id`, 0, 255),
    emitPayload: bytes(emit.payload, `${at}.emit.payload`),
    remaining: r.times === undefined ? Infinity : times(r.times, `${at}.times`)
  };
}

function parseFault(raw: unknown, i: number): FaultSpec {
  const at = `faults[${i}]`;
  const f = obj(raw, at);
  const kind = String(f.kind);
  if (!['open', 'output', 'feature', 'featureRead'].includes(kind)) throw new Error(`${where(`${at}.kind`)} must be open, output, feature or featureRead`);
  const error = String(f.error);
  if (!['timeout', 'busy', 'io'].includes(error)) throw new Error(`${where(`${at}.error`)} must be timeout, busy or io`);
  return {
    kind: kind as FaultSpec['kind'],
    error: error as FaultSpec['error'],
    reportId: f.id === undefined ? undefined : num(f.id, `${at}.id`, 0, 255),
    interface: f.interface === undefined ? undefined : num(f.interface, `${at}.interface`, 0, 255),
    times: times(f.times, `${at}.times`),
    message: typeof f.message === 'string' ? f.message : undefined
  };
}

function parseStep(raw: unknown, i: number): Step {
  const at = `steps[${i}]`;
  const s = obj(raw, at);
  const kind = String(s.step);
  const allowError = s.allowError === true;
  switch (kind) {
    case 'connect':
    case 'status':
    case 'disconnect':
      return { kind, label: kind, allowError };
    case 'set': {
      if (typeof s.key !== 'string' || !s.key) throw new Error(`${where(`${at}.key`)} is required`);
      if (s.value === undefined) throw new Error(`${where(`${at}.value`)} is required`);
      return { kind, label: `set ${s.key}`, key: s.key, value: s.value as SettingValue, allowError };
    }
    case 'action':
      if (typeof s.id !== 'string' || !s.id) throw new Error(`${where(`${at}.id`)} is required`);
      return { kind, label: `action ${s.id}`, id: s.id, allowError };
    case 'input': {
      const reportId = num(s.id, `${at}.id`, 0, 255);
      return {
        kind,
        label: `input 0x${reportId.toString(16)}`,
        reportId,
        payload: bytes(s.payload, `${at}.payload`),
        interface: s.interface === undefined ? undefined : num(s.interface, `${at}.interface`, 0, 255),
        allowError
      };
    }
    case 'advance':
      return { kind, label: `advance ${String(s.ms)}`, ms: num(s.ms, `${at}.ms`, 0, Number.MAX_SAFE_INTEGER), allowError };
    default:
      throw new Error(`${where(`${at}.step`)}: unknown step "${kind}" (connect, status, disconnect, set, action, input, advance)`);
  }
}

function parseExpectation(raw: unknown, at: string): FrameExpectation {
  const e = obj(raw, at);
  const kind = e.kind === undefined ? undefined : String(e.kind);
  if (kind !== undefined && !['output', 'feature', 'input'].includes(kind)) throw new Error(`${where(`${at}.kind`)} must be output, feature or input`);
  const direction = e.direction === undefined ? undefined : String(e.direction);
  if (direction !== undefined && direction !== 'out' && direction !== 'in') throw new Error(`${where(`${at}.direction`)} must be out or in`);
  return {
    kind: kind as ReportKind | undefined,
    direction: direction as 'out' | 'in' | undefined,
    reportId: e.reportId === undefined ? undefined : num(e.reportId, `${at}.reportId`, 0, 255),
    length: e.length === undefined ? undefined : num(e.length, `${at}.length`, 0, 2048),
    interface: e.interface === undefined ? undefined : num(e.interface, `${at}.interface`, 0, 255),
    bytes: e.bytes === undefined ? undefined : frameBytes(e.bytes, `${at}.bytes`),
    ok: e.ok === undefined ? undefined : e.ok === true
  };
}

/** Validate and normalize a scenario document. */
function parseScenario(raw: unknown, defaults: ScenarioDeviceDefaults): Scenario {
  const root = obj(raw, '');
  const expectRaw = root.expect === undefined ? undefined : obj(root.expect, 'expect');
  const frames = expectRaw?.frames;
  const writes = expectRaw?.writes;
  if (frames !== undefined && !Array.isArray(frames)) throw new Error('scenario.expect.frames must be a list');
  if (writes !== undefined && !Array.isArray(writes)) throw new Error('scenario.expect.writes must be a list');
  if (!Array.isArray(root.steps)) throw new Error('scenario.steps must be a list');
  if (root.replies !== undefined && !Array.isArray(root.replies)) throw new Error('scenario.replies must be a list');
  if (root.faults !== undefined && !Array.isArray(root.faults)) throw new Error('scenario.faults must be a list');
  return {
    spec: parseDevice(root.device, defaults),
    experimental: root.experimental === true,
    vendorWritesAllowed: root.vendorWritesAllowed !== false,
    replies: ((root.replies as unknown[] | undefined) ?? []).map(parseReply),
    faults: ((root.faults as unknown[] | undefined) ?? []).map(parseFault),
    steps: root.steps.map(parseStep),
    expectFrames: (frames as unknown[] | undefined)?.map((e, i) => parseExpectation(e, `expect.frames[${i}]`)),
    expectWrites: (writes as unknown[] | undefined)?.map((e, i) => parseExpectation(e, `expect.writes[${i}]`))
  };
}

function declaredIds(spec: EmulatedDeviceSpec, kind: ReportKind, iface?: number): Array<{ id: number; interface: number }> {
  const out: Array<{ id: number; interface: number }> = [];
  for (const i of spec.interfaces) {
    if (iface !== undefined && i.interface !== iface) continue;
    for (const r of i[kind] ?? []) out.push({ id: r.id, interface: i.interface });
  }
  return out;
}

function wireReplies(device: EmulatedDevice, scenario: Scenario): void {
  for (const rule of scenario.replies) {
    const targets = declaredIds(scenario.spec, rule.kind, rule.interface).filter((t) => rule.reportId === undefined || t.id === rule.reportId);
    if (!targets.length) {
      const what = rule.reportId === undefined ? `any ${rule.kind} report` : `${rule.kind} report 0x${rule.reportId.toString(16)}`;
      throw new Error(`scenario: a reply targets ${what} but the device declares none on interface ${rule.interface ?? 'any'}`);
    }
    for (const target of targets) {
      const handler = (ctx: { frame: readonly number[]; emitInput: (id: number, payload: number[]) => void }) => {
        if (rule.remaining <= 0) return;
        const frame = rule.matchBytes;
        if (frame && !frame.every((b, i) => b === null || ctx.frame[i] === b)) return;
        if (rule.remaining !== Infinity) rule.remaining--;
        ctx.emitInput(rule.emitReportId, rule.emitPayload);
      };
      if (rule.kind === 'output') device.onOutput(target.id, handler, target.interface);
      else device.onFeatureWrite(target.id, handler, target.interface);
    }
  }
}

function driverContext(scenario: Scenario, logs: string[]): DriverContext {
  return {
    experimental: () => scenario.experimental,
    vendorWritesAllowed: () => scenario.vendorWritesAllowed,
    log: (message) => { logs.push(message); }
  };
}

async function runSteps(driver: DeviceDriver, device: EmulatedDevice, steps: Step[], failures: string[]): Promise<{ steps: ScenarioStepResult[]; inputsEmitted: number }> {
  const results: ScenarioStepResult[] = [];
  let inputsEmitted = 0;
  for (const step of steps) {
    try {
      let message: string | undefined;
      switch (step.kind) {
        case 'connect':
          await driver.connect();
          break;
        case 'status': {
          const status = await driver.getStatus();
          message = `connected=${status.connected} connection=${status.connection} battery=${status.battery ?? 'null'}`;
          break;
        }
        case 'disconnect':
          await driver.disconnect();
          break;
        case 'advance':
          device.advance(step.ms);
          break;
        case 'input':
          device.emitInput(step.reportId, step.payload, step.interface === undefined ? {} : { interface: step.interface });
          inputsEmitted++;
          break;
        case 'set': {
          const res = await driver.setSetting(step.key, step.value);
          if (!res.ok) throw new Error(res.error ?? 'rejected');
          if (res.deferred) throw new Error(`deferred: ${res.note ?? 'not sent'}`);
          message = res.written?.length ? `wrote ${res.written.length} report(s)` : 'applied';
          break;
        }
        case 'action': {
          if (!driver.runAction) throw new Error('this driver has no actions');
          const res = await driver.runAction(step.id);
          if (!res.ok) throw new Error(res.error ?? 'rejected');
          message = res.written?.length ? `wrote ${res.written.length} report(s)` : 'done';
          break;
        }
      }
      results.push({ step: step.label, ok: true, message });
    } catch (e) {
      const message = (e as Error).message;
      if (step.allowError) results.push({ step: step.label, ok: true, message: `error as expected: ${message}` });
      else {
        results.push({ step: step.label, ok: false, message });
        failures.push(`${step.label}: ${message}`);
      }
    }
  }
  return { steps: results, inputsEmitted };
}

export interface RunScenarioOptions {
  packDir: string;
  scenario: unknown;
  /** Override the scenario's vendorWritesAllowed (tests pass false to exercise vendor gates). */
  vendorWritesAllowed?: boolean;
}

/** Load a pack, emulate its device and run the scenario. Never touches real hardware. */
export async function runScenario(opts: RunScenarioOptions): Promise<ScenarioResult> {
  const pack = loadPackDir(opts.packDir);
  const usb = pack.manifest.usb.find((u) => u.role !== 'bootloader') ?? pack.manifest.usb[0];
  const parsed = parseScenario(opts.scenario, { vendorId: usb.vendorId, productId: usb.productId, product: pack.manifest.name });
  if (opts.vendorWritesAllowed !== undefined) parsed.vendorWritesAllowed = opts.vendorWritesAllowed;
  const device = createEmulatedDevice(parsed.spec);
  const warnings = [...pack.problems];
  const logs: string[] = [];
  wireReplies(device, parsed);
  for (const fault of parsed.faults) device.fault(fault);
  const ctx = driverContext(parsed, logs);
  const failures: string[] = [];
  let driver: DeviceDriver;
  let restore: () => void = () => undefined;
  if (pack.script) {
    driver = new ScriptDriver(
      { manifest: pack.manifest, code: pack.script.code, file: pack.script.file, shape: pack.script.shape },
      device.hardware(), ctx, device.opener
    );
  } else if (pack.protocol) {
    restore = installEmulatedHidModule(device);
    driver = new JsonHidDriver(pack.protocol, device.hardware(), ctx);
  } else {
    throw new Error(`pack ${pack.manifest.id} uses the builtin driver "${pack.manifest.driver.type === 'builtin' ? pack.manifest.driver.id : '?'}"; the emulator supports script and protocol packs (builtin drivers need their own fake link)`);
  }
  let ran: { steps: ScenarioStepResult[]; inputsEmitted: number } = { steps: [], inputsEmitted: 0 };
  try {
    ran = await runSteps(driver, device, parsed.steps, failures);
  } finally {
    restore();
  }
  if (parsed.expectFrames) {
    try { assertFrames(device.transcript.all(), parsed.expectFrames); } catch (e) { failures.push((e as EmulatorAssertionError).message); }
  }
  if (parsed.expectWrites) {
    try { assertFrames(device.transcript.writes(), parsed.expectWrites, 'writes'); } catch (e) { failures.push((e as EmulatorAssertionError).message); }
  }
  if (logs.length) warnings.push(...logs.map((l) => `driver log: ${l}`));
  const result: ScenarioResult = {
    ok: failures.length === 0,
    pack: { id: pack.manifest.id, name: pack.manifest.name, driver: pack.manifest.driver.type, support: pack.manifest.support },
    experimental: parsed.experimental,
    transcript: device.transcript.all().map((e) => ({ ...e, bytes: [...e.bytes] })),
    steps: ran.steps,
    failures,
    warnings,
    inputsEmitted: ran.inputsEmitted
  };
  return result;
}
