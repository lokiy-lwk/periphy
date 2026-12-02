# SteelSeries Prime Mini Wireless

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The Prime Mini Wireless (USB `1038:1848`, the 2.4 GHz dongle). Periphy can set the DPI, the polling rate and the start-up lighting, and read the battery.

## What works

- **DPI**: 100-18000 in steps of 100. `6D 01 00 <raw>`, raw from `truemove_air` (0-214). Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `6B <code>`, codes 3 / 2 / 1 / 0.
- **Start-up lighting**: Off (`67 00`) or Rainbow (`67 01`).
- **Battery**: request `D2`; reply byte 1 bit 7 = charging, bits 0-6 = (level + 1) x 5 %.
- The sleep timer is stored only: rivalcfg writes it as a 24-bit millisecond value the byte format cannot build.
- The logo colour is stored only.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB id `1848` (2.4 GHz) | - | rivalcfg `prime_wireless_wireless.py` | No |
| USB id `184A` (wired) | - | rivalcfg `prime_wireless_wired.py` | Not driven by this pack |
| Channel: interface 3, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 3`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `6D 01 00 <raw>` | rivalcfg (wireless patch `0x2D \| 0x40`) | No |
| Polling rate | `6B 03/02/01/00` | rivalcfg (wireless patch) | No |
| Lighting | `67 00/01` | rivalcfg (wireless patch) | No |
| Battery | `D2` | rivalcfg `battery_level` (wireless patch) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- The wireless variant patches the first command byte with `0x40`; the wired `0x184A` mode uses different bytes and is not driven.
- DPI uses the standard `mouse.dpi` stage editor; the write sends the active stage's DPI as preset 1.
- Brightness is not exposed: the profile documents only a colour command.
