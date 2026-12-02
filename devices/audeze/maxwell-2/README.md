# Audeze Maxwell 2

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Sidetone level, voice prompts, microphone noise filter and EQ preset selection.
- Auto power-off and battery percentage (polled).
- ChatMix and microphone mute are decoded from status replies.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB ids `3329:4b29`, `4b28`, `4ba9` | [HeadsetControl](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/audeze_maxwell2.hpp) (GPL-3.0) | external |
| Usage page `0xff13` usage `0x01`, interface 5 | HeadsetControl | external |
| Shared Maxwell framing and key/parameter command layouts | HeadsetControl `audeze_maxwell_device.hpp` | external |

HeadsetControl lists no volume-limiter capability for the Maxwell 2, so this pack does not expose one. GPL-3.0 source, re-expressed as data.

## Not verified

- No hardware test by a Periphy maintainer; every write is inferred and Experimental-only.
- Maxwell 2 sidetone may need to be enabled in Audeze's app first, for the same read-modify-write reason as the original Maxwell.
- Parametric EQ editing is not implemented; only the preset is selectable.
- ChatMix is read-only.

## Test log

None yet.
