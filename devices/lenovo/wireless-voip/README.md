# Lenovo Wireless VoIP Headset

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery percentage and wireless-link detection (polled).
- Sidetone (0..5 device levels), volume limiter, auto power-off, voice prompts, rotate-to-mute, EQ preset (Music/Movie/Game/Voice) and mute-LED on/off.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `17ef:a07d` | [HeadsetControl](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/lenovo_wireless_voip.hpp) (GPL-3.0) | external |
| Usage page `0xff07` usage `0x222`, interface 3 | HeadsetControl | external |
| 61-byte feature report `0x24`, input reply `0x27` | HeadsetControl | external |
| Status `0x01` (battery reply[7], error byte[2]), EQ `0x02`, rotate-to-mute `0x04`, prompts `0x05`, limiter `0x07`, auto-off `0x08`, sidetone `0x0e`, mute LED `0x15` | HeadsetControl | external |

GPL-3.0 code, re-expressed as data.

## Not verified

- No Periphy hardware test; all writes are inferred and need Experimental mode.
- The 5-band parametric EQ that HeadsetControl leaves unimplemented is not available here.
- Mute-LED brightness is documented as 0..1 and exposed as on/off; the exact LED behaviour is not audited.

## Test log

None yet.
