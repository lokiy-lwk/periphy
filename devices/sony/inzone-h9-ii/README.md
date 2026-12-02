# Sony INZONE H9 II

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery percentage and charging state (polled).
- Game / chat balance (polled, 0 = all game, 90 = all chat).
- Sidetone (0..128 UI level mapped onto the device's 0..50 range).
- Auto power-off (0 / 5 / 15 / 30 / 60 / 180 minutes).
- Voice prompts, Bluetooth-at-power-on and the ANC startup mode.
- Microphone attachment and mute state (status fields, polled).

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `054c:0fa8`, usage page `0xff04` usage `0x0001` interface 5, 64-byte report `0x02` | [HeadsetControl `sony_inzone_h9_ii.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/sony_inzone_h9_ii.hpp) (GPL-3.0) | external |
| Shared Sony HCI shell (`0xfc00`, key `0xc396`, address `0x41`) and variable-position sum8 checksum | [`protocols/sony_inzone_protocol.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/protocols/sony_inzone_protocol.hpp) | external |
| Event ids `0x04` battery, `0x22` chat mix, `0x23` sidetone, `0x24` mic mute, `0x81` auto power off (H9 II two-byte payload), `0x84` voice prompts, `0x63` Bluetooth startup, `0x43` ANC startup mode, `0x8f` mic attachment | HeadsetControl | external |
| Mic attachment payload `0` = attached, `1` = removed; mic mute payload `1` = muted | HeadsetControl `getSonyMicAttachmentStatus()` / `getSonyMicMuteStatus()` | external |

GPL-3.0, re-expressed as data. The variable checksum position uses `to: -1` / `at: -1` in `transport.checksum`.

## Not verified

- No Periphy hardware test. All writes are inferred and Experimental-only.
- Transaction IDs are fixed at `2`; HeadsetControl increments from 2 and skips 0/1 because unsolicited pushes carry TID 1.
- ANC mode and ANC button modes are not implemented. The documented SET carries the current four-byte ambient setting (mode, level, percent, voice focus), and the engine has no read-modify-write, so writing would overwrite the values configured in INZONE Hub. The missing piece is a read-modify-write step, not the protocol bytes.
- The ANC startup mode write is included because it is a self-contained one-byte SET; the live ANC mode is not.
- Battery percent `0xff` means offline; the engine clamps battery to 100.
- The H9 II microphone volume is a Windows capture-endpoint control, not a HID command, so there is no volume setting here.

## Test log

None yet.
