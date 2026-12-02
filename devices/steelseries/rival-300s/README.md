# SteelSeries Rival 300S

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The wired Rival 300S (USB `1038:1810`). rivalcfg documents that it "looks like a Rival 300 but works like a Rival 110", so the pack uses the Rival 110 command set. Periphy can set the DPI, the polling rate and the light effect.

## What works

- **DPI**: 200-7200 in steps of 100, raw from the PMW3326 table (0x04-0xA7). `03 01 <raw>`. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `04 00 <code>`, codes 4 / 3 / 2 / 1.
- **Light effect**: Steady (`07 00 01`) or Breathing (`07 00 03`).

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB id `1810` | - | rivalcfg `rival300s.py` | No |
| Channel: interface 0, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 0`) | No |
| Report length 32 bytes | - | rivalcfg `rival110.py` (`packet_length: 32`) | No |
| DPI | `03 01 <raw>` | rivalcfg `rival300s.py` -> `rival110.py` | No |
| Polling rate | `04 00 04/03/02/01` | rivalcfg `rival300s.py` -> `rival110.py` | No |
| Light effect | `07 00 01/03` | rivalcfg `rival300s.py` -> `rival110.py` | No |
| Save | `09 00` | rivalcfg `rival110.py` | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- rivalcfg describes the profile as an alias of the Rival 110 settings; no Rival 300S-specific capture exists.
- DPI stages: the write sends the active stage's DPI as preset 1.
- The single LED colour is stored only: one `#rrggbb` value cannot be expanded to three bytes by the data format.
