# SteelSeries Rival 700 / 710

Wired mice (0x1038:0x1700 and 0x1038:0x1730). Nothing in this pack has been confirmed on hardware.

## What works

- DPI stages (100-12000 in 100 DPI steps) written to sensitivity preset 1.
- Polling rate 125/250/500/1000 Hz.

## Evidence

| Setting | Bytes (report ID first) | Source | Confirmed? |
|---|---|---|---|
| DPI | `03 00 01 <raw 0x00-0x77> 00 42` | rivalcfg `rival700.py` | No |
| Polling | `04 00 <4/3/2/1>` | rivalcfg | No |
| Logo / wheel colours | `05 00` RGB-gradient feature report | rivalcfg | No (stored only) |
| Save | `09 00` | rivalcfg | No |

## Not verified

- rivalcfg does not declare a packet length; the pack uses the 63-byte payload used by the other SteelSeries interface-0 mice.
- The RGB gradient (up to 14 colour stops) cannot be expressed as one `#rrggbb` value, so lighting stays in the profile.
- 0x1730 is the Rival 710, which rivalcfg gives the same protocol.
- Every write is inferred. Experimental mode is required.
