# HyperX Cloud Alpha 2 Wireless

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).
Every command is inferred and only sent when Experimental mode is on.

## What works

- Battery percentage, charging and pack voltage, polled from the base station's control MCU
  (`03f0:08be`, interface 2, usage page `0xff13` usage `0xff00`).
- Connection state (0x52/0x53).
- Audio-settings read (0x60/0x61): sidetone level/enabled, chat-mix raw value and EQ preset.
- Sidetone (0-128), chat-mix (0-100) and EQ preset (1-3) writes, which send the full 12-byte audio
  block on report 0x60.

## Framing

This base station uses **a different report ID per command**. Each query/write now declares its own
`reportId`; the transport default is only a fallback:

| Function | Request report ID | Reply report ID |
|---|---|---|
| Battery | `0x50` (payload `0x02`) | `0x51` |
| Connection | `0x52` (payload `0x01`) | `0x53` |
| Audio settings | `0x60` (payload `0x02` read / `0x01` + 12-byte block write) | `0x61` |

The replies carry their own report ID at byte 0 (the engine keeps it), so the parsers match
`0x51`/`0x53`/`0x61` at offset 0.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| Id, interface 2, page `0xff13` usage `0xff00`, battery reply `51 02 <level> <charge> <temp> <voltage>`, connection `53 01`, audio block offsets and whole-block write | [HeadsetControl `hyperx_cloud_alpha_2_wireless.hpp`](https://github.com/Sapd/HeadsetControl/blob/main/lib/devices/hyperx_cloud_alpha_2_wireless.hpp) (GPL-3.0) | external, verified on Windows in that project |
| Every command's first byte is the HID report ID, replies carry the reply report ID at byte 0 | [Nogenuity `docs/PROTOCOL.md`](https://github.com/esdedev/nogenuity/blob/main/docs/PROTOCOL.md) (GPL-3.0) | external, independent |

## Fixes made in the audit

- The transport used report ID 0 with `0x50`/`0x52`/`0x60` inside the payload, so every query was
  framed with the wrong report ID. It is now report ID `0x50` by default, and the query/write
  `reportId` overrides carry the per-command IDs.
- Added the connection and audio-settings queries that a single device-wide report ID could not frame.
- The battery parser matches the reply report ID `0x51` at offset 0; `0x53` and `0x61` parsers do
  the same.
- The audio-settings parser converts the device sidetone level (0-20) to the UI range 0-128 and the
  device EQ preset (1-3) to 0-2.

## Not verified

- Charging: HeadsetControl reads byte 3 of the battery reply as `1 = charging`. This pack keeps that.
- The base station only takes the whole 12-byte audio block, so the engine cannot read-modify-write.
  A sidetone/chat-mix/EQ write sends neutral values for the fields it does not own (sidetone off,
  chat-mix `0x80`, EQ preset 1), which can reset the other settings. This is the known limitation of
  the data format, not a confirmed device behaviour.
- The sidetone level byte uses `ceil` so a value of 1-7 still enables monitoring with device level 1,
  matching HeadsetControl's `max(1, map(...))`; a sidetone value of 0 sends the documented
  `when: [0]` write that disables it.
- NGENUITY overwrites the block from its own cache while it runs.
- The claim that report IDs are per command rests on HeadsetControl's array framing plus the
  HIDAPI rule that byte 0 is the report ID; it has not been captured independently for this station.

## Test log

No hardware test recorded yet. The JSON layout is checked by `test/corsair-hyperx.test.ts` and the
per-command report IDs by `test/corsair-hyperx-multireport.test.ts`.
