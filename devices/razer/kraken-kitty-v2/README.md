# Razer Kraken Kitty V2

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

## What works

- Lighting effect (off, static, spectrum cycling, single-colour breathing) and the effect colour report.
- Firmware version read.

Writes and reads are only exchanged when Experimental mode **and** *Allow Razer device writes* are both on. Until then the pack is loaded but inactive: no HID interface is opened.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `1532:0560`, interface 3 | OpenRazer `razerkraken_driver.h` (`KRAKEN_KITTY_V2`), `headsets.py`, Periphy catalog | external |
| 37-byte request report (id `0x04`, destination, length, address hi/lo, 32 argument bytes) and reply `0x05` | [OpenRazer razerkraken_driver.h](https://github.com/openrazer/openrazer/blob/dac0e0ed67b8d66cc0f9edd9e2e3dd37230b1f84/driver/razerkraken_driver.h) (GPL-2.0-or-later, facts only) | external, not seen on the wire |
| LED mode `0x172D`, static/breathing colour `0x1741` (Kylie map, used by this PID) | same file | external |
| Effect byte: bit0 static on, bit1 single-colour breathing, bit2 spectrum, bit3 sync | `razerkraken_driver.c` | external |
| Effects offered: static, spectrum, none, single/dual/triple breathing | OpenRazer `headsets.py` (`RazerKrakenKittyV2`) | external |

OpenRazer is GPL-2.0-or-later; its facts were re-expressed in this format, no code was copied.

## Colour caveat

The protocol format has no per-component colour token, so all three colour registers receive the same packed value (clamped to 255). See `devices/razer/kraken-7-1-chroma/README.md` for the details. Effect changes are unaffected.

## Not verified

- Every byte: not confirmed on hardware by a Periphy maintainer.
- The usage page (`0xFF00` / usage 1) is a placeholder from another Razer headset pack; check it against a device report.
- Whether the cat-ear lights follow the single LED colour register, or need a second address not in the sources used.
- Dual and triple-colour breathing are not offered (the data format carries one colour).

## Test log

No hardware test recorded yet. Run the app with Experimental mode and *Allow Razer device writes* on, try each effect, and open a pull request adding a `tested` entry to `device.json`.
