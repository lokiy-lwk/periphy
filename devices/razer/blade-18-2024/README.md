# Razer Blade 18 (2024)

Support level: **experimental** (laptop keyboard lighting; not tested on hardware).

USB ids: 1532:02b8. Driver: `builtin:razer-hid` (90-byte HID feature report), transaction id `0xff`, standard matrix family (`matrixFamily: "standard"`).

This is a Razer Blade laptop keyboard. Periphy controls the keyboard backlight only; the laptop's
other lighting (logo, side strips) is not addressed by these commands.

## Evidence

| Setting | Bytes | Source | Confirmed? |
|---|---|---|---|
| USB id | 1532:02b8 | OpenRazer `USB_DEVICE_ID_RAZER_BLADE_18_2024` | no |
| Transaction id | `0xff` | OpenRazer `razerkbd_driver.c` standard-matrix case tables | no |
| Matrix type | standard (class 0x03) | OpenRazer standard-matrix effect case tables | no |
| Matrix size | not declared | no OpenRGB row for this model | no |
| Effects | off, static, breathing, spectrum, wave, reactive | OpenRazer standard-matrix effect functions | no |
| Effect command | class 0x03 / id 0x0A, effect payload 1-8 bytes | OpenRazer `razer_chroma_standard_matrix_effect_*` | no |
| Custom frame | class 0x03 / id 0x0A effect 5, rows via id 0x0B | OpenRazer `razer_chroma_standard_matrix_set_custom_frame` | no |

Per-key frames are **not** declared: OpenRazer exposes a custom-frame path for this model, but neither
OpenRazer nor OpenRGB confirms the laptop's matrix dimensions or key-to-LED map for it.

## Not verified

- Everything above: no hardware test yet.
- Brightness is not exposed: Blade laptops use a different command (class 0x0E id 0x04/0x84) in OpenRazer, not the standard LED-brightness command.
- The USB interface number that carries the control collection is not confirmed, so the pack does not pin one.
- Macros, key remapping, battery and the laptop's non-keyboard lighting are not mapped.

Nothing is sent unless *Experimental mode* and *Allow Razer device writes* are both on. Settings are
live-only: they are sent when you change them, never re-applied from a profile.

## Sources

- OpenRazer (GPL-2.0-or-later, facts only): standard-matrix effects, per-model transaction id and effect availability, PID. Re-expressed; no code copied.

## Test log

No hardware test recorded yet. If you own this device, try it and add a `tested` entry to `device.json`.
