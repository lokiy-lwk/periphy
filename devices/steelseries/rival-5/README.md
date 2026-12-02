# SteelSeries Rival 5

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Rival 5 (USB `1038:183C`, Destiny Edition `1038:183E`). Periphy can set the DPI, the polling rate, the brightness and the rainbow effect.

## What works

- **DPI**: 100-18000 in steps of 100. `2D 01 00 <raw>`, raw from `truemove_air`. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `2B <code>`, codes 4 / 3 / 2 / 1.
- **Brightness**: five documented levels 0 / 25 / 50 / 75 / 100 % -> `23 00/0C/19/32/64`.
- **Lighting effect**: Off (`27 00 00`) or Rainbow (`27 01 00` + `22 FF 03`).
- Per-zone colours are stored only.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `183C`, `183E` | - | rivalcfg `rival5.py` | No |
| Channel: interface 3, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 3`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `2D 01 00 <raw>` | rivalcfg `rival5.py` (`sensitivity`) + `truemove_air.py` | No |
| Polling rate | `2B 04/03/02/01` | rivalcfg `rival5.py` (`polling_rate`) | No |
| Brightness | `23 <0/12/25/50/100>` | rivalcfg `rival5.py` (`led_brightness`) | No |
| Rainbow | `22 FF 03` + `27 01 00` | rivalcfg `rival5.py` | No |
| Zone colours | `21 <mask> <padding> <rr gg bb>` | rivalcfg `rival5.py` | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- The brightness command only has five documented levels, so the slider steps by 25 %.
- Zone colours cannot be built from one `#rrggbb` value by the data format.
