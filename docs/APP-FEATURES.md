# App-level features

Features that are not tied to one device. Most are modules in `src/main/features/<name>/` (logic, persistence), with the tray wiring in `src/main/tray.ts` and `src/main/tray-menu.ts`; all have typed IPC in `src/shared/ipc.ts`, shared types in `src/shared/app-features.ts`, and a page or panel in the renderer. All are wired by `registerAppFeatures()` (`src/main/features/index.ts`). Configuration lives in `features.json` (`config.ts`); the pages are opened from the app navigation.

Per-device controls and their feature templates are documented in `docs/FEATURES.md`.

Nothing here injects OS input, installs global hooks, or sends data anywhere unless you turn on a feature that says so. There is no telemetry.

## Profiles+ (`profiles-plus/`, page Profiles+)

Works:
- Export a profile to `<name>.periphy-profile.json` and import it (validated, added as a new profile, never overwrites, rules are not enabled automatically).
- Game library scan, read-only: Steam (`libraryfolders.vdf`, `appmanifest_*.acf`), Epic (`ProgramData\Epic\...\Manifests\*.item` plus common install folders). Executables found are offered as one-click app rules (`profiles:setRules`).
- Global hotkeys (Electron `globalShortcut`): next, previous, and direct "accelerator to profile". Registration failures are reported.

Extension points: more launchers (GOG, Battle.net, Xbox) = add a scanner returning `GameEntry[]` in `games.ts`.

## Tray quick actions and action hotkeys (`tray.ts`, `tray-menu.ts`, `hotkeys/`)

The tray menu is built by the pure model `buildTrayMenu()` (`src/main/tray-menu.ts`, unit-tested without Electron) and mapped to a native menu by `AppTray`: connected-device battery summary, profile switch for the active device, microphone mute when the device exposes `input.mute`, lighting on/off when it exposes `lighting.effect`, Open, Settings, start-at-login/app-switching toggles and Quit. Labels are French or English from the system locale (`app.getLocale()`); device actions go through `DeviceManager.set` (`features/device-actions.ts`), so the same preview/write gates apply.

Quick-action global hotkeys (`ActionHotkeyManager`, `src/shared/hotkeys.ts`) bind an accelerator to `cycleProfile`, `mute`, `toggleLighting` or `toggleWindow`, stored in `features.json` under `actionHotkeys` (enabled flag plus id/accelerator/action/enabled bindings). Accelerators are parsed in Electron format, normalised (modifier synonyms, key casing), and rejected when malformed, reserved by the OS (`Alt+F4`, `Super+L`, …), duplicated, or conflicting with the Profiles+ hotkeys. Nothing is registered while the section is disabled; every config change unregisters the previous set and registers the new one, and `dispose()` unregisters on quit. `actionHotkeys:status` reports registered accelerators plus per-binding failures (Settings shows them inline). Windows and Linux use the same `globalShortcut` path.

## Macros (`macros/`, no page in the current app)

Works (main process): data model (key, mouse, delay steps; repeat once, N times, while held, toggle), validation limits (500 steps), JSON storage, dry-run timeline and `macro:<id>` keymap action values (`macros:actions` returns the options; a device `button` event whose keymap binding is `macro:<id>` calls the player). Only `NullMacroPlayer` ships, so Periphy injects no input; the macro page was removed with the Tools menu, so there is no in-app editor today, but the IPC (`macros:list/save/delete/dryRun/play/actions`) and the renderer recorder helper remain.

Extension point: `MacroPlayer` in `macros/model.ts` (`play`, `stop`, `canInject`). Only `NullMacroPlayer` ships; pass your own to `registerAppFeatures({ macroPlayer })`. A real player must release everything it pressed on `stop()` and be opt-in. Keymap controls (`SettingControl.tsx`, owned elsewhere) can list `macros:actions` as extra choices.

## Lighting sync (`lighting/`, page Lighting sync)

Works: one scene (effect, two colours, brightness, speed). "Sync all devices" plans per device from its descriptors (`lighting.effect`, `lighting.color`/`color1`/`color2`, `lighting.brightness`, `lighting.speed`, `lighting.zones`), skips devices without them, scales ranges, matches effect names by alias, and sends through `DeviceManager.set`, so Experimental and vendor write gates apply (results show "saved, not sent").

Ambient screen lighting (`ambient-service.ts`, `ambient:start`/`ambient:stop`/`ambient:state`): off by default. Samples a small `desktopCapturer` thumbnail (BGRA on Windows, RGBA elsewhere) at 1-30 fps, maps each connected device's `lighting.zones` (or `lighting.color`) onto screen rectangles (`zoneRects`), and sends only changed colours through `DeviceManager.set`. Configurable layout (edge/border/grid), brightness, saturation and smoothing; the loop stops when disabled or when the last lit device disconnects. Without a display source it fails closed (no writes).

Audio-reactive lighting (`ambient.audio`, `ambient:audioStart`/`ambient:audioStop`/`ambient:audio-frame`, engine `src/shared/audio-reactive.ts`): off by default and explicit opt-in. The renderer captures system loopback (`getDisplayMedia`, supplied by `session.setDisplayMediaRequestHandler` on Windows) or the default microphone (`getUserMedia`), runs a 2048-point AnalyserNode FFT into 2-64 log-spaced bands with attack/release envelopes, a silence floor and a palette, then sends bounded latest-only colour frames to main. Main resamples each frame to the device's zone count and applies it through the same `DeviceManager.set` path (brightness cap included). Audio mode takes priority over screen mode while enabled; stopping it stops every MediaStream track. Linux has no loopback audio, so system capture fails with a clear message and the microphone source remains available. No telemetry.

Extension point: optional OpenRGB SDK client (`openrgb.ts`, TCP 6742, protocol version 3), written from the public protocol documentation; no OpenRGB code is used (see `docs/SOURCES.md`). It lists controllers and paints all LEDs one colour. Disabled by default (Lighting page toggle). Not done: per-zone/per-mode control, device list updates, server launch.

## Notifications and OSD (`osd/`, Settings > Notifications)

Works: frameless, transparent, always-on-top, click-through, non-focusable window (`window.ts`) showing profile switches, DPI stage changes, low battery, fully charged and mic mute/unmute, derived by diffing device lists (`events.ts`). Low/critical battery alerts come from `battery/health.ts` (one per discharge cycle, hysteresis, snooze, per-device disable); the differ covers the remaining kinds. Configurable: on/off, per event, position, duration, opacity, test button. The view is `#osd` in the renderer bundle.

## Battery centre (`battery/`, page Batteries)

Works: all devices with level, charging, 24 h history (in memory, saved to `battery-history.json`, one point per change or 5 min), derived stats (min/max/avg, discharge rate, time to empty, last charge/full, inferred charge cycles). `battery:get` returns history and stats; `battery:snooze` suppresses alerts for a device (persisted in `features.json`). Per-device alert settings (enable, low, critical, hysteresis, snooze) live in `features.json` (`batteryHealth`), seeded from the legacy `batteryThresholds` / Settings low-battery warning.

## HID report capture (`src/main/system/hid-capture.ts`)

Off by default. `capture:start`/`stop`/`clear`/`export`/`import`/`snapshot`/`analyze` expose an in-memory ring buffer (default 5000 reports / 4 MB, hard ceilings enforced) of reports crossing the central node-hid transport. `src/main/devices/hid.ts` instruments every `HIDAsync.open` handle (out/feature/in, `data` events) through `recordHidReport`; recording is a no-op while stopped and can never throw into a device path. Exports are redacted (paths, serial-like tokens) and `snapshot` includes the analyzer summary.

## Integrations (`integrations/`, page Integrations)

Works: local HTTP event API, off by default, 127.0.0.1, random port in `integration-port.txt`, bearer token. See `docs/INTEGRATIONS.md`.

OBS WebSocket and Discord rich presence are wired through `IntegrationController` (`integrations/controller.ts`, `integrations/runtime.ts`): OBS scenes per game/profile, a mute source, optional idle scene; Discord activity templates and buttons. Clients connect/disconnect as the `features.json` config changes, transport reconnects call `controller.refresh()`, and status is exposed by `integrations:status`. Endpoints are fixed (`ws://127.0.0.1:4455`, Discord's standard IPC paths): no URL/socket overrides are accepted. The legacy `PresenceProvider` extension point remains; the legacy `presence` status field mirrors the Discord transport.

Outbound webhooks and Home Assistant live in `integrations/bridge.ts` with the transport-free engines `integrations/webhooks.ts` (HMAC signing, retries/backoff, timeout, event selection) and `integrations/home-assistant.ts` (REST state publishing, `GET /api/` test, entity mapping). The bridge subscribes to device, profile, lighting, microphone, battery and feature-section changes, debounces bursts, and is reconciled on every config change; `integrations:testWebhook`/`integrations:testHomeAssistant` exercise the configured receivers without exposing tokens. `GET /v1/state` and `POST /v1/service` accept Home Assistant `rest_command` calls through the same bearer-token API. See `docs/INTEGRATIONS.md`.

## App settings (Settings)

- Language: auto / Français / English (`setLangPref`). The tray menu follows the system locale (`app.getLocale()`), not this preference.
- Start minimized and tray: already present.
- Updates (`updates/updater.ts`, fallback `updates/check.ts`): `autoUpdate` is on by default. Packaged installer and AppImage builds check GitHub Releases 20 s after start and every 6 hours, download in the background and install on quit; the portable exe, `.deb` and development runs only query the public releases API and link to the download. No other host is contacted and the setting can be turned off.
- Privacy: states that there is no telemetry.
