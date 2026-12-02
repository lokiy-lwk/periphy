# SteelSeries Prime

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Prime (USB `1038:182E`; `1038:182A` Rainbow 6 Siege Black Ice Edition, `1038:1856` CS:GO Neo Noir Edition). Periphy can set the DPI, the polling rate and the wheel brightness.

## What works

- **DPI**: 50-18000 in steps of 50. `61 01 00 <raw lo> <raw hi>`, raw 1-360. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `5D <code>`, codes 4 / 3 / 2 / 1.
- **Brightness**: 0-100 % mapped to 0-256, written as a 16-bit little-endian value. `5F <lo> <hi>`.
- The wheel colour is stored only: the command needs three colour bytes the format cannot derive from `#rrggbb`.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `182E`, `182A`, `1856` | - | rivalcfg `prime.py` | No |
| Channel: interface 0, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 0`, OUTPUT reports); usage page not stated by any source | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `61 01 00 <raw u16le>` | rivalcfg `prime.py` (`sensitivity`) | No |
| Polling rate | `5D 04/03/02/01` | rivalcfg `prime.py` (`polling_rate`) | No |
| Brightness | `5F <0-256 u16le>` | rivalcfg `prime.py` (`led_brightness`) | No |
| Wheel colour | `62 01 <rr gg bb> + 16 bytes` | rivalcfg `prime.py` (`color`) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- DPI uses the standard `mouse.dpi` stage editor; the write sends the active stage's DPI as preset 1.
- Brightness is 16-bit; the old one-byte write wrapped 256 to 0.
