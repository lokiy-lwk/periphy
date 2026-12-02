# SteelSeries Rival 95

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The Rival 95 family: USB `1038:1706` (Rival 95), `1038:1707` (MSI Edition), `1038:1704` (PC Bang) and `1038:1708` (Rival 100 PC Bang, which rivalcfg drives with this profile). Periphy can set the DPI and the polling rate.

## What works

- **DPI**: eight documented presets: 250, 500, 1000, 1250, 1500, 1750, 2000 and 4000. `03 01 <code>`, codes 8..1. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `04 00 <code>`, codes 4 / 3 / 2 / 1.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `1706` / `1707` / `1704` / `1708` | - | rivalcfg `rival95.py` | No |
| Channel: interface 0, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 0`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `03 01 <8..1>` | rivalcfg `rival95.py` (`sensitivity1`) | No |
| Polling rate | `04 00 04/03/02/01` | rivalcfg `rival95.py` (`polling_rate`) | No |
| Save | `09 00` | rivalcfg `rival95.py` (`save_command`) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- The DPI presets are not a uniform ladder (1000->1250 is 250, 1250->1500 is 250, 1500->1750 is 250, 1750->2000 is 250, then 2000->4000 is 2000). The stage editor uses a 250 DPI step; a value without a documented preset code is not sent.
- DPI stages: the write sends the active stage's DPI as preset 1.
- The button-under-the-wheel mode (0x0B) and per-preset DPI 2 are not exposed.
