# SteelSeries Arctis 7+

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The Arctis 7+ (USB `1038:2212`, the 2.4 GHz transmitter; `1038:2210` is the headset side). Periphy can set sidetone, the auto power-off timer and a 10-band EQ, and read the battery and chat/game levels.

## What works

- **Sidetone**: 0-3. `00 39 <level>`.
- **Auto power-off**: 0-90 minutes. `00 A3 <minutes>`.
- **EQ**: ten fixed bands, gain only. `00 33` + 10 bytes (`0x18` = 0 dB, +2 per dB, 0.5 dB steps) + a terminator.
- **Battery / chatmix**: `00 B0` status reply; battery at data[2] as a 0-4 level (mapped to 0-100), charging at data[3], game/chat at data[4]/data[5].
- Every setter is followed by save `00 09`.
- Four built-in EQ presets ship in `eq-presets.json`.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `2212` (transmitter) / `2210` | - | HeadsetControl, SteelSeries GG firmware metadata | No |
| Channel: interface 3, usage page `0xffc0`, usage 1, report ID 0, 64-byte reports | - | HeadsetControl `steelseries_arctis_7_plus.hpp` | No |
| Sidetone | `00 39 <0-3>` | HeadsetControl | No |
| Inactive time | `00 A3 <0-90>` | HeadsetControl | No |
| EQ | `00 33` + 10 gains + `00` | HeadsetControl | No |
| Status / battery | `00 B0`, reply as above | HeadsetControl | No |
| Save | `00 09` | HeadsetControl | No |
| EQ presets (Flat / Bass Boost / Smiley / Focus) | - | HeadsetControl `getEqualizerPresets` | No |

HeadsetControl is GPL-3.0. The facts are re-expressed as JSON; no HeadsetControl code is included.

## Not verified

- Every write and reply offset. Nothing has been seen on the wire by a Periphy maintainer, so all commands are `inferred` and need Experimental mode.
- The battery is decoded as the 0-4 level HeadsetControl reads; a firmware change to a direct percentage would need a new pack.
- ChatMix is read-only; the game/chat bytes are exposed as diagnostics, not as a writable balance.
- Product ids `0x220E` and `0x2236` from the same HeadsetControl class are not claimed by this pack.
