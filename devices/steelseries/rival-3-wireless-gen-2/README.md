# SteelSeries Rival 3 Wireless Gen 2

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wireless Rival 3 Gen 2 (USB `1038:1872`, the 2.4 GHz dongle). Periphy can set the DPI and the polling rate, and read the battery.

## What works

- **DPI**: 100-18000 in steps of 100. `2C 01 01 <x> 00 00 00 00 <y> 00 00 00 00`, raw from `truemove_air` (X = Y). Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `17 <code>`, codes 3 / 2 / 1 / 0.
- **Battery / charging**: request `AA 01`, reply 3 bytes; level at data[0], charging flag at data[2].

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB id `1872` (dongle) | - | rivalcfg `rival3_wireless_gen2.py` | No |
| Channel: interface 3, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 3`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `2C 01 01 <x> 00 00 00 00 <y> 00 00 00 00` | rivalcfg `rival3_wireless_gen2.py` (`sensitivity`, xxyy with five slots) | No |
| Polling rate | `17 03/02/01/00` | rivalcfg `rival3_wireless_gen2.py` (`polling_rate`) | No |
| Battery | `AA 01` | rivalcfg `rival3_wireless_gen2.py` (`battery_level`) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write and the battery decoder. Nothing has been seen on the wire, so everything is `inferred` and needs Experimental mode.
- Separate X and Y DPI is not supported; the handshake pads both axis lists to five slots.
- The old DPI frame wrote only `2C <dpi>`.
