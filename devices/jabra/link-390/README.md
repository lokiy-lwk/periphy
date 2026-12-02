# Jabra Link 390 (paired headset)

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery level and charging (polled).
- Sidetone (six dB steps), volume limiter (IntelliTone), voice prompts, busylight and inactivity timer.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB ids `0b0e:2e50/2e51/2e56/2e57` | [HeadsetControl](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/jabra_link_390.hpp) (GPL-3.0) | external |
| GNP address `0x04`, usage page `0xff00` usage `0x05`, interface 3, 64-byte report `0x05` | HeadsetControl | external |
| Frame `05 dst src seq typeLen cmd sub payload` (typeLen = type shifted left 6 OR payload+6 length) | HeadsetControl `protocols/jabra_gnp_protocol.hpp` | external |
| Battery `12/02`, busylight `12/08`, sidetone `13/7c`, prompts `13/3a`, inactivity `13/90`, limiter `13/01` | HeadsetControl | external, verified with Evolve2 65 Flex and Evolve3 75 |

GPL-3.0, re-expressed as data.

## Not verified

- No Periphy hardware test; all writes are inferred and Experimental-only.
- The host sequence is fixed at 0. The device echoes it, and the parser also checks response type and command.
- Sidetone is a six-step index, not a continuous level; a mute state is not exposed.
- Inactivity is written in 5-minute units; UI minutes are rounded to the nearest listed value.

## Test log

None yet.
