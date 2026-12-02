# SteelSeries Sensei [RAW]

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

The Sensei [RAW] family: USB `1038:1369`, plus the Diablo III (`1362`), Guild Wars 2 (`136D`), CoD Black Ops II (`136F`), World of Tanks (`1380`) and Heroes of the Storm (`1390`) editions. Periphy can set the DPI, the polling rate, the light effect and the LED brightness.

## What works

- **DPI**: 90-5670 in steps of 90. `03 01 <raw>`, raw = dpi / 90 (1-63). Preset 1 only.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz. `04 00 <code>`, codes 4 / 3 / 2 / 1.
- **Light effect**: Steady (`07 01 01`) or Breathing (`07 01 03`).
- **Brightness**: Off / Low / Medium / High. `05 01 <1-4>`.

## Evidence

| Item | Bytes | Source | Confirmed on hardware? |
|------|-------|--------|------------------------|
| USB ids `1369` / `1362` / `136D` / `136F` / `1380` / `1390` | - | rivalcfg `sensei_raw.py` | No |
| Channel: interface 0, vendor usage page `0xff00`, output reports | - | rivalcfg (`endpoint: 0`) | No |
| Report length 64 bytes | - | not stated by any source | No |
| DPI | `03 01 <1-63>` | rivalcfg `sensei_raw.py` (`sensitivity1`) | No |
| Polling rate | `04 00 04/03/02/01` | rivalcfg `sensei_raw.py` (`polling_rate`) | No |
| Light effect | `07 01 01/03` | rivalcfg `sensei_raw.py` (`light_effect`) | No |
| Brightness | `05 01 01-04` | rivalcfg `sensei_raw.py` (`led_brightness`) | No |
| Save | `09 00` | rivalcfg `sensei_raw.py` (`save_command`) | No |

rivalcfg is WTFPL; this pack re-expresses its facts as data and uses no rivalcfg code.

## Not verified

- Every write. Nothing has been seen on the wire, so all settings are `inferred` and need Experimental mode.
- DPI stages: the write sends the active stage's DPI as preset 1.
- The single LED colour (`05 00 <rr gg bb>`) is not exposed: one `#rrggbb` value cannot be expanded to three bytes.
- The button-mapping command (`31 00`) is not exposed.
