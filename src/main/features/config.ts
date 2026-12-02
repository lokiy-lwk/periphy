// Persistent configuration shared by the app-level feature modules (features.json).
import { join } from 'node:path';
import type {
  ActionHotkeysConfig, AmbientConfig, AmbientEdge, AmbientLayoutConfig, AppFeaturesConfig, BatteryDeviceConfig, IntegrationsObsConfig
} from '../../shared/app-features';
import { MAX_HOTKEY_BINDINGS, isHotkeyAction, validateAccelerator } from '../../shared/hotkeys';
import { Emitter } from '../devices/driver';
import { JsonFile } from '../store/json-file';
import { sanitizeBatteryHealthConfig } from './battery/health';
import { defaultHomeAssistantConfig, sanitizeHomeAssistantConfig } from './integrations/home-assistant';
import { defaultWebhooksConfig, sanitizeWebhooksConfig } from './integrations/webhooks';

export function defaultConfig(): AppFeaturesConfig {
  return {
    hotkeys: { enabled: false, next: 'CommandOrControl+Alt+Right', previous: 'CommandOrControl+Alt+Left', select: {} },
    actionHotkeys: { enabled: false, bindings: [] },
    osd: {
      enabled: true, position: 'bottom-center', durationMs: 2500, opacity: 0.92,
      events: { profile: true, dpi: true, battery: true, charged: true, mic: true }
    },
    scene: { effect: 'static', color1: '#ff4d6d', color2: '#5e5ce6', brightness: 80, speed: 5 },
    openrgb: { enabled: false, host: '127.0.0.1', port: 6742 },
    integrations: {
      httpEnabled: false, token: '', presenceEnabled: false,
      obs: {
        enabled: false, password: '', sceneByGame: {}, sceneByProfile: {}, idleScene: null, muteSource: null
      },
      discord: {
        enabled: false, clientId: '', details: '{profile}', state: '{game}',
        largeImage: '', largeText: '', smallImage: '', smallText: '', showElapsed: true, buttons: []
      },
      webhooks: defaultWebhooksConfig(),
      homeAssistant: defaultHomeAssistantConfig()
    },
    ambient: {
      enabled: false, fps: 10, brightness: 80, saturation: 100, smoothing: 50,
      layout: { kind: 'border', edge: 'top', cols: 3, rows: 2, thickness: 0.12 },
      audio: { enabled: false, source: 'system', bands: 16, sensitivity: 100, smoothing: 55, gradient: 'spectrum' }
    },
    batteryHealth: { devices: {} },
    batteryThresholds: {},
    updateRepoUrl: ''
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const clampN = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : d);
const POSITIONS = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'];
const EFFECTS = ['off', 'static', 'breathing', 'spectrum', 'wave'];
const LAYOUT_KINDS = ['edge', 'border', 'grid'];
const EDGES = ['top', 'bottom', 'left', 'right'];
const AUDIO_SOURCES = ['system', 'mic'];
const AUDIO_GRADIENTS = ['spectrum', 'sunset', 'ocean', 'forest', 'mono'];
const MAX_MAP_ENTRIES = 200;
/** Config keys are persisted JSON object keys; reject prototype-polluting names. */
const safeKey = (key: string, max = 200): string | null => {
  const k = key.trim().slice(0, max);
  return k && k !== '__proto__' && k !== 'constructor' && k !== 'prototype' ? k : null;
};
const text = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

function sceneMap(raw: unknown): Record<string, string> {
  if (!isObj(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (Object.keys(out).length >= MAX_MAP_ENTRIES) break;
    const k = safeKey(key.toLowerCase(), 100);
    const name = text(value, 200);
    if (k && name) out[k] = name;
  }
  return out;
}

function integrationButtons(raw: unknown): Array<{ label: string; url: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ label: string; url: string }> = [];
  for (const item of raw) {
    if (out.length >= 2) break;
    if (!isObj(item)) continue;
    const label = text(item.label, 64);
    const url = text(item.url, 512);
    if (!label || !/^https?:\/\/[^\s]+$/i.test(url)) continue;
    out.push({ label, url });
  }
  return out;
}

function sanitizeObs(raw: unknown, base: IntegrationsObsConfig): IntegrationsObsConfig {
  const o = isObj(raw) ? raw : {};
  const out: IntegrationsObsConfig = {
    enabled: typeof o.enabled === 'boolean' ? o.enabled : base.enabled,
    password: typeof o.password === 'string' ? o.password.slice(0, 256) : base.password,
    sceneByGame: o.sceneByGame === undefined ? { ...base.sceneByGame } : sceneMap(o.sceneByGame),
    sceneByProfile: o.sceneByProfile === undefined ? { ...base.sceneByProfile } : sceneMap(o.sceneByProfile),
    idleScene: o.idleScene === undefined ? base.idleScene : text(o.idleScene, 200) || null,
    muteSource: base.muteSource ? { ...base.muteSource } : null
  };
  if (o.muteSource !== undefined) {
    const m = isObj(o.muteSource) ? o.muteSource : {};
    const scene = text(m.scene, 200);
    const source = text(m.source, 200);
    out.muteSource = scene && source ? { scene, source } : null;
  }
  return out;
}

function sanitizeDiscord(raw: unknown, base: AppFeaturesConfig['integrations']['discord']): AppFeaturesConfig['integrations']['discord'] {
  const d = isObj(raw) ? raw : {};
  const clientId = typeof d.clientId === 'string'
    ? (/^\d{15,25}$/.test(d.clientId) ? d.clientId : '')
    : base.clientId;
  return {
    enabled: typeof d.enabled === 'boolean' ? d.enabled : base.enabled,
    clientId,
    details: d.details === undefined ? base.details : text(d.details, 200),
    state: d.state === undefined ? base.state : text(d.state, 200),
    largeImage: d.largeImage === undefined ? base.largeImage : text(d.largeImage, 256),
    largeText: d.largeText === undefined ? base.largeText : text(d.largeText, 128),
    smallImage: d.smallImage === undefined ? base.smallImage : text(d.smallImage, 256),
    smallText: d.smallText === undefined ? base.smallText : text(d.smallText, 128),
    showElapsed: typeof d.showElapsed === 'boolean' ? d.showElapsed : base.showElapsed,
    buttons: d.buttons === undefined ? base.buttons.map((b) => ({ ...b })) : integrationButtons(d.buttons)
  };
}

function sanitizeLayout(raw: unknown, base: AmbientLayoutConfig): AmbientLayoutConfig {
  const l = isObj(raw) ? raw : {};
  return {
    kind: typeof l.kind === 'string' && LAYOUT_KINDS.includes(l.kind) ? l.kind as AmbientLayoutConfig['kind'] : base.kind,
    edge: typeof l.edge === 'string' && EDGES.includes(l.edge) ? l.edge as AmbientEdge : base.edge,
    cols: Math.round(clampN(l.cols, 1, 32, base.cols)),
    rows: Math.round(clampN(l.rows, 1, 32, base.rows)),
    thickness: clampN(l.thickness, 0, 0.5, base.thickness)
  };
}

function sanitizeAudio(raw: unknown, base: AmbientConfig['audio']): AmbientConfig['audio'] {
  const a = isObj(raw) ? raw : {};
  return {
    enabled: typeof a.enabled === 'boolean' ? a.enabled : base.enabled,
    source: typeof a.source === 'string' && AUDIO_SOURCES.includes(a.source) ? a.source as AmbientConfig['audio']['source'] : base.source,
    bands: Math.round(clampN(a.bands, 2, 64, base.bands)),
    sensitivity: Math.round(clampN(a.sensitivity, 10, 300, base.sensitivity)),
    smoothing: Math.round(clampN(a.smoothing, 0, 95, base.smoothing)),
    gradient: typeof a.gradient === 'string' && AUDIO_GRADIENTS.includes(a.gradient) ? a.gradient as AmbientConfig['audio']['gradient'] : base.gradient
  };
}

function sanitizeAmbient(raw: unknown, base: AmbientConfig): AmbientConfig {
  const a = isObj(raw) ? raw : {};
  return {
    enabled: typeof a.enabled === 'boolean' ? a.enabled : base.enabled,
    fps: Math.round(clampN(a.fps, 1, 30, base.fps)),
    brightness: Math.round(clampN(a.brightness, 0, 100, base.brightness)),
    saturation: Math.round(clampN(a.saturation, 0, 200, base.saturation)),
    smoothing: Math.round(clampN(a.smoothing, 0, 95, base.smoothing)),
    layout: sanitizeLayout(a.layout, base.layout),
    audio: sanitizeAudio(a.audio, base.audio)
  };
}

function sanitizeBatteryHealth(raw: unknown, base: Record<string, BatteryDeviceConfig>): Record<string, BatteryDeviceConfig> {
  const devices: Record<string, BatteryDeviceConfig> = {};
  for (const [id, cfg] of Object.entries(base)) if (safeKey(id)) devices[id] = { ...cfg };
  if (!isObj(raw) || !isObj(raw.devices)) return devices;
  let seen = Object.keys(devices).length;
  for (const [id, cfg] of Object.entries(raw.devices)) {
    const key = safeKey(id);
    if (!key) continue;
    const exists = Object.hasOwn(devices, key);
    if (!exists && seen >= 500) break;
    if (!exists) seen++;
    devices[key] = sanitizeBatteryHealthConfig({ ...(exists ? devices[key] : {}), ...(isObj(cfg) ? cfg : {}) });
  }
  return devices;
}

function sanitizeActionHotkeys(raw: unknown, base: ActionHotkeysConfig): ActionHotkeysConfig {
  const out: ActionHotkeysConfig = {
    enabled: isObj(raw) && typeof raw.enabled === 'boolean' ? raw.enabled : base.enabled,
    bindings: []
  };
  const rows = isObj(raw) && Array.isArray(raw.bindings) ? raw.bindings : base.bindings;
  const usedAcc = new Set<string>();
  const usedIds = new Set<string>();
  for (const [index, row] of rows.entries()) {
    if (out.bindings.length >= MAX_HOTKEY_BINDINGS) break;
    if (!isObj(row) || !isHotkeyAction(row.action)) continue;
    const validated = validateAccelerator(row.accelerator);
    if (!validated.ok || !validated.accelerator || usedAcc.has(validated.accelerator)) continue;
    let id = typeof row.id === 'string' ? safeKey(row.id, 60) : null;
    if (!id || usedIds.has(id)) id = `hk_${index + 1}`;
    for (let n = index + 2; usedIds.has(id); n++) id = `hk_${n}`;
    usedIds.add(id);
    usedAcc.add(validated.accelerator);
    out.bindings.push({ id, accelerator: validated.accelerator, action: row.action, enabled: row.enabled !== false });
  }
  return out;
}

/** Deep-merge `raw` over the defaults, keeping only well-typed values. Pure, used for load and patch. */
export function sanitizeConfig(raw: unknown, base: AppFeaturesConfig = defaultConfig()): AppFeaturesConfig {
  const r = isObj(raw) ? raw : {};
  const out = structuredClone(base);
  if (isObj(r.hotkeys)) {
    const h = r.hotkeys;
    if (typeof h.enabled === 'boolean') out.hotkeys.enabled = h.enabled;
    if (typeof h.next === 'string') out.hotkeys.next = h.next.slice(0, 60);
    if (typeof h.previous === 'string') out.hotkeys.previous = h.previous.slice(0, 60);
    if (isObj(h.select)) {
      out.hotkeys.select = {};
      for (const [k, v] of Object.entries(h.select)) if (typeof v === 'string' && k) out.hotkeys.select[k.slice(0, 60)] = v;
    }
  }
  out.actionHotkeys = sanitizeActionHotkeys(r.actionHotkeys, out.actionHotkeys);
  if (isObj(r.osd)) {
    const o = r.osd;
    if (typeof o.enabled === 'boolean') out.osd.enabled = o.enabled;
    if (typeof o.position === 'string' && POSITIONS.includes(o.position)) out.osd.position = o.position as typeof out.osd.position;
    out.osd.durationMs = clampN(o.durationMs, 800, 10000, out.osd.durationMs);
    out.osd.opacity = clampN(o.opacity, 0.3, 1, out.osd.opacity);
    if (isObj(o.events)) for (const k of Object.keys(out.osd.events) as Array<keyof typeof out.osd.events>) if (typeof o.events[k] === 'boolean') out.osd.events[k] = o.events[k] as boolean;
  }
  if (isObj(r.scene)) {
    const s = r.scene;
    if (typeof s.effect === 'string' && EFFECTS.includes(s.effect)) out.scene.effect = s.effect as typeof out.scene.effect;
    out.scene.color1 = hex(s.color1, out.scene.color1);
    out.scene.color2 = hex(s.color2, out.scene.color2);
    out.scene.brightness = Math.round(clampN(s.brightness, 0, 100, out.scene.brightness));
    out.scene.speed = Math.round(clampN(s.speed, 1, 10, out.scene.speed));
  }
  if (isObj(r.openrgb)) {
    const o = r.openrgb;
    if (typeof o.enabled === 'boolean') out.openrgb.enabled = o.enabled;
    if (typeof o.host === 'string' && /^[a-zA-Z0-9.\-:]{1,100}$/.test(o.host)) out.openrgb.host = o.host;
    out.openrgb.port = Math.round(clampN(o.port, 1, 65535, out.openrgb.port));
  }
  if (isObj(r.integrations)) {
    const i = r.integrations;
    if (typeof i.httpEnabled === 'boolean') out.integrations.httpEnabled = i.httpEnabled;
    if (typeof i.presenceEnabled === 'boolean') out.integrations.presenceEnabled = i.presenceEnabled;
    if (typeof i.token === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(i.token)) out.integrations.token = i.token;
    // Nested mapping sections are merged over the current values so a patch that only
    // touches one field never wipes the rest of the mapping.
    out.integrations.obs = sanitizeObs(i.obs, out.integrations.obs);
    out.integrations.discord = sanitizeDiscord(i.discord, out.integrations.discord);
    out.integrations.webhooks = sanitizeWebhooksConfig(i.webhooks, out.integrations.webhooks);
    out.integrations.homeAssistant = sanitizeHomeAssistantConfig(i.homeAssistant, out.integrations.homeAssistant);
  }
  if (isObj(r.ambient)) out.ambient = sanitizeAmbient(r.ambient, out.ambient);
  if (isObj(r.batteryHealth)) out.batteryHealth = { devices: sanitizeBatteryHealth(r.batteryHealth, out.batteryHealth.devices) };
  if (isObj(r.batteryThresholds)) {
    out.batteryThresholds = {};
    for (const [k, v] of Object.entries(r.batteryThresholds)) {
      const key = safeKey(k);
      if (key && typeof v === 'number') out.batteryThresholds[key] = Math.round(clampN(v, 0, 50, 0));
    }
  }
  if (typeof r.updateRepoUrl === 'string') out.updateRepoUrl = r.updateRepoUrl.trim().slice(0, 200);
  return out;
}

export class FeaturesConfigStore {
  private file: JsonFile<AppFeaturesConfig>;
  readonly changes = new Emitter<AppFeaturesConfig>();

  constructor(dir: string) {
    this.file = new JsonFile(join(dir, 'features.json'), defaultConfig, (raw) => sanitizeConfig(raw));
  }

  get(): AppFeaturesConfig { return structuredClone(this.file.data); }

  /** Shallow-per-section patch: each given section is merged over the current one. */
  set(patch: Partial<AppFeaturesConfig>): AppFeaturesConfig {
    const cur = this.file.data;
    const merged: Record<string, unknown> = { ...cur };
    for (const [k, v] of Object.entries(patch)) {
      const old = (cur as unknown as Record<string, unknown>)[k];
      merged[k] = isObj(v) && isObj(old) && k !== 'batteryThresholds' ? { ...old, ...v } : v;
    }
    this.file.data = sanitizeConfig(merged, cur);
    this.file.save();
    this.changes.emit(this.get());
    return this.get();
  }

  flush(): void { this.file.flush(); }
}
