# MCHOSE V9 Pro Wireless

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery percentage (polled). Read-only.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `291d:385d` (C-Media dongle) | [HeadsetControl](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/mchose_v9_pro.hpp) (GPL-3.0) | external |
| Usage page `0xff90`, report `0x55`, 63 data bytes | HeadsetControl | external, verified on Linux |
| Request `55 65 01`, reply `55 65 <percent> 02` | HeadsetControl | external, verified (50% reply matched the headset) |

GPL-3.0, re-expressed as data.

## Not verified

- No Periphy hardware test; the parser is inferred and Experimental-only.
- No charging flag is documented.

## Test log

None yet.
