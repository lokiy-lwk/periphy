// Types for the app-level feature modules (src/main/features/*). Shared by main and renderer.
import type { Profile, AppRule, SettingValue } from './types';
import type { ActionHotkeysConfig } from './hotkeys';
import type { AudioGradient } from './audio-reactive';

// ---- Profiles+ -------------------------------------------------------------------------------
export const PROFILE_BUNDLE_FORMAT = 'periphy-profile';
export interface ProfileBundle {
  format: typeof PROFILE_BUNDLE_FORMAT;
  version: 1;
  exportedAt: number;
  profile: { name: string; model: string; settings: Record<string, SettingValue> };
  /** Optional per-executable rules that pointed at this profile (executable names only). */
  rules?: string[];
}
export interface ImportResult { ok: boolean; profile?: Profile; error?: string; canceled?: boolean }
export interface ExportResult { ok: boolean; path?: string; error?: string; canceled?: boolean }

export type GameLauncher = 'steam' | 'epic';
export interface GameEntry {
  id: string;
  launcher: GameLauncher;
  name: string;
  installDir: string;
  /** Lower-case executable basenames suggested as rule targets (may be empty if none found). */
  exes: string[];
}
export interface GameScanResult { games: GameEntry[]; sources: string[]; errors: string[] }

export interface HotkeyConfig {
  enabled: boolean;
  /** Electron accelerator, '' = unset. */
  next: string;
  previous: string;
  /** Accelerator -> profile id. */
  select: Record<string, string>;
}
export interface HotkeyStatus { registered: string[]; failed: string[] }

// Re-exported so renderer and main share one shape for the quick-action hotkeys.
export type {
  ActionHotkeyBinding, ActionHotkeysConfig, ActionHotkeyFailure, ActionHotkeyStatus,
  HotkeyAction, HotkeyFailureReason
} from './hotkeys';

// ---- Macros ----------------------------------------------------------------------------------
export type MacroStep =
  | { type: 'key'; key: string; action: 'down' | 'up' | 'press' }
  | { type: 'mouse'; button: 'left' | 'right' | 'middle' | 'back' | 'forward'; action: 'down' | 'up' | 'click' }
  | { type: 'delay'; ms: number };
export type MacroRepeat =
  | { mode: 'once' }
  | { mode: 'count'; count: number }
  /** Repeat while the trigger is held (needs a MacroPlayer that sees the trigger state). */
  | { mode: 'whileHeld' }
  /** Toggle on/off with each trigger. */
  | { mode: 'toggle' };
export interface Macro { id: string; name: string; steps: MacroStep[]; repeat: MacroRepeat; createdAt: number; updatedAt: number }
export interface TimelineEntry { atMs: number; label: string; step: number; loop: number }
export interface MacroTimeline { entries: TimelineEntry[]; totalMs: number; truncated: boolean; warnings: string[] }
export interface MacroPlayResult { ok: boolean; supported: boolean; message: string }
export const MACRO_ACTION_PREFIX = 'macro:';
export const MAX_MACRO_STEPS = 500;

// ---- Lighting sync ---------------------------------------------------------------------------
export type SceneEffect = 'off' | 'static' | 'breathing' | 'spectrum' | 'wave';
export interface LightingScene {
  effect: SceneEffect;
  /** '#rrggbb' */
  color1: string;
  color2: string;
  /** 0-100 */
  brightness: number;
  /** 1-10 */
  speed: number;
}
export interface OpenRgbConfig { enabled: boolean; host: string; port: number }
export interface LightingPlanItem {
  deviceId: string;
  name: string;
  /** Settings that would be sent: key -> value. */
  settings: Record<string, SettingValue>;
  skipped: string[];
  /** True when the device exposes no lighting key at all. */
  unsupported: boolean;
}
export interface LightingSyncResult {
  deviceId: string; name: string; ok: boolean; sent: string[]; deferred: string[]; errors: string[]; unsupported: boolean;
}
export interface OpenRgbController { index: number; name: string; vendor: string; ledCount: number; zones: number }
export interface OpenRgbListResult { ok: boolean; controllers: OpenRgbController[]; error?: string }

// ---- OSD -------------------------------------------------------------------------------------
export type OsdKind = 'profile' | 'dpi' | 'battery' | 'charged' | 'mic' | 'custom';
export interface OsdConfig {
  enabled: boolean;
  position: 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';
  durationMs: number;
  /** 0.3 - 1 */
  opacity: number;
  events: Record<Exclude<OsdKind, 'custom'>, boolean>;
}
export interface OsdMessage { id: number; kind: OsdKind; title: string; detail?: string; durationMs: number; opacity: number; position: OsdConfig['position'] }

// ---- Battery centre --------------------------------------------------------------------------
export interface BatteryPoint { t: number; level: number; charging: boolean }
export interface BatteryEntry {
  deviceId: string; name: string; model: string; connected: boolean;
  level: number | null; charging: boolean | null;
  /** Low-battery threshold in %, 0 = off. */
  threshold: number;
  history: BatteryPoint[];
}

/** Persisted per-device alert settings (see `src/main/features/battery/health.ts`). */
export interface BatteryDeviceConfig {
  /** Per-device master switch. */
  enabled: boolean;
  /** Low-battery threshold in %. 0 disables low alerts. */
  low: number;
  /** Critical threshold in %. 0 disables critical alerts; always kept below `low`. */
  critical: number;
  /** Percentage points above a threshold before that alert re-arms. */
  hysteresis: number;
  /** Epoch ms until which alerts are suppressed; null = not snoozed. */
  snoozeUntil: number | null;
}

export type ChargeCycleBasis = 'percent' | 'voltage' | 'mixed' | 'none';

export interface ChargeCycleInfo {
  count: number;
  /** Always true: there is no hardware coulomb counter, cycles are inferred from percent/voltage. */
  inferred: true;
  basis: ChargeCycleBasis;
  /** End (first non-charging sample) of the most recently completed inferred cycle. */
  lastAt: number | null;
}

export interface BatteryStats {
  deviceId: string;
  /** Samples currently inside the history window. */
  samples: number;
  min: number | null;
  max: number | null;
  avg: number | null;
  /** Observed discharge rate in %/hour over the current discharge run. */
  dischargePerHour: number | null;
  /** Estimated minutes until empty; null while charging, unknown, flat or without enough data. */
  timeToEmptyMin: number | null;
  /** Start of the most recent charging session, or null. */
  lastChargeAt: number | null;
  /** Most recent sample at 100 %. */
  lastFullAt: number | null;
  cycles: ChargeCycleInfo;
}

/** Battery entry plus derived stats; the shape returned by `battery:get`. */
export interface BatteryOverview extends BatteryEntry { stats: BatteryStats | null }

export interface BatterySnoozeResult { deviceId: string; snoozeUntil: number | null }

// ---- Ambient screen lighting -----------------------------------------------------------------
export type AmbientLayoutKind = 'edge' | 'border' | 'grid';
export type AmbientEdge = 'top' | 'bottom' | 'left' | 'right';

/** Persisted ambient layout. `count` is derived per device from its lighting zones, not stored. */
export interface AmbientLayoutConfig {
  kind: AmbientLayoutKind;
  /** Used by kind 'edge'. */
  edge: AmbientEdge;
  /** Used by kind 'grid'. */
  cols: number;
  /** Used by kind 'grid'. */
  rows: number;
  /** Fraction of the perpendicular screen dimension, 0..0.5. */
  thickness: number;
}

export type AmbientAudioSource = 'system' | 'mic';

/**
 * Audio-reactive mode. Capture happens in the renderer (Web Audio AnalyserNode); main only
 * receives colour frames and applies them through the normal lighting path. Audio wins over the
 * screen mode whenever it is enabled, so the two capture loops never fight over the devices.
 */
export interface AmbientAudioConfig {
  enabled: boolean;
  /** System loopback (Windows) or the default microphone. */
  source: AmbientAudioSource;
  /** Log-spaced FFT bands, 2..64. */
  bands: number;
  /** Input gain in %, 10..300. */
  sensitivity: number;
  /** Envelope smoothing in %, 0..95. */
  smoothing: number;
  /** Palette used to colour the frequency axis. */
  gradient: AudioGradient;
}

/** Screen ambient plus the optional audio-reactive submode. */
export interface AmbientConfig {
  enabled: boolean;
  /** Capture rate, 1..30. */
  fps: number;
  /** Brightness cap in %, 0..100. */
  brightness: number;
  /** Saturation in %, 0..200. */
  saturation: number;
  /** Temporal smoothing retention in %, 0..95. */
  smoothing: number;
  layout: AmbientLayoutConfig;
  audio: AmbientAudioConfig;
}

export type AmbientMode = 'off' | 'screen' | 'audio';

export interface AmbientStatus {
  enabled: boolean;
  running: boolean;
  /** Which capture loop main is currently applying: screen, audio or off. */
  mode: AmbientMode;
  /** Configured audio source, for the settings status line. */
  source: AmbientAudioSource;
  fps: number;
  /** Devices that received a plan on the last frame. */
  devices: number;
  lastAt: number | null;
  /** Last failure (no display source, capture error); null when healthy. */
  error: string | null;
}

// ---- HID capture (diagnostics) ---------------------------------------------------------------
export type HidReportDirection = 'in' | 'out' | 'feature';
export interface HidCaptureLimits { maxReports: number; maxBytes: number }
export interface HidCapturedReport {
  at: number; deviceKey: string; deviceName: string; direction: HidReportDirection;
  reportId: number; bytes: number[]; length: number;
}
export interface HidCaptureSnapshot {
  schema: string;
  startedAt: number | null;
  stoppedAt: number | null;
  limits: HidCaptureLimits;
  totalBytes: number;
  dropped: number;
  evicted: number;
  reports: HidCapturedReport[];
}
export interface HidDirectionCounts { in: number; out: number; feature: number }
export interface HidDeltaStats { samples: number; minMs: number | null; maxMs: number | null; meanMs: number | null; medianMs: number | null }
export interface HidCaptureDeviceSummary {
  key: string; name: string; reports: number; bytes: number; directions: HidDirectionCounts;
  lengths: Array<{ length: number; count: number }>; reportIds: number[];
}
export interface HidReportIdSummary {
  reportId: number; direction: HidReportDirection; count: number; bytes: number; lengths: number[]; devices: string[];
}
export interface HidLengthBucket {
  length: number; count: number; bytes: number; directions: HidReportDirection[]; reportIds: number[];
}
export interface HidReportStat {
  deviceKey: string; deviceName: string; direction: HidReportDirection; reportId: number; length: number;
  count: number; bytes: number; firstAt: number; lastAt: number; frequencyHz: number | null;
  interval: HidDeltaStats; uniqueFrames: number; repeatedOccurrences: number; commonHex: string;
}
export interface HidRepeatedFrame {
  deviceKey: string; direction: HidReportDirection; reportId: number; length: number; count: number; firstAt: number; lastAt: number; hex: string;
}
export interface HidRequestReplyPair {
  deviceKey: string; reportId: number; requestDirection: 'out' | 'feature'; replyDirection: 'in';
  requests: number; replies: number; matched: number; unmatchedRequests: number;
  latency: HidDeltaStats; exampleRequestHex: string | null; exampleReplyHex: string | null;
}
export interface HidCaptureAnalysis {
  schema: string; reports: number; bytes: number; firstAt: number | null; lastAt: number | null; durationMs: number;
  dropped: number; directions: HidDirectionCounts; devices: HidCaptureDeviceSummary[];
  reportIds: HidReportIdSummary[]; lengths: HidLengthBucket[]; perReport: HidReportStat[];
  repeatedFrames: HidRepeatedFrame[]; pairs: HidRequestReplyPair[];
}
export interface HidCaptureResult { active: boolean; snapshot: HidCaptureSnapshot; analysis: HidCaptureAnalysis }
export interface HidCaptureImportResult { ok: boolean; canceled?: boolean; error?: string; result?: HidCaptureResult }

// ---- Integrations ----------------------------------------------------------------------------
export interface IntegrationsObsConfig {
  enabled: boolean;
  /** OBS WebSocket password; empty when OBS has authentication off. The URL is always loopback. */
  password: string;
  /** Lower-case executable -> OBS scene. "*" is used when no exact match exists. */
  sceneByGame: Record<string, string>;
  /** Lower-case model key -> OBS scene (fallback when the game has no rule). */
  sceneByProfile: Record<string, string>;
  /** Scene restored when a game that had a rule exits. null = leave the scene alone. */
  idleScene: string | null;
  /** Source enabled while the microphone is muted (scene + source name). */
  muteSource: { scene: string; source: string } | null;
}

export interface IntegrationsDiscordConfig {
  enabled: boolean;
  /** Discord application id from the developer portal. Empty = not configured. */
  clientId: string;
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

/** Event types an outbound webhook can subscribe to. `feature` carries the changed section names only. */
export const BRIDGE_EVENT_TYPES = ['device', 'profile', 'lighting', 'mic', 'battery', 'feature'] as const;
export type BridgeEventType = (typeof BRIDGE_EVENT_TYPES)[number];

export interface IntegrationsWebhookEndpoint {
  /** Stable local id used by the test button and delivery logs. */
  id: string;
  name: string;
  /** Remote http(s) receiver. Non-loopback URLs must be https. */
  url: string;
  enabled: boolean;
  events: BridgeEventType[];
  /** HMAC-SHA256 signing key (`X-Periphy-Signature-256`). Empty = unsigned. Never sent over IPC in status. */
  secret: string;
}

export interface IntegrationsWebhooksConfig {
  enabled: boolean;
  endpoints: IntegrationsWebhookEndpoint[];
  /** Per-request timeout in ms. */
  timeoutMs: number;
  /** Delivery attempts per event (first try included). */
  attempts: number;
}

export interface IntegrationsHomeAssistantConfig {
  enabled: boolean;
  /** Home Assistant base URL; https unless the host is loopback. Empty = not configured. */
  baseUrl: string;
  /** Long-lived access token. Secret: never logged and never returned in integration status. */
  token: string;
  /** Entity ids are `sensor.<prefix>_battery`, `_charging`, `_device`, `_profile` and `_muted`. */
  entityPrefix: string;
  /** Re-publish period in ms even without a state change. */
  publishIntervalMs: number;
}

export interface IntegrationsConfig {
  httpEnabled: boolean;
  token: string;
  /** Legacy: connect an injected `PresenceProvider` from the app wiring. */
  presenceEnabled: boolean;
  obs: IntegrationsObsConfig;
  discord: IntegrationsDiscordConfig;
  webhooks: IntegrationsWebhooksConfig;
  homeAssistant: IntegrationsHomeAssistantConfig;
}

export interface IntegrationsWebhookStatus {
  enabled: boolean;
  endpoints: number;
  state: 'off' | 'idle' | 'ready' | 'error';
  lastDeliveryAt: number | null;
  /** Last error message, already stripped of secrets. */
  lastError: string | null;
  delivered: number;
  failed: number;
}

export interface IntegrationsHomeAssistantStatus {
  enabled: boolean;
  state: 'off' | 'idle' | 'ready' | 'error' | 'unconfigured';
  lastPublishAt: number | null;
  lastError: string | null;
  published: number;
  failed: number;
}

export interface IntegrationsBridgeStatus {
  webhooks: IntegrationsWebhookStatus;
  homeAssistant: IntegrationsHomeAssistantStatus;
}

/** Result of an outbound "test" button. Never contains a secret. */
export interface BridgeTestResult { ok: boolean; message: string; status?: number | null }

export interface IntegrationsStatus {
  enabled: boolean; port: number | null; portFile: string; token: string; lastEvents: Array<{ at: number; event: string; ok: boolean }>;
  /** Legacy field, kept valid: mirrors the Discord presence transport. */
  presence: { available: boolean; state: string };
  obs: { enabled: boolean; state: string };
  discord: { enabled: boolean; state: string };
  /** Outbound webhooks and Home Assistant publishing; never includes tokens or signing keys. */
  bridge: IntegrationsBridgeStatus;
}
export type IntegrationEvent =
  | { type: 'osd'; title: string; detail?: string }
  | { type: 'lighting'; scene: Partial<LightingScene> }
  /** `model` is optional so Home Assistant can target the active device's profile. */
  | { type: 'profile'; model?: string; profile: string };

// ---- Updates ---------------------------------------------------------------------------------
export interface UpdateCheckResult { configured: boolean; checked: boolean; current: string; latest?: string; url?: string; message: string }
/** idle → checking → none | downloading → ready (installer/AppImage) | available (portable/dev: download by hand) | error */
export interface UpdateState {
  phase: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error';
  current: string;
  latest?: string;
  /** Download progress, 0-100. */
  percent?: number;
  /** Release page, when the update must be downloaded by hand. */
  url?: string;
  message?: string;
  /** This copy can install updates itself (Windows installer, Linux AppImage). */
  selfUpdate: boolean;
}

// ---- Aggregate config ------------------------------------------------------------------------
export interface AppFeaturesConfig {
  hotkeys: HotkeyConfig;
  /** Quick-action global shortcuts (tray actions): cycle profile, mute, lighting, window. */
  actionHotkeys: ActionHotkeysConfig;
  osd: OsdConfig;
  scene: LightingScene;
  openrgb: OpenRgbConfig;
  integrations: IntegrationsConfig;
  ambient: AmbientConfig;
  /** deviceId -> full alert settings (thresholds, enable, snooze). */
  batteryHealth: { devices: Record<string, BatteryDeviceConfig> };
  /** Legacy deviceId -> low battery threshold (%). Seeded when no `batteryHealth` entry exists. */
  batteryThresholds: Record<string, number>;
  /** Check GitHub Releases for updates (at start and every 6 hours) and download them in the background. */
  autoUpdate: boolean;
}
export type { AppRule };
