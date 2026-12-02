# Corsair Virtuoso XT / SE

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).
All commands come from HeadsetControl and are only sent when Experimental mode is on.

## What works

- Battery percentage and charging (bragi properties `0x0f` / `0x10`), polled.
- Sidetone slider 0-128 (properties `0x46`/`0x47`), XT only per HeadsetControl.
- Auto power-off (properties `0x0d`/`0x0e`, 0-90 min) and a Lights toggle (`0x02` brightness 0 / 1000).
- Both XT ids (`0a64` dongle, `0a62` wired) and both SE ids (`0a3e`, `0a3d`).

## Framing

Every wire report is 64 bytes including the report ID, so `transport.reportLength` is 63.

| Direction | Bytes |
|---|---|
| Write | report ID `0x02`, then `[target, SET 0x01, property, 0x00, value u32le]` |
| Reply | report ID `0x01`, then `[0x01, command echo, status, value u32le]` |

The engine only strips report ID `0x02`, so parsers address the reply from its `0x01` byte.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| Ids, interface 3, usage page `0xff42` / usage 1, report IDs 1 (in) / 2 (out), 64-byte reports | [HeadsetControl `corsair_virtuoso_xt.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/corsair_virtuoso_xt.hpp) (GPL-3.0) | external |
| 64-byte request framed on report `0x02`, target 0x09/0x08, answer `01 <source> <echo> <status> <u32le>` | [HaloBattery protocols](https://github.com/HeyOkay/HaloBattery/blob/main/docs/protocols.md) (MIT) | external, independent |
| Property ids and ranges (battery tenths 0-1000, brightness 0-1000, sidetone 0-1000 step 10, sleep ms) | HeadsetControl | external |
| Software mode needed for writes (`0x03` = 2, back to 1 afterwards) | HeadsetControl `SoftwareModeGuard` | external |
| SE has no sidetone | HeadsetControl `getCapabilities()` per pid | external |

## Fixes made in the audit

- `reportLength` 64 -> 63: HeadsetControl's `std::array<uint8_t, 64>` includes the report ID.
- Sidetone enable used an `invert` transform (1 for level 0, wrapped for >1); it is now `bool`
  (`0` off, `1` on).
- The sidetone volume was only written for level 1; it is now written for every level.
- The auto-off enable used `invert`; it is now `bool`. The timeout was sent as a truncated u16;
  it is now one gated u32 write per offered minute value (10/20/30/60/90).
- The battery parser divided the tenths value the wrong way (raw x10 instead of /10).

## Not verified

- Target `0x09` is used for every id. The wired XT (`0a62`) answers on `0x08` with reply source
  `0x00`; HeadsetControl tries the pid's hinted target first. This pack does not switch target, so
  the wired XT may not answer.
- The software-mode bracket (MODE 2 ... MODE 1) reproduces HeadsetControl, but whether each
  property needs it is untested.
- Sidetone volume is rounded to whole units, not to multiples of 10 as HeadsetControl does.
- Bragi (OpenRGB/ckb-next) lighting effects are not implemented: only on/off and brightness.

## Test log

No hardware test recorded yet. The JSON layout is checked by `test/corsair-hyperx.test.ts`.
