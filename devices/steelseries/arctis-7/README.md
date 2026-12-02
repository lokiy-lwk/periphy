# SteelSeries Arctis 7

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The Arctis 7 / Arctis 7 2019 wireless headset (USB `1038:1260` / `1038:12AD`, the base station). Periphy can set sidetone, the auto power-off timer and the headset LEDs, and read the battery.

## What works

- **Sidetone**: 0-18. `06 35 01 00 <level>`; off is `06 35`.
- **Auto power-off**: 0-90 minutes. `06 51 <minutes>`.
- **Headset LEDs**: `06 55 01 02` (on) / `06 55 01 00` (off).
- **Battery**: request `06 18`, reply 8 bytes, level at data[2].
- Every write is followed by save `06 09`.
- **ChatMix** is read-only (request `06 24`); no setter is documented, so the balance is stored only.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `1260`, `12AD` | - | HeadsetControl `steelseries_arctis_7.hpp` | No |
| Channel: interface 5, usage page `0xff43`, usage `0x0202`, report ID `0x06`, 31-byte packets | - | HeadsetControl | No |
| Sidetone | `06 35 01 00 <0-18>` / `06 35` | HeadsetControl | No |
| Inactive time | `06 51 <0-90>` | HeadsetControl | No |
| LED on / off | `06 55 01 02` / `06 55 01 00` | HeadsetControl | No |
| Battery request / reply | `06 18`, level at reply[2] | HeadsetControl | No |
| Save | `06 09` | HeadsetControl | No |

HeadsetControl is GPL-3.0, the same family as Periphy. The facts are re-expressed as JSON; no HeadsetControl code is included.

## Not verified

- Every write and reply offset. Nothing has been seen on the wire by a Periphy maintainer, so all commands are `inferred` and need Experimental mode.
- The reply parser assumes the input report starts with the report ID `0x06`, which the driver strips before decoding; if a unit differs, the battery value will be shifted.
- The ChatMix dial is not polled (its reply cannot be told apart from the battery reply without a distinct opcode).
