# SteelSeries Arctis Nova Pro Omni

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The Arctis Nova Pro Omni GameHub (USB `1038:2290`). Periphy can set sidetone and read the battery.

## What works

- **Sidetone**: 0-10. `01 38 <enable> <level>`, enable `1` on / `0` muted, level `0` = off.
- **Battery**: request `01 B0`; reply has the level at reply[6] and the status at reply[15] (`0x01` offline, `0x02` cable charging, `0x08` online).

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB id `2290` | - | HeadsetControl `steelseries_arctis_nova_pro_omni.hpp` | No (captured by HeadsetControl, not by Periphy) |
| Channel: usage page `0xffc0`, usage 1, interface 3, report ID `0x01`, 64-byte reports | - | HeadsetControl (firmware 0x0132 capture) | External capture |
| Sidetone | `01 38 <1> <0-10>` / `01 38 00 00` | HeadsetControl | External capture |
| Battery | `01 B0` | HeadsetControl | External capture |

HeadsetControl is GPL-3.0. The facts are re-expressed as JSON; no HeadsetControl code is included.

## Not verified

- Not tested by a Periphy maintainer: the pack stays `experimental`, so writes need Experimental mode.
- The hub sends unsolicited report ID `0x07` frames on the same interface; only payloads starting with `0xB0` are decoded.
- No other GameHub feature is documented in the source used.
