// Local HTTP event API. Off by default. Binds 127.0.0.1 on a random port, writes the port to a file in
// the user-data folder and requires a bearer token. See docs/INTEGRATIONS.md.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { IntegrationEvent, LightingScene } from '../../../shared/app-features';
import { isRecord } from './obs';

export const MAX_BODY = 8 * 1024;

export function newToken(): string { return randomBytes(24).toString('base64url'); }

export function tokenOk(header: string | undefined, token: string): boolean {
  if (!token) return false;
  const m = /^Bearer (.+)$/.exec(header ?? '');
  if (!m) return false;
  const a = Buffer.from(m[1]);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Validate an untrusted event body. Returns null if it is not a known event. */
export function parseEvent(body: unknown): IntegrationEvent | null {
  if (!body || typeof body !== 'object') return null;
  const o = body as Record<string, unknown>;
  if (typeof o.service === 'string' || (typeof o.action === 'string' && (o.type === undefined || o.type === 'service'))) {
    return parseServiceCall(o);
  }
  if (o.type === 'osd' && typeof o.title === 'string' && o.title) {
    return { type: 'osd', title: o.title.slice(0, 80), detail: typeof o.detail === 'string' ? o.detail.slice(0, 120) : undefined };
  }
  if (o.type === 'lighting') {
    const scene = parseScene(o.scene);
    return scene ? { type: 'lighting', scene } : null;
  }
  if (o.type === 'profile' && typeof o.profile === 'string' && o.profile) {
    const model = typeof o.model === 'string' && o.model ? o.model.slice(0, 80) : undefined;
    return { type: 'profile', profile: o.profile.slice(0, 80), ...(model ? { model } : {}) };
  }
  if (o.type === 'service') return parseServiceCall(o);
  return null;
}

const EFFECTS = ['off', 'static', 'breathing', 'spectrum', 'wave'];

/** Copy only known scene fields: an injected endpoint must not smuggle arbitrary objects into lighting. */
function parseScene(raw: unknown): Partial<LightingScene> | null {
  if (!isRecord(raw)) return null;
  const scene: Partial<LightingScene> = {};
  if (typeof raw.effect === 'string' && EFFECTS.includes(raw.effect)) scene.effect = raw.effect as LightingScene['effect'];
  if (typeof raw.color1 === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color1)) scene.color1 = raw.color1.toLowerCase();
  if (typeof raw.color2 === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color2)) scene.color2 = raw.color2.toLowerCase();
  if (typeof raw.brightness === 'number' && Number.isFinite(raw.brightness)) scene.brightness = Math.min(100, Math.max(0, Math.round(raw.brightness)));
  if (typeof raw.speed === 'number' && Number.isFinite(raw.speed)) scene.speed = Math.min(10, Math.max(1, Math.round(raw.speed)));
  return Object.keys(scene).length > 0 ? scene : null;
}

/**
 * Home Assistant `rest_command` style bodies:
 * `{ "service": "periphy.set_profile", "data": { "profile": "FPS" } }`.
 * `data` may be omitted; then the top-level fields are used.
 */
function parseServiceCall(o: Record<string, unknown>): IntegrationEvent | null {
  const name = (typeof o.service === 'string' ? o.service : typeof o.action === 'string' ? o.action : '')
    .replace(/^periphy\./i, '')
    .toLowerCase();
  const data = isRecord(o.data) ? o.data : o;
  if (name === 'profile' || name === 'set_profile' || name === 'activate_profile') {
    return parseEvent({ type: 'profile', model: data.model, profile: data.profile ?? data.name });
  }
  if (name === 'lighting' || name === 'set_lighting' || name === 'scene' || name === 'set_scene') {
    return parseEvent({ type: 'lighting', scene: data.scene ?? data });
  }
  if (name === 'osd' || name === 'notify' || name === 'set_osd' || name === 'show_osd') {
    return parseEvent({ type: 'osd', title: data.title ?? data.message, detail: data.detail });
  }
  return null;
}

export interface HttpApiDeps {
  portFile: string;
  getToken: () => string;
  onEvent: (e: IntegrationEvent) => Promise<void> | void;
  /** Snapshot returned by GET /v1/state. Must not contain secrets. */
  getState?: () => unknown;
  log?: (msg: string) => void;
}

export class HttpEventApi {
  private server: Server | null = null;
  port: number | null = null;
  readonly recent: Array<{ at: number; event: string; ok: boolean }> = [];

  constructor(private deps: HttpApiDeps) {}

  get running(): boolean { return !!this.server; }

  start(): Promise<number> {
    if (this.server && this.port) return Promise.resolve(this.port);
    return new Promise((resolve, reject) => {
      const s = createServer((req, res) => void this.handle(req, res));
      s.once('error', reject);
      s.listen(0, '127.0.0.1', () => {
        this.server = s;
        this.port = (s.address() as { port: number }).port;
        try {
          mkdirSync(dirname(this.deps.portFile), { recursive: true });
          writeFileSync(this.deps.portFile, String(this.port));
        } catch (e) { this.deps.log?.(`integrations: cannot write port file: ${(e as Error).message}`); }
        resolve(this.port);
      });
    });
  }

  stop(): void {
    this.server?.close();
    this.server = null;
    this.port = null;
    try { rmSync(this.deps.portFile, { force: true }); } catch { /* ignore */ }
  }

  private note(event: string, ok: boolean): void {
    this.recent.unshift({ at: Date.now(), event, ok });
    this.recent.length = Math.min(this.recent.length, 20);
  }

  private reply(res: ServerResponse, code: number, body: unknown): void {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // A browser page must not be able to drive this (DNS rebinding / CSRF): require a loopback Host and no Origin.
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (!['127.0.0.1', 'localhost'].includes(host) || req.headers.origin) return this.reply(res, 403, { error: 'forbidden' });
    if (!tokenOk(req.headers.authorization, this.deps.getToken())) return this.reply(res, 401, { error: 'unauthorized' });
    if (req.method === 'GET' && req.url === '/v1/ping') return this.reply(res, 200, { ok: true, app: 'periphy' });
    if (req.method === 'GET' && req.url === '/v1/state') {
      return this.reply(res, 200, { ok: true, state: this.deps.getState?.() ?? null });
    }
    if (req.method !== 'POST' || (req.url !== '/v1/events' && req.url !== '/v1/service')) return this.reply(res, 404, { error: 'not found' });
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_BODY) { req.destroy(); return this.reply(res, 413, { error: 'too large' }); }
      chunks.push(c as Buffer);
    }
    let body: unknown;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { this.note('invalid', false); return this.reply(res, 400, { error: 'invalid json' }); }
    const ev = parseEvent(body);
    if (!ev) { this.note('unknown', false); return this.reply(res, 400, { error: 'unknown event' }); }
    try { await this.deps.onEvent(ev); this.note(ev.type, true); this.reply(res, 200, { ok: true }); } catch (e) {
      this.note(ev.type, false);
      this.reply(res, 500, { error: (e as Error).message });
    }
  }
}
