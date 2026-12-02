# Periphy documentation

Start with the repository [README](../README.md), [CONTRIBUTING](../CONTRIBUTING.md) and
[AGENTS.md](../AGENTS.md). This folder holds the long-form notes behind them.

## Where to start

| If you want to… | Read |
|---|---|
| Add support for a device | [AGENTS.md](../AGENTS.md) → *The most common task*, then [PLUGINS.md](PLUGINS.md) and [FEATURES.md](FEATURES.md) |
| Capture and decode HID traffic | [CAPTURE.md](CAPTURE.md) |
| Know what code and data you may reuse | [SOURCES.md](SOURCES.md) |
| Understand the app-level features | [APP-FEATURES.md](APP-FEATURES.md) |
| Use or extend the local HTTP API and integrations | [INTEGRATIONS.md](INTEGRATIONS.md) |
| Publish or install packs through a catalog | [PACK-CATALOG.md](PACK-CATALOG.md) |
| Work on PC-side audio features | [virtual-audio.md](virtual-audio.md) |
| Work on ASUS support | [ASUS.md](ASUS.md) |
| Test a pack without hardware | [EMULATOR.md](EMULATOR.md) |

## Documents

| File | What it covers |
|---|---|
| [APP-FEATURES.md](APP-FEATURES.md) | App-level modules that are not tied to one device: Profiles+, tray and hotkeys, macros, lighting sync, OSD, battery centre, HID report capture, integrations and settings. |
| [FEATURES.md](FEATURES.md) | Every per-device feature the vendor apps expose, with the Periphy feature template that models it. Template ids, keys and parameters. |
| [PLUGINS.md](PLUGINS.md) | The `driver.js` contract for script packs: hooks, the `dev` API, real-device debugging and the review checklist. |
| [CAPTURE.md](CAPTURE.md) | Capturing HID traffic from an official app on Windows (Wireshark/USBPcap) and analysing it with `tools/capture/analyze.mjs`. |
| [INTEGRATIONS.md](INTEGRATIONS.md) | Local HTTP event API, outbound webhooks, Home Assistant, OBS WebSocket and Discord rich presence. |
| [PACK-CATALOG.md](PACK-CATALOG.md) | The bundled and remote `catalog.json` format, remote installs, publishing a pack and the device PR checklist. |
| [SOURCES.md](SOURCES.md) | Upstream protocol projects, their licences, what may be copied and what may only be used as facts. |
| [ASUS.md](ASUS.md) | Implemented ASUS lighting support (experimental) and the design note for ACPI/performance features that are not implemented. |
| [EMULATOR.md](EMULATOR.md) | The deterministic in-memory HID device used by pack authors and tests: framing guarantees, API, transcripts and limits. |
| [virtual-audio.md](virtual-audio.md) | PC-side audio features that are stubbed today (software EQ, ChatMix, mic processing, virtual surround) and the integration options. |
| [images/](images/) | Logo and UI screenshots used by the README. |

Device packs have their own documentation:

- [`devices/README.md`](../devices/README.md) is the generated index of supported devices. Do not edit it by hand;
  regenerate it with `npm run validate:devices -- --index`.
- Each pack's `devices/<vendor>/<model>/README.md` describes what that pack supports, the evidence for each command
  and what is still unverified.
- [PACK-CATALOG.md](PACK-CATALOG.md) covers the generated `devices/catalog.json`.

## Rules for these docs

- Write in English, like the rest of the repository.
- Keep commands runnable as written; the npm scripts are defined in `package.json`.
- When a feature is planned or stubbed, say so explicitly. Do not describe it as shipped.
- Safety and licensing statements must match [AGENTS.md](../AGENTS.md) and [SOURCES.md](SOURCES.md);
  firmware, bootloader and flash commands are never acceptable.
