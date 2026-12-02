# EPOS H3PRO Hybrid (USB dongle)

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery percentage (polled).
- Link status: whether the headset behind the dongle is powered on and in range.
- Sidetone (raw device level 0..255).
- Microphone noise cancellation on/off.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB ids `1395:0303` (dongle) and `1395:0101` (cable), interface 3, usage page `0xffff` usage `0x0001` | [HeadsetControl `epos_h3pro_hybrid.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/epos_h3pro_hybrid.hpp) (GPL-3.0) | external |
| 107-byte report `0x01`, header `eb fe`, version `0x0001`, type `0x0004`, target, payload length, CRC-8 | HeadsetControl | external |
| CRC-8 polynomial `0x07`, init `0xff`, computed over the payload words only, stored as a 16-bit little-endian word | HeadsetControl `crc8()` and `buildRequest()` | external |
| Commands `01/09` link, `12/03` battery, `0a/0b` sidetone set, `0a/11` noise filter set | HeadsetControl | external |
| Battery is reported in steps of 20% | HeadsetControl README note | external |

GPL-3.0, re-expressed as data. The CRC field is modelled as an 8-bit CRC at payload offset 10 with the high byte at 11 left 0, matching HeadsetControl's 16-bit word.

## Not verified

- No Periphy hardware test. All writes are inferred and Experimental-only.
- The engine cannot read sidetone back, so the slider keeps the written value.
- Charging state is not part of the documented battery reply and is not shown.
- The headset's own noise-cancelling slider (event `17/07`) has no known set command, so it is not exposed.
- Battery is a percentage only (no voltage or time-to-empty in the documented reply).

## Related pack

The cabled headset (`1395:0101`) is a separate pack, `h3pro-hybrid-cable`, because the same commands target `0x0001` instead of `0x0005`.

## Test log

None yet.
