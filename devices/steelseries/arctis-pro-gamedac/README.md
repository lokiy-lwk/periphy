# SteelSeries Arctis Pro (GameDAC)

Wired Arctis Pro on the GameDAC / 2019 base station (0x1038:0x1252 and 0x1038:0x1280). Nothing in this pack has been confirmed on hardware.

## What works

- Sidetone level 0-18.
- Auto power-off (inactive time) in minutes.
- Headset LEDs on/off.
- Battery level from the `06 18` query.

## Evidence

| Setting | Bytes (report ID first) | Source | Confirmed? |
|---|---|---|---|
| Battery request | `06 18` | HeadsetControl `steelseries_arctis_7.hpp` | No |
| Battery level | reply `data[2]`, 0-100% | HeadsetControl | No |
| Sidetone | `06 35 01 00 <0-18>` / off `06 35` | HeadsetControl | No |
| Auto-off | `06 51 <minutes>` | HeadsetControl | No |
| LEDs | `06 55 01 02` on / `06 55 01 00` off | HeadsetControl | No |
| Save | `06 09` | HeadsetControl | No |
| ChatMix | request `06 24`, reply `data[2]`/`data[3]` | HeadsetControl | No |

## Not verified

- ChatMix needs a second reply that cannot be told apart from the battery reply by the data format, so it is not polled and the control stays in the profile.
- 0x1252 and 0x1280 are grouped because HeadsetControl declares the same protocol class for both.
- Every write and the battery parser are inferred. Experimental mode is required.
