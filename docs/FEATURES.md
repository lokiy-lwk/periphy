# Per-device features and Periphy templates

Every user-facing per-device feature the big vendor apps offer, which app has it, and the Periphy
**feature template** that models it. App-level features (profiles, lighting sync, OSD, integrations, updates…)
are documented in `docs/APP-FEATURES.md`. A device pack opts in to templates from `device.json`; the template
expands to standard settings (standard keys, labels, groups, kinds, defaults, limits), so the UI is complete
before the bytes are known.

Vendor columns: **RZ** Razer Synapse, **LG** Logitech G HUB, **SS** SteelSeries GG, **CS** Corsair iCUE,
**AS** ASUS Armoury Crate, **HX** HyperX NGENUITY, **WT** Wooting Wootility. A dash means the app does not
(or not clearly) offer it.

Status values:

- **template**: a template exists and renders with the existing controls. Until `protocol.json` maps the key it is shown as "Stored only".
- **template, mapped (Nova 3X)**: a template exists and a bundled pack maps it to bytes (still experimental: inferred).
- **template, software**: the feature is done in software (virtual audio driver or OS), so it stays stored-only for now.
- **planned**: needs a control or engine part that does not exist yet (no template; noted in the last column).

Sources: vendor product and help pages, release notes and a few reviews. Feature availability varies by
product, so a vendor mark means "at least one device exposes it in that app". Marks for iCUE, Armoury Crate and
NGENUITY come from general knowledge of those apps (a web search returned no usable pages for them), so treat them as likely, not confirmed.
Checked against public pages: Razer Synapse 4 release notes (lift-off/landing distance, 2000 Hz dongle polling,
Snap Tap, Rapid Trigger, Hypershift, sidetone), Wooting help and changelog pages (per-key actuation 0.1–4.0 mm,
Rapid Trigger, continuous Rapid Trigger, SOCD modes), SteelSeries GG release notes (Sonar five-channel mix).

## Headset (21)

| Feature | RZ | LG | SS | CS | AS | HX | WT | Template id | Status |
|---|---|---|---|---|---|---|---|---|---|
| Equalizer (graphic or parametric) | x | x | x | x | x | x | - | `headset.eq` | template, mapped (Nova 3X) |
| Sidetone / mic monitoring | x | x | x | x | x | x | - | `headset.sidetone`, `mic.monitor` | template, mapped (Nova 3X); Kraken |
| Mic gain / volume | x | x | x | x | x | x | - | `headset.micGain`, `mic.gain` | template, mapped (Nova 3X) |
| Noise gate | x | x | x | x | x | x | - | `mic.noiseGate` | template, software |
| ANC / transparency | x | x | x | x | - | x | - | `headset.anc` | template |
| ChatMix / game-chat balance | x | x | x | x | - | x | - | `headset.chatMix` | template |
| Auto power-off | x | x | x | x | x | x | - | `power.autoOff` | template, mapped (Nova 3X); Kraken |
| Battery level and low-battery | x | x | x | x | x | x | - | `status.battery`, `power.lowBattery` | template (status shown by the battery gauge) |
| Spatial audio / virtual surround | x | x | x | x | x | x | - | `headset.spatialAudio` | template, software (Kraken stub) |
| Mic mute LED behaviour | x | x | x | x | - | x | - | `mic.led` | template |
| Mic mute | x | x | x | x | x | x | - | `mic.mute` | template |
| Volume limiter | - | x | x | - | - | x | - | `headset.volumeLimiter` | template (Nova 3X, unmapped) |
| Wireless mode / extended range | x | x | x | x | - | x | - | `headset.wirelessMode`, `headset.extendedRange` | template (Nova 3X, unmapped) |
| Haptics (intensity) | x | - | - | - | - | - | - | `headset.haptics` | template (Kraken, experimental) |
| RGB lighting | x | x | x | x | x | x | - | `lighting.rgb`, `lighting.zones` | template (Kraken, experimental) |
| Noise suppression (AI) | x | x | x | x | x | x | - | `mic.noiseSuppression` | template, software |
| Mic compressor / limiter / high-pass | - | x | x | x | - | x | - | `mic.compressor`, `mic.limiter`, `mic.highPass` | template, software |
| Voice effects / voice changer | x | x | x | x | - | - | - | - | planned (needs a real-time audio engine) |
| Per-app mixer / Sonar-style channels | - | - | x | x | - | - | - | - | planned (virtual audio driver, see `docs/virtual-audio.md`) |
| Surround speaker angles / room | x | - | - | - | - | - | - | - | planned |
| Cross-device lighting sync | x | x | x | x | x | x | - | - | planned (app-level, not per device) |

## Mouse (19)

| Feature | RZ | LG | SS | CS | AS | HX | WT | Template id | Status |
|---|---|---|---|---|---|---|---|---|---|
| DPI stages (value, colour) | x | x | x | x | x | x | - | `mouse.dpi` | template |
| Polling rate | x | x | x | x | x | x | - | `mouse.pollingRate` | template |
| Lift-off distance | x | x | - | x | x | - | - | `mouse.liftOff` | template; mapped (Logitech HID++ 0x2202 HERO 2, Razer class 0x0B Viper V3 Pro) |
| Angle snapping | x | x | x | x | x | x | - | `mouse.angleSnapping` | template (Solaar defines 0x2230 but neither it nor libratbag documents command bytes) |
| Button debounce | x | x | - | x | x | - | - | `mouse.debounce` | template; mapped for SinoWealth (command 0x1a); no HID++ or Razer command documented |
| Motion sync | x | x | - | - | x | - | - | `mouse.motionSync` | template |
| Button remap | x | x | x | x | x | x | - | `mouse.buttons` | template (stored only) |
| Macros | x | x | x | x | x | x | - | `mouse.macros` | template (placeholder; recording planned) |
| Onboard profiles / memory | x | x | x | x | x | x | - | `device.onboardProfiles`, `device.onboardMemory` | template |
| Surface calibration / tuning | x | x | - | x | x | - | - | `mouse.surfaceCalibration` | template (action) |
| Battery level | x | x | x | x | x | x | - | `status.battery` | template |
| Sleep timer | x | x | x | x | x | x | - | `power.sleep` | template |
| Low-battery lighting dim | x | x | x | x | x | - | - | `power.lowBattery` | template |
| RGB effects and zones | x | x | x | x | x | x | - | `lighting.rgb`, `lighting.zones` | template |
| Lighting off after idle | x | x | x | x | x | x | - | `power.lightingSleep` | template |
| Firmware version (read only) | x | x | x | x | x | x | x | `status.firmware` | template (read only; never updates) |
| Sensitivity matcher / DPI conversion | x | x | - | - | - | - | - | - | planned (app-level tool) |
| Hypershift / secondary layer | x | - | - | - | - | - | - | - | planned (needs keymap layers) |
| Scroll wheel mode / speed | x | x | x | x | x | - | - | - | planned |

## Keyboard (19)

| Feature | RZ | LG | SS | CS | AS | HX | WT | Template id | Status |
|---|---|---|---|---|---|---|---|---|---|
| RGB effects | x | x | x | x | x | x | x | `lighting.rgb` | template |
| Per-key RGB | x | x | x | x | x | x | x | `lighting.perKey` | template (row groups by default; a pack lists real keys) |
| Zone lighting | x | x | x | x | x | x | - | `lighting.zones` | template |
| Brightness and speed | x | x | x | x | x | x | x | `lighting.rgb` (`brightness`, `speed`) | template |
| Game mode (Windows key lock) | x | x | x | x | x | x | x | `keyboard.gameMode` | template |
| Key remap | x | x | x | x | x | x | x | `keyboard.keyRemap` | template (stored only) |
| Macros | x | x | x | x | x | x | - | `keyboard.macros` | template (placeholder) |
| Actuation point (analog / Hall effect) | x | - | x | x | - | - | x | `keyboard.actuation` | template |
| Rapid trigger | x | - | x | x | - | - | x | `keyboard.rapidTrigger` | template |
| SOCD / Snap Tap | x | - | x | - | - | - | x | `keyboard.socd` | template |
| Polling rate | x | x | x | x | x | x | x | `keyboard.pollingRate` | template |
| Onboard profiles / memory | x | x | x | x | x | x | x | `device.onboardProfiles`, `device.onboardMemory` | template |
| Media keys / OLED display | x | x | x | x | x | - | - | `keyboard.display` | template |
| Wrist-rest lighting | x | - | - | x | - | - | - | `lighting.wristRest` | template |
| Lighting off after idle | x | x | x | x | x | x | x | `power.lightingSleep` | template |
| Battery level (wireless) | x | x | x | x | x | x | x | `status.battery` | template |
| Firmware version (read only) | x | x | x | x | x | x | x | `status.firmware` | template (read only) |
| Per-key actuation / continuous rapid trigger | - | - | - | - | - | - | x | - | planned (needs a per-key value control) |
| Dual-stage actuation, Hypershift layers | x | - | - | - | - | - | x | - | planned (layers) |

## Microphone (11)

| Feature | RZ | LG | SS | CS | AS | HX | WT | Template id | Status |
|---|---|---|---|---|---|---|---|---|---|
| Gain | x | x | x | x | - | x | - | `mic.gain` | template |
| Headphone monitoring / mix | x | x | x | x | - | x | - | `mic.monitor` | template |
| Pickup pattern | x | x | - | x | - | x | - | `mic.pattern` | template |
| High-pass filter | x | x | x | x | - | - | - | `mic.highPass` | template, software |
| Noise gate | x | x | x | x | - | x | - | `mic.noiseGate` | template, software |
| Noise suppression | x | x | x | x | - | - | - | `mic.noiseSuppression` | template, software |
| Compressor | x | x | x | x | - | - | - | `mic.compressor` | template, software |
| Limiter | x | x | x | x | - | - | - | `mic.limiter` | template, software |
| Mute and mute LED | x | x | x | x | - | x | - | `mic.mute`, `mic.led` | template |
| RGB lighting | x | x | x | x | - | x | - | `lighting.rgb` | template |
| Voice effects (Blue VO!CE style) | - | x | - | - | - | - | - | - | planned (audio engine) |

## Generic, all categories (7)

| Feature | RZ | LG | SS | CS | AS | HX | WT | Template id | Status |
|---|---|---|---|---|---|---|---|---|---|
| Firmware version (read only) | x | x | x | x | x | x | x | `status.firmware` | template (read only; updating is never offered) |
| Battery level | x | x | x | x | x | x | x | `status.battery` | template |
| Sleep / auto power-off | x | x | x | x | x | x | - | `power.sleep`, `power.autoOff` | template |
| Device name | - | x | x | x | - | - | - | `device.name` | template (read only for now) |
| Onboard memory | x | x | x | x | x | x | x | `device.onboardMemory`, `device.onboardProfiles` | template |
| Lighting off after idle | x | x | x | x | x | x | x | `power.lightingSleep` | template |
| Factory reset | x | x | x | x | x | x | x | (action `restoreFactorySettings`, already in protocol) | existing |

The counts above are the rows per section: headset 21, mouse 19, keyboard 19, microphone 11, generic 7 (77 rows).
`npm test` keeps the template list and these docs in step (every template id must appear in this file).

## Template reference

A template id is `<area>.<name>`. "Keys" are the standard setting keys it produces (the keys stored in
profiles). Every template also accepts the universal params `overrides`, `experimental` and `stubbed`.

| Template | Categories | Keys | Params |
|---|---|---|---|
| `headset.eq` | headset | `eq` | bandCount, minGain, maxGain, gainStep, minFreq, maxFreq, minQ, maxQ, parametric, defaultFrequencies, defaultQ |
| `headset.sidetone` | headset | `sidetone` | min, max, step, default, unit |
| `headset.micGain` | headset | `micVolume` | min, max, step, default, unit |
| `headset.anc` | headset | `anc`, `ancLevel` | options, default, level, levelMax |
| `headset.chatMix` | headset | `chatMix` | min, max, default |
| `headset.spatialAudio` | headset | `spatialAudio` | options, default |
| `headset.volumeLimiter` | headset | `volumeLimiter` | default |
| `headset.wirelessMode` | headset | `wirelessMode` | options, default |
| `headset.extendedRange` | headset | `extendedRange` | default |
| `headset.haptics` | headset | `haptics`, `hapticIntensity` | intensity, intensityOptions |
| `mic.gain` | microphone, headset | `input.gain` | min, max, step, default, unit |
| `mic.mute` | microphone, headset | `input.mute` | |
| `mic.pattern` | microphone | `input.pattern` | options, default |
| `mic.monitor` | microphone, headset | `monitor.enabled`, `monitor.level`, `monitor.mix` | mix, default, level |
| `mic.highPass` | microphone, headset | `filter.highPass` | options |
| `mic.noiseGate` | microphone, headset | `filter.noiseGate`, `filter.gateThreshold` | min, max, default |
| `mic.noiseSuppression` | microphone, headset | `filter.noiseSuppression` | |
| `mic.compressor` | microphone, headset | `filter.compressor`, `filter.compThreshold`, `filter.compRatio` | maxRatio |
| `mic.limiter` | microphone, headset | `filter.limiter` | |
| `mic.led` | microphone, headset | `micLed` | options, default |
| `mouse.dpi` | mouse | `dpi` | min, max, step, minStages, maxStages, colors, stages, active |
| `mouse.pollingRate` | mouse | `pollingRate` | rates, default |
| `mouse.liftOff` | mouse | `liftOff` | options, default |
| `mouse.angleSnapping` | mouse | `angleSnapping` | |
| `mouse.debounce` | mouse | `debounce` | max, default |
| `mouse.motionSync` | mouse | `motionSync` | default |
| `mouse.surfaceCalibration` | mouse | `action:calibrateSurface` | |
| `mouse.buttons` | mouse | `buttons` | inputs, actions |
| `mouse.macros` | mouse | `macros` | inputs, actions |
| `keyboard.pollingRate` | keyboard | `pollingRate` | rates, default |
| `keyboard.keyRemap` | keyboard | `keys.remap` | inputs, actions |
| `keyboard.macros` | keyboard | `keys.macros` | inputs, actions |
| `keyboard.gameMode` | keyboard | `keys.gameMode` | |
| `keyboard.actuation` | keyboard | `actuation` | min, max, step, default |
| `keyboard.rapidTrigger` | keyboard | `rapidTrigger`, `rapidTrigger.sensitivity` | sensitivity, maxSensitivity |
| `keyboard.socd` | keyboard | `socd` | options, default |
| `keyboard.display` | keyboard | `display.mode`, `display.brightness` | options, brightness |
| `lighting.rgb` | any | `lighting.effect`, `lighting.color`, `lighting.color1`, `lighting.color2`, `lighting.brightness`, `lighting.speed` | effects, default, colors (0, 1, 2), brightness, speed, defaultColor, defaultColor2 |
| `lighting.zones` | any | `lighting.zones` | zones, layout, defaultColor |
| `lighting.perKey` | keyboard | `lighting.perKey` | zones, defaultColor |
| `lighting.wristRest` | keyboard | `lighting.wristRest` | defaultColor |
| `power.autoOff` | any | `power.autoOff` | options, default |
| `power.sleep` | mouse, keyboard | `power.sleep` | options, default |
| `power.lightingSleep` | any | `power.lightingSleep` | options, default |
| `power.lowBattery` | mouse, keyboard, headset | `power.lowBattery` | min, max, default |
| `status.battery` | any | `status.battery` (hidden) | |
| `status.firmware` | any | `status.firmware` (read only) | |
| `device.name` | any | `status.deviceName` (read only) | |
| `device.onboardMemory` | mouse, keyboard, headset | `onboard.enabled` | default |
| `device.onboardProfiles` | mouse, keyboard | `onboard.profile` | slots |

Authoritative definitions (including parameter limits) live in `src/shared/features/templates.ts`.

## How a pack uses a template

```jsonc
// device.json
"features": [
  { "id": "mouse.dpi", "params": { "max": 26000 } },
  { "id": "mouse.pollingRate", "params": { "rates": [125, 500, 1000, 4000] } },
  { "id": "headset.sidetone", "params": { "max": 10, "default": 3 } },
  { "id": "power.autoOff", "params": {
      "options": [{ "value": 0, "label": "Never" }, { "value": 15, "label": "15 minutes" }],
      "overrides": { "power.autoOff": { "key": "inactivityTimer" } } } }
]
```

```jsonc
// protocol.json: only the mapping; label, group, kind, range and default come from the template
{ "key": "sidetone", "write": [{ "bytes": [57, "{value}"], "transform": { "type": "identity", "clamp": [0, 10] } }], "inferred": true }
```

Rules:

- A protocol setting with the same key overrides the template's metadata **only in the fields it sets**; every field it leaves out comes from the template.
- A template key without a protocol mapping is shown as **Stored only** (stubbed); `npm run validate:devices` warns about it.
- A template key whose protocol setting has a different `kind` is an error.
- `params.overrides` patches single descriptors by their standard key (`key`, `label`, `description`, `group`, `order`, `default`, `min`, `max`, `step`, `unit`, `options`, `experimental`, `stubbed`, `hidden`, `scope`, `noLiveDeploy`, `confirmOnSave`). Use `key` to keep a key that profiles already store (as the Nova 3X pack does for `inactivityTimer`).
- Overriding `label` or `description` drops the translated `feat.*` text for that field.
- Templates never add writes. Experimental gating, clamping, the per-vendor gates (for example Razer) and the ban on firmware, bootloader, DFU and flash commands are unchanged. Firmware version is read only.
- Writing structured values (`dpiStages`, `colorZones`, `keymap`) to hardware needs engine support that does not exist yet, so those templates stay stored only.
