# Corsair Void Wireless V2 family (Void Wireless V2 / Virtuoso Max / HS80 Max)

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).
All commands come from HeadsetControl / HaloBattery and are only sent when Experimental mode is on.

## What works

- Battery percentage (tenths of a percent), connection and mic mute, polled.
- Sidetone slider 0-128 with HeadsetControl's software-mode handshake.
- Auto power-off 0-90 minutes (0 = never).

## Framing

64 bytes on the wire: report ID `0x02` plus a 63-byte payload
`[endpoint, command, property, 0x00, value...]`, where endpoint `0x08` is the receiver and `0x09`
the paired headset, and command `0x02` = GET, `0x01` = SET. The reply is a 64-byte input report
with report ID `0x01`: `[source, command echo, status, value...]`.

| Function | Payload | Reply |
|---|---|---|
| Battery | `09 02 0f` | `01 01 02 00 <u16le tenths>` (value at offset 4) |
| Mic mute | `09 02 a6` | `01 01 02 00 <0/1>` (value at offset 4) |
| Sidetone enable | `09 01 46 00 <0|1>` | 0 = on, 1 = off (HeadsetControl's encoding) |
| ANC | `09 01 d1 00 <0|1>` | 1 = ANC off so sidetone can work |
| Sidetone volume | `09 01 47 00 <u16le>` | 0-1000 from 0-128 |
| Sleep enable | `09 01 0d 00 <0|1>` | 0 = never, 1 = timer on |
| Sleep timeout | `09 01 0e 00 <u32le ms>` | 10/20/30/60/90 min |

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| Ids 2a08/2a02/0a97, interface 4, handshake, property ids, battery and mic offsets | [HeadsetControl `corsair_void_v2w.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/corsair_void_v2w.hpp) (GPL-3.0) | external |
| Vendor collection `1b1c:2a08/2a02/0a97` interface 4, usage page `0xff42` usage 1; accepted 64-byte frame `02 <endpoint> 02 0f`; Windows refuses the 65-byte 0x00-prefixed write (HeadsetControl #521); reply `01 01 02 00 <u16le>` | [HaloBattery protocols](https://github.com/HeyOkay/HaloBattery/blob/main/docs/protocols.md) and [`providers/corsair.py`](https://github.com/HeyOkay/HaloBattery/blob/main/providers/corsair.py) (MIT) | external, hardware-confirmed |

## Fixes made in the audit

- The transport used report ID `0x00` and a 65-byte wire frame. HaloBattery shows Windows refuses
  that shape on this family and accepts the 64-byte frame starting with `0x02`; the pack now uses
  report ID `0x02`, 63 payload bytes, and the payload starts at the endpoint.
- The usage page was a `0xffc3` placeholder; it is now the captured `0xff42` usage 1 on interface 4.
- Every write payload repeated the leading `0x02` (now the report ID) and so was shifted by one;
  removed.
- The parsers matched an echoed `02 09 02 <cmd>` header and put the value at offset 4 (which would
  have matched a non-existent layout). They now match the Bragi-style reply `01 01 02 00` and read
  the value at offset 4.
- The battery tenths value was multiplied instead of divided (always 100 %); fixed.
- ANC/sidetone enable used `invert` (wrapped above level 1); now `bool` with the correct polarity.
  Sleep enable is `bool`; the timeout is a gated u32 per offered value instead of a truncated u16.

## Not verified

- The handshake needs read/flush steps the engine cannot perform; fixed write gaps (20 ms) are used
  instead. Whether the headset accepts the writes without the heartbeat reads is untested.
- HeadsetControl retries the battery up to 3 times when the value is 0 or above 1000; the engine
  does not retry, so a stray reply shows 0 % and connected = false.
- Battery and mic replies differ only in the value; the mic parser is first and only matches a low
  word of 0/1, so a genuine 0.0-0.1 % battery level is read as a mic reply.
- The battery query uses the bare request, not the lighter `wakeDevice` handshake.

## Test log

No hardware test recorded yet. The JSON layout is checked by `test/corsair-hyperx.test.ts`.
