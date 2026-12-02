// Lifecycle owner for outbound webhooks and Home Assistant state publishing.
//
// The bridge keeps one snapshot of the app state, coalesces bursty updates into a single debounced
// pass, dispatches webhook events, then publishes the snapshot to Home Assistant. It is transport
// free: `fetch` and timers are injectable, so the whole lifecycle is testable offline.
import type {
  IntegrationsBridgeStatus, IntegrationsConfig, LightingScene, BridgeEventType, BridgeTestResult
} from '../../../shared/app-features';
import { HomeAssistantClient } from './home-assistant';
import { WebhookEngine } from './webhooks';

export interface BridgeDevice { id: string; name: string; model: string }
export interface BridgeProfile { id: string; name: string; model: string }
export interface BridgeBattery { level: number; charging: boolean }
export interface BridgeGame { exe: string; title?: string }

export interface BridgeState {
  device: BridgeDevice | null;
  profile: BridgeProfile | null;
  muted: boolean | undefined;
  battery: BridgeBattery | null;
  lighting: LightingScene;
  game: BridgeGame | null;
}

export interface BridgeRuntimeOptions {
  config: IntegrationsConfig;
  version: string;
  log: (message: string) => void;
  isolated?: boolean;
  debounceMs?: number;
  fetch?: typeof fetch;
  now?: () => number;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Initial state; the wiring supplies the saved lighting scene. */
  state?: Partial<BridgeState>;
}

const FALLBACK_SCENE: LightingScene = { effect: 'static', color1: '#ff4d6d', color2: '#5e5ce6', brightness: 80, speed: 5 };
const RETRY_BASE_MS = 5000;
const RETRY_MAX_MS = 60_000;

export class BridgeRuntime {
  private readonly engine: WebhookEngine;
  private readonly ha: HomeAssistantClient;
  private readonly isolated: boolean;
  private readonly debounceMs: number;
  private config: IntegrationsConfig;
  private state: BridgeState;
  private pending = new Set<BridgeEventType>();
  private featureSections: string[] = [];
  private timer: NodeJS.Timeout | undefined;
  private interval: NodeJS.Timeout | undefined;
  private retry: NodeJS.Timeout | undefined;
  private haChain: Promise<void> = Promise.resolve();
  private haConfigKey = '';
  private haFailures = 0;
  private disposed = false;

  constructor(options: BridgeRuntimeOptions) {
    this.isolated = !!options.isolated;
    this.debounceMs = typeof options.debounceMs === 'number' && Number.isFinite(options.debounceMs)
      ? Math.max(0, Math.min(5000, options.debounceMs))
      : 200;
    this.config = options.config;
    this.state = {
      device: options.state?.device ?? null,
      profile: options.state?.profile ?? null,
      muted: options.state?.muted,
      battery: options.state?.battery ?? null,
      lighting: options.state?.lighting ?? FALLBACK_SCENE,
      game: options.state?.game ?? null
    };
    const shared = {
      fetch: options.fetch, now: options.now, random: options.random, sleep: options.sleep,
      log: options.log, version: options.version
    };
    this.engine = new WebhookEngine(shared);
    this.ha = new HomeAssistantClient({ fetch: options.fetch, now: options.now, log: options.log });
    this.apply(options.config);
  }

  /** Reconcile engines and timers with a new features.json snapshot. Safe during shutdown. */
  apply(config: IntegrationsConfig): void {
    if (this.disposed) return;
    this.config = config;
    this.engine.configure({ ...config.webhooks, enabled: config.webhooks.enabled && !this.isolated });
    this.ha.configure({ ...config.homeAssistant, enabled: config.homeAssistant.enabled && !this.isolated });
    this.restartInterval();
    const haKey = JSON.stringify(config.homeAssistant);
    const haChanged = haKey !== this.haConfigKey;
    this.haConfigKey = haKey;
    // Republish immediately when Home Assistant settings changed; other config sections only
    // trigger a deduplicated publish.
    void this.publishHomeAssistant(haChanged);
  }

  setDevice(device: BridgeDevice | null): void {
    if (JSON.stringify(this.state.device) === JSON.stringify(device)) return;
    this.state.device = device;
    this.queue('device');
  }

  setProfile(profile: BridgeProfile | null): void {
    if (JSON.stringify(this.state.profile) === JSON.stringify(profile)) return;
    this.state.profile = profile;
    this.queue('profile');
  }

  setMuted(muted: boolean | undefined): void {
    if (this.state.muted === muted) return;
    this.state.muted = muted;
    this.queue('mic');
  }

  setBattery(battery: BridgeBattery | null): void {
    if (JSON.stringify(this.state.battery) === JSON.stringify(battery)) return;
    this.state.battery = battery;
    this.queue('battery');
  }

  setLighting(scene: LightingScene): void {
    if (JSON.stringify(this.state.lighting) === JSON.stringify(scene)) return;
    this.state.lighting = { ...scene };
    this.queue('lighting');
  }

  setGame(game: BridgeGame | null): void {
    if (JSON.stringify(this.state.game) === JSON.stringify(game)) return;
    this.state.game = game;
  }

  /** Emit a `feature` event carrying section names only (never values or secrets). */
  featuresChanged(sections: readonly string[]): void {
    const safe = sections.filter((s) => /^[a-zA-Z]{1,40}$/.test(s)).slice(0, 20);
    if (safe.length === 0) return;
    this.featureSections = safe;
    this.queue('feature');
  }

  /** Public snapshot for the inbound `GET /v1/state` endpoint. Contains no secrets. */
  snapshot(): BridgeState {
    return {
      device: this.state.device ? { ...this.state.device } : null,
      profile: this.state.profile ? { ...this.state.profile } : null,
      muted: this.state.muted,
      battery: this.state.battery ? { ...this.state.battery } : null,
      lighting: { ...this.state.lighting },
      game: this.state.game ? { ...this.state.game } : null
    };
  }

  /** Apply queued changes now. Resolves after every dispatch and the HA publish settle. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.disposed) return Promise.resolve();
    const events = [...this.pending];
    this.pending.clear();
    const dispatches = events.map((event) => this.engine.dispatch(event, this.eventData(event)));
    return Promise.all(dispatches).then(() => this.publishHomeAssistant(false));
  }

  status(): IntegrationsBridgeStatus {
    return { webhooks: this.engine.status(), homeAssistant: this.ha.status() };
  }

  async testEndpoint(endpointId: string): Promise<BridgeTestResult> {
    if (this.isolated) return { ok: false, message: 'disabled in this session' };
    return this.engine.test(endpointId);
  }

  async testHomeAssistant(): Promise<BridgeTestResult> {
    if (this.isolated) return { ok: false, message: 'disabled in this session' };
    return this.ha.test();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.engine.cancel();
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    clearInterval(this.interval);
    this.timer = undefined;
    this.retry = undefined;
    this.interval = undefined;
    this.pending.clear();
  }

  private queue(event: BridgeEventType): void {
    if (this.disposed) return;
    this.pending.add(event);
    if (this.debounceMs <= 0) {
      void this.flush();
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, this.debounceMs);
  }

  private eventData(event: BridgeEventType): Record<string, unknown> {
    switch (event) {
      case 'device': return { device: this.state.device };
      case 'profile': return { profile: this.state.profile, device: this.state.device };
      case 'mic': return { muted: this.state.muted ?? null };
      case 'battery': return { battery: this.state.battery };
      case 'lighting': return { scene: this.state.lighting };
      case 'feature': return { sections: [...this.featureSections] };
    }
  }

  private restartInterval(): void {
    clearInterval(this.interval);
    this.interval = undefined;
    if (this.isolated || !this.config.homeAssistant.enabled) return;
    const ms = Math.max(5000, Math.min(300_000, this.config.homeAssistant.publishIntervalMs));
    this.interval = setInterval(() => { void this.publishHomeAssistant(true); }, ms);
    // Never keep the process alive just for a republish timer.
    this.interval.unref?.();
  }

  /** Queue an immediate, forced publish and return a promise that settles when it finishes. */
  publishNow(): Promise<void> {
    return this.publishHomeAssistant(true);
  }

  private publishHomeAssistant(force: boolean): Promise<void> {
    if (this.disposed || this.isolated || !this.config.homeAssistant.enabled) return Promise.resolve();
    // Serialise publish cycles: an interval tick must not interleave with an event-driven publish.
    this.haChain = this.haChain
      .then(() => this.publishHomeAssistantOnce(force))
      .catch(() => { /* keep the chain alive after an unexpected error */ });
    return this.haChain;
  }

  private async publishHomeAssistantOnce(force: boolean): Promise<void> {
    if (this.disposed) return;
    const ok = await this.ha.publish(
      { device: this.state.device, profile: this.state.profile, muted: this.state.muted, battery: this.state.battery },
      { force }
    );
    if (ok) {
      this.haFailures = 0;
      clearTimeout(this.retry);
      this.retry = undefined;
      return;
    }
    // A disabled/unconfigured client is not an error: there is nothing to retry.
    const state = this.ha.status().state;
    if (state === 'unconfigured' || state === 'off') return;
    this.scheduleRetry();
  }

  private scheduleRetry(): void {
    if (this.retry || this.disposed) return;
    const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(4, this.haFailures++));
    this.retry = setTimeout(() => {
      this.retry = undefined;
      void this.publishHomeAssistant(true);
    }, delay);
    this.retry.unref?.();
  }
}
