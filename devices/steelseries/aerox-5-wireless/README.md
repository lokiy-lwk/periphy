# SteelSeries Aerox 5 Wireless

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The Aerox 5 Wireless (2.4 GHz `1038:1852`, wired `1038:1854`; Destiny 2 `1038:185C` / `1038:185E`; Diablo IV `1038:1860` / `1038:1862`). Periphy drives the 2.4 GHz dongle: DPI, polling rate, start-up lighting and battery.

## What works

- **DPI**: 100-18000 in steps of 100, raw from the TrueMove Air table (0x00-0xD6). `6D 01 00 <raw>`. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `6B <code>`, codes 3 / 2 / 1 / 0.
- **Start-up lighting**: Off (`67 00`) or Rainbow (`67 01`).
- **Battery**: request `D2`; reply byte 1 bit 7 = charging, bits 0-6 = (level + 1) x 5 %.
- The three lighting zones are stored only.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `1852` / `185C` / `1860` (2.4 GHz) | - | rivalcfg `aerox5_wireless_wireless.py` | No |
| USB ids `1854` / `185E` / `1862` (wired) | - | rivalcfg `aerox5_wireless_wired.py` | Not driven by this pack |
| Channel: interface 3, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 3`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `6D 01 00 <raw>` | rivalcfg (wireless patch) | No |
| Polling rate | `6B 03/02/01/00` | rivalcfg (wireless patch) | No |
| Start-up lighting | `67 00/01` | rivalcfg (wireless patch) | No |
| Battery | `D2` | rivalcfg `battery_level` (wireless patch) | No |
| Save | `51 00` | rivalcfg (wireless patch) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- The wired ids use unpatched command bytes and are not driven.
- DPI stages: the write sends the active stage's DPI as preset 1.
- Zone colours are stored only: one `#rrggbb` value cannot be expanded to three bytes.
- The reactive colour, rainbow-enable command, sleep/dim timers and button mapping are not exposed.
