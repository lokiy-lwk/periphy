// Outbound webhook delivery.
//
// One POST per subscribed endpoint and event, optional HMAC-SHA256 signature, a bounded number of
// retries with exponential backoff and jitter, and a hard per-request timeout. The engine has no
// Electron imports and takes `fetch`, timers and the clock as options so tests can run offline.
//
// Secrets: signing keys are only used to compute the signature header. They are never logged,
// never placed in the payload and never returned by `status()`.
import { createHmac, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  BRIDGE_EVENT_TYPES, type BridgeEventType, type IntegrationsWebhookEndpoint,
  type IntegrationsWebhooksConfig, type IntegrationsWebhookStatus
} from '../../../shared/app-features';
import { isRecord } from './obs';

export const MAX_WEBHOOKS = 8;
export const MAX_WEBHOOK_URL = 512;
export const MAX_WEBHOOK_SECRET = 128;
export const MAX_WEBHOOK_NAME = 40;
export const WEBHOOK_TIMEOUT_MIN = 1000;
export const WEBHOOK_TIMEOUT_MAX = 15_000;
export const WEBHOOK_ATTEMPTS_MIN = 1;
export const WEBHOOK_ATTEMPTS_MAX = 5;
const BACKOFF_BASE_MS = 500;
const BACKOFF_MAX_MS = 15_000;
const MAX_ERROR = 200;

export type WebhookUrlError = 'empty' | 'invalid' | 'protocol' | 'credentials' | 'toolong';

export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
}

/** A receiver is either https or plain http on this machine. Mirrors validateWebhookUrl() in the renderer. */
export function validateWebhookUrl(raw: string): WebhookUrlError | null {
  const value = raw.trim();
  if (!value) return 'empty';
  if (value.length > MAX_WEBHOOK_URL) return 'toolong';
  let url: URL;
  try { url = new URL(value); } catch { return 'invalid'; }
  if (url.username || url.password) return 'credentials';
  if (url.protocol === 'http:' && !isLoopbackHostname(url.hostname)) return 'protocol';
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'protocol';
  return null;
}

/** Trimmed URL without the fragment (never part of an HTTP request). Empty when invalid. */
export function normalizeWebhookUrl(raw: string): string {
  if (validateWebhookUrl(raw)) return '';
  const url = new URL(raw.trim());
  url.hash = '';
  return url.toString();
}

export function signWebhook(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body, 'utf8').digest('hex')}`;
}

/** Origin + path only: query strings may carry receiver secrets, so they never reach the log. */
export function redactUrl(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch { return '[endpoint]'; }
}

function clean(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Lenient for secrets: control characters are removed but inner spacing is preserved. */
function cleanSecret(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, max);
}

function sanitizeEvents(raw: unknown): BridgeEventType[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set<string>(BRIDGE_EVENT_TYPES);
  const events: BridgeEventType[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !allowed.has(item)) continue;
    const event = item as BridgeEventType;
    if (!events.includes(event)) events.push(event);
  }
  return events;
}

/** Fixed-shape objects only: unknown endpoint keys (including __proto__) are never copied. */
export function sanitizeWebhookEndpoints(raw: unknown): IntegrationsWebhookEndpoint[] {
  if (!Array.isArray(raw)) return [];
  const endpoints: IntegrationsWebhookEndpoint[] = [];
  const used = new Set<string>();
  for (const [index, item] of raw.entries()) {
    if (endpoints.length >= MAX_WEBHOOKS) break;
    if (!isRecord(item)) continue;
    const rawUrl = typeof item.url === 'string' ? item.url : '';
    // An empty URL is an in-progress row: keep it so the form can finish editing it. A non-empty
    // URL that is not http(s)/https is rejected and the row is dropped.
    const url = rawUrl.trim() ? normalizeWebhookUrl(rawUrl) : '';
    if (rawUrl.trim() && !url) continue;
    const id = (() => {
      const candidate = typeof item.id === 'string' ? item.id.trim().slice(0, 40) : '';
      if (/^[A-Za-z0-9_-]{1,40}$/.test(candidate) && !used.has(candidate)) return candidate;
      let next = `wh-${index + 1}`;
      for (let n = 2; used.has(next); n++) next = `wh-${index + 1}-${n}`;
      return next;
    })();
    used.add(id);
    endpoints.push({
      id,
      name: clean(item.name, MAX_WEBHOOK_NAME),
      url,
      enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
      events: sanitizeEvents(item.events),
      secret: cleanSecret(item.secret, MAX_WEBHOOK_SECRET)
    });
  }
  return endpoints;
}

export function sanitizeWebhooksConfig(raw: unknown, base: IntegrationsWebhooksConfig): IntegrationsWebhooksConfig {
  const w = isRecord(raw) ? raw : {};
  const clamp = (value: unknown, lo: number, hi: number, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.min(hi, Math.max(lo, value))) : fallback;
  return {
    enabled: typeof w.enabled === 'boolean' ? w.enabled : base.enabled,
    endpoints: w.endpoints === undefined ? base.endpoints.map((e) => ({ ...e, events: [...e.events] })) : sanitizeWebhookEndpoints(w.endpoints),
    timeoutMs: clamp(w.timeoutMs, WEBHOOK_TIMEOUT_MIN, WEBHOOK_TIMEOUT_MAX, base.timeoutMs),
    attempts: clamp(w.attempts, WEBHOOK_ATTEMPTS_MIN, WEBHOOK_ATTEMPTS_MAX, base.attempts)
  };
}

export function defaultWebhooksConfig(): IntegrationsWebhooksConfig {
  return { enabled: false, endpoints: [], timeoutMs: 5000, attempts: 3 };
}

export interface WebhookEnvelope {
  app: 'periphy';
  version: string;
  event: BridgeEventType | 'test';
  at: string;
  data: Record<string, unknown>;
}

export interface WebhookDelivery {
  endpointId: string;
  event: string;
  ok: boolean;
  status: number | null;
  attempts: number;
  error?: string;
}

export interface WebhookTestResult { ok: boolean; message: string; status?: number | null }

export interface WebhookEngineOptions {
  fetch?: typeof fetch;
  now?: () => number;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
  version?: string;
}

/** 429 and 5xx are transient; other 4xx responses will not improve on retry. */
function retryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

function describeError(error: unknown): string {
  // Fetch errors can quote the request URL; receivers may put a token in its query string.
  // Only the failure class is reported, never library diagnostics.
  if (error instanceof Error && error.name === 'AbortError') return 'timeout';
  return 'network error';
}

export class WebhookEngine {
  private config: IntegrationsWebhooksConfig = defaultWebhooksConfig();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: (message: string) => void;
  private readonly version: string;
  private delivered = 0;
  private failed = 0;
  private lastDeliveryAt: number | null = null;
  private lastError: string | null = null;
  private lastOk = false;
  /** Bumped on every config change so deliveries queued for an old config stop retrying. */
  private generation = 0;

  constructor(options: WebhookEngineOptions = {}) {
    this.fetchImpl = options.fetch ?? ((...args) => fetch(...args));
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
    this.sleep = options.sleep ?? ((ms) => delay(ms));
    this.log = options.log ?? (() => { /* no logger installed */ });
    this.version = (options.version ?? '0.0.0').slice(0, 40);
  }

  configure(config: IntegrationsWebhooksConfig): void {
    const next = sanitizeWebhooksConfig(config, this.config);
    if (JSON.stringify(next) === JSON.stringify(this.config)) return;
    this.config = next;
    this.generation++;
  }

  /** Stop retry loops started under the current configuration (shutdown). */
  cancel(): void {
    this.generation++;
  }

  getConfig(): IntegrationsWebhooksConfig {
    return { ...this.config, endpoints: this.config.endpoints.map((e) => ({ ...e, events: [...e.events] })) };
  }

  status(): IntegrationsWebhookStatus {
    const enabled = this.config.enabled;
    const state: IntegrationsWebhookStatus['state'] = !enabled
      ? 'off'
      : this.config.endpoints.length === 0
        ? 'idle'
        : this.lastOk
          ? 'ready'
          : this.lastError
            ? 'error'
            : 'idle';
    return {
      enabled,
      endpoints: this.config.endpoints.length,
      state,
      lastDeliveryAt: this.lastDeliveryAt,
      lastError: this.lastError,
      delivered: this.delivered,
      failed: this.failed
    };
  }

  /** Deliver one event to every enabled endpoint subscribed to it. Never throws. */
  async dispatch(event: BridgeEventType, data: Record<string, unknown>): Promise<WebhookDelivery[]> {
    if (!this.config.enabled) return [];
    const targets = this.config.endpoints.filter(
      (e) => e.enabled && e.events.includes(event) && !validateWebhookUrl(e.url)
    );
    if (targets.length === 0) return [];
    const body = JSON.stringify(this.envelope(event, data));
    return Promise.all(targets.map((endpoint) => this.deliver(endpoint, event, body, this.config.attempts)));
  }

  /** Send a test event to one endpoint, even when outbound webhooks are disabled globally. */
  async test(endpointId: string): Promise<WebhookTestResult> {
    const endpoint = this.config.endpoints.find((e) => e.id === endpointId);
    if (!endpoint) return { ok: false, message: 'unknown endpoint' };
    if (validateWebhookUrl(endpoint.url)) return { ok: false, message: 'invalid endpoint URL' };
    const body = JSON.stringify(this.envelope('test', { message: 'Periphy test event' }));
    const result = await this.deliver(endpoint, 'test', body, 1);
    return { ok: result.ok, message: result.ok ? 'delivered' : result.error ?? 'delivery failed', status: result.status };
  }

  private envelope(event: BridgeEventType | 'test', data: Record<string, unknown>): WebhookEnvelope {
    return { app: 'periphy', version: this.version, event, at: new Date(this.now()).toISOString(), data };
  }

  private async deliver(
    endpoint: IntegrationsWebhookEndpoint,
    event: string,
    body: string,
    maxAttempts: number
  ): Promise<WebhookDelivery> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'user-agent': `Periphy/${this.version}`,
      'x-periphy-event': event,
      'x-periphy-delivery': randomUUID()
    };
    // Only the header carries the secret; the body stays signature-only.
    if (endpoint.secret) headers['x-periphy-signature-256'] = signWebhook(endpoint.secret, body);

    const attempts = Math.max(WEBHOOK_ATTEMPTS_MIN, Math.min(WEBHOOK_ATTEMPTS_MAX, Math.round(maxAttempts)));
    const generation = this.generation;
    let lastStatus: number | null = null;
    let lastError = '';

    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (generation !== this.generation) {
        return { endpointId: endpoint.id, event, ok: false, status: lastStatus, attempts: attempt, error: 'cancelled' };
      }
      try {
        const response = await this.request(endpoint.url, body, headers);
        lastStatus = response.status;
        if (response.ok) {
          await response.body?.cancel().catch(() => { /* body is irrelevant */ });
          this.delivered++;
          this.lastDeliveryAt = this.now();
          this.lastError = null;
          this.lastOk = true;
          this.log(`webhook ${endpoint.id}: ${event} -> ${redactUrl(endpoint.url)} ok (${attempt}/${attempts})`);
          return { endpointId: endpoint.id, event, ok: true, status: lastStatus, attempts: attempt };
        }
        await response.body?.cancel().catch(() => { /* ignore */ });
        lastError = `HTTP ${lastStatus}`;
        if (!retryableStatus(response.status) || attempt === attempts) break;
      } catch (error) {
        lastError = describeError(error);
        if (attempt === attempts) break;
      }
      await this.sleep(this.backoff(attempt));
    }

    if (generation !== this.generation) {
      return { endpointId: endpoint.id, event, ok: false, status: lastStatus, attempts, error: 'cancelled' };
    }
    this.failed++;
    this.lastDeliveryAt = this.now();
    this.lastError = lastError.slice(0, MAX_ERROR);
    this.lastOk = false;
    this.log(`webhook ${endpoint.id}: ${event} -> ${redactUrl(endpoint.url)} failed: ${this.lastError}`);
    return { endpointId: endpoint.id, event, ok: false, status: lastStatus, attempts, error: this.lastError };
  }

  private async request(url: string, body: string, headers: Record<string, string>): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      // `redirect: 'error'` refuses an https -> http downgrade or any redirect to another host.
      return await this.fetchImpl(url, { method: 'POST', headers, body, signal: controller.signal, redirect: 'error' });
    } finally {
      clearTimeout(timer);
    }
  }

  /** Exponential backoff with +-20 % jitter; injectable `random` keeps tests deterministic. */
  private backoff(attempt: number): number {
    const raw = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (attempt - 1));
    return Math.round(raw * (0.8 + this.random() * 0.4));
  }
}
