# SteelSeries Arctis 7X+

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The Arctis 7X+ (USB `1038:2216`, the 2.4 GHz transmitter; `1038:2214` is the headset side). It is the Xbox variant of the Arctis 7+ and uses the same protocol.

## What works

- **Sidetone**: 0-3. `00 39 <level>`.
- **Auto power-off**: 0-90 minutes. `00 A3 <minutes>`.
- **EQ**: ten fixed bands, gain only. `00 33` + 10 bytes (`0x18` = 0 dB, +2 per dB) + a terminator.
- **Battery / chatmix**: `00 B0` status reply; battery at data[2] (0-4 level), charging at data[3], game/chat at data[4]/data[5].
- Every setter is followed by save `00 09`.
- Four built-in EQ presets ship in `eq-presets.json`.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `2216` (transmitter) / `2214` | - | HeadsetControl (`0x2216` is "Arctis 7+ Xbox"), SteelSeries GG firmware metadata | No |
| Channel: interface 3, usage page `0xffc0`, usage 1, report ID 0, 64-byte reports | - | HeadsetControl `steelseries_arctis_7_plus.hpp` | No |
| Sidetone | `00 39 <0-3>` | HeadsetControl | No |
| Inactive time | `00 A3 <0-90>` | HeadsetControl | No |
| EQ | `00 33` + 10 gains + `00` | HeadsetControl | No |
| Status / battery | `00 B0` | HeadsetControl | No |
| Save | `00 09` | HeadsetControl | No |

HeadsetControl is GPL-3.0. The facts are re-expressed as JSON; no HeadsetControl code is included.

## Not verified

- Every write and reply offset. Nothing has been seen on the wire by a Periphy maintainer, so all commands are `inferred` and need Experimental mode.
- The identification as the Xbox Arctis 7+ follows HeadsetControl's product-id comment and the GG slug `arctis_7x_plus_tx`.
- ChatMix is read-only; the game/chat bytes are exposed as diagnostics.
