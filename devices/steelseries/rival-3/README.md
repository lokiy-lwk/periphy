# SteelSeries Rival 3

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Rival 3 (USB `1038:1824`; `1038:184C` is the same mouse on later firmware). Periphy can set the DPI, the polling rate and the light effect.

## What works

- **DPI**: 200-8500 in steps of 100. `0B 00 01 01 <raw>`, raw from `truemove_core`. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `04 00 <code>`, codes 4 / 3 / 2 / 1.
- **Light effect**: Steady (`06 00 04`), Breathing (`06 00 02`) or Rainbow shift (`06 00 00`).
- Per-zone colours are stored only.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `1824` / `184C` | - | rivalcfg `rival3.py` | No |
| Channel: interface 3, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 3`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `0B 00 01 01 <raw>` | rivalcfg `rival3.py` (`sensitivity`) + `truemove_core.py` | No |
| Polling rate | `04 00 04/03/02/01` | rivalcfg `rival3.py` (`polling_rate`) | No |
| Light effect | `06 00 <0/2/4>` | rivalcfg `rival3.py` (`light_effect`) | No |
| Zone colours | `05 00 <led> <rr gg bb> 64` | rivalcfg `rival3.py` | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- The old DPI frame omitted the preset count and selected-preset bytes (`0B 00 <dpi>`); the device reads the third byte as the count.
- DPI uses the standard `mouse.dpi` stage editor; the write sends the active stage's DPI as preset 1.
- Zone colours cannot be built from one `#rrggbb` value by the data format.
