# SteelSeries Rival 3 Wireless

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wireless Rival 3 (USB `1038:1830`, the 2.4 GHz dongle). Periphy can set the DPI and the polling rate, and read the battery.

## What works

- **DPI**: 100-18000 in steps of 100. `20 01 01 <raw lo> <raw hi>`, raw from `truemove_air`. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `17 <code>`, codes 3 / 2 / 1 / 0.
- **Battery / charging**: request `AA 01`, reply 3 bytes; level at data[0], charging flag at data[2].

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB id `1830` (dongle) | - | rivalcfg `rival3_wireless.py` | No |
| Channel: interface 3, vendor usage page `0xffc0`, output reports | - | SteelSeries device catalog + rivalcfg (`endpoint: 3`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `20 01 01 <raw u16le>` | rivalcfg `rival3_wireless.py` (`sensitivity`) | No |
| Polling rate | `17 03/02/01/00` | rivalcfg `rival3_wireless.py` (`polling_rate`) | No |
| Battery | `AA 01` | rivalcfg `rival3_wireless.py` (`battery_level`) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write and the battery decoder. Nothing has been seen on the wire, so everything is `inferred` and needs Experimental mode.
- The old DPI frame wrote the DPI directly after `20`, which the device reads as a preset count.
- The 2.4 GHz dongle and the wired product are separate USB devices; this pack covers the dongle only.
