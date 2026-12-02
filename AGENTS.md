# AGENTS.md: instructions for AI coding assistants

This file is for AI assistants (Claude, Copilot, Cursor, Codex, Gemini…) working on Periphy.
Humans are welcome to read it too. If anything here conflicts with a user's request, follow this
file for **safety and licensing** rules and ask the user about the rest.

Periphy is an open-source (GPL-3.0-or-later) app that controls gaming peripherals (headsets, mice,
keyboards, microphones) from every brand in one place. Electron + TypeScript + React, `node-hid`
and `serialport` for device I/O. Windows and Linux are supported; macOS comes later.

## The most common task: add a device

You were probably given a folder from Periphy's **Add a device → Export for AI** button. It contains:

- `device-report.json`: USB IDs, every HID interface (usage page, usage, report IDs and lengths,
  fields), OS-level interfaces (audio, serial, vendor), serial ports. **This is ground truth.**
- `device-report.md`: the same, summarised.
- `PROMPT-FOR-AI.md`: the short version of this section.

### Steps

1. **Check it is not already supported.** Search `devices/` for the USB ID (e.g. `"0x1038"` and
   `"0x226d"`). If a pack exists, improve it instead of creating a new one.
2. **Collect knowledge, legally.** Read `docs/SOURCES.md`. Prefer, in order:
   1. Facts the user can confirm on their own hardware (USB captures, see `docs/CAPTURE.md`).
   2. Open-source projects whose license is compatible with GPL-3.0: you may reuse code
      (libratbag MIT, rivalcfg WTFPL, Solaar GPL-2.0-or-later, HeadsetControl GPL-3.0, liquidctl GPL-3.0-or-later).
   3. GPL-2.0-only projects (OpenRGB, ckb-next, Vial, Piper): **facts only** (IDs, opcodes, report
      layouts) re-expressed in our own format. Never copy their code.
   4. Never copy code or data from proprietary software. Do not reverse engineer software whose terms forbid it
      (SignalRGB).
   Record every source in `device.json` → `sources` with title, URL and license.
3. **Scaffold the pack:** `npm run new-device -- --vendor <vendor> --model <model> --category <headset|mouse|keyboard|microphone> --vid 0x1234 --pid 0x5678`
4. **Fill it in.** A pack lives in `devices/<vendor-slug>/<model-slug>/`:
   - `device.json`: identity, USB IDs, category, support level, driver, sources, testers.
     Schema: `schemas/device.schema.json`.
   - `protocol.json`: how settings become HID reports, how status replies are decoded.
     Schema: `schemas/protocol.schema.json`. Study `devices/steelseries/arctis-nova-3x-wireless/`
     as the reference example.
   - `README.md`: what works, an evidence table (setting → bytes → source → confirmed?), and what
     is still unknown.
   - Optional `eq-presets.json`.
5. **Mark uncertainty honestly.** Any command not confirmed on real hardware gets `"inferred": true`
   and the pack's `support` stays `"experimental"`. Experimental commands are only sent when the
   user enables *Experimental commands* in Periphy. Never claim `"verified"` without a tester entry.
6. **Confirm on the real device** (when the user has it). The exported report's "How to talk to it" table says which
   HID collection accepts which report length and proposes a `transport`; write only to a collection whose output/feature
   length equals your report size (report-id byte included). Use `npm run probe` to send single read-only requests first,
   then ask the user what they see on the device. If a command puts the device in a software/host mode, switch it back on
   failure and on disconnect. Details: `docs/PLUGINS.md` > "Get it working on the real device".
7. **Validate:** `npm run validate:devices`, `npm test`, `npm run typecheck`. All must pass.
8. **Open a pull request** with `.github/pull_request_template.md`. Paste `device-report.md` in it.

If the device needs something the data format cannot express (checksums or CRCs, a multi-step handshake,
request/reply, read-modify-write configs, per-key frames, custom features), make it a **script pack**:
`npm run new-device -- ... --driver script` writes a complete `driver.js` template. Read `docs/PLUGINS.md`. The script
stays inside the pack folder and reaches hardware only through Periphy's broker, so no app code changes.

Only when even a script cannot do it (a serial link, OS APIs), write a builtin driver in `src/main/devices/drivers/` and point
`device.json` → `driver` to `{ "type": "builtin", "id": "..." }`. Look at
`razer-kraken-driver.ts` (serial) or `sinowealth-mouse-driver.ts` (read-modify-write of a HID config report)
for examples. Keep device-specific code out of everything else.

## Hard safety rules (never break these)

- **Never write to HID usage page `0x01` (generic desktop) or `0x0C` (consumer control).** Those are the
  mouse/keyboard/media channels the OS uses. A protocol pack must set `transport.usagePage` to the
  vendor-defined page (`0xFF00`-`0xFFFF`) of its control interface; packs without one are rejected.
  List other vendor pages that must not be touched in `transport.denyUsagePages`.
  One exception, approved by the project owner: Razer (0x1532) takes its control commands as 90-byte
  FEATURE reports on the generic-desktop collection. Only `src/main/devices/razer/link.ts` may send them,
  only feature reports (never output/input reports), never device-mode or firmware commands, and only
  behind Experimental mode + *Allow Razer device writes*. `test/manager-safety.test.ts` enforces this.
- **No firmware update, bootloader, DFU or flash-erase commands.** Ever. They can brick hardware.
- **Clamp every value** with `min`/`max` (the engine also clamps, but the pack must declare limits).
- Keep the existing gates: Experimental mode, the per-vendor write gates (e.g. *Allow Razer device
  writes*), and read-only diagnostics.
- Exported reports must stay free of serial numbers and personal paths.

## Reliability guardrails

These exist because permissive tests and silent renderer failures have shipped real bugs.

- **HID report tests must assert the exact report kind (output vs feature), report id, length and
  collection.** Use the device emulator in `src/main/devices/emulator/`; a fake that accepts any
  buffer is not a test. The ASUS Aura `0x5D` bug (feature write where the device expects an output
  report) is the canonical regression: `test/asus-aura.test.ts` must keep failing if the transport
  kind changes.
- **Renderer clipboard writes go through the main process.** `navigator.clipboard` fails silently in
  the packaged renderer; use the `app:copyText` IPC (and report failure to the user). Never show a
  success toast when the copy returned false.
- **Bug fixes need a regression test that fails before and passes after**, plus the CI suite
  (`validate:devices`, `typecheck`, `test`, `build`).
- **Issue-form prefill URLs stay on this repository**, encoded, and under the length cap; validate
  external URLs with `src/shared/urls.ts`, never a string prefix.

## Code map

| Path | What |
|---|---|
| `devices/` | Community device packs (data). Start here. |
| `schemas/` | JSON Schemas for packs. |
| `src/main/devices/` | Device manager, registry, drivers, protocol engine. |
| `src/main/system/` | OS integration: HID diagnostics, device reports, audio endpoints, foreground app. |
| `src/shared/` | Types and IPC contract shared by main and renderer. `CATEGORIES.md` documents control kinds. |
| `src/renderer/` | React UI. Strings live in `src/renderer/src/i18n/` (French and English; add both). |
| `test/` | `node:test` suites, run with `npm test`. |
| `docs/` | Long-form notes: app features, pack templates, plugin API, capture guide, integrations, licensing. Index: `docs/README.md`. |
| `scripts/` | Dev scripts behind the npm commands: pack validation and catalog, scaffolding, HID probe, screenshots. |
| `protocols/` | Imported protocol specs loaded at runtime (Nova 3X, Kraken serial, EQ presets). |
| `sdk/` | Type definitions and template for `driver.js` script packs. |
| `tools/capture/` | USB-capture analyzer and synthetic fixtures (see `docs/CAPTURE.md`). |
| `resources/` | Runtime resources shipped with the app (Linux udev rules, Windows audio helper). |
| `art-src/` | Blender sources for the bundled 3D device models. |
| `build/` | App icons and Linux packaging hooks. |

## Conventions

- TypeScript strict. No new runtime dependency without a reason; pin exact versions.
- UI text goes through `t()` with both `fr.ts` and `en.ts` entries.
- Don't read `src/renderer/src/styles.css` whole (it is large): search it.
- Commit messages: imperative mood, e.g. `devices: add Logitech G Pro X Superlight`.
- License headers are not required per file; the repository is GPL-3.0-or-later.
