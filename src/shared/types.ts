// Types shared by the main process, preload bridge and renderer.

export type FilterType = 'peaking' | 'lowShelf' | 'highShelf' | 'lowPass' | 'highPass' | 'notch' | 'bandPass';

export interface EqBand {
  enabled: boolean;
  type: FilterType;
  /** Hz */
  frequency: number;
  /** dB */
  gain: number;
  q: number;
}

export interface EqState {
  presetId: string | null;
  /** Display name; "Custom" for user curves. */
  name: string;
  bands: EqBand[];
  /** Optional global gain in dB (only for drivers that support it). */
  preamp?: number;
}

export type DeviceCategory = 'headset' | 'mouse' | 'keyboard' | 'microphone' | 'controller' | 'lighting';

/** Key of the original illustration the UI shows for a device. Treat unknown keys as 'generic'. */
/** Optional per-product 3D shape params from device.json "model" (see src/shared/model3d.ts, docs in schemas/device.schema.json). */
export interface Model3D { file?: string; license?: string; author?: string; [param: string]: string | number | boolean | undefined }
export type DeviceImageKey = 'headset-over-ear' | 'mouse' | 'keyboard-full' | 'keyboard-tkl' | 'mic-usb' | 'gamepad' | 'generic';

export interface SettingOption {
  value: string | number;
  label: string;
}

export interface DpiStage {
  dpi: number;
  /** '#rrggbb' */
  color: string;
}

/** Value of a 'dpiStages' control. `active` is a 0-based index into `stages`. */
export interface DpiStagesValue {
  stages: DpiStage[];
  active: number;
}

export interface DpiCapabilities {
  min: number;
  max: number;
  step: number;
  minStages: number;
  maxStages: number;
  /** False when stages have no per-stage colour. */
  colors: boolean;
}

export interface ColorZone {
  id: string;
  label: string;
}

/** Value of a 'colorZones' control: zone id -> '#rrggbb'. */
export interface ColorZonesValue {
  zones: Record<string, string>;
}

export interface ColorZonesCapabilities {
  zones: ColorZone[];
  /** 'keys': per-key lighting; `zones` is empty and the key list comes from the board layout. */
  layout?: 'row' | 'keyboard' | 'keys';
  /** Board for layout 'keys'. */
  board?: 'tkl' | 'full';
  /** Colour of keys that have no entry in the value (layout 'keys'). */
  fill?: string;
}

export interface KeyBinding {
  /** Value from KeymapCapabilities.inputs. */
  input: string;
  /** Value from KeymapCapabilities.actions ('default' = factory behaviour). */
  action: string;
}

/** Value of a 'keymap' control. */
export interface KeymapValue {
  bindings: KeyBinding[];
}

export interface KeymapCapabilities {
  inputs: SettingOption[];
  actions: SettingOption[];
  /** Macro editor placeholder: actions are macro slots. */
  macros?: boolean;
}

export type SettingValue = number | boolean | string | EqState | DpiStagesValue | ColorZonesValue | KeymapValue;

/** 'color' values are '#rrggbb' strings. See src/shared/CATEGORIES.md for the newer kinds. */
export type ControlKind = 'slider' | 'toggle' | 'select' | 'eq' | 'action' | 'readonly' | 'color'
  /** Mouse DPI stage list (DpiStagesValue; capabilities in `dpi`). */
  | 'dpiStages'
  /** Per-zone lighting colours (ColorZonesValue; capabilities in `zones`). */
  | 'colorZones'
  /** Button/key remap or macro placeholder (KeymapValue; capabilities in `keymap`). Currently always stubbed. */
  | 'keymap';

export interface EqCapabilities {
  bandCount: number;
  minGain: number;
  maxGain: number;
  gainStep: number;
  minFreq: number;
  maxFreq: number;
  minQ: number;
  maxQ: number;
  /** When false only gains are editable (graphic EQ). */
  parametric: boolean;
  filterTypes: FilterType[];
  /** Centre frequencies used for graphic mode / reset. */
  defaultFrequencies: number[];
  defaultQ: number;
}

export interface SettingDescriptor {
  key: string;
  label: string;
  /** Section on the device page ("Audio", "Microphone", "Power", ...). */
  group: string;
  kind: ControlKind;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: SettingOption[];
  default: SettingValue;
  description?: string;
  /** Behaviour inferred rather than confirmed; only sent to hardware in experimental mode. */
  experimental?: boolean;
  /** Visible but not wired to hardware (needs a virtual audio driver etc.). */
  stubbed?: boolean;
  order?: number;
  eq?: EqCapabilities;
  /** Present when kind === 'dpiStages'. */
  dpi?: DpiCapabilities;
  /** Present when kind === 'colorZones'. */
  zones?: ColorZonesCapabilities;
  /** Present when kind === 'keymap'. */
  keymap?: KeymapCapabilities;
  /** 'global' settings are shared by all profiles of a model (e.g. extended range).
   *  'device' settings mirror live OS/device state (e.g. Windows endpoint volume): never stored in
   *  profiles and never re-deployed. */
  scope?: 'profile' | 'global' | 'device';
  /** Never sent during live preview, only on Save (e.g. needs a headset restart). */
  noLiveDeploy?: boolean;
  /** Not rendered as a stand-alone control (driven by another widget). */
  hidden?: boolean;
  /** Text shown in a confirmation dialog before a Save that changes this setting. */
  confirmOnSave?: string;
  /** i18n key of the label (feature templates, `feat.*`). The renderer prefers it over `label` when it exists. */
  labelKey?: string;
  /** i18n key of the description (feature templates, `feat.*`). */
  descriptionKey?: string;
  /** Id of the feature template this descriptor came from (e.g. "mouse.dpi"). */
  feature?: string;
}

export type ConnectionKind = 'usb' | 'wireless' | 'bluetooth' | 'offline' | 'unknown';

export interface DeviceStatus {
  /** Headset reachable (dongle present AND headset powered/linked). */
  connected: boolean;
  connection: ConnectionKind;
  battery: number | null;
  charging: boolean | null;
  /** Driver-specific read-only values (firmware version, mic muted, ...). */
  extra: Record<string, string | number | boolean | null>;
  updatedAt: number;
}

export interface DeviceSummary {
  id: string;
  driverId: string;
  name: string;
  /** Model key used for profiles, e.g. "arctis_nova_3x_wireless". */
  model: string;
  vendorId: number;
  productId: number;
  mock: boolean;
  /** True when the protocol definition is (partly) inferred. */
  experimental: boolean;
  protocolSource: string;
  category: DeviceCategory;
  /** Illustration to show for this device (see DeviceImageKey). */
  imageKey: DeviceImageKey;
  /** Per-product 3D shape params from the device pack, if any. */
  model3d?: Model3D;
  status: DeviceStatus;
  settings: Record<string, SettingValue>;
  descriptors: SettingDescriptor[];
  activeProfileId: string | null;
  lastError: string | null;
}

export interface DeviceEvent {
  deviceId: string;
  type: 'status' | 'setting' | 'button' | 'error' | 'log';
  at: number;
  payload: unknown;
}

export interface SetResult {
  ok: boolean;
  /** Raw reports written (hex), shown in the diagnostics panel. */
  written?: string[];
  error?: string;
  /** Stored but not sent (stubbed / experimental disabled / offline). */
  deferred?: boolean;
  note?: string;
}

export interface Profile {
  id: string;
  name: string;
  model: string;
  settings: Record<string, SettingValue>;
  createdAt: number;
  updatedAt: number;
}

export interface AppRule {
  id: string;
  /** Lower-case executable basename, e.g. "game.exe". */
  exe: string;
  profileId: string;
  enabled: boolean;
}

export interface ProfileStoreData {
  version: 1;
  profiles: Profile[];
  /** model -> profile chosen by the user (used when no app rule matches). */
  defaults: Record<string, string>;
  appRules: AppRule[];
  /** EQ presets saved by the user, per model. */
  userPresets: Record<string, EqPreset[]>;
  /** model -> global device settings shared by all profiles. */
  globals: Record<string, Record<string, SettingValue>>;
}

export interface AppSettings {
  startAtLogin: boolean;
  startMinimized: boolean;
  closeToTray: boolean;
  /** "Simulated devices": show a simulated headset, mouse, keyboard and microphone so the UI works without hardware. */
  mockDevices: boolean;
  /** Allow settings/commands marked "inferred" to be sent to real hardware. */
  experimental: boolean;
  /** Per-vendor opt-in for Razer (VID 0x1532) device writes. Needs `experimental` too. Default off. */
  allowRazerWrites: boolean;
  /** Run driver.js scripts from user-installed device packs (bundled packs are reviewed). Default off. */
  allowUserScripts: boolean;
  /** Switch profiles based on the foreground application (Windows). */
  appSwitching: boolean;
  statusPollMs: number;
  lowBatteryWarning: number;
}

export interface EqPreset {
  id: string;
  name: string;
  category?: string;
  builtIn: boolean;
  bands: EqBand[];
  preamp?: number;
  source?: string;
}

export interface ForegroundInfo {
  exe: string | null;
  pid: number | null;
  title: string | null;
  method: 'win32' | 'unsupported' | 'error';
}

export interface SpecStatus {
  name: string;
  integrated: boolean;
  detail: string;
}

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  userData: string;
  hidAvailable: boolean;
  hidError: string | null;
  foregroundMethod: string;
  protocols: Array<{ id: string; name: string; source: string; experimentalCount: number }>;
  specs: SpecStatus[];
}

export interface AudioFeatureStatus {
  id: string;
  label: string;
  state: 'stubbed';
  reason: string;
}

export interface HidFieldInfo {
  report: 'input' | 'output' | 'feature';
  field: 'value' | 'button';
  usagePage: string;
  usage: string;
  reportId: number;
  linkCollection: number;
  bitSize: number;
  reportCount: number;
  logicalMin: number;
  logicalMax: number;
  absolute: boolean;
}

export interface HidCollectionInfo {
  path: string;
  interface: number;
  usagePage: string | null;
  usage: string | null;
  product: string;
  productString?: string;
  reportLengths?: { input: number; output: number; feature: number };
  reportIds?: number[];
  fields?: HidFieldInfo[];
  collections?: Array<{ index: number; usage: string; usagePage: string; parent: number; type: string }>;
  descriptorNote?: string;
  error?: string;
}

export interface HidDiagnostics {
  vendorId: number;
  productId: number;
  at: number;
  interfaces: HidCollectionInfo[];
  readOnly?: boolean;
  /** Category guessed from HID usage pages (read-only heuristic; null = no match). */
  suggestedCategory?: DeviceCategory | null;
  error?: string;
}

/** One connected USB product (all its HID collections merged), for the "Add a device" page. */
export interface UsbDeviceBrief {
  vendorId: number;
  productId: number;
  manufacturer: string;
  product: string;
  interfaces: number;
  usagePages: string[];
  /** A real (non-simulated) Periphy driver already handles it. */
  supported: boolean;
}

export interface DeviceReportResult {
  /** Folder holding device-report.json, device-report.md and PROMPT-FOR-AI.md. */
  dir: string;
  markdown: string;
  /** "New device" issue form, pre-filled with the model (and the report when it fits in a URL). */
  issueUrl: string;
}

/** Packs in the user's own pack folder (<userData>/devices), for testing a pack without building the app. */
export interface LocalPacksInfo {
  dir: string;
  /** User scripts are allowed (Settings > Experimental commands). */
  scriptsAllowed: boolean;
  packs: Array<{ id: string; name: string; dir: string; usb: string[]; script: boolean; status: 'loaded' | 'rejected' | 'scripts-off'; reason?: string; warnings: string[] }>;
}

export interface AudioEndpoint {
  id: string;
  flow: 'render' | 'capture';
  name: string;
  interfaceName: string;
  devicePath: string;
  volume: number;
  muted: boolean;
  isDefault: boolean;
}
