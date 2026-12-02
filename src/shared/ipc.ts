// Typed IPC contract. Every channel the renderer may use is declared here;
// the preload script refuses anything else.
import type {
  AppInfo, AppRule, AppSettings, AudioEndpoint, AudioFeatureStatus, DeviceEvent, DeviceSummary, EqPreset,
  ForegroundInfo, HidDiagnostics, Profile, ProfileStoreData, SetResult, SettingValue, UsbDeviceBrief, DeviceReportResult, LocalPacksInfo
} from './types';
import type {
  AmbientStatus, AppFeaturesConfig, BatteryOverview, BatterySnoozeResult, ExportResult, GameScanResult, HidCaptureAnalysis,
  BridgeTestResult, HidCaptureImportResult, HidCaptureResult, HotkeyStatus, ImportResult, IntegrationsStatus, LightingPlanItem,
  LightingScene, LightingSyncResult, Macro, MacroPlayResult, MacroTimeline, OpenRgbListResult, OsdMessage, UpdateState
} from './app-features';
import type { ActionHotkeyStatus } from './hotkeys';
import type { Rgb } from './audio-reactive';
import type { CatalogExportResult, CatalogResult, CatalogView } from './catalog';
import type {
  ProtocolExample, ProtocolPreviewRequest, ProtocolPreviewResult, ProtocolValidateResult
} from './protocol-editor';

export interface InvokeMap {
  'app:info': { args: []; result: AppInfo };
  'app:openUserData': { args: []; result: void };
  'devices:list': { args: []; result: DeviceSummary[] };
  'devices:refresh': { args: [deviceId: string]; result: DeviceSummary | null };
  /** Live preview: send one setting to the device without saving it to the profile. */
  'devices:set': { args: [deviceId: string, key: string, value: SettingValue]; result: SetResult };
  'devices:action': { args: [deviceId: string, action: string]; result: SetResult };
  /** Bytes of the device pack's own 3D model (device.json "model".file), or null. Read-only, limited to the pack folder. */
  'devices:modelFile': { args: [deviceId: string]; result: Uint8Array | null };
  'profiles:get': { args: []; result: ProfileStoreData };
  /** Create a profile from the model defaults, or as a copy of `fromProfileId`. */
  'profiles:create': { args: [model: string, name: string, fromProfileId?: string]; result: Profile };
  /** Save edited settings into a profile, then deploy it to the device ("Save to device"). */
  'profiles:save': { args: [deviceId: string, profileId: string, settings: Record<string, SettingValue>, globals: Record<string, SettingValue>]; result: SetResult };
  /** Re-deploy the device's saved profile (Revert / live preview turned off). */
  'profiles:apply': { args: [deviceId: string]; result: SetResult };
  'profiles:update': { args: [profileId: string, patch: Partial<Pick<Profile, 'name' | 'settings'>>]; result: Profile | null };
  'profiles:delete': { args: [profileId: string]; result: boolean };
  'profiles:activate': { args: [model: string, profileId: string]; result: boolean };
  'profiles:setRules': { args: [rules: AppRule[]]; result: AppRule[] };
  'settings:get': { args: []; result: AppSettings };
  'settings:set': { args: [patch: Partial<AppSettings>]; result: AppSettings };
  /** Built-in + user presets (game presets are searched separately). */
  'eq:presets': { args: [model: string]; result: { presets: EqPreset[]; gameCount: number } };
  'eq:searchGame': { args: [model: string, query: string, limit?: number]; result: EqPreset[] };
  'eq:savePreset': { args: [model: string, preset: EqPreset]; result: EqPreset[] };
  'eq:deletePreset': { args: [model: string, presetId: string]; result: EqPreset[] };
  'foreground:current': { args: []; result: ForegroundInfo };
  'audio:features': { args: []; result: AudioFeatureStatus[] };
  'audio:endpoints': { args: []; result: AudioEndpoint[] };
  /** Read-only HID enumeration/capability dump; never sends reports. */
  'diag:hid': { args: [vendorId: number, productId: number]; result: HidDiagnostics };
  /** Every connected HID product, for the "Add a device" page. Read-only. */
  'diag:usbDevices': { args: []; result: UsbDeviceBrief[] };
  /** Write a read-only device report (JSON + Markdown + AI prompt) to Documents/Periphy reports and open it. */
  'diag:exportReport': { args: [vendorId: number, productId: number]; result: DeviceReportResult };
  /** Open a URL in the default browser (only https://github.com/lokiy-lwk/periphy/* is allowed). */
  'app:openExternal': { args: [url: string]; result: boolean };
  /** Copy text through the main process; the renderer clipboard API is unavailable on some file:// windows. */
  'app:copyText': { args: [text: string]; result: boolean };
  'diag:openReport': { args: [dir: string]; result: void };
  'packs:local': { args: []; result: LocalPacksInfo };
  'packs:openFolder': { args: []; result: void };
  'packs:reload': { args: []; result: LocalPacksInfo };

  // ---- app-level feature modules (src/main/features/*) ----
  'features:get': { args: []; result: AppFeaturesConfig };
  /** Each given section is merged over the stored one; hotkeys, OSD, HTTP API and OpenRGB settings take effect immediately. */
  'features:set': { args: [patch: Partial<AppFeaturesConfig>]; result: AppFeaturesConfig };
  'hotkeys:status': { args: []; result: HotkeyStatus };
  /** Registration state of the quick-action hotkeys (which accelerators are live / failed). */
  'actionHotkeys:status': { args: []; result: ActionHotkeyStatus };
  'profilesPlus:export': { args: [profileId: string]; result: ExportResult };
  'profilesPlus:import': { args: []; result: ImportResult };
  'games:scan': { args: []; result: GameScanResult };
  'macros:list': { args: []; result: Macro[] };
  'macros:save': { args: [macro: Macro]; result: Macro };
  'macros:delete': { args: [id: string]; result: boolean };
  'macros:dryRun': { args: [macro: Macro]; result: MacroTimeline };
  /** Goes through the installed MacroPlayer (none ships: returns supported=false). */
  'macros:play': { args: [id: string]; result: MacroPlayResult };
  /** `macro:<id>` options that keymap controls can offer. */
  'macros:actions': { args: []; result: Array<{ value: string; label: string }> };
  'lighting:plan': { args: [scene: LightingScene]; result: LightingPlanItem[] };
  'lighting:sync': { args: [scene: LightingScene]; result: LightingSyncResult[] };
  /** OpenRGB SDK (TCP). Needs `openrgb.enabled`. With `apply`, paints every controller with the scene colour. */
  'lighting:openrgb': { args: [apply: boolean]; result: OpenRgbListResult };
  'battery:get': { args: []; result: BatteryOverview[] };
  /** Suppress battery alerts for one device; 0 clears the snooze. Persisted in features.json. */
  'battery:snooze': { args: [deviceId: string, durationMs: number]; result: BatterySnoozeResult };
  'ambient:state': { args: []; result: AmbientStatus };
  /** Enable ambient screen lighting (persisted) and start the capture loop. */
  'ambient:start': { args: []; result: AmbientStatus };
  'ambient:stop': { args: []; result: AmbientStatus };
  /** Switch to audio-reactive mode (persisted) and start applying renderer frames. */
  'ambient:audioStart': { args: []; result: AmbientStatus };
  'ambient:audioStop': { args: []; result: AmbientStatus };
  /**
   * Latest colour frame from the renderer FFT. Deliberately lossy: main keeps one slot and returns
   * false when audio mode is off or the frame is invalid.
   */
  'ambient:audio-frame': { args: [colors: Rgb[]]; result: boolean };
  /** Start a HID report capture (off by default). Limits are clamped by the recorder. */
  'capture:start': { args: [options?: { maxReports?: number; maxBytes?: number }]; result: HidCaptureResult };
  'capture:stop': { args: []; result: HidCaptureResult };
  'capture:clear': { args: []; result: HidCaptureResult };
  'capture:snapshot': { args: []; result: HidCaptureResult };
  'capture:analyze': { args: [options?: { pairWindowMs?: number; repeatedMin?: number }]; result: HidCaptureAnalysis };
  'capture:export': { args: []; result: ExportResult };
  'capture:import': { args: []; result: HidCaptureImportResult };
  'integrations:status': { args: []; result: IntegrationsStatus };
  'integrations:regenerateToken': { args: []; result: IntegrationsStatus };
  /** Send a signed test event to one configured webhook (no secret crosses IPC). */
  'integrations:testWebhook': { args: [endpointId: string]; result: BridgeTestResult };
  /** Verifies the Home Assistant base URL and token with GET /api/. */
  'integrations:testHomeAssistant': { args: []; result: BridgeTestResult };
  'osd:test': { args: []; result: void };
  'update:check': { args: []; result: UpdateState };
  'update:state': { args: []; result: UpdateState };
  'update:install': { args: []; result: void };

  // ---- device pack library (src/main/devices/catalog.ts) ----
  'catalog:list': { args: []; result: CatalogView };
  /** Re-read the bundled catalogue and fetch the configured remote one. Passing `url` saves it first ('' clears). */
  'catalog:refresh': { args: [url?: string | null]; result: CatalogView };
  /** Download, validate and install a pack from the remote catalogue ("vendor/model"). */
  'catalog:install': { args: [packPath: string, allowScripts?: boolean]; result: CatalogResult };
  /** Replace an installed community pack with the remote version. */
  'catalog:update': { args: [packPath: string, allowScripts?: boolean]; result: CatalogResult };
  /** Move an installed community pack to the backups folder (bundled packs cannot be removed). */
  'catalog:uninstall': { args: [packPath: string]; result: CatalogResult };
  /** Copy an installed pack plus a pull-request description into the exports folder; opens the folder. */
  'catalog:publish': { args: [packPath: string]; result: CatalogExportResult };
  /** Copy an installed pack into the exports folder; opens the folder. */
  'catalog:export': { args: [packPath: string]; result: CatalogExportResult };

  // ---- developer protocol editor (src/main/devices/protocol/editor.ts) ----
  /** Parse, validate and lint a pasted protocol document. Pure: never sends a report. */
  'protocol:validate': { args: [json: string]; result: ProtocolValidateResult };
  /** Encode one setting value to report frames. Pure: never sends a report. */
  'protocol:preview': { args: [request: ProtocolPreviewRequest]; result: ProtocolPreviewResult };
  /** Bundled pack protocol text used by the "Load example" button (read-only). */
  'protocol:example': { args: []; result: ProtocolExample | null };
}

export interface EventMap {
  'devices:changed': DeviceSummary[];
  'device:event': DeviceEvent;
  'profiles:changed': ProfileStoreData;
  'foreground:changed': ForegroundInfo;
  'settings:changed': AppSettings;
  'osd:show': OsdMessage;
  'macros:changed': Macro[];
  'features:changed': AppFeaturesConfig;
  /** Main-process navigation request (tray "Settings"). */
  'app:navigate': { page: 'settings' };
  'update:changed': UpdateState;
}

export type InvokeChannel = keyof InvokeMap;
export type EventChannel = keyof EventMap;

export const INVOKE_CHANNELS: readonly InvokeChannel[] = [
  'app:info', 'app:openUserData',
  'devices:list', 'devices:refresh', 'devices:set', 'devices:action', 'devices:modelFile',
  'profiles:get', 'profiles:create', 'profiles:save', 'profiles:apply', 'profiles:update', 'profiles:delete', 'profiles:activate', 'profiles:setRules',
  'settings:get', 'settings:set',
  'eq:presets', 'eq:searchGame', 'eq:savePreset', 'eq:deletePreset',
  'foreground:current', 'audio:features', 'audio:endpoints', 'diag:hid', 'diag:usbDevices', 'diag:exportReport', 'diag:openReport', 'packs:local', 'packs:openFolder', 'packs:reload', 'app:openExternal', 'app:copyText',
  'features:get', 'features:set', 'hotkeys:status', 'actionHotkeys:status', 'profilesPlus:export', 'profilesPlus:import', 'games:scan',
  'macros:list', 'macros:save', 'macros:delete', 'macros:dryRun', 'macros:play', 'macros:actions',
  'lighting:plan', 'lighting:sync', 'lighting:openrgb', 'battery:get', 'battery:snooze', 'ambient:state', 'ambient:start', 'ambient:stop',
  'ambient:audioStart', 'ambient:audioStop', 'ambient:audio-frame',
  'capture:start', 'capture:stop', 'capture:clear', 'capture:snapshot', 'capture:analyze', 'capture:export', 'capture:import',
  'integrations:status', 'integrations:regenerateToken', 'integrations:testWebhook', 'integrations:testHomeAssistant',
  'osd:test', 'update:check', 'update:state', 'update:install',
  'catalog:list', 'catalog:refresh', 'catalog:install', 'catalog:update', 'catalog:uninstall', 'catalog:publish', 'catalog:export',
  'protocol:validate', 'protocol:preview', 'protocol:example'
];

export const EVENT_CHANNELS: readonly EventChannel[] = [
  'devices:changed', 'device:event', 'profiles:changed', 'foreground:changed', 'settings:changed',
  'osd:show', 'macros:changed', 'features:changed', 'app:navigate', 'update:changed'
];

export interface BridgeApi {
  invoke<C extends InvokeChannel>(channel: C, ...args: InvokeMap[C]['args']): Promise<InvokeMap[C]['result']>;
  on<C extends EventChannel>(channel: C, listener: (payload: EventMap[C]) => void): () => void;
}
