# HyperX Cloud Flight Wireless

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).
The battery query comes from HeadsetControl and is only sent when Experimental mode is on.

## What works

- Battery voltage and an estimated percentage, polled.
- `extra:voltageMv` is the raw reading; `extra:chargingLikely` is a heuristic on the voltage.

## Framing

20-byte output report: report ID `0x21`, payload `[0xff, 0x05, 0x00, ...]` zero padded to 19 bytes.
Nogenuity records the reply as starting `21 ff 05` with the voltage at report bytes 3-4 (big-endian
mV). Because the reply begins with the same `0x21` as the transport report ID, the engine strips it
and the parser sees `[0xff, 0x05, hi, lo]`.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| Ids `0951:16c4` / `0951:1723`, request `21 ff 05`, voltage at reply bytes 3-4, charging above `0x100b`, polynomial estimate | [HeadsetControl `hyperx_cloud_flight.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/hyperx_cloud_flight.hpp) (GPL-3.0) | external |
| Reply starts `21 ff 05`; voltage big-endian at bytes 3-4; charging range `0x1014-0x11ff` | [Nogenuity `docs/PROTOCOL.md`](https://github.com/esdedev/nogenuity/blob/main/docs/PROTOCOL.md) (GPL-3.0) | external, independent |
| 20-byte request `21 ff 05`, reply length 15 or 20, dispatch by length | [alex-bakaldin/hyperx-cloud-flight-wireless `PROTOCOL.md`](https://github.com/alex-bakaldin/hyperx-cloud-flight-wireless/blob/master/PROTOCOL.md) (MIT) | external, independent (protocol facts) |

## Fixes made in the audit

- The transport used report ID 0 with `0x21` inside the payload, sending `00 21 ff 05 ...`. It is
  now report ID `0x21`, payload `[0xff, 0x05, 0x00]`, `reportLength` 19 (20-byte wire report).
- The parser matched `0x21` at offset 0; after the report ID is stripped it now matches `0xff 0x05`
  and reads the voltage at offset 2.
- The old battery transform was inverted (it multiplied the voltage by ~800 and clamped every reply
  to 100 %). It is now a linear 3300-4200 mV -> 0-100 % approximation.
- `extra:chargingLikely` now uses the voltage high nibble (0x10/0x11) instead of a bit of the low
  byte.

## Not verified

- The percentage is not HeadsetControl's curve: that curve includes segments and a fourth-degree
  polynomial the JSON engine cannot express. The gauge is monotonic but differs mid-range;
  `extra:voltageMv` is authoritative.
- HeadsetControl reports no percentage while charging (voltage > 0x100b); this pack still shows the
  linear estimate and flags `extra:chargingLikely` separately.
- `transport.usagePage 0xff00` is a placeholder; Nogenuity records interface 3 (`Col03`) but no
  source records the vendor page, so the driver may not open the dongle yet.
- The reply is matched strictly on `ff 05`: a dongle that drops the echo is not decoded.

## Test log

No hardware test recorded yet. The JSON layout is checked by `test/corsair-hyperx.test.ts`.
