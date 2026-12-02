# Razer Lancehead Tournament Edition

Support level: **experimental** (generated from the device catalog; not tested on hardware).

USB ids: 1532:0060. Driver: `builtin:razer-hid` (90-byte HID feature report), transaction id `0x3f`.

## Evidence

| Setting | Bytes | Source | Confirmed? |
|---|---|---|---|
| USB ids, transaction id | 1532:0060, `0x3f` | OpenRazer / OpenRGB | no |
| DPI (up to 16000 DPI) | class 0x04 / id 0x05 | OpenRazer | no |
| Polling rate (125 Hz, 500 Hz, 1000 Hz) | class 0x00 / id 0x05 | OpenRazer | no |
| Lighting (effects: Off, Static, Breathing, Spectrum cycling, Wave, Reactive; zones: leftSide, logo, rightSide, scrollWheel) | class 0x0F / id 0x02 effect, 0x04 brightness | Synapse 4 analysis, OpenRazer | no |

## Not verified

- Everything above: no hardware test yet. Wireless models may need a different transaction id over the dongle.
- DPI stages, macros, button remapping, per-key lighting and battery are not mapped.

Nothing is sent unless *Experimental mode* and *Allow Razer device writes* are both on. Settings are
live-only: they are sent when you change them and never re-applied from a profile.

## Sources

- OpenRazer (GPL-2.0 (facts only)): USB ids, name, transaction id, DPI max, polling rates, lighting zones and effects (commit dac0e0e). Re-expressed; no code copied.
- OpenRGB Razer controller (GPL-2.0 (facts only)): USB ids and HID interface. Facts only.
- Razer Synapse 4 static analysis: 90-byte frame, checksum, Chroma class 0x0F commands, region and effect ids. Interoperability analysis, facts only.

## Test log

No hardware test recorded yet. If you own this device, try it and add a `tested` entry to `device.json`.
