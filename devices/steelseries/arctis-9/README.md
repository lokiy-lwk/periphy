# SteelSeries Arctis 9

Wireless headset on the 0x1038:0x12c2 dongle. Nothing in this pack has been confirmed on hardware.

## What works

- Battery level and charging state from the `00 20` status query.
- Sidetone level 0-128, converted to the device's exponential 0xC0-0xFD range.
- Auto power-off (inactive time) in minutes.
- ChatMix game/chat levels are read from the status reply (read-only).

## Evidence

| Setting | Bytes (report ID first) | Source | Confirmed? |
|---|---|---|---|
| Status query | `00 20` (65-byte report) | HeadsetControl `steelseries_arctis_9.hpp`, Linux hid-steelseries patch | No |
| Battery | reply `data[3]`, 0x64-0x9A -> 0-100% | HeadsetControl | No |
| Charging | reply `data[4]` == 1 | HeadsetControl | No |
| Connection | reply `data[1]`, 3 = off | HeadsetControl / reverse-engineering write-up | No |
| Sidetone | `06 00 <mapped>` | HeadsetControl `setSidetone` | No |
| Auto-off | `06 00 <minutes*60 as u16be>` | HeadsetControl `setInactiveTime` | No |
| Save | `90 00` | HeadsetControl `saveState`, kernel patch | No |
| ChatMix | reply `data[9]` game, `data[10]` chat | HeadsetControl `getChatmix` | No |

## Not verified

- The exponential sidetone map is a data-table reproduction of HeadsetControl's `log2(level)*100` curve; the exact perceived curve was not measured.
- The 0x20 reply length is 64 bytes on the dongle; a shorter 12-byte reply is also reported for ChatMix. The parser reads the 64-byte layout.
- 0x12C4 is listed for detection only. It may be a charge-only USB port and is not driven.
- Experimental mode is required for every inferred write and parser.
