# SteelSeries Prime+

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Prime+ (USB `1038:182C`). Periphy can set the DPI, the polling rate and the wheel brightness.

## What works

- **DPI**: 50-18000 in steps of 50. Command `61 01 00 <raw lo> <raw hi>`, raw 1-360.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. Command `5D <code>`, codes 4 / 3 / 2 / 1.
- **Brightness**: 0-100 % scaled to the 16-bit 0-256 range. Command `5F <lo> <hi>`.
- The wheel colour is stored only: the command needs three colour bytes the format cannot derive from `#rrggbb`.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB id `182C` | - | rivalcfg `prime_plus.py` | No |
| Control channel: interface 0, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 0`, OUTPUT reports); usage page assumed | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `61 <count=1> <selected=0> <raw u16le>` | rivalcfg `prime_plus.py` (`sensitivity`) | No |
| Polling rate | `5D 04/03/02/01` | rivalcfg `prime_plus.py` (`polling_rate`) | No |
| Brightness | `5F <0-256 as u16le>` | rivalcfg `prime_plus.py` (`led_brightness`) | No |
| Wheel colour | `62 01 <rr gg bb> + 16 bytes` | rivalcfg `prime_plus.py` (`color`) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- DPI uses the standard `mouse.dpi` stage editor; the write sends the active stage's DPI as preset 1.
- Brightness uses the full 16-bit rivalcfg range; the old Prime pack wrote one byte, which wrapped 256 to 0.
