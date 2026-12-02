# Logitech G930 Wireless

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery percentage (polled).
- Sidetone level 0..128.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `046d:0a1f` | [HeadsetControl](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/logitech_g930.hpp) (GPL-3.0) | external |
| Usage page `0xff00` usage `0x01`, 64-byte feature report `0xff` | HeadsetControl | external |
| Battery request `09 00 fd f4 10 05 b1 bf a0 04`, raw level byte 13 (44..91) | HeadsetControl, credited to [g930-battery-percentage](https://github.com/Roliga/g930-battery-percentage) (MIT) | external |
| Sidetone `0a 00 ff f4 10 05 da 8f f2 01 <level>` | HeadsetControl | external |

This is the pre-HID++ Logitech protocol. No proprietary code or data was used.

## Not verified

- No Periphy hardware test; writes are inferred and Experimental-only.
- HeadsetControl reads the battery feature report three times with 100 ms gaps. This pack performs one read, so the first reply may be stale; the parser is lenient.
- Battery is reported as available, with no charging flag.

## Test log

None yet.
