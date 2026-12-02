# Device categories: contract for the renderer

Source of truth: `src/shared/types.ts` (types) and `src/shared/categories.ts` (constants and type guards).
The renderer may import both. Nothing here changes IPC channels: everything arrives on the existing
`DeviceSummary` objects (`devices:list`, `devices:changed`) and is written with the existing
`devices:set` / `profiles:save` calls.

## 1. DeviceSummary additions

```ts
type DeviceCategory = 'headset' | 'mouse' | 'keyboard' | 'microphone' | 'controller';
type DeviceImageKey = 'headset-over-ear' | 'mouse' | 'keyboard-full' | 'keyboard-tkl' | 'mic-usb' | 'gamepad' | 'generic';

interface DeviceSummary {
  // ...existing fields...
  category: DeviceCategory;   // always present
  imageKey: DeviceImageKey;   // always present; pick an original illustration for it
}
```

- Nova 3X (real and simulated) and the Kraken V3 Pro are `headset` / `headset-over-ear`.
- Treat an unknown `imageKey` string as `'generic'` (new keys may be added later).
- `CATEGORY_LABELS[category]` gives "Headset", "Mouse", "Keyboard", "Microphone";
  `CATEGORY_LABELS_PLURAL` gives "Headsets", "Mice", ... for list sections.
- `CATEGORY_ORDER` = `['headset', 'mouse', 'keyboard', 'microphone', 'controller']` for grouping the device list.

## 2. Groups (sections on the device page)

`SettingDescriptor.group` is a plain string. `CATEGORY_GROUPS[category]` lists the recommended
section order; render any group not in the list after them, in first-seen order. Within a group
sort by `order` (missing = 0), then by array order.

| Category   | Groups, in order |
|------------|------------------|
| headset    | Audio, Equalizer, Microphone, Power, Haptics, Lighting, Wireless |
| mouse      | Performance, Buttons, Lighting, Power |
| keyboard   | Lighting, Keys, Performance, Power |
| microphone | Input, Filters, Lighting |
| controller | Lighting, Haptics, Power |

Generic trailing groups that any category can have: `Device`, `Factory reset` (actions).
`Audio` is the Windows endpoint volume/mute group that USB-audio headsets already had.

## 3. Existing control kinds (unchanged)

`slider`, `toggle`, `select`, `eq`, `action`, `readonly`, `color` ('#rrggbb').
Flags still apply to every kind: `experimental`, `stubbed`, `hidden`, `scope`, `noLiveDeploy`,
`confirmOnSave`.

## 4. New control kinds

`SettingValue` is now `number | boolean | string | EqState | DpiStagesValue | ColorZonesValue | KeymapValue`.
Use the guards in `categories.ts` (`isEqState`, `isDpiStages`, `isColorZones`, `isKeymap`) rather
than `typeof`. Always send a complete new object (never mutate the object you received).
The main process sanitises every value it receives (clamps numbers, drops unknown ids, fixes the
active index), so the UI does not need to be the last line of defence, but it should respect the
limits so what the user sees matches what is stored.

### 4.1 `dpiStages` (mouse, group Performance)

```ts
interface DpiStage { dpi: number; color: string }          // color '#rrggbb'
interface DpiStagesValue { stages: DpiStage[]; active: number } // active = 0-based index into stages
interface DpiCapabilities {
  min: number; max: number; step: number;  // e.g. 100 / 26000 / 50
  minStages: number; maxStages: number;    // e.g. 1 / 5
  colors: boolean;                          // false = hide the per-stage colour swatch
}
descriptor.dpi: DpiCapabilities            // present when kind === 'dpiStages'
```

UI: a row of stage chips (DPI number + colour swatch). Click a chip to make it the active stage;
edit its DPI (slider or number input snapped to `step`, within `[min, max]`) and colour; add a
stage (up to `maxStages`) and remove one (down to `minStages`). Removing the active stage moves
`active` to the previous stage. Stage order is the order the mouse cycles through.
Server rules: dpi rounded to `step` and clamped; colours must be `#rrggbb` (bad ones become
`#ffffff`); stage count clamped to `[minStages, maxStages]`; `active` clamped into range.

### 4.2 `colorZones` (keyboard Lighting; usable by any category)

```ts
interface ColorZone { id: string; label: string }
interface ColorZonesValue { zones: Record<string, string> }  // zone id -> '#rrggbb'
interface ColorZonesCapabilities { zones: ColorZone[]; layout?: 'row' | 'keyboard' }
descriptor.zones: ColorZonesCapabilities  // present when kind === 'colorZones'
```

UI: one swatch per zone in `zones` order, each opening a colour picker. `layout: 'keyboard'` means
the zones are left-to-right regions of a keyboard; drawing them over the keyboard illustration is
nice but a row of labelled swatches is fine. Zones missing from the value use `#ffffff`.
Server rules: unknown zone ids are dropped, invalid colours are replaced by the default's colour.
The descriptor's `description` says when per-zone colours apply (e.g. only with effect "Static").

### 4.3 `keymap` (mouse Buttons, keyboard Keys) - stubbed placeholder

```ts
interface KeyBinding { input: string; action: string }     // input id -> action value
interface KeymapValue { bindings: KeyBinding[] }
interface KeymapCapabilities {
  inputs: SettingOption[];   // the physical buttons/keys that can be remapped
  actions: SettingOption[];  // what they can do ('default' = factory behaviour)
  macros?: boolean;          // true = this is the macro editor placeholder
}
descriptor.keymap: KeymapCapabilities  // present when kind === 'keymap'
```

UI: a list with one row per `inputs` entry and a select of `actions` for it. Inputs without a
binding are `'default'`. Every keymap descriptor currently has `stubbed: true`: show it, let the
user edit it (it is saved in the profile), and show the usual "not sent to the device yet"
treatment. When `macros` is true show it as a "Macros (coming later)" panel; the `actions` are
macro slots and recording is not implemented.
Server rules: bindings for unknown inputs or with unknown actions are dropped; one binding per input
(last wins).

## 5. Descriptor reference per simulated device

All simulated devices have `mock: true`, ids starting with `mock:`, and appear only while
`AppSettings.mockDevices` is on. The setting key is unchanged; please relabel the toggle in
Settings to **"Simulated devices"** with a description like "Show simulated headset, mouse,
keyboard and microphone so you can try every screen without hardware."

### Vector M1 (simulated) - `mouse`, imageKey `mouse`, wireless, battery in `status.battery`
| key | group | kind | notes |
|-----|-------|------|-------|
| `dpi` | Performance | dpiStages | 100-26000 step 50, 1-5 stages, colours on; default 400/800/1600/3200 active 1 |
| `pollingRate` | Performance | select | 125, 250, 500, 1000, 2000, 4000, 8000 (unit Hz); 2000+ marked `experimental` with description "Wireless dongle only" |
| `liftOff` | Performance | select | 1 / 2 / 3 (unit mm) |
| `angleSnapping` | Performance | toggle | |
| `buttons` | Buttons | keymap | stubbed; inputs left, right, middle, back, forward, dpiUp, dpiDown |
| `lighting.effect` | Lighting | select | off, static, breathing, spectrum, dpi (follow DPI stage colour) |
| `lighting.color` | Lighting | color | |
| `lighting.brightness` | Lighting | slider | 0-100 % step 5 |
| `power.sleep` | Power | select | 60, 120, 300, 600, 900 s |
| `power.lowBattery` | Power | slider | 5-30 % step 5 (lighting dims below this) |

Status `extra`: `firmware`, `dongle: 'linked'`, `activeDpi` (number), `chargeState` (derived as for headsets).

### Slate K1 (simulated) - `keyboard`, imageKey `keyboard-tkl`, USB, no battery
| key | group | kind | notes |
|-----|-------|------|-------|
| `lighting.effect` | Lighting | select | off, static, breathing, wave, reactive, zones |
| `lighting.color1` / `lighting.color2` | Lighting | color | |
| `lighting.brightness` | Lighting | slider | 0-100 % step 5 |
| `lighting.speed` | Lighting | slider | 1-10 |
| `lighting.zones` | Lighting | colorZones | 5 zones (`layout: 'keyboard'`): left, alpha-left, alpha-right, nav, arrows; used by effect "zones" |
| `keys.remap` | Keys | keymap | stubbed; inputs caps, lwin, rwin, menu, f1-f12 subset... |
| `keys.macros` | Keys | keymap | stubbed, `macros: true`; inputs M1-M5, actions macro slots |
| `keys.gameMode` | Keys | toggle | disables the Windows key |
| `pollingRate` | Performance | select | 125-8000 Hz |
| `actuation` | Performance | slider | 0.1-4.0 mm step 0.1 (magnetic switches); `experimental` |
| `rapidTrigger` | Performance | toggle | `experimental` |
| `power.lightingSleep` | Power | select | never, 1, 5, 10, 15 min (values in seconds, 0 = never) |

Status `extra`: `firmware`, `layout: 'ANSI TKL'`, `capsLock` (boolean).

### Pillar Mic (simulated) - `microphone`, imageKey `mic-usb`, USB, no battery
| key | group | kind | notes |
|-----|-------|------|-------|
| `input.gain` | Input | slider | 0-36 dB step 1 |
| `input.mute` | Input | toggle | mirrors `status.extra.micMuted` |
| `input.pattern` | Input | select | cardioid, omni, figure8, stereo |
| `monitor.enabled` | Input | toggle | headphone monitoring |
| `monitor.level` | Input | slider | 0-100 % (sidetone) |
| `monitor.mix` | Input | slider | 0-100 % mic vs PC playback |
| `filter.highPass` | Filters | select | stubbed; off, 80, 120 Hz |
| `filter.noiseGate` | Filters | toggle | stubbed |
| `filter.gateThreshold` | Filters | slider | stubbed; -80..-20 dB |
| `lighting.effect` | Lighting | select | off, static, breathing, meter (level meter), muteOnly |
| `lighting.color` | Lighting | color | |
| `lighting.brightness` | Lighting | slider | 0-100 % |

Status `extra`: `firmware`, `sampleRate: '48 kHz'`, `bitDepth: '24-bit'`, `micMuted`, `inputLevel`
(0-100, changes every few seconds so a level meter can be designed).

### Arctis Nova 3X (simulated) - `headset`, imageKey `headset-over-ear`
Unchanged.

## 6. Unknown hardware

`detectCategory(interfaces)` (main process, read-only) maps HID usage page/usage to a category:
0x01/0x02 mouse, 0x01/0x06 keyboard, telephony page 0x0B headset. It only labels; it never opens
or writes to the device. `HidDiagnostics.suggestedCategory` carries the result to the diagnostics
panel (`null` when nothing matched).

## 6. Feature templates (`src/shared/features/`)

Descriptors can come from feature templates (see `docs/FEATURES.md`). They add three optional fields to
`SettingDescriptor`: `feature` (template id), `labelKey` and `descriptionKey` (`feat.*` i18n keys).
`SettingControl` shows the translated text when the key exists in the current language and falls back to
`label` / `description` otherwise (a pack that overrides the text drops the key). No new control kind was
needed: every template uses `slider`, `toggle`, `select`, `color`, `eq`, `dpiStages`, `colorZones`, `keymap`,
`action` or `readonly`. A control kind a build does not know (a newer pack) is shown by `SettingControl`
as a read-only value instead of disappearing. Templates without a protocol mapping arrive with
`stubbed: true` ("Stored only"). `status.battery` is `hidden` (the battery gauge shows it); `status.*`
and `device.name` are `readonly` with `scope: 'device'`.
