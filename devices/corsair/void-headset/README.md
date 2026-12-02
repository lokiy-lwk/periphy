# Corsair Void (wired and Pro Wireless)

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).
Battery/charging/mic-up are read; sidetone and the lights toggle are written. Both write paths are
inferred, so they are only sent when Experimental mode is on.

## What works

- Battery percentage, charging and the mic-up flag from the receiver's 5-byte status report.
- Sidetone (slider 0-128): 64-byte feature report on report ID `0xFF`.
- Lights on/off: 3-byte output report on report ID `0xC8`.
- One pack for every id HeadsetControl drives with its `CorsairVoidRich` class, plus the two
  Void Pro USB ids that only OpenRGB lists.

## Framing

The device uses **a different report ID per command**, not one per device. The protocol format now
lets each write/query declare its own `reportId` and `reportLength`:

| Function | Report ID | Payload length | Source |
|---|---|---|---|
| Battery request | `0xC9` | 5 (`0x64` padded) | HeadsetControl `corsair_void_rich.hpp`; Linux `hid-corsair-void.c` |
| Battery report | `0x64` (input) | 5 | same |
| Firmware request/report | `0x66` | 5 | Linux driver |
| Lights | `0xC8` | 2 (`<0x00 on | 0x01 off> 0x00`) | HeadsetControl |
| Notification sound | `0xCA` | 2 (`0x02 <0/1>`) | HeadsetControl |
| Sidetone | `0xFF` (feature) | 63 (`0B 00 FF 04 0E FF 05 01 04 00 <level>`) | HeadsetControl; Linux driver |

`transport.reportId`/`transport.reportLength` are `0xC9`/63; the battery query overrides the length
to 5 and the lights write overrides report ID and length. The battery reply keeps its own `0x64`
report ID, which is why the parser matches 100 at offset 0 and reads battery at offset 2 / status at
offset 4.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| Product ids, usage page `0xffc5` usage 1 on interface 3, battery request `C9 64`, 5-byte reply layout, lights `C8 <0|1> 00`, notification `CA 02 <id>`, sidetone `FF 0B 00 FF 04 0E FF 05 01 04 00 <level>` | [HeadsetControl `corsair_void_rich.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/corsair_void_rich.hpp) (GPL-3.0) | external |
| Report IDs per command, connection byte 177 = normal, status 0-5, sidetone feature report on the same collection | [Linux `hid-corsair-void.c`](https://github.com/torvalds/linux/blob/master/drivers/hid/hid-corsair-void.c) (GPL-2.0-or-later) | external, independent |
| Reply `64 00 <level> b1 <status>` on `ffc5:0001` interface 3 | [HaloBattery protocols](https://github.com/HeyOkay/HaloBattery/blob/main/docs/protocols.md) (MIT) | external, independent |

## Fixes made in the audit

- The battery request was framed with report ID 0 and a payload starting `0xC9`; it is now report
  ID `0xC9` with payload `0x64`.
- Added per-write/per-query `reportId` and `reportLength` to the protocol format, then restored the
  sidetone and lights writes that a single device-wide report ID could not express.
- The battery query pins `reportId: 201`, `reportLength: 5`; `transport.reportLength` is 63 so the
  64-byte sidetone feature report fits.

## Not verified

- The descriptor length of the `0xC9` output report is not recorded. The battery query sends 6 bytes
  (report ID + 5); HIDAPI pads shorter writes up to the descriptor's output length, so it works for
  any descriptor length of 6 or more. If the descriptor is exactly 2 bytes, no padded write from
  this engine works.
- The sidetone command is sent as a 64-byte feature report on the collection the pack opens
  (`0xffc5` interface 3), matching the Linux driver. HeadsetControl's capability table also lists a
  `0xff00` interface 0 collection for sidetone, which this single-transport engine does not open.
- The 5-byte answer is matched strictly on its `0x64` report ID. Firmware may answer 0x64 for
  unsolicited mic/power events too; those are decoded as battery/status as well.
- The notification sound (`0xCA`) is not offered: it is a one-shot action, not a stored setting.

## Test log

No hardware test recorded yet. The JSON layout is checked by `test/corsair-hyperx.test.ts` and the
per-report-ID framing by `test/corsair-hyperx-multireport.test.ts`.
