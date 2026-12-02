# SteelSeries Aerox 3

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Aerox 3 (USB `1038:1836`). Periphy can set the DPI, the polling rate and the brightness, and switch the rainbow effect between Off and Rainbow.

## What works

- **DPI**: 200-8500 in steps of 100. `2D 01 01 <raw>`, raw from `truemove_core` (4-197). Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `2B <code>`, codes 4 / 3 / 2 / 1.
- **Brightness**: 0-100. `23 <value>`.
- **Lighting effect**: Off (`27 00 00` + `22 00`) or Rainbow (`27 01 00` + `22 07`).
- Per-zone colours are stored only.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB id `1836` | - | rivalcfg `aerox3.py` | No |
| Channel: interface 3, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 3`, OUTPUT reports); usage page not stated by any source | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `2D 01 01 <raw>` | rivalcfg `aerox3.py` (`sensitivity`) + `devices/dpi/truemove_core.py` | No |
| Polling rate | `2B 04/03/02/01` | rivalcfg `aerox3.py` (`polling_rate`) | No |
| Brightness | `23 <0-100>` | rivalcfg `aerox3.py` (`led_brightness`) | No |
| Rainbow on / off | `27 01 00` + `22 07` / `27 00 00` + `22 00` | rivalcfg `aerox3.py` | No |
| Zone colours | `21 01` / `21 02` / `21 04` + `<rr gg bb>` | rivalcfg `aerox3.py` | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- The vendor usage page and interface come from rivalcfg's endpoint, not from a HID descriptor dump.
- DPI uses the standard `mouse.dpi` stage editor; the write sends the active stage's DPI as preset 1.
- Zone colours cannot be built from one `#rrggbb` value by the data format.
