# Razer Huntsman V3 HE Magnetic Mini

Support level: **experimental** (generated from public device tables; not tested on hardware).

USB id: 1532:02e4. Driver: `builtin:razer-hid` (90-byte HID feature report), transaction id `0x3f`.

## Evidence

| Setting | Bytes | Source | Confirmed? |
|---|---|---|---|
| USB id, transaction id | 1532:02e4, `0x3f` | OpenRGB device table | no |
| Lighting (off, static, breathing, spectrum, wave, reactive; zones: backlight) | class 0x0F / id 0x02 effect, 0x04 brightness | OpenRGB, Synapse 4 analysis | no |

## Not verified

- Everything above: no hardware test yet.
- Per-key lighting is not exposed: OpenRGB reports a 6x22 matrix, but the driver paints the standard full-size key map and this is a mini board, so frame-to-key mapping would be wrong.
- Polling rate is not mapped: OpenRGB carries no polling data for this model and there is no OpenRazer class.
- Only the backlight zone is addressable.

Nothing is sent unless *Experimental mode* and *Allow Razer device writes* are both on. Settings are
live-only: they are sent when you change them and never re-applied from a profile.

## Sources

- OpenRGB Razer controller (GPL-2.0 (facts only)): USB id, name, HID detection data, transaction id, lighting zones and matrix layout from Controllers/RazerController/RazerDevices.{h,cpp} and the HID detector table. Facts only; no code copied.
- Razer Synapse 4 static analysis: 90-byte frame, checksum, Chroma class 0x0F extended-matrix effect commands, region and effect ids. Interoperability analysis, facts only.

## Test log

No hardware test recorded yet. If you own this device, try it and add a `tested` entry to `device.json`.
