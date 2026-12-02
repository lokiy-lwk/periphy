# SteelSeries Rival 110

Wired mouse (0x1038:0x1729). Nothing in this pack has been confirmed on hardware.

## What works

- DPI stages (200-7200 in 100 DPI steps) written to sensitivity preset 1.
- Polling rate 125/250/500/1000 Hz.
- Light effect steady/breathing.

## Evidence

| Setting | Bytes (report ID first) | Source | Confirmed? |
|---|---|---|---|
| DPI | `03 01 <PMW3326 code>` | rivalcfg `rival110.py` + `dpi/pmw3326.py` | No |
| Polling | `04 00 <4/3/2/1>` | rivalcfg | No |
| Effect | `07 00 <1 steady / 3 breath>` | rivalcfg | No |
| LED colour | `05 00 <r> <g> <b>` | rivalcfg | No (stored only) |
| Save | `09 00` | rivalcfg | No |

## Not verified

- The pack declares the 32-byte report length from the rivalcfg profile; no USB descriptor was exported.
- The single LED colour cannot be split from one `#rrggbb` value by the data format, so it stays in the profile.
- Every write is inferred. Experimental mode is required.
