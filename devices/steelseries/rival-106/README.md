# SteelSeries Rival 106

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Rival 106 (USB `1038:1816`). rivalcfg drives it with the Rival 110 profile. Periphy can set the DPI, the polling rate and the light effect.

## What works

- **DPI**: 200-7200 in steps of 100, raw from the PMW3326 table (0x04-0xA7). `03 01 <raw>`. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `04 00 <code>`, codes 4 / 3 / 2 / 1.
- **Light effect**: Steady (`07 00 01`) or Breathing (`07 00 03`).

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB id `1816` | - | rivalcfg `rival110.py` | No |
| Channel: interface 0, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 0`) | No |
| Report length 32 bytes | - | rivalcfg (`packet_length: 32`) | No |
| DPI | `03 01 <raw>` | rivalcfg `rival110.py` + `dpi/pmw3326.py` | No |
| Polling rate | `04 00 04/03/02/01` | rivalcfg `rival110.py` | No |
| Light effect | `07 00 01/03` | rivalcfg `rival110.py` | No |
| Save | `09 00` | rivalcfg `rival110.py` | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- The Rival 110 pack (`0x1729`) is the same command set; this pack adds the Rival 106 only.
- DPI stages: the write sends the active stage's DPI as preset 1.
- The single LED colour is stored only: one `#rrggbb` value cannot be expanded to three bytes by the data format.
