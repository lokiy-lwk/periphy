# Sony DualSense / DualSense Edge

Support level: **basic** (detection and Windows audio endpoints only, no vendor commands).

The DualSense (`054c:0ce6`) and DualSense Edge (`054c:0df2`) are shown as a **controller** with a gamepad
3D model whose lightbar is a lighting zone. Periphy cannot yet change the lightbar, player LEDs or mic LED, or read
the battery, because the protocol lives on a collection Periphy must not open.

## What works

- Detection by USB id, the "controller" category with its 3D model, and Windows audio endpoint volume/mute
  (the controller's speaker / headset jack) through `builtin:usb-audio`.

## Why nothing else works (blocked by a safety rule)

A DualSense exposes one HID interface with a single top-level collection: usage page `0x01` (generic desktop),
usage `0x05` (gamepad). Input, output and feature reports all use that collection; there is no vendor-defined
(`0xFF00`+) page. AGENTS.md forbids writing to usage page `0x01` and the plugin broker only opens vendor pages, so
neither the writes nor the battery read (an input report on the same collection) can be done.

What a future, reviewed change would need (not implemented): a narrowly scoped exception like the Razer one in
`src/main/devices/razer/link.ts`: vendor `0x054c` and products `0x0ce6` / `0x0df2` only, output reports `0x02` (USB) and
`0x31` (Bluetooth) only, never feature reports (calibration, pairing and firmware live there), behind Experimental mode
and a per-vendor gate ("Allow Sony device writes"), with a `test/manager-safety.test.ts` case. A script pack
(`driver.js`) could then use the layout below, with `"inferred": true` on every command.

## Evidence (layout for that future work, all unverified on hardware)

| Item | Detail | Source | Confidence |
|------|--------|--------|------------|
| USB ids | `054c:0ce6`, Edge `054c:0df2` | hid-playstation, pydualsense | external |
| USB output report | id `0x02`, valid-flag bytes first, then rumble motors, mic LED, trigger effects, lightbar setup, LED brightness, player LED bitmask, lightbar R, G, B | hid-playstation, pydualsense | external |
| Bluetooth output report | id `0x31`, extra sequence/flag byte after the id, CRC32 (little-endian) in the last 4 bytes with a `0xA2` seed byte | hid-playstation, pydualsense | external |
| Battery | input report byte: low nibble `x*10+5` percent (cap 100), high nibble state (discharging, charging, full) | pydualsense, hid-playstation | external |
| Adaptive triggers | per-trigger effect mode and force bytes in the output report | pydualsense | external (not planned) |

## Not verified

- Every offset: exact byte positions must be re-checked against the sources before coding; nothing was tested on a controller.
- The Bluetooth layout and CRC seed.
- Whether the Edge uses identical offsets.

## Test log

No hardware test recorded.
