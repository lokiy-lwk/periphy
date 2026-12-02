/**
 * In-process serial port double for `src/main/devices/serial/serial-link.ts`.
 *
 * `SerialLink` resolves `serialport` lazily through `require('serialport')`, so no source change is needed:
 * call `bus.install()` before the first `findPort()` / `SerialLink.open()` in the test process and the module
 * loader answers `serialport` with this fake. The test build MUST keep `serialport` external (esbuild
 * `--external:serialport`); if a bundler inlines the package, `require` never reaches the loader and the fake
 * cannot participate. `scripts/run-tests.mjs` does not externalize it yet, so a test using this helper should
 * detect that case (e.g. `findPort` returning the fake path or not) and skip with that explanation.
 *
 * A port supports what `SerialLink` uses: `open`, `close`, `write`, `drain`, `on('data'|'error'|'close')` and
 * `isOpen`. Every written buffer is recorded in `writes`. Replies come from, in order:
 *  1. `config.respond(written, port)` when set (it returns bytes / `{ bytes, chunkSize?, delayMs? }` / null),
 *  2. otherwise the queue filled with `port.enqueueReply(...)` (one reply per write).
 * Replies are emitted after the write callback, split into `chunkSize`-byte chunks when configured, so the
 * frame reassembly in `SerialLink`/`FrameSplitter` is exercised too.
 *
 * `bus.list()` backs `SerialPort.list()`; `pnpId` values make `findPort(VID, PID, MI)` work offline.
 * `bus.restore()` unpatches the loader; `serial-link.ts` caches the module after first use, so install once.
 */
import { EventEmitter } from 'node:events';
import Module from 'node:module';

export interface FakeSerialPortInfo {
  path: string;
  pnpId?: string;
  friendlyName?: string;
}

export interface FakeSerialReply {
  bytes: ArrayLike<number>;
  /** Delay before the first chunk, in ms (default 0). */
  delayMs?: number;
  /** Split the reply into chunks of this size (default: one chunk). */
  chunkSize?: number;
  /** Extra delay between chunks, in ms (default 0). */
  chunkDelayMs?: number;
}

export type FakeSerialReplyInput = FakeSerialReply | ArrayLike<number>;

/** Called for each written request; return the reply to emit, or null for none. */
export type FakeSerialResponder = (written: Uint8Array, port: FakeSerialPort) => FakeSerialReplyInput | null | undefined;

export interface FakeSerialPortConfig {
  path: string;
  pnpId?: string;
  friendlyName?: string;
  /** Request-driven replies; when present it takes precedence over the queue. */
  respond?: FakeSerialResponder;
}

export interface FakeSerialOpenOptions {
  path: string;
  baudRate?: number;
  autoOpen?: boolean;
}

export type FakeSerialMode = 'ok' | 'io-error';

type Done = (error?: Error | null) => void;

function normalizeReply(reply: FakeSerialReplyInput): FakeSerialReply {
  return Array.isArray(reply) || ArrayBuffer.isView(reply) ? { bytes: reply as ArrayLike<number> } : (reply as FakeSerialReply);
}

/** One fake port. Created by the fake `SerialPort` class inside `FakeSerialBus`, never directly. */
export class FakeSerialPort extends EventEmitter {
  readonly path: string;
  readonly baudRate: number;
  readonly config: FakeSerialPortConfig;
  /** Every buffer passed to `write`, in order. */
  readonly writes: Buffer[] = [];
  isOpen = false;
  mode: FakeSerialMode = 'ok';
  private replies: FakeSerialReply[] = [];
  private timers = new Set<NodeJS.Timeout>();

  constructor(config: FakeSerialPortConfig, opts: FakeSerialOpenOptions) {
    super();
    this.config = { ...config };
    this.path = opts.path;
    this.baudRate = opts.baudRate ?? 115200;
  }

  open(callback: Done): void {
    if (this.isOpen) { this.later(callback, new Error('Port is already open')); return; }
    if (this.mode === 'io-error') {
      this.later(callback, new Error(`cannot open ${this.path}: device is unavailable`));
      return;
    }
    this.isOpen = true;
    this.later(callback);
  }

  close(callback: Done): void {
    const wasOpen = this.isOpen;
    this.isOpen = false;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.later(() => {
      if (wasOpen) this.emit('close');
      callback(null);
    });
  }

  write(data: ArrayLike<number>, callback: Done): void {
    const buffer = Buffer.from(Array.from(data));
    this.writes.push(buffer);
    if (!this.isOpen) { this.later(callback, new Error('Port is not open')); return; }
    if (this.mode === 'io-error') { this.later(callback, new Error('Input/output error')); return; }
    let reply: FakeSerialReply | null;
    try {
      reply = this.nextReply(buffer);
    } catch (e) {
      this.later(callback, e as Error);
      return;
    }
    this.later(callback);
    if (reply) this.emitReply(reply);
  }

  drain(callback: Done): void {
    this.later(callback);
  }

  /** Queue one reply (used when the config has no `respond`). */
  enqueueReply(reply: FakeSerialReplyInput): this {
    this.replies.push(normalizeReply(reply));
    return this;
  }

  clearReplies(): this {
    this.replies = [];
    return this;
  }

  private nextReply(written: Uint8Array): FakeSerialReply | null {
    if (this.config.respond) {
      const reply = this.config.respond(written, this);
      return reply === null || reply === undefined ? null : normalizeReply(reply);
    }
    return this.replies.shift() ?? null;
  }

  private emitReply(reply: FakeSerialReply): void {
    const bytes = Array.from(reply.bytes);
    if (!bytes.length) return;
    const size = Math.max(1, Math.floor(reply.chunkSize ?? bytes.length));
    const chunks: number[][] = [];
    for (let i = 0; i < bytes.length; i += size) chunks.push(bytes.slice(i, i + size));
    const baseDelay = Math.max(0, reply.delayMs ?? 0);
    const gap = Math.max(0, reply.chunkDelayMs ?? 0);
    chunks.forEach((chunk, index) => {
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        if (!this.isOpen || this.mode !== 'ok') return;
        this.emit('data', Buffer.from(chunk));
      }, baseDelay + index * gap);
      this.timers.add(timer);
    });
  }

  private later(callback: Done, error?: Error): void {
    queueMicrotask(() => callback(error ?? null));
  }
}

interface NodeLoad {
  _load(request: string, parent: unknown, isMain: boolean): unknown;
}

const moduleInternals = Module as unknown as NodeLoad;

export interface FakeSerialModule {
  SerialPort: {
    new (options: FakeSerialOpenOptions): FakeSerialPort;
    list(): Promise<FakeSerialPortInfo[]>;
  };
}

/** Registry + loader seam for the fake `serialport` module. */
export class FakeSerialBus {
  private configs: FakeSerialPortConfig[] = [];
  private created: FakeSerialPort[] = [];
  private moduleObject: FakeSerialModule | null = null;
  private previousLoad: NodeLoad['_load'] | null = null;

  constructor(configs: FakeSerialPortConfig[] = []) {
    for (const config of configs) this.add(config);
  }

  add(config: FakeSerialPortConfig): this {
    this.configs.push({ ...config });
    return this;
  }

  /** `SerialPort.list()` data. */
  list(): FakeSerialPortInfo[] {
    return this.configs.map((c) => ({ path: c.path, pnpId: c.pnpId, friendlyName: c.friendlyName }));
  }

  /** Ports created through the fake `serialport` module, in creation order. */
  get ports(): readonly FakeSerialPort[] {
    return this.created;
  }

  /** Most recently created port for `path`. */
  port(path: string): FakeSerialPort | undefined {
    return [...this.created].reverse().find((p) => p.path === path);
  }

  enqueueReply(path: string, reply: FakeSerialReplyInput): FakeSerialPort {
    const port = this.port(path);
    if (!port) throw new Error(`fake serial: no port created for ${path}`);
    return port.enqueueReply(reply);
  }

  /** Patch `Module._load` so `require('serialport')` returns the fake module. Idempotent. */
  install(): void {
    if (this.previousLoad) return;
    const previous = moduleInternals._load;
    this.previousLoad = previous;
    const fake = this.moduleObject ?? (this.moduleObject = this.buildModule());
    moduleInternals._load = (request: string, parent: unknown, isMain: boolean): unknown =>
      request === 'serialport' ? fake : previous(request, parent, isMain);
  }

  restore(): void {
    if (!this.previousLoad) return;
    moduleInternals._load = this.previousLoad;
    this.previousLoad = null;
  }

  private buildModule(): FakeSerialModule {
    const bus = this;
    class SerialPort extends FakeSerialPort {
      static list(): Promise<FakeSerialPortInfo[]> {
        return Promise.resolve(bus.list());
      }

      constructor(options: FakeSerialOpenOptions) {
        super(bus.configFor(options.path), options);
        bus.created.push(this);
      }
    }
    return { SerialPort };
  }

  private configFor(path: string): FakeSerialPortConfig {
    return this.configs.find((c) => c.path === path) ?? { path };
  }
}

/** Stable one-line-per-write dump for assertions. */
export function serializeSerialWrites(port: FakeSerialPort): string[] {
  return port.writes.map((b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' '));
}
