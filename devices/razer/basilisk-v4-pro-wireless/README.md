# Razer Basilisk V4 Pro (Wireless)

Support level: **experimental** (added from OpenRGB's device table and Razer's published specs; not tested on hardware).

USB ids: 1532:00e3. Driver: `builtin:razer-hid` (90-byte HID feature report), transaction id `0x1f`.

## Evidence

| Setting | Bytes | Source | Confirmed? |
|---|---|---|---|
| USB id, transaction id, extended matrix | 1532:00e3, `0x1f` | OpenRGB Razer controller | no |
| DPI (up to 50000 DPI) | class 0x04 / id 0x05 | Razer product page / OpenRazer layout | no |
| Lighting (effects: Off, Static, Spectrum cycling, Wave; zones: logo, scrollWheel) | class 0x0F / id 0x02 effect, 0x04 brightness | OpenRGB zones, Synapse 4 analysis | no |

## Not verified

- Everything above: no hardware test yet. Wireless operation may need a different transaction id over the dongle.
- The polling-rate command, battery probes, DPI stages, macros and button remapping are not mapped.
- The LED-strip zone OpenRGB lists for this model has no confirmed Razer region id, so it is not exposed.

Nothing is sent unless *Experimental mode* and *Allow Razer device writes* are both on. Settings are
live-only: they are sent when you change them and never re-applied from a profile.

## Sources

- OpenRGB Razer controller (GPL-2.0 (facts only)): USB id, HID interface, transaction id, extended-matrix type and zone names. Facts only; no code copied.
- Razer Basilisk V4 Pro product page: Focus Pro 50K Gen-3 sensor, 50000 DPI, 8000 Hz polling (facts only).
- Razer Synapse 4 static analysis: 90-byte frame, checksum, Chroma class 0x0F commands, region and effect ids. Interoperability analysis, facts only.

## Test log

No hardware test recorded yet. If you own this device, try it and add a `tested` entry to `device.json`.
