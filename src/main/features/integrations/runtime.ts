// Lifecycle owner for the OBS/Discord transports and the rule-based controller.
//
// `registerAppFeatures` calls `apply()` whenever features.json changes; the runtime creates,
// connects, disconnects and disposes the clients, and forwards transport reconnect events to
// `IntegrationController.refresh()` so OBS scenes / Discord activity are re-sent after a blip.
// Transports are injected (defaults: the real clients) so tests can drive the lifecycle with fakes.
// There is deliberately no socket path / URL override in the config surface.
import type { IntegrationsConfig } from '../../../shared/app-features';
import { DiscordRpc } from './discord';
import { ObsClient } from './obs';
import {
  IntegrationController, type ActiveDevice, type ActiveGame, type ActiveProfile, type ControllerState,
  type ObsControllerTarget, type PresenceControllerTarget
} from './controller';

export interface ObsTransport extends ObsControllerTarget {
  readonly state: string;
  connect(): Promise<void>;
  disconnect(): void;
  onEvent(listener: (event: { type: string }) => void): () => void;
}

export interface PresenceTransport extends PresenceControllerTarget {
  readonly state: string;
  connect(): Promise<void>;
  disconnect(): void | Promise<void>;
  onEvent(listener: (event: { type: string }) => void): () => void;
}

export interface IntegrationRuntimeOptions {
  config: IntegrationsConfig;
  log: (message: string) => void;
  isolated?: boolean;
  debounceMs?: number;
  now?: () => number;
  obsFactory?: (password: string) => ObsTransport;
  discordFactory?: (clientId: string) => PresenceTransport;
}

export interface IntegrationRuntimeStatus {
  obs: { enabled: boolean; state: string };
  discord: { enabled: boolean; state: string };
}

export class IntegrationRuntime {
  private readonly options: IntegrationRuntimeOptions;
  private readonly controller: IntegrationController;
  private config: IntegrationsConfig;
  private obs: ObsTransport | null = null;
  private discord: PresenceTransport | null = null;
  private obsPassword = '';
  private discordId = '';
  private disposed = false;

  constructor(options: IntegrationRuntimeOptions) {
    this.options = options;
    this.config = options.config;
    this.controller = new IntegrationController({
      obs: {
        setCurrentScene: (scene) => this.obs
          ? this.obs.setCurrentScene(scene)
          : Promise.reject(new Error('OBS integration is disabled')),
        setSourceEnabled: (scene, source, enabled) => this.obs
          ? this.obs.setSourceEnabled(scene, source, enabled)
          : Promise.reject(new Error('OBS integration is disabled'))
      },
      presence: {
        setActivity: (activity) => this.discord
          ? this.discord.setActivity(activity)
          : Promise.reject(new Error('Discord integration is disabled')),
        clearActivity: () => this.discord
          ? this.discord.clearActivity()
          : Promise.reject(new Error('Discord integration is disabled'))
      },
      config: { obs: options.config.obs, discord: options.config.discord },
      debounceMs: options.debounceMs,
      now: options.now,
      log: options.log
    });
    this.controller.onError((error) => options.log(`integrations ${error.scope}: ${error.message}`));
    this.apply(options.config);
  }

  /** Reconcile transports and controller mappings with a new features.json snapshot. */
  apply(config: IntegrationsConfig): void {
    if (this.disposed) return;
    this.config = config;
    this.applyObs(config);
    this.applyDiscord(config);
    this.controller.setConfig({
      obs: { ...config.obs, enabled: config.obs.enabled && !!this.obs && !this.options.isolated },
      discord: { ...config.discord, enabled: config.discord.enabled && !!this.discord && !this.options.isolated }
    });
  }

  getState(): ControllerState {
    return this.controller.getState();
  }

  update(patch: Partial<ControllerState>): void {
    this.controller.update(patch);
  }

  setDevice(device: ActiveDevice | null): void {
    this.controller.setDevice(device);
  }

  setProfile(profile: ActiveProfile | null): void {
    this.controller.setProfile(profile);
  }

  setGame(game: ActiveGame | null): void {
    this.controller.setGame(game);
  }

  setMuted(muted: boolean): void {
    this.controller.setMuted(muted);
  }

  /** Force the next apply to re-send OBS scene/Discord activity (transport reconnect). */
  refresh(): void {
    this.controller.refresh();
  }

  /** Apply pending controller work now (used on shutdown and by tests). */
  flush(): Promise<void> {
    return this.controller.flush();
  }

  status(): IntegrationRuntimeStatus {
    const obsEnabled = this.config.obs.enabled && !this.options.isolated;
    const discordEnabled = this.config.discord.enabled && !this.options.isolated;
    return {
      obs: { enabled: obsEnabled, state: obsEnabled ? this.obs?.state ?? 'unavailable' : 'off' },
      discord: {
        enabled: discordEnabled,
        state: discordEnabled ? this.discord?.state ?? (this.config.discord.clientId ? 'unavailable' : 'unconfigured') : 'off'
      }
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.controller.dispose();
    this.obs?.disconnect();
    this.obs = null;
    void this.discord?.disconnect();
    this.discord = null;
  }

  private applyObs(config: IntegrationsConfig): void {
    if (!config.obs.enabled || this.options.isolated) {
      this.obs?.disconnect();
      return;
    }
    if (!this.obs || this.obsPassword !== config.obs.password) {
      this.obs?.disconnect();
      this.obsPassword = config.obs.password;
      this.obs = this.options.obsFactory ? this.options.obsFactory(config.obs.password) : new ObsClient({ password: config.obs.password, log: this.options.log });
      this.obs.onEvent((event) => {
        if (event.type === 'connected') this.controller.refresh();
      });
    }
    void this.obs.connect().catch((e: unknown) => this.options.log(`integrations obs: ${(e as Error).message}`));
  }

  private applyDiscord(config: IntegrationsConfig): void {
    if (!config.discord.enabled || this.options.isolated) {
      void this.discord?.disconnect();
      return;
    }
    if (!/^\d{15,25}$/.test(config.discord.clientId)) {
      void this.discord?.disconnect();
      this.discord = null;
      this.discordId = '';
      return;
    }
    if (!this.discord || this.discordId !== config.discord.clientId) {
      void this.discord?.disconnect();
      this.discordId = config.discord.clientId;
      this.discord = this.options.discordFactory
        ? this.options.discordFactory(config.discord.clientId)
        : new DiscordRpc({ clientId: config.discord.clientId, log: this.options.log });
      this.discord.onEvent((event) => {
        if (event.type === 'ready') this.controller.refresh();
      });
    }
    void this.discord.connect().catch((e: unknown) => this.options.log(`integrations discord: ${(e as Error).message}`));
  }
}
