# HyperX Cloud II Wireless (Kingston)

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).
All commands come from HeadsetControl and are only sent when Experimental mode is on.

## What works

- Battery percentage and charging, polled (`0x02`, `0x03`).
- Sidetone on/off (`0x19`) and auto power-off 0-30 minutes (`0x18`).

## Framing

A write is a 62-byte report: report ID `0x06`, then a 61-byte payload with a fixed preamble:

```
00 02 00 9A 00 00 68 4A 8E 0A 00 00 00 BB <cmd> <value>
```

Replies arrive on report ID `0x0B` as `[0x0b, 0x00, 0xbb, cmd, ...]`; battery level is byte 7 and
charging is byte 4.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| Id `0951:1718`, 62-byte writes, 17-byte preamble, reply `[11, 0, bb, cmd]`, level byte 7, charging byte 4, commands `0x18`/`0x19` | [HeadsetControl `hyperx_cloud_2_wireless_kingston.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/hyperx_cloud_2_wireless_kingston.hpp) (GPL-3.0) | external |
| Same preamble and reply, credit for the reverse engineering | [HyperHeadset protocol notes](https://github.com/LennardKittner/HyperHeadset/blob/main/old_cloud_2_doc/Headset_protocol.md) (GPL-3.0) | external, upstream |

## Fixes made in the audit

- `reportLength` 63 -> 61: HeadsetControl's write buffer is 62 bytes including report ID `0x06`, so
  the payload is 61 bytes.

## Not verified

- `transport.usagePage 0xff00` is a placeholder; HeadsetControl records no vendor page or interface.
  The driver will not open the dongle until a device report supplies the page.
- HeadsetControl reads a dummy input report before every command; the engine cannot, so the first
  command after connecting may need a retry.
- The replies keep report ID `0x0B`, which differs from the transport ID `0x06`, so parsers match it
  at offset 0.

## Test log

No hardware test recorded yet. The JSON layout is checked by `test/corsair-hyperx.test.ts`.
