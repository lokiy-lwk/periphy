# SteelSeries Arctis Nova 3X Wireless

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

## What works

- Sidetone, mic volume, inactivity timer, volume limiter, extended range and the 10-band parametric EQ.
- **Sidetone** is the “hear what is around you” mode: the microphone is replayed into the ear cups, so you hear your own voice and the room (0 = off, 10 = loudest, default 3). The Nova 3X has no separate ANC/transparency command; sidetone is the only awareness mode the hardware exposes.
- Battery, charging and connection status (polled).
- Writes go to the 2.4 GHz dongle (`1038:226d`, vendor usage page `0xffc0`, interface 3) and to the headset's own USB port (`1038:226b`), each followed by the save command.
- Volume limiter, extended range, audio mode and the Bluetooth EQ have no confirmed command bytes and are stored only.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB ids (`226d` dongle, `226b` headset, bootloaders `226e` / `226c`) | SteelSeries GG static analysis | observed |
| HID usage page `0xffc0`, 64-byte reports | GG analysis of dongle firmware descriptors | observed |
| Interface number 3 | HeadsetControl | external |
| Command opcodes (for example `0x39` sidetone, `0x33` EQ, `0xb0` status, `0x09` save) | [HeadsetControl](https://github.com/Sapd/HeadsetControl) (GPL-3.0) | external, not seen on the wire |
| Value ranges and EQ limits | GG analysis | observed |

HeadsetControl is licensed GPL-3.0, the same family as Periphy (GPL-3.0-or-later); the opcodes are credited to it.

## Not verified

- Every write: the opcodes come from a third-party project and have not been confirmed on hardware by a Periphy maintainer. That is why the pack is `experimental` and writes need Experimental mode.
- Bluetooth EQ slot: addressing over HID is unknown, so it is only saved in the profile.
- Audio mode and mic status queries: bytes unknown, not polled.
- The second vendor channel (`0xff00`) may be a firmware-update channel and is on the deny list: never opened.

## Test log

No hardware test recorded yet. If you own this headset, run the app in Experimental mode, try each setting, and open a pull request adding a `tested` entry to `device.json`.
