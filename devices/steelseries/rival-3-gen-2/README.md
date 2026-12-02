# SteelSeries Rival 3 Gen 2

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Rival 3 Gen 2 (USB `1038:1870`). Periphy can set the DPI, the polling rate, the brightness and the start-up rainbow effect.

## What works

- **DPI**: 200-8500 in steps of 100. `34 01 00 <raw> <raw>`, raw from `truemove_core` for X and Y. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `2B <code>`, codes 4 / 3 / 2 / 1.
- **Brightness**: 0-100. `23 <value>`.
- **Lighting effect**: Off (`27 00 00`) or Rainbow (`27 01 00`).
- Per-zone colours are stored only.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB id `1870` | - | rivalcfg `rival3_gen2.py` | No |
| Channel: interface 3, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 3`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `34 01 00 <x> <y>` | rivalcfg `rival3_gen2.py` (`sensitivity`, xy_mapping xyxy) | No |
| Polling rate | `2B 04/03/02/01` | rivalcfg `rival3_gen2.py` (`polling_rate`) | No |
| Brightness | `23 <0-100>` | rivalcfg `rival3_gen2.py` (`led_brightness`) | No |
| Default lighting | `27 00/01 00` | rivalcfg `rival3_gen2.py` (`default_lighting`) | No |
| Zone colours | `21 01/02/04 ...` | rivalcfg `rival3_gen2.py` | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- Separate X and Y DPI is not supported; the same value is written to both axes.
- The old DPI frame dropped the count and selected-preset bytes and wrote only one axis.
- Zone colours cannot be built from one `#rrggbb` value by the data format.
