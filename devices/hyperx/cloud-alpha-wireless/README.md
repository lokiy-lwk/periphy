# HyperX Cloud Alpha Wireless

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).
All commands come from HeadsetControl and are only sent when Experimental mode is on.

## What works

- Battery percentage, charging and connection state, polled (`0x0b`, `0x0c`, `0x03`).
- Sidetone 0-128 (`0x10` enable, `0x11` level).
- Auto power-off 0-120 minutes (`0x12`).

## Framing

31-byte reports: report ID `0x21`, then `[0xbb, command, value]`. The reply repeats
`[0x21, 0xbb, command, value]`; the engine strips the `0x21` report ID, so parsers start at `0xbb`.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| Id `03f0:098d`, commands `0x03` connection, `0x0b` level, `0x0c` charging, `0x10`/`0x11` sidetone, `0x12` auto-off, `0x13` voice prompts, 31-byte reports | [HeadsetControl `hyperx_cloud_alpha_wireless.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/hyperx_cloud_alpha_wireless.hpp) (GPL-3.0) | external |
| Report ID `0x21`, header `21 bb`, request and reply share the header | [Nogenuity `docs/PROTOCOL.md`](https://github.com/esdedev/nogenuity/blob/main/docs/PROTOCOL.md) (GPL-3.0) | external, independent |
| Same report ID and header; 20-byte buffer notes | [HyperHeadset protocol notes](https://github.com/LennardKittner/HyperHeadset/blob/main/old_cloud_2_doc/Headset_protocol.md) (GPL-3.0) | external; buffer size conflicts with HeadsetControl |

## Fixes made in the audit

- The transport used report ID 0 with `0x21` as payload, sending `00 21 bb ...`. It is now report ID
  `0x21`, payload starting at `0xbb`, `reportLength` 30 (31-byte wire report).
- Every parser matched `21 bb cmd` at offsets 0-2. After the report ID is stripped the payload is
  `bb cmd value`, so parsers now match `bb`/`cmd` at 0/1 and read the value at offset 2.
- The sidetone toggle used `clamp` on an identity transform only for the level; the enable write is
  `bool`, the level write is still gated to 1-128.

## Not verified

- `transport.usagePage 0xff00` is a placeholder; Nogenuity records interface 3 (`Col01`) but no
  source records the vendor page, so the driver may not open the dongle until a device report
  supplies it.
- The 31-byte report size follows HeadsetControl; HyperHeadset's notes say 20 bytes. HeadsetControl's
  send is the tested path and HIDAPI pads shorter writes, so a descriptor of at least 31 bytes is
  required.
- Voice prompts (`0x13`) have no Periphy feature template and are not offered.
- Sidetone level is sent only for nonzero levels (the engine cannot express "not zero" in a
  `when` list), so a 1-128 entry list is used.

## Test log

No hardware test recorded yet. The JSON layout is checked by `test/corsair-hyperx.test.ts`.
