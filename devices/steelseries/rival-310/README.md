# SteelSeries Rival 310

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Rival 310 (USB `1038:1720`; `1038:171E` CS:GO Howl Edition, `1038:1736` PUBG Edition). Periphy can set the DPI and the polling rate.

## What works

- **DPI**: 100-12000 in steps of 100. Command `53 00 01 <raw> 00 42`, raw 0-119. This is one preset of the five the device stores.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. Command `54 00 <code>`, codes 4 / 3 / 2 / 1.
- Logo and wheel colours are shown as stored-only: they use an RGB-gradient feature report the byte format cannot build.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `1720`, `171E`, `1736` | - | rivalcfg `rival310.py` | No |
| Control channel: interface 0, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 0`, OUTPUT reports); usage page assumed from the other Rival models | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `53 00 01 <raw> 00 42` | rivalcfg `rival310.py` (`sensitivity1`) | No |
| Polling rate | `54 00 04/03/02/01` | rivalcfg `rival310.py` (`polling_rate`) | No |
| Logo / wheel colours | feature report `5B 00` | rivalcfg `rival310.py` | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- The vendor usage page and interface come from rivalcfg's endpoint, not from a HID descriptor dump.
- DPI uses the standard `mouse.dpi` stage editor; the write sends the active stage's DPI as preset 1.
- The configuration is not saved to onboard memory.
