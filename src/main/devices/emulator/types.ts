// Types for the deterministic HID device emulator used by tests and `npm run emulate`.
//
// Lengths are HID report lengths, not buffer lengths: `length` is the payload size excluding the
// report-ID byte (the number a HID report descriptor calls Report Count). node-hid exchanges
// 1 + length bytes for writes and feature reads, and `length` bytes for unnumbered input reports
// (node-hid strips a zero report ID). See `writeBufferLength` / `inputBufferLength`.
import type { HidInterfaceInfo } from '../driver';
import type { RawHid } from '../plugins/hid-broker';
import type { EmulatedDevice } from './device';

export type ReportKind = 'output' | 'feature' | 'input';

export interface EmulatedReportSpec {
  /** HID report ID: the first byte of every buffer node-hid sends. 0 for an unnumbered report. */
  id: number;
  /** Payload length excluding the report-ID byte. */
  length: number;
  /** GET_FEATURE value for a feature report: payload bytes, zero-padded to `length`. */
  value?: number[];
  /** Shown in error messages, e.g. "Aura 0x5D". */
  label?: string;
}

export interface EmulatedInterfaceSpec {
  /** USB interface number (the MI_xx in a Windows HID path). */
  interface: number;
  usagePage?: number;
  usage?: number;
  path?: string;
  product?: string;
  manufacturer?: string;
  serialNumber?: string;
  output?: EmulatedReportSpec[];
  feature?: EmulatedReportSpec[];
  input?: EmulatedReportSpec[];
}

export interface EmulatedDeviceSpec {
  vendorId: number;
  productId: number;
  product?: string;
  manufacturer?: string;
  serialNumber?: string;
  /** DetectedHardware.key; default "<vid>:<pid>:emulated". */
  key?: string;
  interfaces: EmulatedInterfaceSpec[];
}

/** Failure an operation can be asked to produce. `open` applies to the HID opener itself. */
export type FaultKind = 'open' | 'output' | 'feature' | 'featureRead';
export type FaultError = 'timeout' | 'busy' | 'io';

export interface FaultSpec {
  kind: FaultKind;
  /** Restrict to one report ID. */
  reportId?: number;
  /** Restrict to one emulated interface number. */
  interface?: number;
  error: FaultError;
  /** How many matching operations fail; default 1. Use Infinity for "every one". */
  times?: number;
  message?: string;
}

export interface TranscriptEntry {
  /** Monotonic operation counter, starting at 0. */
  seq: number;
  /** Virtual emulator time in ms (see EmulatedDevice.advance). */
  at: number;
  /** USB interface the buffer crossed. */
  interface: number;
  path: string;
  direction: 'out' | 'in';
  kind: ReportKind;
  reportId: number;
  /** Buffer length seen by the driver (includes the report-ID byte for writes/feature reads). */
  length: number;
  bytes: number[];
  ok: boolean;
  error?: string;
}

/** A byte in an expected frame: number, "0x5d"/"5d" hex string, or null/"*" as a wildcard. */
export type FrameByte = number | string | null;

export interface FrameExpectation {
  kind?: ReportKind;
  direction?: 'out' | 'in';
  reportId?: number;
  /** Buffer length seen by the driver. */
  length?: number;
  interface?: number;
  /** Compared as a prefix; null wildcards one byte. */
  bytes?: FrameByte[];
  /** Default true: failed attempts never satisfy a normal expectation. */
  ok?: boolean;
}

/** Context handed to an output/feature write handler. */
export interface ReportContext {
  readonly device: EmulatedDevice;
  readonly iface: HidInterfaceInfo;
  readonly interfaceNumber: number;
  readonly kind: 'output' | 'feature';
  readonly reportId: number;
  /** Complete buffer, including the report-ID byte. */
  readonly frame: readonly number[];
  /** Payload without the report-ID byte. */
  readonly payload: readonly number[];
  /** Emit an input report on this interface (validated against the declared input reports). */
  emitInput(reportId: number, payload: number[]): void;
  /** Feature writes only: change what the next GET_FEATURE returns. */
  setFeatureValue(payload: number[]): void;
}

export interface FeatureReadContext {
  readonly device: EmulatedDevice;
  readonly iface: HidInterfaceInfo;
  readonly interfaceNumber: number;
  readonly reportId: number;
  /** Buffer length the caller asked for (payload length + 1). */
  readonly length: number;
  /** Change what later GET_FEATURE calls return. */
  setFeatureValue(payload: number[]): void;
}

/** Context handed to an input-report handler (device-initiated reports). */
export interface InputContext {
  readonly device: EmulatedDevice;
  readonly iface: HidInterfaceInfo;
  readonly interfaceNumber: number;
  readonly reportId: number;
  /** Payload without the report-ID byte (unnumbered reports are payload only). */
  readonly payload: readonly number[];
  /** Re-emit the same report (e.g. to simulate a periodic notification). */
  emitInput(reportId: number, payload: number[]): void;
}

export type WriteHandler = (ctx: ReportContext) => void;
export type FeatureReadHandler = (ctx: FeatureReadContext) => number[] | void;
export type InputHandler = (ctx: InputContext) => void;

/** RawHid handle plus the accessors a test needs to fire device-initiated traffic. */
export interface EmulatedHandle extends RawHid {
  readonly interface: number;
  readonly path: string;
  /** Deliver one `data` event; used internally by `device.emitInput`. */
  deliver(report: Buffer): void;
  /** Deliver one `error` event. */
  deliverError(error: Error): void;
  readonly closed: boolean;
}

export interface EmulatedHidModule {
  HIDAsync: { open(path: string): Promise<EmulatedHandle> };
  devices(): HidInterfaceInfo[];
  devicesAsync(): Promise<HidInterfaceInfo[]>;
}

/** Buffer length node-hid expects for write()/sendFeatureReport() and returns from getFeatureReport(). */
export function writeBufferLength(reportLength: number): number {
  return reportLength + 1;
}

/** Length of an incoming `data` buffer: node-hid strips a zero report ID, so unnumbered reports lose the byte. */
export function inputBufferLength(reportId: number, reportLength: number): number {
  return reportId === 0 ? reportLength : reportLength + 1;
}
