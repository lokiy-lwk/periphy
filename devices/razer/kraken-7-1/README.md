# Razer Kraken 7.1

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).

## What works

- Lighting effect of the single logo LED: off, static, spectrum cycling, single-colour breathing.
- Firmware version read (shown as a status extra; the dialog text is wired up on the app side).

Writes and reads are only exchanged when Experimental mode **and** *Allow Razer device writes* are both on. Until then the pack is loaded but inactive: no HID interface is opened.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `1532:0501`, interface 3 | OpenRazer `razerkraken_driver.c` (USB binding), Periphy catalog | external |
| 37-byte request report: report id `0x04`, destination, length, address hi/lo, 32 argument bytes | [OpenRazer razerkraken_driver.h](https://github.com/openrazer/openrazer/blob/dac0e0ed67b8d66cc0f9edd9e2e3dd37230b1f84/driver/razerkraken_driver.h) (GPL-2.0-or-later, facts only) | external, not seen on the wire |
| Destinations `0x20` read EEPROM, `0x00` read RAM, `0x40` write RAM; reply input report `0x05` + data | same file, plus `razerkraken_driver.c` | external |
| LED mode address `0x1008`; effect byte: bit0 static on, bit1 single-colour breathing, bit2 spectrum, bit3 sync | `razerkraken_driver.c` / `.h` | external |
| Firmware at `0x0030`, two BCD bytes | `razerkraken_driver.c` | external |
| Kraken 7.1 has a green LED only (no RGB report) | `razerkraken_driver.c` (static effect sends no colour for this PID) | external |
| Vendor usage page `0xFF00` / usage 1 | HeadsetControl BlackShark pack (another Razer headset control collection) | inferred placeholder |

OpenRazer is GPL-2.0-or-later; its facts were re-expressed in this format, no code was copied.

## Not verified

- Every byte in `protocol.json`: nothing has been run against hardware by a Periphy maintainer.
- The usage page: OpenRazer works from the kernel side and does not record the HID usage page. `0xFF00` / usage 1 is taken from another Razer headset and must be checked against a device report (or changed if the collection differs).
- Sidetone, EQ, microphone and volume commands are not in OpenRazer for this model and are not offered.
- Whether the 1-byte colour of the colour setting is accepted by this model: the Kraken 7.1 has no RGB report, so the pack exposes no colour setting.

## Test log

No hardware test recorded yet. Run the app with Experimental mode and *Allow Razer device writes* on, try the effect list, and open a pull request adding a `tested` entry to `device.json` (with the usage page from *Export for AI*).
