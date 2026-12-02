// OBS Studio WebSocket v5 client (obs-websocket 5.x protocol). No dependencies: the WebSocket
// constructor is injectable so the protocol can be tested without a running OBS.
//
// Security notes:
// - Only loopback ws:// URLs are accepted; there is no TLS or remote OBS support.
// - Incoming messages are capped (MAX_MESSAGE_BYTES) and every request has a timeout.
// - The password is never logged and never leaves the Identify payload.
import { createHash } from 'node:crypto';

export const OBS_DEFAULT_URL = 'ws://127.0.0.1:4455';
export const OBS_RPC_VERSION = 1;
export const MAX_MESSAGE_BYTES = 1024 * 1024;

/** EventSubscription flags: Scenes | Inputs | SceneItems. Needed for program scene and source events. */
export const SCENE_EVENT_SUBSCRIPTIONS = 4 | 8 | 128;

/** Close codes obs-websocket uses for authentication problems. */
const AUTH_CLOSE_CODES = new Set([4008, 4009]);

export interface WebSocketLike {
  readonly readyState?: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: unknown) => void): void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

export interface BackoffOptions {
  baseMs: number;
  factor: number;
  maxMs: number;
  /** Fraction of the delay added/subtracted at random (0..1). */
  jitter: number;
}

export const DEFAULT_BACKOFF: BackoffOptions = { baseMs: 1000, factor: 2, maxMs: 30_000, jitter: 0.2 };

export interface ObsSource {
  /** OBS scene item id (not the source id: the same source can appear in several scenes). */
  id: number;
  name: string;
  enabled: boolean;
}

export type ObsState = 'idle' | 'connecting' | 'identifying' | 'ready' | 'closed';

export type ObsEvent =
  | { type: 'connected' }
  | { type: 'disconnected'; reason: string; willReconnect: boolean }
  | { type: 'scene'; scene: string }
  | { type: 'scene-list' }
  | { type: 'source'; scene: string; sceneItemId: number; enabled: boolean }
  | { type: 'error'; message: string };

export interface ObsClientOptions {
  /** Loopback ws:// URL; default `ws://127.0.0.1:4455`. Validated by `validateObsUrl`. */
  url?: string;
  password?: string;
  socketFactory?: WebSocketFactory;
  /** Per-request timeout, default 10 s. */
  requestTimeoutMs?: number;
  /** Time allowed for Hello + Identify, default 10 s. */
  handshakeTimeoutMs?: number;
  maxMessageBytes?: number;
  backoff?: Partial<BackoffOptions>;
  random?: () => number;
  log?: (message: string) => void;
}

export class ObsError extends Error {
  constructor(message: string, readonly code?: number, readonly requestType?: string) {
    super(message);
    this.name = 'ObsError';
  }
}

export class ObsTimeoutError extends ObsError {
  constructor(message: string, requestType?: string) {
    super(message, undefined, requestType);
    this.name = 'ObsTimeoutError';
  }
}

export type UnknownRecord = Record<string, unknown>;
/** Canonical plain-object guard for the integration protocol boundaries. */
export const isRecord = (v: unknown): v is UnknownRecord => !!v && typeof v === 'object' && !Array.isArray(v);
const asString = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const asNumber = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const asBool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function clampNumber(v: unknown, fallback: number, lo: number, hi: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
}

/** Exponential backoff with optional jitter, clamped to `maxMs`. Exported for the app and tests. */
export function reconnectDelay(
  attempt: number,
  options: BackoffOptions = DEFAULT_BACKOFF,
  random: () => number = Math.random
): number {
  const n = Math.max(0, Math.floor(attempt));
  const base = Math.min(options.maxMs, options.baseMs * options.factor ** n);
  const jitter = Math.max(0, Math.min(1, options.jitter));
  if (jitter === 0) return Math.round(base);
  const factor = 1 - jitter + random() * jitter * 2;
  return Math.round(Math.min(options.maxMs, Math.max(0, base * factor)));
}

function resolveBackoff(raw: Partial<BackoffOptions> | undefined): BackoffOptions {
  return {
    baseMs: clampNumber(raw?.baseMs, DEFAULT_BACKOFF.baseMs, 1, 60_000),
    factor: clampNumber(raw?.factor, DEFAULT_BACKOFF.factor, 1, 10),
    maxMs: clampNumber(raw?.maxMs, DEFAULT_BACKOFF.maxMs, 100, 600_000),
    jitter: clampNumber(raw?.jitter, DEFAULT_BACKOFF.jitter, 0, 1)
  };
}

/**
 * Validate and normalise an OBS WebSocket URL. Only ws:// on 127.0.0.1 / localhost / [::1] is
 * allowed; the path, query and fragment must be empty. Returns the normalised URL.
 */
export function validateObsUrl(raw: string = OBS_DEFAULT_URL): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new ObsError('OBS WebSocket URL is empty');
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new ObsError('OBS WebSocket URL is invalid');
  }
  if (parsed.protocol !== 'ws:') throw new ObsError('OBS WebSocket URL must use ws://');
  if (parsed.username || parsed.password) throw new ObsError('OBS WebSocket URL must not contain credentials');
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]' && host !== '::1') {
    throw new ObsError('OBS WebSocket URL must point at this machine (127.0.0.1 or localhost)');
  }
  if (parsed.pathname && parsed.pathname !== '/') throw new ObsError('OBS WebSocket URL must not contain a path');
  if (parsed.search || parsed.hash) throw new ObsError('OBS WebSocket URL must not contain a query or fragment');
  const port = parsed.port ? Number(parsed.port) : 4455;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ObsError('OBS WebSocket URL has an invalid port');
  return `ws://${host === 'localhost' ? '127.0.0.1' : host}:${port}`;
}

function defaultSocketFactory(url: string): WebSocketLike {
  const ctor = (globalThis as { WebSocket?: new (url: string) => WebSocketLike }).WebSocket;
  if (typeof ctor !== 'function') throw new ObsError('WebSocket is not available in this runtime');
  return new ctor(url);
}

/** `base64(sha256(password + salt))`, the first half of OBS's challenge/response. */
export function obsAuthString(password: string, salt: string): string {
  return createHash('sha256').update(password + salt, 'utf8').digest('base64');
}

/** `base64(sha256(base64(sha256(password + salt)) + challenge))`, the Identify token. */
export function obsAuthResponse(password: string, salt: string, challenge: string): string {
  return createHash('sha256').update(obsAuthString(password, salt) + challenge, 'utf8').digest('base64');
}

interface PendingRequest {
  requestType: string;
  resolve: (value: UnknownRecord) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export class ObsClient {
  readonly url: string;
  private readonly password: string;
  private readonly socketFactory: WebSocketFactory;
  private readonly requestTimeoutMs: number;
  private readonly handshakeTimeoutMs: number;
  private readonly maxMessageBytes: number;
  private readonly backoff: BackoffOptions;
  private readonly random: () => number;
  private readonly log: (message: string) => void;

  private socket: WebSocketLike | null = null;
  private stateValue: ObsState = 'idle';
  private currentSceneName: string | null = null;
  private wanted = false;
  private fatalReason: string | null = null;
  private attempt = 0;
  private seq = 0;
  private handshakeTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | undefined = undefined;
  private connectWaiters: { resolve: () => void; reject: (err: Error) => void } | null = null;
  private connectPromise: Promise<void> | null = null;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly listeners = new Set<(event: ObsEvent) => void>();

  constructor(options: ObsClientOptions = {}) {
    this.url = validateObsUrl(options.url ?? OBS_DEFAULT_URL);
    this.password = typeof options.password === 'string' ? options.password : '';
    this.socketFactory = options.socketFactory ?? defaultSocketFactory;
    this.requestTimeoutMs = clampNumber(options.requestTimeoutMs, 10_000, 100, 120_000);
    this.handshakeTimeoutMs = clampNumber(options.handshakeTimeoutMs, 10_000, 100, 120_000);
    this.maxMessageBytes = clampNumber(options.maxMessageBytes, MAX_MESSAGE_BYTES, 128, 16 * MAX_MESSAGE_BYTES);
    this.backoff = resolveBackoff(options.backoff);
    this.random = options.random ?? Math.random;
    this.log = options.log ?? (() => { /* no logging installed */ });
  }

  get state(): ObsState { return this.stateValue; }

  get connected(): boolean { return this.stateValue === 'ready'; }

  /** Last program scene announced by OBS (CurrentProgramSceneChanged / GetSceneList). */
  get currentScene(): string | null { return this.currentSceneName; }

  onEvent(listener: (event: ObsEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Open the socket. The promise settles on Identified (or on a fatal protocol/auth error). */
  connect(): Promise<void> {
    if (this.stateValue === 'ready') return Promise.resolve();
    this.fatalReason = null;
    this.wanted = true;
    if (this.connectPromise) return this.connectPromise;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.connectPromise = new Promise<void>((resolve, reject) => {
      this.connectWaiters = { resolve, reject };
    });
    if (this.stateValue !== 'connecting' && this.stateValue !== 'identifying') {
      this.attempt = 0;
      this.open();
    }
    return this.connectPromise;
  }

  disconnect(): void {
    this.wanted = false;
    this.fatalReason = null;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.clearHandshakeTimer();
    this.rejectPending('OBS client closed');
    this.settleReject(new ObsError('OBS client closed'));
    const socket = this.socket;
    this.socket = null;
    this.stateValue = 'idle';
    if (socket) {
      try { socket.close(1000, 'client closed'); } catch { /* already closed */ }
    }
  }

  /**
   * One OBS request/response round trip. Correlated by requestId; rejects on timeout,
   * disconnection or `requestStatus.result === false`.
   */
  request<T extends UnknownRecord = UnknownRecord>(
    requestType: string,
    requestData?: UnknownRecord
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (typeof requestType !== 'string' || !requestType.trim()) {
        reject(new ObsError('Invalid OBS request type'));
        return;
      }
      if (this.stateValue !== 'ready' || !this.socket) {
        reject(new ObsError('OBS is not connected', undefined, requestType));
        return;
      }
      const requestId = `obs-${++this.seq}`;
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new ObsTimeoutError(`${requestType} timed out`, requestType));
      }, this.requestTimeoutMs);
      this.pending.set(requestId, {
        requestType,
        resolve: (value) => resolve(value as T),
        reject,
        timer
      });
      try {
        this.send(6, {
          requestType,
          requestId,
          ...(requestData ? { requestData } : {})
        });
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(e instanceof Error ? e : new ObsError(errorMessage(e), undefined, requestType));
      }
    });
  }

  async setCurrentScene(scene: string): Promise<void> {
    await this.request('SetCurrentProgramScene', { sceneName: requireName(scene, 'scene') });
  }

  async getScenes(): Promise<string[]> {
    const data = await this.request('GetSceneList');
    const list = Array.isArray(data.scenes) ? data.scenes : [];
    const names: string[] = [];
    for (const entry of list) {
      if (!isRecord(entry)) continue;
      const name = asString(entry.sceneName);
      if (name) names.push(name);
    }
    const current = asString(data.currentProgramSceneName);
    if (current) this.currentSceneName = current;
    return names;
  }

  async getSources(scene: string): Promise<ObsSource[]> {
    const data = await this.request('GetSceneItemList', { sceneName: requireName(scene, 'scene') });
    const list = Array.isArray(data.sceneItems) ? data.sceneItems : [];
    const sources: ObsSource[] = [];
    for (const entry of list) {
      if (!isRecord(entry)) continue;
      const name = asString(entry.sourceName);
      const id = asNumber(entry.sceneItemId);
      if (!name || id === undefined) continue;
      sources.push({ id, name, enabled: asBool(entry.sceneItemEnabled) ?? false });
    }
    return sources;
  }

  /** Enable or disable a source (scene item) in a scene. Resolves the scene item id itself. */
  async setSourceEnabled(scene: string, source: string, enabled: boolean): Promise<void> {
    const sceneName = requireName(scene, 'scene');
    const sceneItemId = await this.sceneItemId(sceneName, requireName(source, 'source'));
    await this.request('SetSceneItemEnabled', {
      sceneName,
      sceneItemId,
      sceneItemEnabled: !!enabled
    });
  }

  /** Flip a source's visibility. Returns the new state. */
  async toggleSource(scene: string, source: string): Promise<boolean> {
    const sceneName = requireName(scene, 'scene');
    const sceneItemId = await this.sceneItemId(sceneName, requireName(source, 'source'));
    const data = await this.request('GetSceneItemEnabled', { sceneName, sceneItemId });
    const enabled = asBool(data.sceneItemEnabled) ?? false;
    await this.request('SetSceneItemEnabled', {
      sceneName,
      sceneItemId,
      sceneItemEnabled: !enabled
    });
    return !enabled;
  }

  private async sceneItemId(sceneName: string, sourceName: string): Promise<number> {
    const data = await this.request('GetSceneItemId', { sceneName, sourceName });
    const id = asNumber(data.sceneItemId);
    if (id === undefined) throw new ObsError(`OBS source "${sourceName}" has no scene item id`, undefined, 'GetSceneItemId');
    return id;
  }

  private open(): void {
    this.stateValue = 'connecting';
    this.clearHandshakeTimer();
    let socket: WebSocketLike;
    try {
      socket = this.socketFactory(this.url);
    } catch (e) {
      this.stateValue = 'closed';
      this.emit({ type: 'error', message: `OBS connection failed: ${errorMessage(e)}` });
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    this.handshakeTimer = setTimeout(() => this.onHandshakeTimeout(socket), this.handshakeTimeoutMs);
    socket.addEventListener('message', (event) => this.onMessage(socket, event));
    socket.addEventListener('error', () => {
      if (this.socket !== socket) return;
      this.log('obs: socket error');
    });
    socket.addEventListener('close', (event) => this.onSocketClose(socket, event));
  }

  private onHandshakeTimeout(socket: WebSocketLike): void {
    if (this.socket !== socket) return;
    this.log('obs: handshake timed out');
    this.emit({ type: 'error', message: 'OBS handshake timed out' });
    try { socket.close(4000, 'handshake timeout'); } catch { /* close handler cleans up */ }
  }

  private onMessage(socket: WebSocketLike, event: unknown): void {
    if (this.socket !== socket) return;
    const raw = isRecord(event) ? event.data : undefined;
    let text: string;
    if (typeof raw === 'string') text = raw;
    else if (raw instanceof ArrayBuffer) text = Buffer.from(raw).toString('utf8');
    else return;
    if (Buffer.byteLength(text, 'utf8') > this.maxMessageBytes) {
      this.emit({ type: 'error', message: 'OBS sent a message that is too large' });
      try { socket.close(1009, 'message too large'); } catch { /* close handler cleans up */ }
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      this.emit({ type: 'error', message: 'OBS sent invalid JSON' });
      return;
    }
    if (!isRecord(parsed)) return;
    const op = asNumber(parsed.op);
    if (op === undefined) return;
    const data = parsed.d;
    if (op === 0) {
      this.onHello(data);
      return;
    }
    if (op === 2) {
      this.onIdentified();
      return;
    }
    if (op === 7) {
      this.onResponse(data);
      return;
    }
    if (op === 5) this.handleEvent(data);
  }

  private onHello(data: unknown): void {
    if (this.stateValue !== 'connecting') return;
    if (!isRecord(data) || asNumber(data.rpcVersion) === undefined) {
      this.failFatal('OBS sent an invalid Hello message');
      return;
    }
    const identify: UnknownRecord = {
      rpcVersion: OBS_RPC_VERSION,
      eventSubscriptions: SCENE_EVENT_SUBSCRIPTIONS
    };
    const auth = data.authentication;
    if (auth !== undefined) {
      if (!isRecord(auth) || typeof auth.challenge !== 'string' || typeof auth.salt !== 'string') {
        this.failFatal('OBS sent an invalid authentication challenge');
        return;
      }
      if (!this.password) {
        this.failFatal('OBS requires a password');
        return;
      }
      identify.authentication = obsAuthResponse(this.password, auth.salt, auth.challenge);
    }
    this.stateValue = 'identifying';
    try {
      this.send(1, identify);
    } catch (e) {
      this.emit({ type: 'error', message: `OBS Identify failed: ${errorMessage(e)}` });
      try { this.socket?.close(4000, 'identify failed'); } catch { /* close handler cleans up */ }
    }
  }

  private onIdentified(): void {
    if (this.stateValue !== 'identifying') return;
    this.stateValue = 'ready';
    this.clearHandshakeTimer();
    this.attempt = 0;
    this.settleReady();
    this.emit({ type: 'connected' });
  }

  private onResponse(data: unknown): void {
    if (!isRecord(data)) return;
    const requestId = asString(data.requestId);
    if (!requestId) return;
    const pending = this.pending.get(requestId);
    if (!pending) return;
    this.pending.delete(requestId);
    clearTimeout(pending.timer);
    const status = isRecord(data.requestStatus) ? data.requestStatus : {};
    if (status.result === true) {
      pending.resolve(isRecord(data.responseData) ? data.responseData : {});
      return;
    }
    const code = asNumber(status.code);
    const comment = asString(status.comment) || 'OBS rejected the request';
    pending.reject(new ObsError(comment, code, pending.requestType));
  }

  private handleEvent(data: unknown): void {
    if (!isRecord(data)) return;
    const eventType = asString(data.eventType);
    const eventData = isRecord(data.eventData) ? data.eventData : {};
    if (eventType === 'CurrentProgramSceneChanged') {
      const scene = asString(eventData.sceneName);
      if (!scene) return;
      this.currentSceneName = scene;
      this.emit({ type: 'scene', scene });
      return;
    }
    if (eventType === 'SceneListChanged') {
      this.emit({ type: 'scene-list' });
      return;
    }
    if (eventType === 'SceneItemEnableStateChanged') {
      const scene = asString(eventData.sceneName);
      const sceneItemId = asNumber(eventData.sceneItemId);
      const enabled = asBool(eventData.sceneItemEnabled);
      if (!scene || sceneItemId === undefined || enabled === undefined) return;
      this.emit({ type: 'source', scene, sceneItemId, enabled });
    }
  }

  private onSocketClose(socket: WebSocketLike, event: unknown): void {
    if (this.socket !== socket) return;
    this.socket = null;
    this.clearHandshakeTimer();
    this.stateValue = 'closed';
    this.rejectPending('OBS connection closed');
    const code = isRecord(event) ? asNumber(event.code) : undefined;
    const reason = (isRecord(event) ? asString(event.reason) : undefined) || (code !== undefined ? `close code ${code}` : 'connection closed');
    const fatal = this.fatalReason ?? (code !== undefined && AUTH_CLOSE_CODES.has(code) ? 'OBS authentication failed' : null);
    if (fatal) {
      this.fatalReason = fatal;
      this.wanted = false;
      this.emit({ type: 'disconnected', reason: fatal, willReconnect: false });
      this.settleReject(new ObsError(fatal));
      return;
    }
    const willReconnect = this.wanted;
    this.emit({ type: 'disconnected', reason, willReconnect });
    if (willReconnect) this.scheduleReconnect();
  }

  private failFatal(message: string): void {
    this.fatalReason = message;
    this.wanted = false;
    this.clearHandshakeTimer();
    this.emit({ type: 'error', message });
    this.settleReject(new ObsError(message));
    const socket = this.socket;
    if (socket) {
      try { socket.close(1008, message.slice(0, 120)); } catch { /* close handler cleans up */ }
    }
  }

  private scheduleReconnect(): void {
    if (!this.wanted || this.reconnectTimer || this.fatalReason) return;
    const delay = reconnectDelay(this.attempt, this.backoff, this.random);
    this.attempt += 1;
    this.log(`obs: reconnecting in ${delay} ms`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (this.wanted && !this.fatalReason && !this.socket) this.open();
    }, delay);
  }

  private send(op: number, data: UnknownRecord): void {
    const socket = this.socket;
    if (!socket) throw new ObsError('OBS is not connected');
    socket.send(JSON.stringify({ op, d: data }));
  }

  private rejectPending(reason: string): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new ObsError(reason, undefined, pending.requestType));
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
    if (this.handshakeTimer) clearTimeout(this.handshakeTimer);
    this.handshakeTimer = null;
  }

  private emit(event: ObsEvent): void {
    for (const listener of [...this.listeners]) {
      try { listener(event); } catch { /* listeners must not break the client */ }
    }
  }
}

function requireName(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new ObsError(`Invalid ${what} name`);
  return value.trim();
}
