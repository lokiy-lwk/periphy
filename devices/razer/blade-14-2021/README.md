# Razer Blade 14 (2021)

Support level: **experimental** (laptop keyboard lighting; not tested on hardware).

USB ids: 1532:0270. Driver: `builtin:razer-hid` (90-byte HID feature report), transaction id `0xff`, standard matrix family (`matrixFamily: "standard"`).

This is a Razer Blade/Book laptop keyboard. Periphy controls the keyboard backlight only; the laptop's
other lighting (logo, side strips) is not addressed by these commands.

## Evidence

| Setting | Bytes | Source | Confirmed? |
|---|---|---|---|
| USB id | 1532:0270 | OpenRazer `USB_DEVICE_ID_RAZER_BLADE_14_2021`, OpenRGB Razer devices table | no |
| Transaction id | `0xff` | OpenRazer `razerkbd_driver.c` standard-matrix case tables | no |
| Matrix type | standard (class 0x03) | OpenRazer razerkbd_driver.c, OpenRGB `RAZER_MATRIX_TYPE_STANDARD` | no |
| Matrix size | 6x16 | OpenRGB Razer devices table | no |
| Effects | off, static, breathing, spectrum, wave, reactive | OpenRazer standard-matrix effect functions | no |
| Effect command | class 0x03 / id 0x0A, effect payload 1-8 bytes | OpenRazer `razer_chroma_standard_matrix_effect_*` | no |
| Custom frame | class 0x03 / id 0x0A effect 5, rows via id 0x0B | OpenRazer `razer_chroma_standard_matrix_set_custom_frame` | no |
| Key map | 6x16, `razer_laptop_common_layout` | OpenRGB Razer devices table | no |

Per-key frames use the class 0x03 id 0x0B row command with the key-to-LED map from OpenRGB's `razer_laptop_common_layout` (row 5 has no spacebar LED in that layout). Each frame carries only the columns that row uses. Painting keys is still untested on hardware.

## Not verified

- Everything above: no hardware test yet. The OpenRGB table lists transaction id `0x3f` for this model; OpenRazer uses `0xff` for the standard-matrix effects, and this pack follows OpenRazer.
- Brightness is not exposed: Blade laptops use a different command (class 0x0E id 0x04/0x84) in OpenRazer, not the standard LED-brightness command.
- The USB interface number that carries the control collection is not confirmed, so the pack does not pin one.
- Macros, key remapping, battery and the laptop's non-keyboard lighting are not mapped.

Nothing is sent unless *Experimental mode* and *Allow Razer device writes* are both on. Settings are
live-only: they are sent when you change them, never re-applied from a profile.

## Sources

- OpenRazer (GPL-2.0-or-later, facts only): standard-matrix effects, per-model transaction id and effect availability, PID. Re-expressed; no code copied.
- OpenRGB Razer devices table (GPL-2.0-or-later, facts only): laptop matrix type, rows/columns, PID and the 6x16 `razer_laptop_common_layout` key-to-LED map.

## Test log

No hardware test recorded yet. If you own this device, try it and add a `tested` entry to `device.json`.
