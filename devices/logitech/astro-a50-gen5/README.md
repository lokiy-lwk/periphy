# Logitech ASTRO A50 Gen 5

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery percentage and charging (polled), ChatMix read-back, headset master volume read-back.
- Sidetone, dock LED on/off, master volume 0..21, mic noise gate (Off/Night/Tournament) and the 10-band parametric EQ.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `046d:0b1c` | [HeadsetControl](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/logitech_astro_a50.hpp) (GPL-3.0) | external |
| Usage page `0xff32` usage `0x74`, interface 8, 64-byte report `0x02` | HeadsetControl | external |
| Frame `02 0c <len> 00 <cmd> <handle> <payload>` | HeadsetControl | external, verified on hardware |
| Battery `0x06` (byte 6 percent, byte 8 dock), ChatMix `0x0a` (0..12), sidetone `0x09`, volume `0x08`, dock LED `0x0f`, EQ `0x0d`, noise gate `0x14` | HeadsetControl | external, verified on hardware |

GPL-3.0, re-expressed as data.

## Not verified

- No Periphy hardware test. Writes are inferred and Experimental-only; the frame handle is an echo token.
- ChatMix is displayed from the base but cannot be set: no setter is documented. The slider is effectively read-only.
- EQ gain step is 0.05 dB and Q is clamped to 0.05..7.969 (the device accepts down to 0.031).
- The sidetone device range 0..6 is inferred from two observed values.

## Test log

None yet.
