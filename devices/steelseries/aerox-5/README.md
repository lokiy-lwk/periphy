# SteelSeries Aerox 5

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Aerox 5 (USB `1038:1850`). Periphy can set the DPI, the polling rate, the brightness and switch the rainbow effect on or off.

## What works

- **DPI**: 100-18000 in steps of 100. Command `2D 01 00 <raw>`, raw from `truemove_air` (0-214).
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. Command `2B <code>`, codes 4 / 3 / 2 / 1.
- **Brightness**: 0-100. Command `23 <value>`.
- **Lighting effect**: Off (`27 00 00`) or Rainbow (`27 01 00` and the mask `22 07`).
- Per-zone colours are stored only.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB id `1850` | - | rivalcfg `aerox5.py` | No |
| Control channel: interface 3, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 3`, OUTPUT reports); usage page not stated by any source | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `2D 01 00 <raw>` | rivalcfg `aerox5.py` (`sensitivity`) + `devices/dpi/truemove_air.py` | No |
| Polling rate | `2B 04/03/02/01` | rivalcfg `aerox5.py` (`polling_rate`) | No |
| Brightness | `23 <0-100>` | rivalcfg `aerox5.py` (`led_brightness`) | No |
| Rainbow on / off | `27 01 00` + `22 07` / `27 00 00` | rivalcfg `aerox5.py` | No |
| Zone colours | `21 <mask> <padding> <rr gg bb>` | rivalcfg `aerox5.py` | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- The vendor usage page and interface come from rivalcfg's endpoint, not from a HID descriptor dump.
- DPI uses the standard `mouse.dpi` stage editor; the write sends the active stage's DPI as preset 1.
- The wireless variant patches the first command byte with `0x40` and is not covered by this pack.
