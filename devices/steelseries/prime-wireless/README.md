# SteelSeries Prime Wireless

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The Prime Wireless (USB `1038:1840` in 2.4 GHz mode, `1038:1842` in wired mode). Periphy drives the 2.4 GHz dongle: DPI, polling rate, start-up lighting and battery. The wired-mode id is recognised but not driven.

## What works

- **DPI**: 100-18000 in steps of 100, raw from the TrueMove Air table (0x00-0xD6). `6D 01 00 <raw>`. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `6B <code>`, codes 3 / 2 / 1 / 0.
- **Start-up lighting**: Off (`67 00`) or Rainbow (`67 01`).
- **Battery**: request `D2`; reply byte 1 bit 7 = charging, bits 0-6 = (level + 1) x 5 %.
- Logo colour is stored only.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB id `1840` (2.4 GHz) | - | rivalcfg `prime_wireless_wireless.py` | No |
| USB id `1842` (wired) | - | rivalcfg `prime_wireless_wired.py` | Not driven by this pack |
| Channel: interface 3, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 3`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `6D 01 00 <raw>` | rivalcfg (wireless patch `0x2D \| 0x40`) | No |
| Polling rate | `6B 03/02/01/00` | rivalcfg (wireless patch) | No |
| Start-up lighting | `67 00/01` | rivalcfg (wireless patch) | No |
| Battery | `D2` | rivalcfg `battery_level` (wireless patch) | No |
| Save | `51 00` | rivalcfg (`0x11 \| 0x40`) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings and the battery parser are `inferred` and need Experimental mode.
- The wireless variant patches the first command byte with `0x40`; the wired `0x1842` mode uses different bytes and is not driven.
- DPI stages: the write sends the active stage's DPI as preset 1.
- The LED colour is stored only: one `#rrggbb` value cannot be expanded to three bytes.
- Sleep and dim timers are not exposed (3-byte millisecond values).
