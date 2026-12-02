# SteelSeries Kana v2

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Kana v2 (USB `1038:137A`). Periphy can set the DPI, the polling rate and the LED brightness.

## What works

- **DPI**: eight documented presets: 400, 800, 1200, 1600, 2000, 2400, 3200 and 4000. `03 01 <code>`, codes 8..1. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `04 00 <code>`, codes 4 / 3 / 2 / 1.
- **LED brightness**: Off / Low / Medium / High. `05 01 <1-4>` and `05 02 <1-4>` (both presets get the same level).

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB id `137A` | - | rivalcfg `kanav2.py` | No |
| Channel: interface 0, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 0`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `03 01 <8..1>` | rivalcfg `kanav2.py` (`sensitivity1`) | No |
| Polling rate | `04 00 04/03/02/01` | rivalcfg `kanav2.py` (`polling_rate`) | No |
| Brightness | `05 01/02 01-04` | rivalcfg `kanav2.py` (`led_brightness1/2`) | No |
| Save | `09 00` | rivalcfg `kanav2.py` (`save_command`) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- The DPI presets are not a uniform ladder; the stage editor uses a 400 DPI step and a value without a documented preset code is not sent.
- DPI stages: the write sends the active stage's DPI as preset 1.
- The two preset-specific brightness levels cannot be set independently from one control; both commands receive the chosen level.
