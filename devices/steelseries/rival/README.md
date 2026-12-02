# SteelSeries Rival

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The original Rival (USB `1038:1384`) and Rival Dota 2 Edition (`1038:1392`). rivalcfg groups them with the Rival 300, so the command set is the same as the Rival 300 pack, but these two ids are bound here. Periphy can set the DPI, the polling rate and the logo/wheel light effect.

## What works

- **DPI**: 50-6500 in steps of 50. `03 01 <raw>`, raw = dpi / 50 (1-130). Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `04 00 <code>`, codes 4 / 3 / 2 / 1.
- **Light effect**: Steady or Breathing, sent to both the logo (`07 01`) and the wheel (`07 02`).

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `1384` / `1392` | - | rivalcfg `rival300.py` | No |
| Channel: interface 0, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 0`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `03 01 <1-130>` | rivalcfg `rival300.py` (`sensitivity`) | No |
| Polling rate | `04 00 04/03/02/01` | rivalcfg `rival300.py` (`polling_rate`) | No |
| Light effect | `07 01/02 01/03` | rivalcfg `rival300.py` | No |
| Save | `09 00` | rivalcfg `rival300.py` (`save_command`) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- rivalcfg lists the original Rival in the Rival 300 profile; the DPI range comes from the local catalog (50-6500).
- DPI stages: the write sends the active stage's DPI as preset 1.
- Per-zone colours are stored only.
