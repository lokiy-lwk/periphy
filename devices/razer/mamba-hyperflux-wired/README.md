# Razer Mamba Hyperflux (Wired)

Support level: **experimental** (generated from public device tables; not tested on hardware).

USB id: 1532:0069. Driver: `builtin:razer-hid` (90-byte HID feature report), transaction id `0x3f`.

## Evidence

| Setting | Bytes | Source | Confirmed? |
|---|---|---|---|
| USB id, transaction id | 1532:0069, `0x3f` | OpenRGB device table | no |
| Lighting (off, static, breathing, spectrum, wave, reactive; zones: logo, scrollWheel) | class 0x0F / id 0x02 effect, 0x04 brightness | OpenRGB, Synapse 4 analysis | no |

## Not verified

- Everything above: no hardware test yet.
- Lighting effects are inferred from the Razer extended-matrix family (OpenRGB marks this device `EXTENDED`); no per-effect method list is published for this model.
- DPI, DPI stages, polling rate and battery are not mapped (no OpenRazer class and no DPI/polling data in OpenRGB).
- The wireless link path is the Firefly Hyperflux mouse mat (1532:0068), which is not part of this pack.

Nothing is sent unless *Experimental mode* and *Allow Razer device writes* are both on. Settings are
live-only: they are sent when you change them and never re-applied from a profile.

## Sources

- OpenRGB Razer controller (GPL-2.0 (facts only)): USB id, name, HID detection data, transaction id, lighting zones and matrix layout from Controllers/RazerController/RazerDevices.{h,cpp} and the HID detector table. Facts only; no code copied.
- Razer Synapse 4 static analysis: 90-byte frame, checksum, Chroma class 0x0F extended-matrix effect commands, region and effect ids. Interoperability analysis, facts only.

## Test log

No hardware test recorded yet. If you own this device, try it and add a `tested` entry to `device.json`.
