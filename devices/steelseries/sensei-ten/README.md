# SteelSeries Sensei TEN

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Sensei TEN (USB `1038:1832`, CS:GO Neon Rider Edition `1038:1834`). Periphy can set the DPI and the polling rate.

## What works

- **DPI**: 50-18000 in steps of 50. `55 00 01 01 <raw lo> <raw hi>`, raw 1-360. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `54 00 <code>`, codes 4 / 3 / 2 / 1.
- Logo and wheel colours are stored only: they use a feature-report RGB gradient the byte format cannot build.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `1832`, `1834` | - | rivalcfg `sensei_ten.py` | No |
| Channel: interface 0, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 0`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `55 00 <count=1> <selected=1> <raw u16le>` | rivalcfg `sensei_ten.py` (`sensitivity`) | No |
| Polling rate | `54 00 04/03/02/01` | rivalcfg `sensei_ten.py` (`polling_rate`) | No |
| Logo / wheel colours | feature report `5B 00` | rivalcfg `sensei_ten.py` | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- The old DPI frame wrote one byte directly after `55 00`; rivalcfg's `multidpi_range` needs the preset count, selected preset and a two-byte value.
- DPI uses the standard `mouse.dpi` stage editor; the write sends the active stage's DPI as preset 1.
