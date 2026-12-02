# SteelSeries Aerox 9 Wireless

Wireless mouse in wired mode (0x1038:0x185a and the WOW Edition 0x1038:0x1876). Nothing in this pack has been confirmed on hardware.

## What works

- DPI stages (100-18000 in 100 DPI steps) written to sensitivity preset 1.
- Polling rate 125/250/500/1000 Hz.
- Battery percentage and charging flag from the `92` query.

## Evidence

| Setting | Bytes (report ID first) | Source | Confirmed? |
|---|---|---|---|
| DPI | `2D 01 00 <TrueMove Air byte>` | rivalcfg `aerox9_wireless_wired.py` | No |
| Polling | `2B <3/2/1/0>` | rivalcfg | No |
| Zone colours | `21 01 <zone> <r> <g> <b>` | rivalcfg | No (stored only) |
| Battery | request `92`, reply `[92, level]` | rivalcfg | No |
| Save | `11 00` | rivalcfg | No |

## Not verified

- Only the wired-mode USB ids are bound. rivalcfg's wireless-mode variants patch the command bytes and use different ids, so they are not claimed.
- The battery reply packs charging in bit 7 and the 5% level in bits 0-6. The parser masks those bits.
- Zone colours, sleep/dim timers and the start-up lighting mode cannot be built from the current byte templates and stay in the profile.
- Every write and the battery parser are inferred. Experimental mode is required.
