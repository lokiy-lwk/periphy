# SteelSeries Arctis Nova 5

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The Arctis Nova 5 / Nova 5X base station (USB `1038:2232` / `1038:2253`). Periphy can set sidetone, mic volume, mute LED brightness, auto power-off, the volume limiter and a 10-band parametric EQ, and read the battery and chat/game levels.

## What works

- **Sidetone**: 0-10. `00 39 <level>`.
- **Mic volume**: 0-15. `00 37 <level>`.
- **Mute LED brightness**: 0-3 (0, 1, 4, 0x0A). `00 AE <level>`.
- **Auto power-off**: 0-90 minutes. `00 A3 <minutes>`.
- **Volume limiter**: `00 27 <0|1>`.
- **EQ**: `00 33` + ten 6-byte bands (frequency u16le, filter type, gain `0x14` = 0 dB +2 per dB, Q u16le x1000), disabled bands use frequency 20001.
- **Battery / chatmix**: `00 B0` status reply; battery at data[3], charging at data[4], game/chat at data[5]/data[6].
- Every setter is followed by `00 09` and `00 35 01`.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `2232`, `2253` | - | HeadsetControl `steelseries_arctis_nova_5.hpp` | No |
| Channel: interface 3, usage page `0xffc0`, usage 1, report ID 0, 64-byte reports | - | HeadsetControl | No |
| Sidetone / mic volume | `00 39`, `00 37` | HeadsetControl | No |
| Mute LED | `00 AE` | HeadsetControl | No |
| Auto-off / limiter | `00 A3`, `00 27` | HeadsetControl | No |
| Parametric EQ | `00 33` | HeadsetControl | No |
| Status | `00 B0` | HeadsetControl | No |
| Save | `00 09`, `00 35 01` | HeadsetControl | No |

HeadsetControl is GPL-3.0. The facts are re-expressed as JSON; no HeadsetControl code is included.

## Not verified

- Every write and reply offset. Nothing has been seen on the wire by a Periphy maintainer, so all commands are `inferred` and need Experimental mode.
- The EQ writes a user band layout; the filter-type table has no notch, so notch falls back to peaking (as in HeadsetControl).
- ChatMix is read-only.
