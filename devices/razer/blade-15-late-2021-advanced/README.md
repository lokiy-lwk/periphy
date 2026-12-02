# Razer Blade 15 (Late 2021 Advanced)

Support level: **experimental** (laptop keyboard lighting; not tested on hardware).

USB ids: 1532:0276. Driver: `builtin:razer-hid` (90-byte HID feature report), transaction id `0xff`, standard matrix family (`matrixFamily: "standard"`).

This is a Razer Blade/Book laptop keyboard. Periphy controls the keyboard backlight only; the laptop's
other lighting (logo, side strips) is not addressed by these commands.

## Evidence

| Setting | Bytes | Source | Confirmed? |
|---|---|---|---|
| USB id | 1532:0276 | OpenRazer `USB_DEVICE_ID_RAZER_BLADE_15_ADV_MID_2021`, OpenRGB Razer devices table | no |
| Transaction id | `0xff` | OpenRazer `razerkbd_driver.c` standard-matrix case tables | no |
| Matrix type | standard (class 0x03) | OpenRazer razerkbd_driver.c, OpenRGB `RAZER_MATRIX_TYPE_STANDARD` | no |
| Matrix size | 6x16 | OpenRGB Razer devices table | no |
| Effects | off, static, breathing, spectrum, wave, reactive | OpenRazer standard-matrix effect functions | no |
| Effect command | class 0x03 / id 0x0A, effect payload 1-8 bytes | OpenRazer `razer_chroma_standard_matrix_effect_*` | no |
| Custom frame | class 0x03 / id 0x0A effect 5, rows via id 0x0B | OpenRazer `razer_chroma_standard_matrix_set_custom_frame` | no |

Per-key frames are **not** declared: OpenRazer exposes a custom-frame path (class 0x03 id 0x0B, 0x46 data bytes) for this model, but the 6x16 laptop key-to-LED map is not confirmed, so painting keys would risk lighting the wrong LEDs.

## Not verified

- Everything above: no hardware test yet. The OpenRGB table lists transaction id `0x3f` for this model; OpenRazer uses `0xff` for the standard-matrix effects, and this pack follows OpenRazer.
- Brightness is not exposed: Blade laptops use a different command (class 0x0E id 0x04/0x84) in OpenRazer, not the standard LED-brightness command.
- The USB interface number that carries the control collection is not confirmed, so the pack does not pin one.
- Macros, key remapping, battery and the laptop's non-keyboard lighting are not mapped.

Nothing is sent unless *Experimental mode* and *Allow Razer device writes* are both on. Settings are
live-only: they are sent when you change them, never re-applied from a profile.

## Sources

- OpenRazer (GPL-2.0-or-later, facts only): standard-matrix effects, per-model transaction id and effect availability, PID. Re-expressed; no code copied.
- OpenRGB Razer devices table (GPL-2.0-or-later, facts only): laptop matrix type, rows/columns, PID.

## Test log

No hardware test recorded yet. If you own this device, try it and add a `tested` entry to `device.json`.
