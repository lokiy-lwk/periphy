# Razer BlackWidow V3 Pro (Bluetooth)

Support level: **experimental** (generated from public device tables; not tested on hardware).

USB id: 1532:025b. Driver: `builtin:razer-hid` (90-byte HID feature report), transaction id `0x3f`.

## Evidence

| Setting | Bytes | Source | Confirmed? |
|---|---|---|---|
| USB id, transaction id | 1532:025b, `0x3f` | OpenRGB device table | no |
| Lighting (off, static, breathing, spectrum, wave, reactive, perKey; zones: backlight) | class 0x0F / id 0x02 effect, 0x04 brightness | OpenRGB, Synapse 4 analysis | no |

## Not verified

- Everything above: no hardware test yet.
- OpenRGB comments out the auto-detection line for this Bluetooth variant; interface selection is left to the driver (it scans for a 90-byte feature report on Windows and uses the first interface on Linux).
- Polling rate is not mapped: the wired sibling pack does not declare it and OpenRazer exposes no polling method for this model family.
- Per-key frames use the driver 6x22 full-size key map, which matches the OpenRGB matrix for this board.

Nothing is sent unless *Experimental mode* and *Allow Razer device writes* are both on. Settings are
live-only: they are sent when you change them and never re-applied from a profile.

## Sources

- OpenRGB Razer controller (GPL-2.0 (facts only)): USB id, name, HID detection data, transaction id, lighting zones and matrix layout from Controllers/RazerController/RazerDevices.{h,cpp} and the HID detector table. Facts only; no code copied.
- Razer Synapse 4 static analysis: 90-byte frame, checksum, Chroma class 0x0F extended-matrix effect commands, region and effect ids. Interoperability analysis, facts only.
- OpenRazer (GPL-2.0 (facts only)): USB id, name, effect methods, matrix dimensions and per-function transaction ids from daemon/openrazer_daemon/hardware/*.py and driver/razermouse_driver.c, razerkbd_driver.c. Facts only; no code copied.

## Test log

No hardware test recorded yet. If you own this device, try it and add a `tested` entry to `device.json`.
