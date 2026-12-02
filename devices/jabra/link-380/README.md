# Jabra Link 380 (paired headset)

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery level and charging (polled).
- Sidetone, volume limiter, voice prompts, busylight and inactivity timer.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB ids `0b0e:24c7/24c8/24c9/24ca` | [HeadsetControl](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/jabra_link_380.hpp) (GPL-3.0) | external |
| GNP address `0x04`, usage page `0xff00` usage `0x01`, interface 3, report `0x05` | HeadsetControl | external |
| Same `12/xx` and `13/xx` commands as the Link 390 | HeadsetControl `protocols/jabra_gnp_protocol.hpp` | external, verified with an Evolve2 65 on Linux |

GPL-3.0, re-expressed as data.

## Not verified

- No Periphy hardware test; writes are inferred and Experimental-only.
- Fixed host sequence 0; the device echoes it and the parser checks response type and command.
- Sidetone is a six-step index; mute is not exposed.

## Test log

None yet.
