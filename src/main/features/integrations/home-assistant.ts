// Home Assistant REST state publishing (and the `/api/` connection test).
//
// States are posted to `/api/states/sensor.<prefix>_*` with the long-lived access token. The URL
// must be https unless the host is loopback. Tokens are never logged, and status() only exposes a
// short error message. `fetch` is injectable so tests stay offline.
import type { IntegrationsHomeAssistantConfig, IntegrationsHomeAssistantStatus } from '../../../shared/app-features';
import { isRecord } from './obs';

export const MAX_HA_URL = 512;
export const MAX_HA_TOKEN = 512;
export const MAX_ENTITY_PREFIX = 24;
export const HA_TIMEOUT_MS = 5000;
export const ENTITY_ID_SUFFIXES = ['battery', 'charging', 'device', 'profile', 'muted'] as const;

export type HomeAssistantUrlError = 'empty' | 'invalid' | 'protocol' | 'credentials' | 'toolong';

const isLoopback = (hostname: string): boolean => {
  const host = hostname.toLowerCase();
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
};

/** https anywhere; http only for a loopback host. Query/hash are rejected (they cannot be a base URL). */
export function validateHomeAssistantUrl(raw: string): HomeAssistantUrlError | null {
  const value = raw.trim();
  if (!value) return 'empty';
  if (value.length > MAX_HA_URL) return 'toolong';
  let url: URL;
  try { url = new URL(value); } catch { return 'invalid'; }
  if (url.username || url.password) return 'credentials';
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'protocol';
  if (url.protocol === 'http:' && !isLoopback(url.hostname)) return 'protocol';
  if (url.search || url.hash) return 'invalid';
  return null;
}

/** Normalised base URL without trailing slash; empty when invalid. */
export function normalizeHomeAssistantUrl(raw: string): string {
  if (validateHomeAssistantUrl(raw)) return '';
  const url = new URL(raw.trim());
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
}

/** Entity ids are lower-case; invalid characters become `_`. Empty input restores the default. */
export function sanitizeEntityPrefix(raw: unknown): string {
  if (typeof raw !== 'string') return 'periphy';
  const prefix = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, MAX_ENTITY_PREFIX);
  return prefix || 'periphy';
}

export function defaultHomeAssistantConfig(): IntegrationsHomeAssistantConfig {
  return { enabled: false, baseUrl: '', token: '', entityPrefix: 'periphy', publishIntervalMs: 30_000 };
}

/** Fixed shape: only known fields are read, so prototype keys in `raw` are ignored. */
export function sanitizeHomeAssistantConfig(
  raw: unknown,
  base: IntegrationsHomeAssistantConfig
): IntegrationsHomeAssistantConfig {
  const h = isRecord(raw) ? raw : {};
  const clampInterval = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value)
      ? Math.round(Math.min(300_000, Math.max(5000, value)))
      : base.publishIntervalMs;
  return {
    enabled: typeof h.enabled === 'boolean' ? h.enabled : base.enabled,
    baseUrl: h.baseUrl === undefined ? base.baseUrl : normalizeHomeAssistantUrl(typeof h.baseUrl === 'string' ? h.baseUrl : ''),
    token: h.token === undefined
      ? base.token
      : (typeof h.token === 'string' ? h.token.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, MAX_HA_TOKEN) : ''),
    entityPrefix: h.entityPrefix === undefined ? base.entityPrefix : sanitizeEntityPrefix(h.entityPrefix),
    publishIntervalMs: h.publishIntervalMs === undefined ? base.publishIntervalMs : clampInterval(h.publishIntervalMs)
  };
}

export interface HomeAssistantSnapshot {
  device: { name: string } | null;
  profile: { name: string } | null;
  muted: boolean | undefined;
  battery: { level: number; charging: boolean } | null;
}

export interface HomeAssistantEntity {
  entityId: string;
  state: string;
  attributes: Record<string, string | number>;
}

const entityLabel = (name: string): string => `Periphy ${name}`.slice(0, 120);

/** Pure mapping used by both the publisher and its tests. */
export function homeAssistantEntities(prefix: string, snapshot: HomeAssistantSnapshot): HomeAssistantEntity[] {
  const device = snapshot.device?.name.trim().slice(0, 120) || 'none';
  const profile = snapshot.profile?.name.trim().slice(0, 120) || 'none';
  const level = snapshot.battery ? Math.round(Math.min(100, Math.max(0, snapshot.battery.level))) : null;
  const charging = snapshot.battery ? (snapshot.battery.charging ? 'on' : 'off') : 'unavailable';
  const muted = snapshot.muted === undefined ? 'unavailable' : snapshot.muted ? 'on' : 'off';
  return [
    {
      entityId: `sensor.${prefix}_battery`,
      state: level === null ? 'unavailable' : String(level),
      attributes: {
        friendly_name: entityLabel('battery'), icon: 'mdi:battery',
        unit_of_measurement: '%', device_class: 'battery', state_class: 'measurement'
      }
    },
    {
      entityId: `sensor.${prefix}_charging`,
      state: charging,
      attributes: { friendly_name: entityLabel('charging'), icon: 'mdi:battery-charging' }
    },
    {
      entityId: `sensor.${prefix}_device`,
      state: device,
      attributes: { friendly_name: entityLabel('device'), icon: 'mdi:headphones' }
    },
    {
      entityId: `sensor.${prefix}_profile`,
      state: profile,
      attributes: { friendly_name: entityLabel('profile'), icon: 'mdi:tune' }
    },
    {
      entityId: `sensor.${prefix}_muted`,
      state: muted,
      attributes: { friendly_name: entityLabel('microphone muted'), icon: 'mdi:microphone-off' }
    }
  ];
}

export interface HomeAssistantClientOptions {
  fetch?: typeof fetch;
  now?: () => number;
  log?: (message: string) => void;
  timeoutMs?: number;
}

export interface HomeAssistantTestResult { ok: boolean; message: string; status?: number | null }

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.name === 'AbortError') return 'timeout';
  return 'network error';
}

function httpError(status: number): string {
  if (status === 401 || status === 403) return 'unauthorized (check the long-lived access token)';
  if (status === 404) return 'endpoint not found (check the base URL)';
  return `HTTP ${status}`;
}

export class HomeAssistantClient {
  private config: IntegrationsHomeAssistantConfig = defaultHomeAssistantConfig();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private readonly timeoutMs: number;
  private lastSignature: string | null = null;
  private lastError: string | null = null;
  private published = 0;
  private failed = 0;
  private lastPublishAt: number | null = null;

  constructor(options: HomeAssistantClientOptions = {}) {
    this.fetchImpl = options.fetch ?? ((...args) => fetch(...args));
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => { /* no logger installed */ });
    this.timeoutMs = options.timeoutMs ?? HA_TIMEOUT_MS;
  }

  configure(config: IntegrationsHomeAssistantConfig): void {
    const key = JSON.stringify([config.baseUrl, config.token, config.entityPrefix]);
    if (key !== JSON.stringify([this.config.baseUrl, this.config.token, this.config.entityPrefix])) {
      this.lastSignature = null;
      this.lastError = null;
    }
    this.config = {
      ...config,
      baseUrl: normalizeHomeAssistantUrl(config.baseUrl),
      entityPrefix: sanitizeEntityPrefix(config.entityPrefix)
    };
  }

  getConfig(): IntegrationsHomeAssistantConfig { return { ...this.config }; }

  status(): IntegrationsHomeAssistantStatus {
    const configured = !!this.config.baseUrl && !!this.config.token;
    const state: IntegrationsHomeAssistantStatus['state'] = !this.config.enabled
      ? 'off'
      : !configured
        ? 'unconfigured'
        : this.lastError
          ? 'error'
          : this.published > 0
            ? 'ready'
            : 'idle';
    return {
      enabled: this.config.enabled,
      state,
      lastPublishAt: this.lastPublishAt,
      lastError: this.lastError,
      published: this.published,
      failed: this.failed
    };
  }

  /** Publish the full snapshot. Returns false when disabled, unconfigured or when any entity failed. */
  async publish(snapshot: HomeAssistantSnapshot, options: { force?: boolean } = {}): Promise<boolean> {
    const status = this.status().state;
    if (status === 'off' || status === 'unconfigured') return false;
    const base = normalizeHomeAssistantUrl(this.config.baseUrl);
    if (!base) { this.lastError = 'invalid base URL'; return false; }

    const entities = homeAssistantEntities(this.config.entityPrefix, snapshot);
    const signature = JSON.stringify([base, entities]);
    if (!options.force && !this.lastError && signature === this.lastSignature) return true;

    let error: string | null = null;
    for (const entity of entities) {
      try {
        const response = await this.request(`${base}/api/states/${entity.entityId}`, 'POST', {
          authorization: `Bearer ${this.config.token}`,
          'content-type': 'application/json'
        }, JSON.stringify({ state: entity.state, attributes: entity.attributes }));
        if (!response.ok) {
          error = httpError(response.status);
          await response.body?.cancel().catch(() => { /* ignore */ });
          break;
        }
        await response.body?.cancel().catch(() => { /* ignore */ });
      } catch (e) {
        error = errorMessage(e);
        break;
      }
    }

    this.lastPublishAt = this.now();
    if (error) {
      this.lastError = error;
      this.failed++;
      this.log(`home assistant: publish failed: ${error}`);
      return false;
    }
    this.lastError = null;
    this.lastSignature = signature;
    this.published++;
    this.log(`home assistant: published ${entities.length} entities to ${base}`);
    return true;
  }

  /** Verify the base URL and token with a documented, side-effect-free GET /api/. */
  async test(): Promise<HomeAssistantTestResult> {
    if (!this.config.baseUrl) return { ok: false, message: 'not configured' };
    const base = normalizeHomeAssistantUrl(this.config.baseUrl);
    if (!base) return { ok: false, message: 'invalid base URL' };
    if (!this.config.token) return { ok: false, message: 'token missing' };
    try {
      const response = await this.request(`${base}/api/`, 'GET', { authorization: `Bearer ${this.config.token}` });
      await response.body?.cancel().catch(() => { /* ignore */ });
      return response.ok
        ? { ok: true, message: 'connected', status: response.status }
        : { ok: false, message: httpError(response.status), status: response.status };
    } catch (e) {
      return { ok: false, message: errorMessage(e) };
    }
  }

  private async request(
    url: string,
    method: 'GET' | 'POST',
    headers: Record<string, string>,
    body?: string
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(url, {
        method, headers, body, signal: controller.signal, redirect: 'error'
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
