# Audeze Maxwell

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

## What works

- Sidetone level, volume limiter, voice prompts, microphone noise filter and EQ preset selection.
- Auto power-off (5 minutes to 6 hours, or never).
- Battery percentage and ChatMix are polled; microphone mute is decoded into the diagnostics status.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB ids `3329:4b19` (Maxwell), `4b18` (Xbox dongle), `4b1e` (Xbox wired) | [HeadsetControl](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/audeze_maxwell.hpp) (GPL-3.0) | external |
| Usage page `0xff13` usage `0x01`, interface 0, 62-byte reports, output `0x06`, input `0x07`, route `0x80` | HeadsetControl `audeze_maxwell_device.hpp` | external |
| Message framing `05 <type> <len LE16> <body>` | HeadsetControl | external |
| Read/write key (`00/01 09`), read/write parameter (`83/82 2c`), battery `d6 0c` | HeadsetControl | external |
| Sidetone device scale 0..31, volume limiter `0x88`/`0x8e`, EQ presets 1..10 | HeadsetControl | external |

The command layouts are licensed GPL-3.0, compatible with Periphy (GPL-3.0-or-later); they are re-expressed here as data.

## Not verified

- No Periphy maintainer has run this pack on hardware. Every write is `inferred` and only sent with Experimental mode on.
- Sidetone: HeadsetControl first reads parameter `0x07` and writes it only when it differs, because writing it toggles the state. The data-only engine cannot read-modify-write, so the pack writes only the level key. On a Maxwell 2 the level may stay silent until sidetone is enabled in Audeze's app.
- The 10-band parametric EQ needs a multi-step storage read/write (`EF00`/`E42C` keys); only preset selection is implemented.
- ChatMix is read-only; no setter is documented.

## Test log

No hardware test recorded yet. If you own this headset, enable Experimental mode, try each setting, and add a `tested` entry to `device.json`.
