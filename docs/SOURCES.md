# Periphy: Upstream Protocol Sources and Licensing

Research date: 2026-11-30. Periphy is GPL-3.0. This is engineering research, not legal advice. Items marked UNVERIFIED could not be confirmed from the pages read; re-check the LICENSE file and per-file headers before copying anything.

## Legal ground rules

- GPL-3.0 can absorb code that is MIT, BSD, Apache-2.0, GPL-3.0-only/or-later, GPL-2.0-or-later, LGPL, and WTFPL/public-domain. It cannot absorb GPL-2.0-only code (GPLv2 and GPLv3 are not mutually compatible). Ref: https://www.gnu.org/licenses/gpl-faq.html#v2v3Compatibility
- Protocol facts (USB VID/PID, opcodes, report layouts, byte offsets) are generally treated as unprotectable facts or functional interface information, but the expression around them (code structure, comments, tables copied wholesale) is copyrightable. Re-expressing facts in our own data format and our own code is the standard clean approach. This is a general principle, not a guarantee; we recommend attribution anyway and a short clean-room note per device pack.
- A separate process talking over a socket or CLI is "mere aggregation", not a derivative work, so licenses of the other side do not propagate.

## Summary compatibility table

| Project | License (as read) | SPDX | Copy code into GPL-3.0? | Devices / vendors | Protocol knowledge location | Best reuse path |
|---|---|---|---|---|---|---|
| OpenRGB | GPL v2 (LICENSE file). Site says "GPL version 2". Per-file headers unconfirmed | GPL-2.0-only (conservative); possibly GPL-2.0-or-later, UNVERIFIED | No (treat as -only) | Hundreds of RGB devices: motherboards, RAM, GPUs, keyboards, mice, coolers, LED strips | `Controllers/*Controller/` C++ | (c) SDK server as optional backend; (b) facts only |
| OpenRazer | "GPL" (README); driver file `razerkbd_driver.c` has `GPL-2.0-or-later`; LICENSE is GPLv2 text. Per-file mix UNVERIFIED | GPL-2.0-or-later (per file, at least driver) | Per-file: yes if header says or-later; check each file | Razer keyboards, mice, mousemats, headsets, misc (VID 0x1532) | `driver/*.c`, `daemon/` Python | (b) re-express; (a) only for files with verified or-later header |
| Solaar | GPL-2.0 per GitHub; file header: "either version 2 ... or (at your option) any later version" | GPL-2.0-or-later (no SPDX tag; wording confirmed) | Yes (per-file header verified for `hidpp20.py`) | Logitech receivers and devices over HID++ 1.0/2.0 | `lib/logitech_receiver/` | (a) or (b) |
| libratbag | MIT | MIT | Yes | Logitech (HID++), Etekcity, GSkill, Roccat, SteelSeries gaming mice; hundreds of `.device` files | `data/devices/*.device` (INI), `src/driver-*.c` | (a) or (b); data files are ideal |
| Piper (libratbag GUI) | GPLv2 per README ("Licensed under the GPLv2") | GPL-2.0 (or-later UNVERIFIED) | No (treat as -only) | GUI only | none relevant | Ignore for protocol; UI ideas only |
| HeadsetControl | GPL v3 | GPL-3.0 (or-later UNVERIFIED) | Yes (GPL-3.0 into GPL-3.0) | About 59 table rows (Logitech, SteelSeries, Corsair, HyperX, Roccat, Audeze etc.) | `lib/devices/*.hpp`, `lib/protocols/` | (a) permitted; prefer (b) for clean JSON packs |
| ckb-next | README: "GNU GPL (version 2)"; LICENSE is GPLv2 text; sampled file has no header | GPL-2.0-only (treat as such) | No | Corsair keyboards and mice | `src/daemon/*.c` | (b) only |
| rivalcfg | WTFPL v2 | WTFPL | Yes (no restrictions) | SteelSeries Rival, Aerox, Prime, Sensei mice | `rivalcfg/devices/*.py` (declarative dict profiles) | (a) or (b); very easy |
| g810-led | Not confirmed (LICENSE URL 404 on master; README not conclusive). Commonly reported GPL-3.0, UNVERIFIED | UNVERIFIED | Check first | Logitech G213 to G915, GPRO keyboards | `src/` C++, dumps in MatMoul/g810-led-resources | (b) after verifying |
| OpenLinkHub | GPL-3.0 (search result / AUR; LICENSE file not read) | GPL-3.0 | Probably yes, verify | Corsair iCUE LINK hub, AIOs, some Corsair peripherals | Go packages in repo | (b); (a) after verification |
| liquidctl | LICENSE is GPLv3; README: "version 3 or any later version" | GPL-3.0-or-later | Yes | AIOs, pumps, fan hubs, PSUs: Corsair, NZXT, ASUS, EVGA, Aquacomputer, Lian Li, MSI, Gigabyte | `liquidctl/driver/*.py`, `docs/*-guide.md` | (c) CLI/JSON, or (a)/(b) |
| QMK firmware | GPL-2.0 (GitHub; mixed GPLv2, GPLv3, Modified BSD files present) | Mixed, per file | Per-file only | Open keyboard firmware | `quantum/via.c`, raw HID | Implement the protocol (b) |
| VIA app | GPL-3.0 | GPL-3.0 | Yes | QMK keyboards via JSON definitions in `the-via/keyboards` (license of that repo UNVERIFIED) | JSON definitions, spec at caniusevia.com | (b); JSON definitions are machine-readable |
| Vial (vial-qmk, vial-gui) | vial-qmk GPL-2.0 (mixed files); vial-gui GPL-2.0 (or-later UNVERIFIED) | GPL-2.0 (treat as -only) | No | Vial-enabled QMK keyboards | `quantum/vial.c` | (b) |
| Polychromatic | GPL-3.0 (version suffix UNVERIFIED) | GPL-3.0 | Yes | Frontend only; delegates to OpenRazer | n/a | UX reference |
| RGB.NET | LGPL-2.1 | LGPL-2.1 | Not directly (LGPL-2.1 only, not or-later: UNVERIFIED) | C#; wraps vendor SDKs (Corsair, Logitech, Razer, SteelSeries, Asus, MSI, CoolerMaster, Wooting, OpenRGB, WLED) | vendor SDK wrappers | Concept only; Periphy is TypeScript |
| LibreHardwareMonitor | MPL-2.0 | MPL-2.0 | Yes (file-level copyleft, MPL-2.0 has GPL secondary-license clause) | Sensors, fans, motherboards (Windows) | C# | Sensor ideas |
| SignalRGB plugins | No license found in `SRGBmods/plugins` page; platform ToS bans reverse engineering | none | No | Hundreds, JS plugins | github.com/SRGBmods/plugins | Do not copy; see section |

## Per-project notes

### OpenRGB
- Repo: https://gitlab.com/CalcProgrammer1/OpenRGB (GitHub mirror https://github.com/CalcProgrammer1/OpenRGB).
- License evidence: LICENSE is GPL v2 (https://raw.githubusercontent.com/CalcProgrammer1/OpenRGB/master/LICENSE). Site: "free and open source software under the GNU General Public License version 2" (https://openrgb.org). GitLab sidebar says "GPL v2.0 or later" (https://gitlab.com/CalcProgrammer1/OpenRGB). Debian's copyright file lists GPL-2.0 for the main code (https://metadata.ftp-master.debian.org/changelogs/main/o/openrgb/testing_copyright). A mirror commit reports the SPDX header being changed from GPL-2.0-only to GPL-2.0-or-later in some files (third-party mirror, unconfirmed upstream). Conclusion: inconsistent; I could not read a per-file header. Treat as GPL-2.0-only until proven otherwise. Bundled third-party files: CRCpp (BSD-3-clause-like), mdns (public domain).
- Copying: do not copy controller code.
- Coverage: hundreds of devices, list at https://openrgb.org (Supported Devices pages; I could not read a total).
- Machine readability: low for the controllers (C++ per device), but the SDK exposes everything over the network.
- SDK: TCP server, default port 6742 ("ORGB"), versioned binary protocol, documented in `Documentation/OpenRGBSDK.md` in the repo (read only via mirror listings; URL surfaced in search: https://github.imc.re/CalcProgrammer1/OpenRGB/blob/master/Documentation/OpenRGBSDK.md). Third-party clients exist in Python, Rust, Dart, and Node.js (https://github.com/Mola19/openrgb-sdk); their licenses were not checked, so write our own thin TS client from the protocol doc.
- Reuse: option (c). Spawn or connect to a user-installed OpenRGB with `--server`. Pure network IPC, so no license propagation.

### OpenRazer
- Repo: https://github.com/openrazer/openrazer. README: "licensed under the GPL" with no version (https://raw.githubusercontent.com/openrazer/openrazer/master/README.md). LICENSE is GPLv2 text (https://raw.githubusercontent.com/openrazer/openrazer/master/LICENSE). `driver/razerkbd_driver.c` carries `SPDX-License-Identifier: GPL-2.0-or-later` (https://raw.githubusercontent.com/openrazer/openrazer/master/driver/razerkbd_driver.c). Other files not sampled; some may differ.
- Coverage: keyboards, mice, mousemats, headsets, misc; VID 0x1532.
- Protocol: Razer 90-byte feature report with transaction id, command class/id, args, CRC; per-device lists in `driver/razerchromacommon.c` and `daemon/openrazer_daemon/hardware/*.py`.
- Reuse: (b). Re-express VID/PID, matrix dimensions, and command class/id tables in our JSON. Copy only files with a verified GPL-2.0-or-later header, and keep that header.

### Solaar
- Repo: https://github.com/pwr-Solaar/Solaar. Header in `lib/logitech_receiver/hidpp20.py` reads "either version 2 of the License, or (at your option) any later version" (https://raw.githubusercontent.com/pwr-Solaar/Solaar/master/lib/logitech_receiver/hidpp20.py). No SPDX tag. GitHub shows GPL-2.0 for the repo.
- Coverage: all Logitech HID++ devices (receivers, mice, keyboards).
- Protocol: `lib/logitech_receiver/` (hidpp10.py, hidpp20.py, hidpp20_constants.py, descriptors.py, settings_templates.py). The HID++ 2.0 feature ID table is a clean, machine-readable enum.
- Reuse: (a) is permitted for or-later files (GPL-2.0-or-later into GPL-3.0 is fine). Python to TS is a port; keep attribution and header notes. Also (b) for feature IDs.

### libratbag and Piper
- libratbag: MIT, per https://github.com/libratbag/libratbag and https://raw.githubusercontent.com/libratbag/libratbag/master/COPYING (copyright Red Hat, David Herrmann).
- Data: `data/devices/*.device` INI files with `DeviceMatch=usb:046d:c08b`, `Driver=hidpp20`, `DeviceType=mouse` (example: https://raw.githubusercontent.com/libratbag/libratbag/master/data/devices/logitech-g502-hero.device). Highly machine-readable. Vendors: Logitech, Etekcity, GSkill, Roccat, SteelSeries.
- Reuse: (a) or (b). Best data source for mouse device IDs and button/LED/DPI capabilities. Keep the MIT notice.
- Piper (https://github.com/libratbag/piper): GPLv2 per README; GUI only; do not copy.

### HeadsetControl
- Repo: https://github.com/Sapd/HeadsetControl. README: "Released under GPL v3" (https://raw.githubusercontent.com/Sapd/HeadsetControl/master/README.md). Per-file headers: none in the sampled device file (`lib/devices/steelseries_arctis_nova_7.hpp`), so the repo-level GPL-3.0 applies; or-later not confirmed.
- Coverage: about 59 table rows, many multi-model.
- Protocol: `lib/devices/*.hpp` (class per device: PIDs, HID usage page and interface, capabilities such as sidetone, battery, chatmix, EQ), `lib/protocols/*.hpp` shared protocol helpers.
- Reuse: GPL-3.0 into GPL-3.0 is allowed. Preferred: (b), generate JSON device packs (PIDs, usage page/interface, report bytes, capability list) with attribution, because the C++ is not data-driven. For headsets, this is the single best source.

### ckb-next
- Repo: https://github.com/ckb-next/ckb-next. README: "licensed under the GNU General Public License (version 2)" (https://raw.githubusercontent.com/ckb-next/ckb-next/master/README.md). LICENSE is GPLv2 text. `src/daemon/usb.c` as sampled has no header. Treat as GPL-2.0-only.
- Coverage: Corsair keyboards and mice (list on the wiki).
- Reuse: (b) only. Facts such as VIDs/PIDs and command bytes, rewritten from scratch. Alternative sources for Corsair: OpenLinkHub (GPL-3.0) and liquidctl.

### rivalcfg
- Repo: https://github.com/flozz/rivalcfg. WTFPL v2 (https://raw.githubusercontent.com/flozz/rivalcfg/master/LICENSE).
- Coverage: SteelSeries Rival 3/5/100/110/300S/600/650, Aerox 3/5/9, Prime family, Sensei TEN. Docs: https://flozz.github.io/rivalcfg/devices/index.html.
- Data: `rivalcfg/devices/*.py` are declarative dicts: `models` with vendor_id/product_id/endpoint, settings with `command` byte arrays, value types. Very close to a JSON pack already.
- Reuse: (a)/(b) both fine. Easiest import of all.

### g810-led
- Repo: https://github.com/MatMoul/g810-led (README lists G213, G410, G413, G512, G513, G610, G810, G815, G910, GPRO). The `LICENSE` raw URL on `master` returned 404, and the README did not state a license. UNVERIFIED (often cited as GPL-3.0). Check the repo's license file before copying. Device dumps live at https://github.com/MatMoul/g810-led-resources. Reuse: (b). Solaar and libratbag already cover Logitech more broadly for mice; for keyboard RGB this is the main open source.

### OpenLinkHub
- https://github.com/jurkovic-nikola/OpenLinkHub, Go, reported GPL-3.0 (https://aur.archlinux.org/packages/openlinkhub, search listing). I did not read the LICENSE file. Covers Corsair iCUE LINK hub, AIOs, and various Corsair devices. Reuse: (b) now; (a) once the license is verified. Not to be confused with OpenCorsairLink (GPL-2.0, https://github.com/audiohacked/OpenCorsairLink).

### liquidctl
- https://github.com/liquidctl/liquidctl. LICENSE is GPLv3 (https://raw.githubusercontent.com/liquidctl/liquidctl/main/LICENSE.txt); README: "version 3 ... or any later version".
- Coverage: ASUS, Corsair, NZXT, EVGA, Aquacomputer, Lian Li, MSI, Gigabyte coolers/hubs/PSUs/RAM.
- Protocol: `liquidctl/driver/*.py` and `docs/*-guide.md` (human-readable protocol notes).
- Reuse: (c) as a separate CLI (`liquidctl --json`) is the cleanest for cooling; (a) is also legal.

### QMK, VIA, Vial
- QMK: https://github.com/qmk/qmk_firmware, GPL-2.0 per GitHub, with GPLv2, GPLv3 and Modified BSD license files in the repo. Mixed per file; check each.
- VIA app: GPL-3.0 (https://github.com/the-via/app). Keyboard definitions are JSON in https://github.com/the-via/keyboards (spec at caniusevia.com/docs/specification; license of that repo not checked).
- Vial: vial-qmk GPL-2.0 (https://github.com/vial-kb/vial-qmk), vial-gui GPL-2.0 (https://github.com/vial-kb/vial-gui). Treat as -only.
- Reuse: the keyboard protocol is raw HID on usage page 0xFF60, usage 0x61 (from QMK docs; not re-verified here). Implement the VIA command set ourselves (b); consume VIA JSON definitions at runtime if the repo license permits.

### Polychromatic
- https://github.com/polychromatic/polychromatic, GPL-3.0 listed, frontend over OpenRazer. Good for UX ideas; Periphy can copy GPL-3.0 code if needed, but there is little protocol content.

### Windows-side projects
- RGB.NET: LGPL-2.1, C# wrappers around vendor SDKs (https://github.com/DarthAffe/RGB.NET). Shows which vendor SDKs expose RGB on Windows.
- LibreHardwareMonitor: MPL-2.0 (https://github.com/LibreHardwareMonitor/LibreHardwareMonitor). Useful for sensors, not peripherals.
- Not researched: Artemis, FanControl, OpenRazer-Win32 ports, vendor SDKs (Razer Chroma, Corsair iCUE SDK, Logitech LED SDK, SteelSeries GameSense). Vendor SDK terms must be read separately.

### SignalRGB
- Plugins: docs say released plugins are open source (https://docs.signalrgb.com/plugins/, surfaced in search). GitHub repo https://github.com/SRGBmods/plugins shows no license; a GitLab repo `signalrgb/signal-plugins` also exists. No license means all rights reserved by default.
- ToS (https://signalrgb.com/terms), section 5.1: users agree not to "Reverse engineer, decompile, or attempt to extract source code." Section 6.3: contributed content is licensed to them perpetually.
- Conclusion: do not copy SignalRGB plugins, and do not reverse engineer the SignalRGB app. Reading the public plugins to learn protocol facts is a gray area; avoid it, since OpenRGB, libratbag and others cover the same hardware.

## Recommended strategy

1. Integrate OpenRGB as an optional RGB backend (option c). Yes, recommended. It gives instant coverage of hundreds of devices (motherboards, RAM, GPUs, coolers, strips) that Periphy would take years to reverse engineer. Write a small TypeScript SDK client (TCP 6742) from the protocol doc, detect a running OpenRGB server or launch the user's installed OpenRGB headless, and never bundle OpenRGB code in our binary. Because it is a separate process, its GPL-2.0 licensing does not conflict. If we ever redistribute the OpenRGB binary, ship it as a separate download with its own license and source offer, not inside our app. Caveat: some devices conflict if OpenRGB and a native Periphy driver talk to the same HID device; add a per-device ownership switch.
2. Build Periphy's own driver layer with data-driven JSON device packs, seeded by license-clean sources: libratbag `.device` files (MIT) and rivalcfg profiles (WTFPL) for mice; HeadsetControl (GPL-3.0) for headsets; Solaar (GPL-2.0-or-later) for HID++ features; VIA/Vial specs for keyboards.
3. For GPL-2.0-only projects (ckb-next, Vial, Piper, and OpenRGB as a conservative default), take facts only, rewritten by hand into our own format, and have the person writing the pack not paste source code. Add an `attribution` field in each pack naming the upstream project and URL. Keep a clean-room log.
4. For cooling and PSUs, call liquidctl as an optional external process (`--json`) or port its docs-described protocols; for Corsair peripherals use OpenLinkHub and ckb-next knowledge as facts only.
5. Verify before copying anything: read each file's SPDX or header, not just the repo LICENSE. Open items: OpenRGB per-file headers, OpenRazer other files, g810-led and OpenLinkHub LICENSE files, HeadsetControl or-later status, the-via/keyboards license. Avoid SignalRGB code and app internals.

## License conflicts with GPL-3.0

- Direct code copying is blocked for: ckb-next (GPL-2.0), Vial (vial-qmk, vial-gui GPL-2.0), Piper (GPLv2), and OpenRGB unless a per-file or-later grant is verified. QMK files are mixed; copy only those that are or-later or GPL-3.0.
- RGB.NET (LGPL-2.1) is not importable into a GPL-3.0 TypeScript app in practice and gains nothing.
- SignalRGB: no license on the plugins and a no-reverse-engineering ToS. Do not copy.
- No conflict for: libratbag (MIT), rivalcfg (WTFPL), Solaar (GPL-2.0-or-later), liquidctl (GPL-3.0-or-later), HeadsetControl (GPL-3.0), OpenLinkHub (GPL-3.0, pending verification), VIA app (GPL-3.0), Polychromatic (GPL-3.0), LibreHardwareMonitor (MPL-2.0).
