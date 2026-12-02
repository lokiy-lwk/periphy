# SteelSeries Prime Mini

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Prime Mini (USB `1038:184D`). Periphy can set the DPI, the polling rate and the start-up lighting; the LED colour is stored only.

## What works

- **DPI**: 50-18000 in steps of 50. `2D 01 00 <u16le>`, raw 1-360. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `2B <code>`, codes 4 / 3 / 2 / 1.
- **Start-up lighting**: Off (`27 00`) or Rainbow (`27 01`).
- Logo colour is stored only.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB id `184D` | - | rivalcfg `prime_mini.py` | No |
| Channel: interface 3, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 3`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `2D 01 00 <u16le>` | rivalcfg `prime_mini.py` (`sensitivity`) | No |
| Polling rate | `2B 04/03/02/01` | rivalcfg `prime_mini.py` (`polling_rate`) | No |
| Start-up lighting | `27 00/01` | rivalcfg `prime_mini.py` (`default_lighting`) | No |
| LED colour | `21 00 <rr gg bb>` | rivalcfg `prime_mini.py` (`color`) | Stored only |
| Save | `11 00` | rivalcfg `prime_mini.py` (`save_command`) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- DPI stages: the write sends the active stage's DPI as preset 1.
- The LED colour is stored only: one `#rrggbb` value cannot be expanded to three bytes by the data format.
- Sleep and dim timers use 3-byte millisecond values the byte format cannot build; they are not exposed.
- The Prime Mini Wireless is a separate pack (`prime-mini-wireless`).
