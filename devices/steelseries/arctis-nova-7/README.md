# SteelSeries Arctis Nova 7

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The Arctis Nova 7 (USB `1038:2200` receiver and `1038:2202` transmitter, the 2.4 GHz base station). Periphy can set sidetone, mic volume, mute LED brightness, auto power-off, the volume limiter and a 10-band EQ, and read the battery and chat/game levels.

## What works

- **Sidetone**: 0-3. `00 39 <level>`.
- **Mic volume**: 0-7. `00 37 <level>`.
- **Mute LED brightness**: 0-3 (custom slider). `00 AE <level>`.
- **Auto power-off**: `00 A3 <minutes>`.
- **Volume limiter**: `00 3A <0|1>`.
- **EQ**: ten fixed bands, gain only. `00 33` + 10 bytes (`0x14` = 0 dB, +1 per dB) + a terminator.
- **Battery / chatmix**: `00 B0` status reply; battery at data[2] as a 0-4 level, charging at data[3] (`1` or `2`), game/chat at data[4]/data[5].
- Four built-in EQ presets ship in `eq-presets.json`. No save command is sent (HeadsetControl only saves after sidetone on the Gen 2 model, which is not claimed here).

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `2200` (receiver) / `2202` (transmitter) | - | SteelSeries GG firmware metadata (`arctis_nova_7_rx` / `_tx`), HeadsetControl (`0x2202`) | No |
| Channel: interface 3, usage page `0xffc0`, usage 1, report ID 0, 64-byte reports | - | HeadsetControl `steelseries_arctis_nova_7.hpp` | No |
| Sidetone / mic volume / mute LED | `00 39`, `00 37`, `00 AE` | HeadsetControl | No |
| Auto-off / limiter | `00 A3`, `00 3A` | HeadsetControl | No |
| EQ | `00 33` + 10 gains + `00` | HeadsetControl | No |
| Status / battery / chatmix | `00 B0` | HeadsetControl | No |
| EQ presets | - | HeadsetControl `getEqualizerPresets` | No |

HeadsetControl is GPL-3.0. The facts are re-expressed as JSON; no HeadsetControl code is included.

## Not verified

- Every write and reply offset. Nothing has been seen on the wire by a Periphy maintainer, so all commands are `inferred` and need Experimental mode.
- Battery is decoded as the 0-4 level of the original models. Gen 2 PIDs (`0x227e`, `0x22A1`, ...) report a direct percentage and need a separate pack.
- ChatMix is read-only; the game/chat bytes are exposed as diagnostics, not as a writable balance.
- The mute LED is a brightness slider (0-3); the standard `mic.led` template describes a mode, not a level.
