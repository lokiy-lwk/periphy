# SteelSeries Arctis 1 Wireless

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The Arctis 1 Wireless (USB `1038:12B3`, the 2.4 GHz base station; `1038:12B4` is the headset side). Periphy can set sidetone and the auto power-off timer, and read the battery.

## What works

- **Sidetone**: 0-18. `06 35 01 00 <level>`; off is `06 35`.
- **Auto power-off**: 0-90 minutes. `06 53 <minutes>`.
- **Battery**: request `06 12`, reply 8 bytes; level at data[3], status at data[2] (`0x01` = headset off).
- Every write is followed by save `06 09`.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `12B3` (transmitter) / `12B4` | - | HeadsetControl, SteelSeries GG firmware metadata | No |
| Channel: interface 3, usage page `0xff43`, usage `0x0202`, report ID `0x06`, 31-byte packets | - | HeadsetControl `steelseries_arctis_1.hpp` | No |
| Sidetone | `06 35 01 00 <0-18>` / `06 35` | HeadsetControl | No |
| Inactive time | `06 53 <0-90>` | HeadsetControl | No |
| Battery | `06 12`, level at reply[3] | HeadsetControl | No |
| Save | `06 09` | HeadsetControl | No |

HeadsetControl is GPL-3.0, the same family as Periphy. The facts are re-expressed as JSON; no HeadsetControl code is included.

## Not verified

- Every write and reply offset. Nothing has been seen on the wire by a Periphy maintainer, so all commands are `inferred` and need Experimental mode.
- The report ID (`0x06`) and 30-byte payload come from HeadsetControl's 31-byte writes; a descriptor dump should confirm them.
- HeadsetControl handles `0x12B6` (Arctis 1 Xbox), `0x12D7` (Arctis 7X) and `0x12D5` (Arctis 7P) with the same class; only `0x12B3` is claimed here.
