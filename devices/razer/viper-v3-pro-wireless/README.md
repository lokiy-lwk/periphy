# Razer Viper V3 Pro (Wireless)

Support level: **experimental** (generated from the device catalog; not tested on hardware).

USB ids: 1532:00c1. Driver: `builtin:razer-hid` (90-byte HID feature report), transaction id `0x1f`.

## Evidence

| Setting | Bytes | Source | Confirmed? |
|---|---|---|---|
| USB ids, transaction id | 1532:00c1, `0x1f` | OpenRazer / OpenRGB | no |
| DPI (up to 35000 DPI) | class 0x04 / id 0x05 | OpenRazer | no |
| Lift-off distance (1 / 2 / 3 mm) | class 0x0B / id 0x03 state, id 0x0B set, id 0x8B get | freenapse (Synapse 4 analysis), razerqdhid | no, but verified on the Viper V3 Pro by freenapse; not by Periphy |
| Polling rate (125 Hz, 500 Hz, 1000 Hz) | class 0x00 / id 0x05 | OpenRazer | no |
| Lighting (effects: none mapped; zones: none) | class 0x0F / id 0x02 effect, 0x04 brightness | Synapse 4 analysis, OpenRazer | no |

## Not verified

- Everything above: no hardware test yet. Wireless models may need a different transaction id over the dongle.
- DPI stages, macros, button remapping, per-key lighting and battery are not mapped.

Nothing is sent unless *Experimental mode* and *Allow Razer device writes* are both on. Settings are
live-only: they are sent when you change them and never re-applied from a profile.

## Sources

- OpenRazer (GPL-2.0 (facts only)): USB ids, name, transaction id, DPI max, polling rates, lighting zones and effects (commit dac0e0e). Re-expressed; no code copied.
- Razer Synapse 4 static analysis: 90-byte frame, checksum, Chroma class 0x0F commands, region and effect ids. Interoperability analysis, facts only.
- freenapse (MIT, facts only): https://github.com/MatthewSaintBull/freenapse — Synapse 4 sensor page: state 0x0B/0x03, lift 0x0B/0x0B, get 0x0B/0x8B; the symmetric 1/2/3 mm lift setting is verified on the Viper V3 Pro.
- razerqdhid (MIT, facts only): https://github.com/geezmolycos/razerqdhid/blob/main/docs/cmd_sensor-en.md — class 0x0B command ids and the lift value table.

## Test log

No hardware test recorded yet. If you own this device, try it and add a `tested` entry to `device.json`.
