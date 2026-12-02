# Razer BlackWidow V4 Pro 75% (Wireless)

Support level: **experimental** (added from OpenRGB's device table; not tested on hardware).

USB ids: 1532:02b4. Driver: `builtin:razer-hid` (90-byte HID feature report), transaction id `0x1f`, 6x18 LED matrix.

## Evidence

| Setting | Bytes | Source | Confirmed? |
|---|---|---|---|
| USB id, transaction id, extended matrix, 6x18 layout | 1532:02b4, `0x1f` | OpenRGB Razer controller | no |
| Lighting effects (Off, Static, Breathing, Spectrum cycling, Wave, Reactive, Per key) | class 0x0F / id 0x02 effect, 0x04 brightness | Synapse 4 analysis | no |
| Per-key frame rows | class 0x0F / id 0x03 rows, id 0x02 custom frame | Synapse 4 analysis, OpenRazer | no |

## Not verified

- Everything above: no hardware test yet. Wireless operation may need a different transaction id over the dongle.
- The polling-rate command, battery probes, wireless link status, macros and key remapping are not mapped.
- The 75% board's matrix column use is inferred from the shared 6x18 layout.

Nothing is sent unless *Experimental mode* and *Allow Razer device writes* are both on. Settings are
live-only: they are sent when you change them and never re-applied from a profile.

## Sources

- OpenRGB Razer controller (GPL-2.0 (facts only)): USB id, HID interface, transaction id, extended-matrix type and 6x18 layout. Facts only; no code copied.
- Razer Synapse 4 static analysis: 90-byte frame, checksum, Chroma class 0x0F commands, custom-frame rows, region and effect ids. Interoperability analysis, facts only.

## Test log

No hardware test recorded yet. If you own this device, try it and add a `tested` entry to `device.json`.
