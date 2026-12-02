# ASUS AURA LED Controller (0b05:19af)

Support level: **experimental**. Nothing here is confirmed on real hardware. Every command is marked inferred.

Motherboard RGB controller, script pack (`driver.js`) on the vendor collection `0xFF72` / usage `0x00A1`.

## What works (inferred)

- Effects: off, static, breathing, colour cycle. One colour and brightness (brightness scales the colour).
- Read-only on connect: firmware string and config table (onboard LED count, addressable header count).

## Evidence

| Setting | Bytes (65-byte output report) | Source | Confirmed |
|---|---|---|---|
| Firmware query | `EC 82` -> `EC 02 <16 ASCII>` | OpenRGB (facts) | no |
| Config table | `EC B0` -> `EC 30 ...` (LED count at table[0x1B], headers at table[0x02]) | OpenRGB (facts) | no |
| Effect mode | `EC 35 <channel> 00 00 <mode>` (0 off, 1 static, 2 breathing, 4 spectrum cycle) | OpenRGB (facts) | no |
| Effect colour | `EC 36 <maskHi> <maskLo> 00 <r g b>...` | OpenRGB (facts) | no |

## Not done

- The commit/save frame (`EC 3F 55`), the "Gen1" init (`EC 52 53 00 01`), direct per-LED mode, addressable headers and the speed/direction of effects. Effects are live only.
- Which effect channel the onboard zone uses is taken from OpenRGB's rule (channel 0, or the header count on `AULA3-AR32` firmware).

Please report what happens on your board (`npm run probe -- --vid 0x0b05 --pid 0x19af`).
