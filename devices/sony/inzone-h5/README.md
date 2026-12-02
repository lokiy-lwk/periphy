# Sony INZONE H5

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery percentage and charging state (polled).
- Game / chat balance (polled, 0 = all game, 90 = all chat).
- Sidetone (0..128 UI level mapped onto the device's 0..50 range).
- Microphone volume (same mapping).

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `054c:0ebf`, usage page `0xff04` usage `0x0002`, 64-byte report `0x02` | [HeadsetControl `sony_inzone_h5.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/sony_inzone_h5.hpp) (GPL-3.0) | external |
| Sony vendor HCI shell: opcode `0xfc00`, key id `0xc396`, address `0x41` (PC to RX), event ids `0x04` battery, `0x22` chat mix, `0x23` sidetone, `0x24` mic volume | [`protocols/sony_inzone_protocol.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/protocols/sony_inzone_protocol.hpp) | external |
| Checksum = sum8 over the HCI range starting at the key id and ending at the last payload byte, written directly after the payload, so both offsets follow payload length | HeadsetControl `buildCommand()` | external |
| GET replies are HCI events (`0x04`, vendor code `0xff`) with event type `0x10`; SET replies use `0x20` / `0xa0` | HeadsetControl `parseEvent()` and `exchange()` | external |
| Battery payload `[charger, percent]`; chat mix `payload[0]` 0..90 step 10 | HeadsetControl `getSonyBattery()` / `getSonyChatmix()` | external |

GPL-3.0, re-expressed as data. The variable checksum position uses `to: -1` / `at: -1` in `transport.checksum`.

## Not verified

- No Periphy hardware test. All writes are inferred and Experimental-only.
- Transaction IDs are fixed at `2`. HeadsetControl increments from 2 and skips 0/1 because unsolicited pushes carry TID 1; the dongle echoes the TID it was sent, and replies are matched on event id, address and type.
- The sidetone and microphone device ranges (0..50) are marked unverified upstream; the mapping is HeadsetControl's.
- Battery percent `0xff` means the headset is offline. The engine clamps battery values to 100, so treat the reading as stale if a charger-state sentinel appears.
- No sidetone readback; the UI keeps the written value.

## Test log

None yet.
