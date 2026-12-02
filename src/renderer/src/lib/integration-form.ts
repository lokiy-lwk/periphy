// Client-side validation and small parsers for the OBS/Discord integration forms.
// The rules mirror src/main/features/config.ts and src/main/features/integrations/*.

export type ObsUrlError = 'empty' | 'invalid' | 'protocol' | 'credentials' | 'host' | 'path' | 'port';

/** OBS accepts a loopback ws:// URL only; mirrors validateObsUrl() in the main process. */
export function validateObsUrl(raw: string): ObsUrlError | null {
  const text = raw.trim();
  if (!text) return 'empty';
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return 'invalid';
  }
  if (parsed.protocol !== 'ws:') return 'protocol';
  if (parsed.username || parsed.password) return 'credentials';
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]' && host !== '::1') return 'host';
  if (parsed.pathname && parsed.pathname !== '/') return 'path';
  if (parsed.search || parsed.hash) return 'path';
  const port = parsed.port ? Number(parsed.port) : 4455;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return 'port';
  return null;
}

export type DiscordClientIdError = 'empty' | 'format';

/** Discord application ids are 15-25 decimal digits. */
export function validateDiscordClientId(raw: string): DiscordClientIdError | null {
  const text = raw.trim();
  if (!text) return 'empty';
  return /^\d{15,25}$/.test(text) ? null : 'format';
}

export interface DiscordButton {
  label: string;
  url: string;
}

export interface ButtonErrors {
  label?: 'empty' | 'toolong';
  url?: 'empty' | 'protocol' | 'toolong';
}

export const MAX_BUTTONS = 2;
export const MAX_BUTTON_LABEL = 64;
export const MAX_BUTTON_URL = 512;

export function validateDiscordButton(button: DiscordButton): ButtonErrors {
  const errors: ButtonErrors = {};
  const label = button.label.trim();
  const url = button.url.trim();
  if (!label) errors.label = 'empty';
  else if (label.length > MAX_BUTTON_LABEL) errors.label = 'toolong';
  if (!url) errors.url = 'empty';
  else if (url.length > MAX_BUTTON_URL) errors.url = 'toolong';
  else if (!/^https?:\/\/\S+$/i.test(url)) errors.url = 'protocol';
  return errors;
}

/** Keep only the buttons the main process would accept, capped at two. */
export function validButtons(buttons: readonly DiscordButton[]): DiscordButton[] {
  return buttons
    .filter((b) => {
      const e = validateDiscordButton(b);
      return !e.label && !e.url;
    })
    .slice(0, MAX_BUTTONS)
    .map((b) => ({ label: b.label.trim(), url: b.url.trim() }));
}

export type TemplateError = 'toolong';

export function validateTemplate(value: string, max = 200): TemplateError | null {
  return value.length > max ? 'toolong' : null;
}

export type SceneMap = Record<string, string>;

export type SceneMapErrorReason = 'missingSeparator' | 'emptyKey' | 'emptyScene' | 'reservedKey';

export interface SceneMapLineError {
  line: number;
  reason: SceneMapErrorReason;
}

export interface SceneMapParseResult {
  map: SceneMap;
  errors: SceneMapLineError[];
}

/** Lower-case executable keys; a full path is reduced to its file name. */
export function normalizeSceneKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/^.*[\\/]/, '');
}

export function parseSceneMap(text: string): SceneMapParseResult {
  const map: SceneMap = {};
  const errors: SceneMapLineError[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) return;
    const at = line.indexOf('=');
    if (at < 0) {
      errors.push({ line: index + 1, reason: 'missingSeparator' });
      return;
    }
    const key = normalizeSceneKey(line.slice(0, at));
    const scene = line.slice(at + 1).trim();
    if (!key) {
      errors.push({ line: index + 1, reason: 'emptyKey' });
      return;
    }
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      errors.push({ line: index + 1, reason: 'reservedKey' });
      return;
    }
    if (!scene) {
      errors.push({ line: index + 1, reason: 'emptyScene' });
      return;
    }
    map[key.slice(0, 100)] = scene.slice(0, 200);
  });
  return { map, errors };
}

export function formatSceneMap(map: Readonly<SceneMap>): string {
  return Object.keys(map)
    .sort((a, b) => a.localeCompare(b))
    .map((key) => `${key} = ${map[key]}`)
    .join('\n');
}

// ---- Webhooks and Home Assistant (mirrors src/main/features/integrations/{webhooks,home-assistant}.ts) ----

export const MAX_WEBHOOK_ENDPOINTS = 8;
export const MAX_WEBHOOK_URL = 512;
export const MAX_WEBHOOK_NAME = 40;
export const MAX_WEBHOOK_SECRET = 128;
export const MAX_ENTITY_PREFIX = 24;

export type WebhookUrlError = 'empty' | 'invalid' | 'protocol' | 'credentials' | 'toolong';

const isLoopbackHost = (host: string): boolean =>
  host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';

/** Remote receivers must be https; plain http is only accepted for a loopback receiver. */
export function validateWebhookUrl(raw: string): WebhookUrlError | null {
  const text = raw.trim();
  if (!text) return 'empty';
  if (text.length > MAX_WEBHOOK_URL) return 'toolong';
  let parsed: URL;
  try { parsed = new URL(text); } catch { return 'invalid'; }
  if (parsed.username || parsed.password) return 'credentials';
  if (parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname.toLowerCase())) return 'protocol';
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return 'protocol';
  return null;
}

export type HomeAssistantUrlError = 'empty' | 'invalid' | 'protocol' | 'credentials' | 'toolong';

/** https anywhere; http only for loopback. Query strings and fragments are not a base URL. */
export function validateHomeAssistantUrl(raw: string): HomeAssistantUrlError | null {
  const text = raw.trim();
  if (!text) return 'empty';
  if (text.length > MAX_WEBHOOK_URL) return 'toolong';
  let parsed: URL;
  try { parsed = new URL(text); } catch { return 'invalid'; }
  if (parsed.username || parsed.password) return 'credentials';
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return 'protocol';
  if (parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname.toLowerCase())) return 'protocol';
  if (parsed.search || parsed.hash) return 'invalid';
  return null;
}

export type EntityPrefixError = 'format' | 'toolong';

/** Empty is valid: the main process falls back to `periphy`. */
export function validateEntityPrefix(raw: string): EntityPrefixError | null {
  const text = raw.trim();
  if (text.length > MAX_ENTITY_PREFIX) return 'toolong';
  return /^[a-z0-9_]*$/.test(text) ? null : 'format';
}

export function entityIds(prefix: string): string[] {
  const base = prefix.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'periphy';
  return ['battery', 'charging', 'device', 'profile', 'muted'].map((suffix) => `sensor.${base}_${suffix}`);
}
