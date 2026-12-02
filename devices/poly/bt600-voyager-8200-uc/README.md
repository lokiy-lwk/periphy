# Poly Voyager 8200 UC (BT600)

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery percentage, charging state and remaining talk time (polled).
- Sidetone (three device levels: low / medium / high).
- Online indicator LED.
- Voice prompts (notification tones).
- Volume limiter (85 dB / off).

The connect-time handshake is protocol data: `06 01` output report, HELLO to the dongle, HELLO to the headset, each HELLO followed by a wait for its op `0x08` acknowledgement.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `047f:02ee`, interface 3, usage page `0xffa2` usage `0x03`, 64-byte output report `0x07` | [HeadsetControl `plantronics_bt600.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/plantronics_bt600.hpp) and [`protocols/poly_protocol.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/protocols/poly_protocol.hpp) (GPL-3.0) | external |
| Session order: `06 01` nudge (BT600 only), HELLO op `0x01` to address `0x00`, then to `0x20`; acknowledgements are op `0x08` | HeadsetControl `openSession()` | external |
| Frame `01 01 10 <len> <addr> 00 00 <op> <grp> <item> <value>` (report ID `0x07` excluded) | HeadsetControl | external |
| GET `0x02`, SET `0x05`, GET reply `0x03`, changed `0x0a`; battery `0a/1a`, sidetone `04/10`, LED `04/09`, tones `04/11`, TWA `0f/0e` | HeadsetControl | external |
| Battery percentage = level / (level_count - 1) * 100, level_count `0x0b` observed | HeadsetControl `parseBatteryReply()` | external, verified upstream with a Voyager 8200 UC |

GPL-3.0, re-expressed as data.

## Not verified

- No Periphy hardware test. All writes are inferred and Experimental-only.
- The battery parser assumes the documented level count of 11; `batteryLevels` is exposed so a different count can be diagnosed.
- Sidetone is three discrete levels, not a continuous slider.
- The extended Poly catalogue (call tones, ring tones, A2DP, etc.) is not mapped.
- Handshake timing: the protocol sends the next step as soon as the previous ack is decoded; no extra settle delay is applied.

## Test log

None yet.
