// Bridges app-level state (active device/profile/game, microphone mute) to OBS and Discord.
//
// The controller has no Electron or transport imports: OBSClient and DiscordRpc are injected as
// the small interfaces below, so it can be reused with fakes in tests or with other backends.
// Mapping is rule based (scene per game/profile, optional mute overlay), debounced, and every
// failed action is reported through `onError` instead of breaking the event pipeline.
import { sanitizeButtons, type DiscordActivity, type DiscordAssets } from './discord';
import { isRecord } from './obs';

export interface ActiveDevice {
  id: string;
  name: string;
  model?: string;
}

export interface ActiveProfile {
  id: string;
  name: string;
  model: string;
}

export interface ActiveGame {
  /** Executable basename. Matched case-insensitively. */
  exe: string;
  title?: string;
}

export interface ControllerState {
  device: ActiveDevice | null;
  profile: ActiveProfile | null;
  game: ActiveGame | null;
  /** undefined until the device reports its microphone state. */
  muted: boolean | undefined;
}

export interface ControllerObsMapping {
  enabled: boolean;
  /** Lower-case executable -> OBS scene. "*" is used when no exact match exists. */
  sceneByGame: Record<string, string>;
  /** Lower-case model key -> OBS scene (fallback when the game has no rule). */
  sceneByProfile: Record<string, string>;
  /** Scene restored when a game that had a rule exits. null = leave the scene alone. */
  idleScene: string | null;
  /** Source enabled while the microphone is muted (scene + source name). */
  muteSource: { scene: string; source: string } | null;
}

export interface ControllerDiscordMapping {
  enabled: boolean;
  /** Templates: {device} {profile} {model} {game}. Empty strings omit the line. */
  details: string;
  state: string;
  largeImage: string;
  largeText: string;
  smallImage: string;
  smallText: string;
  /** Show a "started at" timer while a game is active. */
  showElapsed: boolean;
  buttons: Array<{ label: string; url: string }>;
}

export interface ControllerConfig {
  obs: ControllerObsMapping;
  discord: ControllerDiscordMapping;
}

export interface ObsControllerTarget {
  setCurrentScene(scene: string): Promise<void>;
  setSourceEnabled(scene: string, source: string, enabled: boolean): Promise<void>;
}

export interface PresenceControllerTarget {
  setActivity(activity: DiscordActivity): Promise<void>;
  clearActivity(): Promise<void>;
}

export type ControllerErrorScope = 'obs' | 'discord' | 'controller';

export interface ControllerError {
  scope: ControllerErrorScope;
  message: string;
}

export interface IntegrationControllerOptions {
  obs?: ObsControllerTarget | null;
  presence?: PresenceControllerTarget | null;
  /** Raw features.json fragment; sanitised before use. */
  config?: unknown;
  /** Coalescing window for bursty events, default 150 ms. 0 applies immediately. */
  debounceMs?: number;
  now?: () => number;
  log?: (message: string) => void;
}

export function defaultControllerConfig(): ControllerConfig {
  return {
    obs: {
      enabled: false,
      sceneByGame: {},
      sceneByProfile: {},
      idleScene: null,
      muteSource: null
    },
    discord: {
      enabled: false,
      details: '{profile}',
      state: '{game}',
      largeImage: '',
      largeText: '',
      smallImage: '',
      smallText: '',
      showElapsed: true,
      buttons: []
    }
  };
}

function clean(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function sceneMap(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) return {};
  const map: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (Object.keys(map).length >= 200) break;
    const name = clean(value, 200);
    const id = key.trim().toLowerCase().slice(0, 100);
    if (id && name) map[id] = name;
  }
  return map;
}

/** Validate and normalise a features.json mapping fragment. Never throws. */
export function sanitizeControllerConfig(raw: unknown): ControllerConfig {
  const base = defaultControllerConfig();
  const root = isRecord(raw) ? raw : {};
  const obs = isRecord(root.obs) ? root.obs : {};
  const discord = isRecord(root.discord) ? root.discord : {};
  const idleScene = clean(obs.idleScene, 200);
  const mute = isRecord(obs.muteSource) ? obs.muteSource : {};
  const muteScene = clean(mute.scene, 200);
  const muteSource = clean(mute.source, 200);
  return {
    obs: {
      enabled: typeof obs.enabled === 'boolean' ? obs.enabled : base.obs.enabled,
      sceneByGame: sceneMap(obs.sceneByGame),
      sceneByProfile: sceneMap(obs.sceneByProfile),
      idleScene: idleScene || null,
      muteSource: muteScene && muteSource ? { scene: muteScene, source: muteSource } : null
    },
    discord: {
      enabled: typeof discord.enabled === 'boolean' ? discord.enabled : base.discord.enabled,
      details: discord.details === undefined ? base.discord.details : clean(discord.details, 200),
      state: discord.state === undefined ? base.discord.state : clean(discord.state, 200),
      largeImage: clean(discord.largeImage, 256),
      largeText: clean(discord.largeText, 128),
      smallImage: clean(discord.smallImage, 256),
      smallText: clean(discord.smallText, 128),
      showElapsed: typeof discord.showElapsed === 'boolean' ? discord.showElapsed : base.discord.showElapsed,
      buttons: sanitizeButtons(discord.buttons)
    }
  };
}

/** Replace {device}/{profile}/{model}/{game}; unknown placeholders become empty. */
export function renderTemplate(template: string, vars: Record<string, string>): string {
  return template
    .replace(/\{(\w+)\}/g, (_match, key: string) => vars[key] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

export class IntegrationController {
  private config: ControllerConfig;
  private readonly obs: ObsControllerTarget | null;
  private readonly presence: PresenceControllerTarget | null;
  private readonly debounceMs: number;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private state: ControllerState = { device: null, profile: null, game: null, muted: undefined };

  private timer: NodeJS.Timeout | undefined = undefined;
  private chain: Promise<void> = Promise.resolve();
  private dirty = false;
  private lastScene: string | null = null;
  private lastMuteEnabled: boolean | undefined;
  private lastGameExe: string | null = null;
  private lastPresence: string | null = null;
  private presenceGameKey: string | null = null;
  private presenceStartedAt = 0;
  private disposed = false;
  private readonly errorListeners = new Set<(error: ControllerError) => void>();

  constructor(options: IntegrationControllerOptions = {}) {
    this.obs = options.obs ?? null;
    this.presence = options.presence ?? null;
    this.config = sanitizeControllerConfig(options.config);
    this.debounceMs = typeof options.debounceMs === 'number' && Number.isFinite(options.debounceMs)
      ? Math.max(0, Math.min(10_000, options.debounceMs))
      : 150;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => { /* no logging installed */ });
  }

  getState(): ControllerState {
    return { ...this.state };
  }

  getConfig(): ControllerConfig {
    return sanitizeControllerConfig(this.config);
  }

  onError(listener: (error: ControllerError) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  setDevice(device: ActiveDevice | null): void {
    this.update({ device });
  }

  setProfile(profile: ActiveProfile | null): void {
    this.update({ profile });
  }

  setGame(game: ActiveGame | null): void {
    this.update({ game });
  }

  setMuted(muted: boolean): void {
    this.update({ muted: !!muted });
  }

  /** Merge any subset of the state in one debounced pass. null clears a field. */
  update(patch: Partial<ControllerState>): void {
    let changed = false;
    if (patch.device !== undefined) { this.state.device = patch.device; changed = true; }
    if (patch.profile !== undefined) { this.state.profile = patch.profile; changed = true; }
    if (patch.game !== undefined) { this.state.game = patch.game; changed = true; }
    if (patch.muted !== undefined) { this.state.muted = patch.muted; changed = true; }
    if (changed) this.schedule();
  }

  /** Replace the mapping at runtime (features.json changes). Clears presence when disabled. */
  setConfig(raw: unknown): void {
    const next = sanitizeControllerConfig(raw);
    const previous = this.config;
    this.config = next;
    if (previous.discord.enabled && !next.discord.enabled) this.clearPresence();
    if (previous.obs.enabled && !next.obs.enabled) this.resetObsTracking();
    this.schedule();
  }

  /** Apply pending changes now. Errors are reported, never thrown. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    return this.enqueueIfDirty();
  }

  /**
   * Forget what was sent so the next apply re-syncs the OBS scene/source and Discord activity.
   * Call after `ObsClient`/`DiscordRpc` report `connected`/`ready` again.
   */
  refresh(): void {
    this.resetObsTracking();
    this.lastPresence = null;
    this.presenceGameKey = null;
    this.schedule();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.clearPresence();
    this.errorListeners.clear();
  }

  private schedule(): void {
    if (this.disposed) return;
    this.dirty = true;
    if (this.debounceMs <= 0) {
      void this.enqueueIfDirty();
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.enqueueIfDirty();
    }, this.debounceMs);
  }

  private enqueueIfDirty(): Promise<void> {
    if (!this.dirty) return this.chain;
    this.dirty = false;
    this.chain = this.chain
      .then(() => this.apply())
      .catch((e: unknown) => this.report('controller', e));
    return this.chain;
  }

  private async apply(): Promise<void> {
    if (this.disposed) return;
    const { obs, discord } = this.config;
    if (obs.enabled && this.obs) {
      await this.applyObs(obs, this.obs);
    } else {
      this.resetObsTracking();
    }
    if (discord.enabled && this.presence) await this.applyPresence(discord, this.presence);
  }

  private async applyObs(mapping: ControllerObsMapping, target: ObsControllerTarget): Promise<void> {
    const state = this.state;
    const exe = state.game?.exe.trim().toLowerCase() || '';
    let scene: string | undefined;
    if (exe) scene = mapping.sceneByGame[exe] ?? mapping.sceneByGame['*'];
    if (!scene && state.profile) scene = mapping.sceneByProfile[state.profile.model.trim().toLowerCase()];
    if (!scene && !state.game && mapping.idleScene && this.lastGameExe !== null) scene = mapping.idleScene;
    this.lastGameExe = exe || null;

    if (scene && scene !== this.lastScene) {
      try {
        await target.setCurrentScene(scene);
        this.lastScene = scene;
      } catch (e) {
        this.report('obs', e);
      }
    }

    if (mapping.muteSource && state.muted !== undefined && state.muted !== this.lastMuteEnabled) {
      try {
        await target.setSourceEnabled(mapping.muteSource.scene, mapping.muteSource.source, state.muted);
        this.lastMuteEnabled = state.muted;
      } catch (e) {
        this.report('obs', e);
      }
    }
  }

  private async applyPresence(
    mapping: ControllerDiscordMapping,
    target: PresenceControllerTarget
  ): Promise<void> {
    const activity = this.buildActivity(mapping);
    if (!activity) {
      if (this.lastPresence !== null) {
        try {
          await target.clearActivity();
          this.lastPresence = null;
        } catch (e) {
          this.report('discord', e);
        }
      }
      return;
    }
    const signature = JSON.stringify(activity);
    if (signature === this.lastPresence) return;
    try {
      await target.setActivity(activity);
      this.lastPresence = signature;
    } catch (e) {
      this.report('discord', e);
    }
  }

  private buildActivity(mapping: ControllerDiscordMapping): DiscordActivity | null {
    const state = this.state;
    const vars: Record<string, string> = {
      device: state.device?.name ?? '',
      profile: state.profile?.name ?? '',
      model: state.profile?.model ?? state.device?.model ?? '',
      game: state.game?.title?.trim() || state.game?.exe || ''
    };
    const details = renderTemplate(mapping.details, vars);
    const stateText = renderTemplate(mapping.state, vars);
    if (!details && !stateText) return null;

    const activity: DiscordActivity = {};
    if (details) activity.details = details;
    if (stateText) activity.state = stateText;

    const assets: DiscordAssets = {};
    if (mapping.largeImage) {
      assets.large_image = mapping.largeImage;
      if (mapping.largeText) assets.large_text = mapping.largeText;
    }
    if (mapping.smallImage) {
      assets.small_image = mapping.smallImage;
      if (mapping.smallText) assets.small_text = mapping.smallText;
    }
    if (Object.keys(assets).length > 0) activity.assets = assets;
    if (mapping.buttons.length > 0) activity.buttons = mapping.buttons.map((button) => ({ ...button }));

    if (mapping.showElapsed && state.game) {
      const key = state.game.exe.trim().toLowerCase();
      if (this.presenceGameKey !== key) {
        this.presenceGameKey = key;
        this.presenceStartedAt = this.now();
      }
      activity.timestamps = { start: this.presenceStartedAt };
    } else if (!state.game) {
      this.presenceGameKey = null;
      this.presenceStartedAt = 0;
    }
    return activity;
  }

  private resetObsTracking(): void {
    this.lastScene = null;
    this.lastMuteEnabled = undefined;
    this.lastGameExe = null;
  }

  private clearPresence(): void {
    const presence = this.presence;
    const hadPresence = this.lastPresence !== null;
    this.lastPresence = null;
    this.presenceGameKey = null;
    this.presenceStartedAt = 0;
    if (!hadPresence || !presence) return;
    presence.clearActivity().catch((e: unknown) => this.report('discord', e));
  }

  private report(scope: ControllerErrorScope, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    this.log(`${scope}: ${message}`);
    for (const listener of [...this.errorListeners]) {
      try { listener({ scope, message }); } catch { /* listeners must not break the controller */ }
    }
  }
}
