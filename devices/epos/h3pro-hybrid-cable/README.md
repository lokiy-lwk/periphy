# EPOS H3PRO Hybrid (USB cable)

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery percentage (polled).
- Sidetone (raw device level 0..255).
- Microphone noise cancellation on/off.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `1395:0101`, same interface 3 / usage page `0xffff` usage `0x0001` collection and 107-byte report `0x01` as the dongle | [HeadsetControl `epos_h3pro_hybrid.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/epos_h3pro_hybrid.hpp) (GPL-3.0) | external |
| Cabled headset target `0x0001` (`TARGET_DEVICE`) instead of `0x0005` | HeadsetControl `headsetTarget()` | external |
| CRC-8 polynomial `0x07`, init `0xff` over the payload words | HeadsetControl `crc8()` | external |
| Commands `12/03` battery, `0a/0b` sidetone set, `0a/11` noise filter set | HeadsetControl | external |

GPL-3.0, re-expressed as data.

## Not verified

- No Periphy hardware test. All writes are inferred and Experimental-only.
- No sidetone readback (the engine writes only).
- Charging state is not in the documented reply.
- The dongle-only link command `01/09` does not apply here and is omitted.

## Test log

None yet.
