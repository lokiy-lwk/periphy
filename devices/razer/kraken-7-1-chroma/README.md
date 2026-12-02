# Razer Kraken 7.1 Chroma

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

## What works

- Lighting effect (off, static, spectrum cycling, single-colour breathing).
- Effect colour report (see the colour caveat below).
- Firmware version read.

Writes and reads are only exchanged when Experimental mode **and** *Allow Razer device writes* are both on. Until then the pack is loaded but inactive: no HID interface is opened.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `1532:0504`, interface 3 | OpenRazer `razerkraken_driver.c`, Periphy catalog | external |
| 37-byte request report (id `0x04`, destination, length, address hi/lo, 32 argument bytes) and reply `0x05` | [OpenRazer razerkraken_driver.h](https://github.com/openrazer/openrazer/blob/dac0e0ed67b8d66cc0f9edd9e2e3dd37230b1f84/driver/razerkraken_driver.h) (GPL-2.0-or-later, facts only) | external, not seen on the wire |
| LED mode `0x1008`, static/breathing colour `0x15DE` (Rainie map) | same file | external |
| Effect byte: bit0 static on, bit1 single-colour breathing, bit2 spectrum, bit3 sync | `razerkraken_driver.c` | external |
| Effects offered: static, spectrum, none, single-colour breathing | OpenRazer `headsets.py` (`RazerKraken71Chroma`) | external |

OpenRazer is GPL-2.0-or-later; its facts were re-expressed in this format, no code was copied.

## Colour caveat

The protocol format has no token that splits a colour into its R, G and B components (`ByteToken` only knows `{value}`, `{eq}` and `{param:NAME}`), and every `{value}` in a write receives the same raw number. This pack therefore sends the packed colour value (0xRRGGBB) into all three registers, clamped to 255 per byte. The red register receives the red value for low-colour values and 255 otherwise; green and blue are wrong for any colour with a value above 255. Use the effect list to change modes; treat the colour as browsable-only until the engine gains a `{color[n]}` token.

## Not verified

- Every byte: not confirmed on hardware by a Periphy maintainer.
- The usage page (`0xFF00` / usage 1) is a placeholder from another Razer headset pack; check it against a device report.
- The colour encoding, as described above.

## Test log

No hardware test recorded yet. Run the app with Experimental mode and *Allow Razer device writes* on, try each effect, and open a pull request adding a `tested` entry to `device.json`.
