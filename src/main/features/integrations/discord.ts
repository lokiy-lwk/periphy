// Discord Rich Presence over the local IPC socket. No dependencies and no network: the client only
// connects to Discord's named pipe / Unix socket (discord-ipc-N). The socket factory is injectable so
// the framing and handshake can be tested without Discord.
//
// Security notes:
// - Only local Discord IPC paths are used; the application id must be a numeric snowflake.
// - Incoming frames are length-capped; activities are sanitised (text limits, http(s) buttons only).
// - Discord clears the activity when the socket closes, so no remote state survives a crash.
import { randomUUID } from 'node:crypto';
import { createConnection } from 'node:net';
import { isAbsolute } from 'node:path';
import { DEFAULT_BACKOFF, isRecord, reconnectDelay, type BackoffOptions } from './obs';
import type { PresenceProvider } from './presence';

export const DISCORD_IPC_VERSION = 1;
export const MAX_FRAME_BYTES = 1024 * 1024;

export const OP_HANDSHAKE = 0;
export const OP_FRAME = 1;
export const OP_CLOSE = 2;
export const OP_PING = 3;
export const OP_PONG = 4;

/** Discord error codes that mean the configuration is wrong (retrying cannot help). */
const FATAL_ERROR_CODES = new Set([4000, 4001]);

export interface DiscordSocketLike {
  write(data: Buffer): boolean;
  end(): void;
  destroy?(): void;
  on(event: 'data', listener: (chunk: Buffer) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
}

export type DiscordSocketFactory = (path: string) => Promise<DiscordSocketLike>;

export interface DiscordFrame {
  op: number;
  data: unknown;
}

export interface DiscordButton {
  label: string;
  url: string;
}

export interface DiscordTimestamps {
  /** Unix epoch milliseconds. */
  start?: number;
  end?: number;
}

export interface DiscordAssets {
  large_image?: string;
  large_text?: string;
  small_image?: string;
  small_text?: string;
}

export interface DiscordActivity {
  details?: string;
  state?: string;
  timestamps?: DiscordTimestamps;
  assets?: DiscordAssets;
  buttons?: DiscordButton[];
  instance?: boolean;
}

/** Activity plus the legacy `PresenceActivity` start field, so DiscordRpc can be a PresenceProvider. */
export interface DiscordActivityInput extends DiscordActivity {
  startedAt?: number;
}

export type DiscordState = 'idle' | 'connecting' | 'ready' | 'closed';

export type DiscordEvent =
  | { type: 'ready' }
  | { type: 'closed'; reason: string; willReconnect: boolean }
  | { type: 'error'; message: string };

export interface DiscordRpcOptions {
  /** Application (client) id from the Discord developer portal. Must be numeric. */
  clientId: string;
  socketFactory?: DiscordSocketFactory;
  /** Override the discovered IPC paths (tests / non-standard Discord installations). */
  socketPaths?: string[];
  handshakeTimeoutMs?: number;
  requestTimeoutMs?: number;
  maxFrameBytes?: number;
  backoff?: Partial<BackoffOptions>;
  random?: () => number;
  pid?: number;
  log?: (message: string) => void;
}

export class DiscordError extends Error {
  constructor(message: string, readonly code?: number, readonly fatal = false) {
    super(message);
    this.name = 'DiscordError';
  }
}

const asNumber = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function clampNumber(v: unknown, fallback: number, lo: number, hi: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
}

/**
 * Candidate Discord IPC paths, in probe order. Windows uses the named-pipe form; elsewhere the
 * XDG runtime dir, then the temp dirs, then /tmp (matching Discord's own client order).
 */
export function discordIpcPaths(options: {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  count?: number;
} = {}): string[] {
  const count = Math.min(10, Math.max(1, Math.trunc(options.count ?? 10)));
  if ((options.platform ?? process.platform) === 'win32') {
    return Array.from({ length: count }, (_, i) => `\\\\?\\pipe\\discord-ipc-${i}`);
  }
  const env = options.env ?? process.env;
  const roots: string[] = [];
  for (const raw of [env.XDG_RUNTIME_DIR, env.TMPDIR, env.TMP, env.TEMP, '/tmp']) {
    if (typeof raw !== 'string') continue;
    const root = raw.trim();
    if (!root || !isAbsolute(root) || /[\0\r\n]/.test(root)) continue;
    if (!roots.includes(root)) roots.push(root);
  }
  const paths: string[] = [];
  for (const root of roots) {
    for (let i = 0; i < count; i++) paths.push(`${root.replace(/[\\/]+$/, '')}/discord-ipc-${i}`);
  }
  return paths;
}

/** Little-endian 32-bit op + length header followed by the JSON payload. */
export function encodeFrame(op: number, data: unknown): Buffer {
  const payload = Buffer.from(JSON.stringify(data ?? null), 'utf8');
  if (!Number.isInteger(op) || op < 0) throw new DiscordError('Invalid Discord IPC opcode');
  if (payload.length > MAX_FRAME_BYTES) throw new DiscordError('Discord frame is too large');
  const header = Buffer.alloc(8);
  header.writeInt32LE(op, 0);
  header.writeInt32LE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

/** Decode as many complete frames as `buffer` holds; the remainder is returned untouched. */
export function decodeFrames(
  buffer: Buffer,
  maxBytes = MAX_FRAME_BYTES
): { messages: DiscordFrame[]; rest: Buffer } {
  const messages: DiscordFrame[] = [];
  let offset = 0;
  while (buffer.length - offset >= 8) {
    const op = buffer.readInt32LE(offset);
    const length = buffer.readInt32LE(offset + 4);
    if (length < 0 || length > maxBytes) throw new DiscordError(`Discord frame is too large (${length} bytes)`);
    if (buffer.length - offset - 8 < length) break;
    const text = buffer.subarray(offset + 8, offset + 8 + length).toString('utf8');
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        throw new DiscordError('Discord sent invalid JSON');
      }
    }
    messages.push({ op, data });
    offset += 8 + length;
  }
  return { messages, rest: offset === 0 ? buffer : buffer.subarray(offset) };
}

const BUTTON_URL_MAX = 512;
const BUTTON_LABEL_MAX = 32;

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : undefined;
}

function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

/** Keep at most two buttons with a label and an http(s) URL; drops malformed entries. */
export function sanitizeButtons(raw: unknown): DiscordButton[] {
  if (!Array.isArray(raw)) return [];
  const buttons: DiscordButton[] = [];
  for (const item of raw) {
    if (buttons.length >= 2) break;
    if (!isRecord(item)) continue;
    const label = cleanText(item.label, BUTTON_LABEL_MAX);
    const url = cleanText(item.url, BUTTON_URL_MAX);
    if (!label || !url || !isHttpUrl(url)) continue;
    buttons.push({ label, url });
  }
  return buttons;
}

function epoch(value: unknown): number | undefined {
  const n = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : undefined;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

/**
 * Trim an activity to what Discord accepts: 128-character text, epoch-ms timestamps, asset text
 * only with its image, and at most two http(s) buttons. Returns null when nothing useful remains.
 */
export function sanitizeActivity(raw: DiscordActivityInput | null | undefined): DiscordActivity | null {
  if (!isRecord(raw)) return null;
  const activity: DiscordActivity = {};
  const details = cleanText(raw.details, 128);
  const state = cleanText(raw.state, 128);
  if (details) activity.details = details;
  if (state) activity.state = state;

  const timestamps = isRecord(raw.timestamps) ? raw.timestamps : {};
  const start = epoch(timestamps.start ?? raw.startedAt);
  const end = epoch(timestamps.end);
  if (start !== undefined || end !== undefined) {
    activity.timestamps = {
      ...(start !== undefined ? { start } : {}),
      ...(end !== undefined ? { end } : {})
    };
  }

  const assets = isRecord(raw.assets) ? raw.assets : {};
  const largeImage = cleanText(assets.large_image, 256);
  const smallImage = cleanText(assets.small_image, 256);
  const sanitizedAssets: DiscordAssets = {};
  if (largeImage) {
    sanitizedAssets.large_image = largeImage;
    const largeText = cleanText(assets.large_text, 128);
    if (largeText) sanitizedAssets.large_text = largeText;
  }
  if (smallImage) {
    sanitizedAssets.small_image = smallImage;
    const smallText = cleanText(assets.small_text, 128);
    if (smallText) sanitizedAssets.small_text = smallText;
  }
  if (Object.keys(sanitizedAssets).length > 0) activity.assets = sanitizedAssets;

  const buttons = sanitizeButtons(raw.buttons);
  if (buttons.length > 0) activity.buttons = buttons;
  if (typeof raw.instance === 'boolean') activity.instance = raw.instance;
  return activity.details || activity.state ? activity : null;
}

function discordErrorFrom(data: unknown): DiscordError {
  const record = isRecord(data) ? data : {};
  const code = asNumber(record.code);
  const message = cleanText(record.message, 200) ?? 'Discord rejected the request';
  return new DiscordError(message, code, code !== undefined && FATAL_ERROR_CODES.has(code));
}

function defaultSocketFactory(path: string): Promise<DiscordSocketLike> {
  return new Promise<DiscordSocketLike>((resolve, reject) => {
    const socket = createConnection(path);
    const onConnect = (): void => {
      socket.removeListener('error', onError);
      resolve(socket);
    };
    const onError = (err: Error): void => {
      socket.destroy();
      reject(err);
    };
    socket.once('connect', onConnect);
    socket.once('error', onError);
  });
}

interface PendingCommand {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export class DiscordRpc implements PresenceProvider {
  readonly id = 'discord';
  readonly available = true;
  readonly clientId: string;
  private readonly factory: DiscordSocketFactory;
  private readonly paths: string[];
  private readonly handshakeTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly maxFrameBytes: number;
  private readonly backoff: BackoffOptions;
  private readonly random: () => number;
  private readonly pid: number;
  private readonly log: (message: string) => void;

  private socketValue: DiscordSocketLike | null = null;
  private stateValue: DiscordState = 'idle';
  private wanted = false;
  private fatal = false;
  private pathIndex = 0;
  private attempt = 0;
  private rx = Buffer.alloc(0);
  private handshakeTimer: NodeJS.Timeout | undefined = undefined;
  private reconnectTimer: NodeJS.Timeout | undefined = undefined;
  private connectWaiters: { resolve: () => void; reject: (err: Error) => void } | null = null;
  private connectPromise: Promise<void> | null = null;
  private readonly pending = new Map<string, PendingCommand>();
  private readonly listeners = new Set<(event: DiscordEvent) => void>();

  constructor(options: DiscordRpcOptions) {
    if (!options || typeof options.clientId !== 'string' || !/^\d{15,25}$/.test(options.clientId)) {
      throw new DiscordError('Discord application id must be a numeric snowflake');
    }
    this.clientId = options.clientId;
    this.factory = options.socketFactory ?? defaultSocketFactory;
    const override = (options.socketPaths ?? []).filter(
      (path): path is string => typeof path === 'string' && !!path.trim() && !/[\0\r\n]/.test(path)
    );
    this.paths = override.length > 0 ? override.map((path) => path.trim()) : discordIpcPaths();
    this.handshakeTimeoutMs = clampNumber(options.handshakeTimeoutMs, 10_000, 100, 120_000);
    this.requestTimeoutMs = clampNumber(options.requestTimeoutMs, 10_000, 100, 120_000);
    this.maxFrameBytes = clampNumber(options.maxFrameBytes, MAX_FRAME_BYTES, 128, 16 * MAX_FRAME_BYTES);
    this.backoff = {
      baseMs: clampNumber(options.backoff?.baseMs, DEFAULT_BACKOFF.baseMs, 1, 60_000),
      factor: clampNumber(options.backoff?.factor, DEFAULT_BACKOFF.factor, 1, 10),
      maxMs: clampNumber(options.backoff?.maxMs, DEFAULT_BACKOFF.maxMs, 100, 600_000),
      jitter: clampNumber(options.backoff?.jitter, DEFAULT_BACKOFF.jitter, 0, 1)
    };
    this.random = options.random ?? Math.random;
    this.pid = Number.isInteger(options.pid) ? (options.pid as number) : process.pid;
    this.log = options.log ?? (() => { /* no logging installed */ });
  }

  get state(): DiscordState { return this.stateValue; }

  get connected(): boolean { return this.stateValue === 'ready'; }

  onEvent(listener: (event: DiscordEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Connect and handshake. Settles on READY (or on a fatal handshake error). */
  connect(): Promise<void> {
    if (this.stateValue === 'ready') return Promise.resolve();
    this.fatal = false;
    this.wanted = true;
    if (this.connectPromise) return this.connectPromise;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.connectPromise = new Promise<void>((resolve, reject) => {
      this.connectWaiters = { resolve, reject };
    });
    if (this.stateValue !== 'connecting') {
      this.pathIndex = 0;
      this.attempt = 0;
      void this.openAttempt();
    }
    return this.connectPromise;
  }

  async disconnect(): Promise<void> {
    this.wanted = false;
    this.fatal = false;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.clearHandshakeTimer();
    this.rejectPending('Discord client closed');
    this.settleReject(new DiscordError('Discord client closed'));
    const socket = this.socketValue;
    this.socketValue = null;
    this.rx = Buffer.alloc(0);
    this.stateValue = 'idle';
    if (socket) {
      try { socket.end(); } catch { /* already closed */ }
    }
  }

  /** Publish an activity. Rejects when Discord is not connected. */
  async setActivity(activity: DiscordActivityInput): Promise<void> {
    const sanitized = sanitizeActivity(activity);
    if (!sanitized) throw new DiscordError('Activity has no details or state');
    await this.command('SET_ACTIVITY', { pid: this.pid, activity: sanitized });
  }

  /** Clear the presence (`PresenceProvider` alias). */
  clear(): Promise<void> {
    return this.clearActivity();
  }

  async clearActivity(): Promise<void> {
    await this.command('SET_ACTIVITY', { pid: this.pid, activity: null });
  }

  private async openAttempt(): Promise<void> {
    if (!this.wanted || this.socketValue) return;
    this.stateValue = 'connecting';
    this.rx = Buffer.alloc(0);
    while (this.wanted && this.pathIndex < this.paths.length) {
      const path = this.paths[this.pathIndex++];
      let socket: DiscordSocketLike;
      try {
        socket = await this.factory(path);
      } catch (e) {
        this.log(`discord: ${path}: ${errorMessage(e)}`);
        continue;
      }
      if (!this.wanted) {
        try { socket.end(); } catch { /* already closed */ }
        return;
      }
      this.attach(socket);
      return;
    }
    if (this.wanted) {
      this.stateValue = 'closed';
      this.scheduleReconnect();
    }
  }

  private attach(socket: DiscordSocketLike): void {
    this.socketValue = socket;
    socket.on('data', (chunk: Buffer) => this.onData(socket, chunk));
    socket.on('error', (err: Error) => {
      if (this.socketValue !== socket) return;
      this.emit({ type: 'error', message: `Discord socket error: ${errorMessage(err)}` });
    });
    socket.on('close', () => this.onSocketClose(socket));
    this.handshakeTimer = setTimeout(() => this.onHandshakeTimeout(socket), this.handshakeTimeoutMs);
    if (!this.write(OP_HANDSHAKE, { v: DISCORD_IPC_VERSION, client_id: this.clientId })) {
      try { socket.destroy?.(); } catch { /* close handler cleans up */ }
    }
  }

  private onHandshakeTimeout(socket: DiscordSocketLike): void {
    if (this.socketValue !== socket || this.stateValue === 'ready') return;
    this.log('discord: handshake timed out');
    this.emit({ type: 'error', message: 'Discord handshake timed out' });
    try {
      if (socket.destroy) socket.destroy();
      else socket.end();
    } catch { /* close handler cleans up */ }
  }

  private onData(socket: DiscordSocketLike, chunk: Buffer | Uint8Array | string): void {
    if (this.socketValue !== socket) return;
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.rx = this.rx.length > 0 ? Buffer.concat([this.rx, buffer]) : buffer;
    let decoded: { messages: DiscordFrame[]; rest: Buffer };
    try {
      decoded = decodeFrames(this.rx, this.maxFrameBytes);
    } catch (e) {
      this.emit({ type: 'error', message: errorMessage(e) });
      this.rx = Buffer.alloc(0);
      try { socket.destroy?.(); } catch { /* close handler cleans up */ }
      return;
    }
    this.rx = decoded.rest;
    for (const frame of decoded.messages) this.handleFrame(frame);
  }

  private handleFrame(frame: DiscordFrame): void {
    if (frame.op === OP_PING) {
      this.write(OP_PONG, frame.data ?? null);
      return;
    }
    if (frame.op === OP_CLOSE) {
      const socket = this.socketValue;
      if (socket) {
        try { socket.destroy?.(); } catch { /* close handler cleans up */ }
      }
      return;
    }
    if (frame.op !== OP_FRAME || !isRecord(frame.data)) return;
    const payload = frame.data;
    const evt = typeof payload.evt === 'string' ? payload.evt : undefined;
    const nonce = typeof payload.nonce === 'string' ? payload.nonce : undefined;

    if (evt === 'ERROR') {
      const error = discordErrorFrom(payload.data);
      if (nonce) {
        const pending = this.pending.get(nonce);
        if (pending) {
          this.pending.delete(nonce);
          clearTimeout(pending.timer);
          pending.reject(error);
        }
      }
      if (this.stateValue !== 'ready') {
        this.failHandshake(error);
      } else {
        this.emit({ type: 'error', message: error.message });
      }
      return;
    }

    if (evt === 'READY' && this.stateValue !== 'ready') {
      this.onReady();
      return;
    }

    if (nonce) {
      const pending = this.pending.get(nonce);
      if (pending) {
        this.pending.delete(nonce);
        clearTimeout(pending.timer);
        pending.resolve(payload.data);
      }
    }
  }

  private onReady(): void {
    this.stateValue = 'ready';
    this.clearHandshakeTimer();
    this.attempt = 0;
    this.pathIndex = 0;
    this.fatal = false;
    this.settleReady();
    this.emit({ type: 'ready' });
  }

  private failHandshake(error: DiscordError): void {
    this.emit({ type: 'error', message: error.message });
    if (error.fatal) {
      this.fatal = true;
      this.wanted = false;
      this.settleReject(error);
    }
    const socket = this.socketValue;
    if (socket) {
      try {
        if (socket.destroy) socket.destroy();
        else socket.end();
      } catch { /* close handler cleans up */ }
    }
  }

  private onSocketClose(socket: DiscordSocketLike): void {
    if (this.socketValue !== socket) return;
    this.socketValue = null;
    this.clearHandshakeTimer();
    this.rx = Buffer.alloc(0);
    this.rejectPending('Discord connection closed');
    const willReconnect = this.wanted && !this.fatal;
    this.stateValue = 'closed';
    this.emit({ type: 'closed', reason: 'socket closed', willReconnect });
    if (willReconnect) this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (!this.wanted || this.reconnectTimer || this.fatal) return;
    const delay = reconnectDelay(this.attempt, this.backoff, this.random);
    this.attempt += 1;
    this.log(`discord: reconnecting in ${delay} ms`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (this.wanted && !this.fatal && !this.socketValue) {
        this.pathIndex = 0;
        void this.openAttempt();
      }
    }, delay);
  }

  private command(cmd: string, args: Record<string, unknown>): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      if (this.stateValue !== 'ready' || !this.socketValue) {
        reject(new DiscordError('Discord is not connected'));
        return;
      }
      const nonce = randomUUID();
      const timer = setTimeout(() => {
        this.pending.delete(nonce);
        reject(new DiscordError(`${cmd} timed out`));
      }, this.requestTimeoutMs);
      this.pending.set(nonce, { resolve, reject, timer });
      if (!this.write(OP_FRAME, { cmd, args, nonce })) {
        clearTimeout(timer);
        this.pending.delete(nonce);
        reject(new DiscordError('Discord socket is not writable'));
      }
    });
  }

  private write(op: number, data: unknown): boolean {
    const socket = this.socketValue;
    if (!socket) return false;
    try {
      socket.write(encodeFrame(op, data));
      return true;
    } catch (e) {
      this.emit({ type: 'error', message: `Discord write failed: ${errorMessage(e)}` });
      return false;
    }
  }

  private rejectPending(reason: string): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new DiscordError(reason));
    }
    this.pending.clear();
  }

  private settleReady(): void {
    const waiters = this.connectWaiters;
    this.connectWaiters = null;
    this.connectPromise = null;
    waiters?.resolve();
  }

  private settleReject(err: Error): void {
    const waiters = this.connectWaiters;
    this.connectWaiters = null;
    this.connectPromise = null;
    waiters?.reject(err);
  }

  private clearHandshakeTimer(): void {
    clearTimeout(this.handshakeTimer);
    this.handshakeTimer = undefined;
  }

  private emit(event: DiscordEvent): void {
    for (const listener of [...this.listeners]) {
      try { listener(event); } catch { /* listeners must not break the client */ }
    }
  }
}
