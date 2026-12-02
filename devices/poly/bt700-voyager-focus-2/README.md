# Poly Voyager Focus 2 (BT700)

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery percentage, charging state and remaining talk time (polled).
- Sidetone (three device levels: low / medium / high).
- Online indicator LED.
- Voice prompts (notification tones).
- Volume limiter (85 dB / off).

The connect-time handshake is protocol data: HELLO to the dongle, HELLO to the headset, each followed by a wait for its op `0x08` acknowledgement. The BT600's `06 01` nudge is deliberately omitted.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `047f:02e6`, interface 3, usage page `0xffa2` usage `0x03` | [HeadsetControl `plantronics_bt700.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/plantronics_bt700.hpp) and [`protocols/poly_protocol.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/protocols/poly_protocol.hpp) (GPL-3.0) | external |
| Output report `0x07` is 504 bytes including the report ID; a shorter SET_REPORT stalls, so frames are padded to 503 payload bytes | HeadsetControl `OUT_SIZE` and `writeFrame()` | external, verified upstream |
| `06 01` is not sent: report `0x06` belongs to another collection | HeadsetControl `plantronics_bt700.hpp` | external |
| HELLO op `0x01` to `0x00`, then `0x20`; ack op `0x08`; GET `0x02` / SET `0x05`; battery `0a/1a`, sidetone `04/10`, LED `04/09`, tones `04/11`, TWA `0f/0e` | HeadsetControl | external |
| Battery percentage = level / (level_count - 1) * 100, level_count `0x0b` | HeadsetControl `parseBatteryReply()` | external, verified upstream with a Voyager Focus 2 |

GPL-3.0, re-expressed as data.

## Not verified

- No Periphy hardware test. All writes are inferred and Experimental-only.
- The battery parser assumes the documented level count of 11; `batteryLevels` is exposed for diagnosis.
- Sidetone is three discrete levels, not a continuous slider.
- The extended Poly catalogue is not mapped.
- The HELLO ack is followed by a multi-fragment catalogue; the parser match ignores those frames.

## Test log

None yet.
