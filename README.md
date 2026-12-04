<p align="center">
  <img src="docs/images/logo.png" width="112" alt="Periphy logo" />
</p>

<h1 align="center">Periphy</h1>

<p align="center">
  <b>One open-source app for all your gaming peripherals.</b><br />
  Headsets, mice, keyboards, microphones, controllers and RGB controllers from every brand, without five vendor apps running in the background.
</p>

<p align="center">
  <img alt="License: GPL-3.0-or-later" src="https://img.shields.io/badge/license-GPL--3.0--or--later-blue" />
  <img alt="Platforms" src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux-lightgrey" />
  <img alt="Device packs" src="https://img.shields.io/badge/device%20packs-400%2B-ff4d6d" />
  <img alt="Status" src="https://img.shields.io/badge/status-alpha-orange" />
  <a href="https://github.com/lokiy-lwk/periphy/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/lokiy-lwk/periphy?style=flat&color=ff4d6d" /></a>
  <a href="https://github.com/lokiy-lwk/periphy/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/lokiy-lwk/periphy" /></a>
</p>

<p align="center">
  <img src="docs/images/device-page.png" width="860" alt="Periphy device page: a headset with its 3D model, output, equalizer and settings" />
</p>

---

## Why

Every brand ships its own heavy app (and its own account, telemetry and tray icon). Periphy replaces them with one
lightweight app, and lets anyone add a device in an afternoon: with an AI assistant, a JSON file or a small script,
then a pull request.

<p align="center">
  <a href="https://xkcd.com/927/"><img src="https://imgs.xkcd.com/comics/standards.png" width="500" alt="xkcd 927: Standards. 14 competing standards; someone makes one to cover everyone's use cases; now there are 15 competing standards." /></a><br />
  <sub>Yes, we know. <a href="https://xkcd.com/927/">xkcd 927 "Standards"</a> by Randall Munroe, <a href="https://creativecommons.org/licenses/by-nc/2.5/">CC BY-NC 2.5</a>.</sub>
</p>

## Features

- **All your devices on one page.** Battery, connection, live 3D model with its real lighting, and every setting
  visible at once: DPI stages, polling rate, RGB effects, **per-key lighting**, parametric EQ, sidetone, mic gain,
  auto-off, button remapping and more.
- **Profiles that follow you.** Per-app profiles that switch with the game in the foreground, global hotkeys,
  import/export, live preview before saving.
- **App features.** Lighting sync across brands (with optional OpenRGB), ambient and audio-reactive lighting,
  battery centre with history and health, on-screen notifications, tray quick actions, macros.
- **Integrations.** Local HTTP API, OBS, Discord, Home Assistant and outbound webhooks. All off by default.
- **No telemetry, no account.** Everything stays on your PC.

## Supported devices

400+ device packs across 17 brands, from open, licence-compatible sources (Solaar, libratbag, rivalcfg,
HeadsetControl, OpenRazer facts...). Highlights:

| Brand | Packs | What works |
|---|---|---|
| Razer | 263 | Mice and keyboards: DPI, polling rate, lighting, per-key on full/TKL boards. Kraken V3 Pro headset. |
| Logitech | 61 | HID++ 1.0 / 2.0 mice and keyboards: DPI, polling rate, lighting, battery. Per-key lighting (0x8081) on the G815 and G915 family. |
| SteelSeries | 47 | Rival / Sensei / Prime mice, Arctis headsets (Nova 3X with full EQ). |
| HyperX, Corsair, Glorious, Jabra, Sony, Poly, EPOS, Audeze, Astro... | 30+ | Headsets (battery, sidetone, auto-off) and more. |

Most packs are **experimental**: their commands come from documentation, not from a test on real hardware.
Periphy holds them back until you turn on **Settings > Experimental hardware commands**. The full list with the
support level of each device is in [`devices/README.md`](devices/README.md).

Your device is missing? See [Add your device](#add-your-device).

## Install

Download from the [releases page](../../releases/latest):

| System | File | Updates |
|---|---|---|
| Windows | `Periphy-Setup-<version>-x64.exe` (per-user installer) | Automatic |
| Windows | `Periphy-Portable-<version>-x64.exe` (no install) | Tells you when a new version is out |
| Linux | `Periphy-<version>-x86_64.AppImage` | Automatic |
| Linux (Debian/Ubuntu) | `Periphy-<version>-amd64.deb` (installs the udev rules) | Through new `.deb` releases |

Updates come from this repository's GitHub releases. They download in the background and install when you quit
(or right away with *Restart to update*). Turn them off in **Settings > Updates**.

**Linux:** to open devices without root, install the udev rules once (the `.deb` does it for you):

```
sudo cp resources/linux/70-periphy.rules /etc/udev/rules.d/
sudo udevadm control --reload-rules && sudo udevadm trigger
```

**Fedora:** one command installs everything — AppImage (sha512-checked), FUSE 2 if missing, udev rules, a
`periphy` launcher and a desktop entry:

```
curl -fsSL https://raw.githubusercontent.com/lokiy-lwk/periphy/main/scripts/install-fedora.sh | bash
```

Add `--dry-run` to preview it, `--uninstall` to remove it:

```
curl -fsSL https://raw.githubusercontent.com/lokiy-lwk/periphy/main/scripts/install-fedora.sh | bash -s -- --dry-run
```

The Windows builds are not code-signed yet, so SmartScreen may warn on first launch (*More info > Run anyway*).
Turn on **Settings > Simulated devices** to try the UI without hardware.

## Safety

Talking to hardware with undocumented commands can go wrong, so Periphy enforces these rules whatever a device pack
says:

- It never writes to the HID channels the OS uses for typing, pointing and media keys (usage pages `0x01`, `0x0C`).
  The one reviewed exception is Razer's 90-byte feature reports, behind an extra opt-in.
- No firmware, bootloader or flashing commands, ever.
- Every value is clamped to the range the pack declares.
- Unconfirmed commands are only sent in Experimental mode; some brands need an extra opt-in.
- Device scripts run sandboxed and only reach hardware through Periphy's broker. Scripts from packs you install
  yourself are off until you allow them.

## Add your device

Three ways, from easiest:

1. **Ask for it.** In the app, *Add a device > Export for AI* writes a report of your device (USB ids, every HID
   collection, which one can be written). Paste it into a [device request](../../issues/new?template=device-request.yml).
2. **Let an AI assistant do it.** Give the exported folder to Claude, Copilot, Cursor... The report includes a
   `PROMPT-FOR-AI.md`, and [`AGENTS.md`](AGENTS.md) tells the assistant the rules and the steps.
3. **Do it yourself.**
   ```
   npm run new-device -- --vendor Acme --model "Blaster X" --category mouse --vid 0x1234 --pid 0x5678 --driver script
   ```
   This writes a complete pack: `device.json`, a fully commented `driver.js` template (DPI, RGB, per-key, EQ,
   checksums, custom settings and actions) and a README. Confirm bytes on your device with `npm run probe`, then open
   a pull request. Guide: [`docs/PLUGINS.md`](docs/PLUGINS.md).

A pack can also ship its own 3D model (`.glb`) and lighting zones.

## Develop

Requires Node.js 20+ (Windows or Linux).

```
npm install
npm run dev
```

| Command | What it does |
|---|---|
| `npm test` | Unit and safety tests (`node:test`) |
| `npm run typecheck` | TypeScript, main and renderer |
| `npm run validate:devices` | Validate every device pack (schemas, safety rules, sources) |
| `npm run catalog:packs` | Regenerate the bundled pack catalog (`-- --check` in CI) |
| `npm run new-device` | Scaffold a device pack |
| `npm run probe` | List a device's HID collections and send one test report |
| `npm run gallery` | Render the 3D models (dev aid) |
| `npm run shots` | Screenshot every screen (dev aid) |
| `npm run dist` / `dist:linux` | Build the Windows installer + portable exe / the Linux AppImage + .deb |
| `npm version <x.y.z>` then `git push --follow-tags` | Release: CI builds both platforms and publishes the GitHub release |

Code map: [`AGENTS.md`](AGENTS.md#code-map). Architecture and feature notes start at [`docs/README.md`](docs/README.md).

## Contributing

Pull requests are welcome, device packs most of all. Read [`CONTRIBUTING.md`](CONTRIBUTING.md) and the
[code of conduct](CODE_OF_CONDUCT.md). Security issues: [`SECURITY.md`](SECURITY.md).

## Star history

<a href="https://star-history.com/#lokiy-lwk/periphy&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=lokiy-lwk/periphy&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=lokiy-lwk/periphy&type=Date" />
    <img alt="Star history chart of lokiy-lwk/periphy" src="https://api.star-history.com/svg?repos=lokiy-lwk/periphy&type=Date" width="640" />
  </picture>
</a>

## Credits and license

Periphy is [GPL-3.0-or-later](LICENSE). It builds on the knowledge published by open-source projects, credited per
device and in [`docs/SOURCES.md`](docs/SOURCES.md): Solaar, libratbag, rivalcfg, HeadsetControl, OpenRazer and
OpenRGB (facts only for GPL-2.0-only projects), among others.

Periphy is not affiliated with any peripheral maker. Brand and product names are trademarks of their owners and are
used only to identify compatible hardware. The app contains no vendor code, logos or assets.
