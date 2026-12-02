# FIFINE HT6 Wireless

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery level and charging state (polled).
- Auto power-off 5..90 minutes or never.
- RGB on/off and a static colour.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `3142:00c3` | [HeadsetControl](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/fifine_ht6.hpp) (GPL-3.0) | external, verified by HeadsetControl on hardware |
| Usage page `0xff90` usage `0x01`, 64-byte report `0x55` | HeadsetControl | external |
| State query `55 65 01 00`, battery at reply[2], charging status 3 at reply[3] | HeadsetControl | external, verified |
| Inactive time `55 23 01 <minutes>`, `0xff` = never | HeadsetControl | external, verified |
| LED enable `55 0c 01` / `55 0c 00`, static sequence `55 02`/`55 03`/`55 04`/`55 05`/`55 01` | HeadsetControl | external, verified |

HeadsetControl recovered the protocol from a SoundLink USB capture and verified it on dongle firmware 1.8 / headset firmware 4.2. GPL-3.0 code, re-expressed as data.

## Not verified

- A Periphy maintainer has not run the pack; all writes are inferred and need Experimental mode.
- Only static colour is uploaded. Breathing/rhythm need 128 fade entries and cycle uses a fixed rainbow table; those effects are not exposed.
- The dongle LED is a hardware link indicator and cannot be controlled.

## Test log

None yet.
