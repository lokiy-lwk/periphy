# HyperX Cloud II Wireless (HP)

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).
All commands come from HeadsetControl and are only sent when Experimental mode is on.

## What works

- Battery percentage, voltage and charging, polled.
- Auto power-off 0-60 minutes (command `0x22`).

## Framing

Control collection: interface 0, usage page `0xff90` (HeadsetControl also records usage `0x0303`,
which looks like a page/usage pair joined together and is not reproduced). A write is a 52-byte
report: report ID `0x06`, then `[0xff, 0xbb, command, value, 0x00]`, zero padded. The 20-byte reply
echoes `06 ff bb <cmd>`; the engine strips report ID `0x06`, so parsers match `ff bb <cmd>`.

| Function | Command | Reply |
|---|---|---|
| Battery level | `0x02` | percent at reply byte 7 (payload offset 6 after report ID `0x06` is stripped) |
| Charging | `0x03` | 1 = charging at reply byte 4 (payload offset 3) |
| Auto-off | `0x22` + minutes | echoes the minutes at byte 4 |

Voltage mV is big-endian at reply bytes 5-6 (payload offsets 4-5), reported as `extra:voltageMv`.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| Ids `03f0:0696` / `03f0:018b`, usage page `0xff90`, 52-byte writes, command ids, reply indices | [HeadsetControl `hyperx_cloud_2_wireless.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/hyperx_cloud_2_wireless.hpp) (GPL-3.0) | external |
| Same framing and indices | [Nogenuity `docs/PROTOCOL.md`](https://github.com/esdedev/nogenuity/blob/main/docs/PROTOCOL.md) (GPL-3.0) | external, independent |

## Fixes made in the audit

- The reply offsets were one too high: HeadsetControl's response array still contains report ID
  `0x06` at index 0, and the engine strips it, so the level moved from 7 to 6 and charging from
  4 to 3.
- Added `extra:voltageMv` (reply bytes 5-6) so the raw reading is visible.
- Confirmed the existing `reportId 6` / `reportLength 51` framing: the 52nd byte is the report ID,
  not payload.

## Not verified

- The pack writes the 52-byte report with the trailing payload bytes zero. HeadsetControl's
  `sendCommand` compares reply byte 4 to the requested value for the auto-off command; the engine
  does not read replies for writes.
- `usage` is not set because HeadsetControl's `0x0303` is not a plain usage id. Interface 0 and the
  usage page are the selectors.
- The Kingston-branded Cloud II Wireless (`0951:1718`) uses a different protocol and has its own
  pack.

## Test log

No hardware test recorded yet. The JSON layout is checked by `test/corsair-hyperx.test.ts`.
