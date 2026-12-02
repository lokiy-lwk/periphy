# SteelSeries Rival 300

Wired mouse and its editions (0x1710, 0x1712, 0x1714, 0x1716, 0x1718, 0x171a, 0x171c, 0x1394). Nothing in this pack has been confirmed on hardware.

## What works

- DPI stages (50-6500 in 50 DPI steps) written to sensitivity preset 1.
- Polling rate 125/250/500/1000 Hz.
- Logo and wheel light effect steady/breathing (one effect for both zones).

## Evidence

| Setting | Bytes (report ID first) | Source | Confirmed? |
|---|---|---|---|
| DPI | `03 01 <raw 0x01-0x82>` | rivalcfg `rival300.py` | No |
| Polling | `04 00 <4/3/2/1>` | rivalcfg | No |
| Logo effect | `07 01 <1/3>` | rivalcfg | No |
| Wheel effect | `07 02 <1/3>` | rivalcfg | No |
| Logo colour | `08 01 <r> <g> <b>` | rivalcfg | No (stored only) |
| Wheel colour | `08 02 <r> <g> <b>` | rivalcfg | No (stored only) |
| Save | `09 00` | rivalcfg | No |

## Not verified

- rivalcfg does not declare a packet length for this model; the pack uses the 63-byte payload used by the other SteelSeries interface-0 mice.
- Per-zone colours cannot be split from one `#rrggbb` value, so they stay in the profile.
- The original Rival / Rival Dota 2 ids 0x1384 and 0x1392 are not bound because their product name differs.
- Every write is inferred. Experimental mode is required.
