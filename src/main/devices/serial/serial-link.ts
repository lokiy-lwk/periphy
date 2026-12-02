// Serial transport (USB CDC virtual COM ports) via the `serialport` package
// (N-API prebuilds, no rebuild needed). One request in flight at a time.
import type { SerialPort as SerialPortType } from 'serialport';
import { Emitter } from '../driver';
import { FrameSplitter, answers, parseReply, type Reply } from './razer-nxp';

type SerialModule = typeof import('serialport');
let mod: SerialModule | null | undefined;
let loadError: string | null = null;

export function serialModule(): SerialModule | null {
  if (mod !== undefined) return mod;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('serialport') as SerialModule;
  } catch (e) {
    mod = null;
    loadError = (e as Error).message;
  }
  return mod;
}

export function serialLoadError(): string | null { serialModule(); return loadError; }

export interface PortInfo { path: string; pnpId?: string; friendlyName?: string }

/** Find the COM port of a USB composite function, e.g. VID_1532&PID_052C&MI_04. */
export async function findPort(vendorId: number, productId: number, iface: number): Promise<PortInfo | null> {
  const m = serialModule();
  if (!m) return null;
  const tag = `VID_${vendorId.toString(16).padStart(4, '0')}&PID_${productId.toString(16).padStart(4, '0')}`.toUpperCase();
  const mi = `MI_${iface.toString(16).padStart(2, '0')}`.toUpperCase();
  const list = (await m.SerialPort.list()) as Array<PortInfo & { vendorId?: string; productId?: string }>;
  const hits = list.filter((p) => (p.pnpId ?? '').toUpperCase().includes(tag));
  return hits.find((p) => (p.pnpId ?? '').toUpperCase().includes(mi)) ?? hits[0] ?? null;
}

export class SerialLink {
  readonly frames = new Emitter<Reply>();
  readonly errors = new Emitter<string>();
  private port: SerialPortType | null = null;
  private splitter = new FrameSplitter();
  private flushTimer: NodeJS.Timeout | null = null;
  private pending: { req: number[]; resolve: (r: Reply | null) => void } | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly path: string, private baudRate = 115200, private timeoutMs = 2000) {}

  get isOpen(): boolean { return !!this.port?.isOpen; }

  open(): Promise<void> {
    const m = serialModule();
    if (!m) return Promise.reject(new Error(`serialport unavailable: ${loadError}`));
    return new Promise((resolve, reject) => {
      const p = new m.SerialPort({ path: this.path, baudRate: this.baudRate, autoOpen: false });
      p.open((err) => {
        if (err) { reject(new Error(/access denied/i.test(err.message) ? `${this.path} is in use by another application (close Razer Synapse?)` : err.message)); return; }
        this.port = p;
        p.on('data', (chunk: Buffer) => this.onData(chunk));
        p.on('error', (e: Error) => this.errors.emit(e.message));
        p.on('close', () => { this.port = null; this.pending?.resolve(null); this.pending = null; });
        resolve();
      });
    });
  }

  close(): Promise<void> {
    const p = this.port;
    this.port = null;
    if (!p) return Promise.resolve();
    return new Promise((r) => p.close(() => r()));
  }

  private onData(chunk: Buffer): void {
    for (const f of this.splitter.push(chunk)) this.dispatch(f);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => { const f = this.splitter.flush(); if (f) this.dispatch(f); }, 40);
  }

  private dispatch(f: number[]): void {
    const r = parseReply(f);
    if (!r) return;
    if (this.pending && answers(this.pending.req, r)) {
      const p = this.pending;
      this.pending = null;
      p.resolve(r);
    }
    this.frames.emit(r); // every frame (solicited or not) also goes to listeners
  }

  private write(bytes: number[]): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.port) { reject(new Error('port not open')); return; }
      this.port.write(Buffer.from(bytes), (err) => (err ? reject(err) : this.port!.drain(() => resolve())));
    });
  }

  /** Send a request and wait (up to timeout) for the matching reply. */
  request(req: number[], expectReply = true): Promise<Reply | null> {
    const run = async () => {
      if (!expectReply) { await this.write(req); return null; }
      const got = new Promise<Reply | null>((resolve) => {
        this.pending = { req, resolve };
        setTimeout(() => { if (this.pending?.req === req) { this.pending = null; resolve(null); } }, this.timeoutMs);
      });
      await this.write(req);
      return got;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }
}
