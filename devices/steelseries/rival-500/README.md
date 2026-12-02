# SteelSeries Rival 500

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Rival 500 (USB `1038:170E`). Periphy can set the DPI and the polling rate; the logo and wheel colours are stored only.

## What works

- **DPI**: 100-12000 in steps of 100. `03 00 01 <raw> 00 42`, raw = (dpi - 100) / 100. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `04 00 <code>`, codes 4 / 3 / 2 / 1.
- Logo and wheel gradients are stored only.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB id `170E` | - | rivalcfg `rival500.py` | No |
| Channel: interface 0, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 0`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `03 00 01 <0x00-0x77> 00 42` | rivalcfg `rival500.py` (`sensitivity1`) | No |
| Polling rate | `04 00 04/03/02/01` | rivalcfg `rival500.py` (`polling_rate`) | No |
| Logo/wheel colours | `05 00` FEATURE + rgbgradientv2 | rivalcfg `rival500.py` | Stored only |
| Save | `09 00` | rivalcfg `rival500.py` (`save_command`) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- The LED commands are FEATURE reports with an rgbgradientv2 structure (multiple colour stops and a duration) that the data format cannot build; they are stored only.
- DPI stages: the write sends the active stage's DPI as preset 1.
- Button mapping (`31 00` FEATURE, 5-byte button fields) is not exposed.
