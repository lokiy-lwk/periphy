# SteelSeries Kinzu v2

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Kinzu v2 family: USB `1038:1366` (Kinzu v2 Pro Edition) and `1038:1378` (Kinzu v2). Periphy can set the DPI and the polling rate.

## What works

- **DPI**: four documented presets: 400, 800, 1600 and 3200. `03 01 <code>`, codes 4..1. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `04 00 <code>`, codes 4 / 3 / 2 / 1.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `1366` / `1378` | - | rivalcfg `kinzuv2.py` | No |
| Channel: interface 0, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 0`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `03 01 <4..1>` | rivalcfg `kinzuv2.py` (`sensitivity1`) | No |
| Polling rate | `04 00 04/03/02/01` | rivalcfg `kinzuv2.py` (`polling_rate`) | No |
| Save | `09 00` | rivalcfg `kinzuv2.py` (`save_command`) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- rivalcfg warns that the Kinzu v2 becomes laggy or crashes when commands are sent too quickly; the pack uses a 20 ms write gap.
- DPI stages: the write sends the active stage's DPI as preset 1.
