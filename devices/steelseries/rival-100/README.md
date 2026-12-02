# SteelSeries Rival 100 / Rival 105

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The Rival 100 family: USB `1038:1702`, `1038:170A` (Dell China), `1038:170B` (Dota 2 retail), `1038:170C` (Dota 2 Lenovo) and `1038:1814` (Rival 105). Periphy can set the DPI, the polling rate and the light effect.

## What works

- **DPI**: eight documented presets: 250, 500, 1000, 1250, 1500, 1750, 2000 and 4000. `03 01 <code>`, codes 8..1. Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `04 00 <code>`, codes 4 / 3 / 2 / 1.
- **Light effect**: Steady (`07 00 01`) or Breathing (`07 00 03`).

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `1702` / `170A` / `170B` / `170C` / `1814` | - | rivalcfg `rival100.py` | No |
| Channel: interface 0, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 0`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `03 01 <8..1>` | rivalcfg `rival100.py` (`sensitivity1`) | No |
| Polling rate | `04 00 04/03/02/01` | rivalcfg `rival100.py` (`polling_rate`) | No |
| Light effect | `07 00 01/03` | rivalcfg `rival100.py` (`light_effect`) | No |
| LED colour | `05 00 <rr gg bb>` | rivalcfg `rival100.py` (`color`) | Not sent (cannot split the value) |
| Save | `09 00` | rivalcfg `rival100.py` (`save_command`) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- The DPI presets are not a uniform ladder; the stage editor uses a 250 DPI step, and a value without a documented preset code is not sent.
- DPI stages: the write sends the active stage's DPI as preset 1.
- The single LED colour is stored only: one `#rrggbb` value cannot be expanded to three bytes by the data format.
- The button-under-the-wheel mode (0x0B) and per-preset DPI 2 are not exposed.
