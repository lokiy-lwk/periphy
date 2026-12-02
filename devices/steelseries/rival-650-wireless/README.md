# SteelSeries Rival 650 Wireless

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wireless Rival 650 (USB `1038:1726` in 2.4 GHz mode, `1038:1727` wired). Periphy can set the DPI, the polling rate, the lift-off distance and the sleep timer, and read the battery.

## What works

- **DPI**: 100-12000 in steps of 100. `15 01 <raw>`, raw 0-119. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `17 <code>`, codes 4 / 3 / 2 / 1.
- **Lift-off distance**: 1-8 -> two little-endian bytes `78 74` / `6F 73` / `6A 6E` / `65 69` / `60 64` / `5B 5F` / `56 5A` / `51 55`.
- **Sleep timer**: 60-1200 s -> `2B 01 01 00 00 00 <lo> <hi>`.
- **Battery / charging**: request `AA 01`, reply 3 bytes; level at data[0], charging at data[2].

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `1726` (2.4 GHz) / `1727` (wired) | - | rivalcfg `rival650.py` (`0x172B` wired), SteelSeries catalog | No |
| Channel: interface 0, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 0`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `15 01 <0-119>` | rivalcfg `rival650.py` (`sensitivity1`) | No |
| Polling rate | `17 04/03/02/01` | rivalcfg `rival650.py` (`polling_rate`) | No |
| Lift-off | `20 01 <u16le code>` | rivalcfg `rival650.py` (`lift_off_distance`) | No |
| Sleep timer | `2B 01 01 00 00 00 <seconds u16le>` | rivalcfg `rival650.py` (`sleep_timer`) | No |
| Battery | `AA 01` | rivalcfg `rival650.py` (`battery_level`) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write and the battery decoder. Nothing has been seen on the wire, so everything is `inferred` and needs Experimental mode.
- The old lift-off mapping sent the level number (1-8) as one byte instead of the documented 16-bit code; the sleep timer was written as minutes instead of seconds; the DPI was capped at 1000.
- rivalcfg lists the wired id as `0x172B`; the pack keeps `0x1727` from its catalog and both are driven with the same command set.
