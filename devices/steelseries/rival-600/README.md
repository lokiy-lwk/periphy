# SteelSeries Rival 600

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Rival 600 (USB `1038:1724`, Dota 2 Edition `1038:172E`). Periphy can set the DPI and the polling rate.

## What works

- **DPI**: 100-12000 in steps of 100. `03 00 01 <raw> 00 42`, raw 0-119 (one byte covers the whole range). Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `04 00 <code>`, codes 4 / 3 / 2 / 1.
- Lighting is not exposed: it is a feature-report RGB gradient (0x05) the byte format cannot build.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `1724`, `172E` | - | rivalcfg `rival600.py` | No |
| Channel: interface 0, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 0`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `03 00 01 <0-119> 00 42` | rivalcfg `rival600.py` (`sensitivity1`) | No |
| Polling rate | `04 00 04/03/02/01` | rivalcfg `rival600.py` (`polling_rate`) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- The old pack capped DPI at 1000; rivalcfg's output range is 0-119 for the whole 100-12000 span, so the cap was unnecessary.
- Only DPI stage 1 is written; stage 2 (`03 00 02`) is not exposed.
- Not saved to onboard memory.
