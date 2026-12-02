# SteelSeries Arctis Nova Pro Wireless

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The Arctis Nova Pro Wireless base station (USB `1038:12E0`; `1038:12E5` Xbox base station). Periphy can set sidetone, the auto power-off step, the headset LEDs and a 10-band EQ, and read the battery.

## What works

- **Sidetone**: 0-3. `06 39 <level>`.
- **Auto power-off**: seven steps (off, 1, 5, 10, 15, 30, 60 min). `06 C1 <0-6>`.
- **Headset LEDs**: `06 BF 0A` (on) / `06 BF 01` (off).
- **EQ**: selects the custom preset (`06 2E 04`) then writes ten gains (`06 33` + 10 bytes, `0x14` = 0 dB, +2 per dB) and a terminator.
- **Battery**: `06 B0` status reply; level at data[6] (0-8), status at data[15] (`0x01` off, `0x02` charging, `0x08` online).
- Every setter is followed by save `06 09`.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `12E0`, `12E5` | - | HeadsetControl `steelseries_arctis_nova_pro_wireless.hpp` | No |
| Channel: interface 4, report ID `0x06`, 31-byte packets (usage page not stated) | - | HeadsetControl | No |
| Sidetone | `06 39 <0-3>` | HeadsetControl | No |
| Inactive time | `06 C1 <0-6>` | HeadsetControl | No |
| LEDs | `06 BF <1-10>` | HeadsetControl | No |
| EQ preset select / EQ | `06 2E 04`, `06 33 ...` | HeadsetControl | No |
| Battery | `06 B0` | HeadsetControl | No |
| Save | `06 09` | HeadsetControl | No |

HeadsetControl is GPL-3.0. The facts are re-expressed as JSON; no HeadsetControl code is included.

## Not verified

- Every write and reply offset. Nothing has been seen on the wire by a Periphy maintainer, so all commands are `inferred` and need Experimental mode.
- HeadsetControl only names the interface (4) for this base station, not the usage page; the pack uses `0xff43` (the SteelSeries legacy page) and must be corrected if a descriptor dump shows otherwise.
- The status reply is decoded with the report ID stripped (level at payload 5, status at payload 14).
- The EQ editor exposes gain only (fixed frequencies, no Q or filter type).
