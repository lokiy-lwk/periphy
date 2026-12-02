# Jabra Evolve2 65 Flex (USB)

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery level and charging (polled).
- Sidetone, volume limiter, voice prompts, busylight and inactivity timer.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB ids `0b0e:2517/2518/2519` | [HeadsetControl](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/jabra_evolve2_65_flex.hpp) (GPL-3.0) | external |
| GNP address `0x08` (headset on USB), usage page `0xff00` usage `0x01`, interface 3, report `0x05` | HeadsetControl | external |
| Same `12/xx` and `13/xx` commands as the Link dongles | HeadsetControl `protocols/jabra_gnp_protocol.hpp` | external, verified on Linux and macOS (fw 1.2.14) |

GPL-3.0, re-expressed as data. `2517` is also listed as the DFU id by Jabra; the pack never sends a firmware command.

## Not verified

- No Periphy hardware test; writes are inferred and Experimental-only.
- Fixed host sequence 0; the device echoes it and the parser checks response type and command.
- Sidetone is a six-step index; mute is not exposed.

## Test log

None yet.
