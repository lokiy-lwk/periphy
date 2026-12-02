# ASTRO A50 Gen 4

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery percentage and charging (polled).
- Sidetone and microphone volume 0..100, noise gate (Streaming/Night/Tournament) and EQ preset 1..3.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `9886:002c` | [HeadsetControl](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/logitech_astro_a50_gen4.hpp) (GPL-3.0) | external |
| Usage page `0xff32` usage `0x74`, interface 6, 64-byte report `0x02` | HeadsetControl | external |
| Frame `02 <cmd> [len payload]` | HeadsetControl | external |
| Battery `0x7c` (bit 7 charging, bits 0-6 percent), sliders `0x62` (mic 0x04, sidetone 0x05), noise gate `0x64`, EQ preset `0x67` | HeadsetControl; codes originally from [eh-fifty](https://github.com/tdryer/eh-fifty) (MIT) | external, re-verified on hardware by HeadsetControl |

HeadsetControl (GPL-3.0) and eh-fifty (MIT) are both compatible with Periphy; the command codes are re-expressed as data.

## Not verified

- No Periphy hardware test; writes are inferred and Experimental-only.
- Only battery is polled. ChatMix and slider read-backs carry no command identifier, so they cannot be told apart reliably without request/reply serialisation.
- Writes change active values only; they are not saved to flash and return to stored values after a power cycle.
- The base must be in PC mode; console mode re-enumerates as `9886:002b` without a HID control interface.

## Test log

None yet.
