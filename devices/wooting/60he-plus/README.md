# Wooting 60HE+ (31e3:1322)

Support level: **experimental**. Nothing here is confirmed on hardware. Every command is sent only with
Experimental mode on and only when you change a lighting setting.

60% analog (Hall-effect) keyboard. Builtin driver `builtin:wooting-rgb` on the ARM command collection
`0xFF55` / usage `0x0001` (interface 2), output report id 5 (2047 bytes) and feature report id 1 (8 bytes).

## What works (inferred)

- Effect: off (black matrix) and static (one colour, scaled by the brightness slider).
- The full 6 x 14 matrix is written as one RGB565 frame; columns 14-20 do not exist on this board.
- Color-init (command `0x21`) is sent once per session; reset-all (`0x20`) on disconnect restores the
  stored profile lighting.

## Evidence

| Purpose | Bytes | Source | Confirmed |
|---|---|---|---|
| Command frame | feature report id 1: `01 D1 DA <cmd> <p3> <p2> <p1> <p0>` (8 bytes) | RGB SDK facts | no |
| Color init | `01 D1 DA 21 00 00 00 00` | RGB SDK (command 33) | no |
| Reset all | `01 D1 DA 20 00 00 00 00` | RGB SDK (command 32) | no |
| Full matrix | output report id 5, 2047 bytes: `05 D1 DA 0B` + 6 x 21 x RGB565 LE + zero padding | RGB SDK v3 buffer + Windows report | no |
| Colour encoding | `((r & 0xF8) << 8) \| ((g & 0xFC) << 3) \| ((b & 0xF8) >> 3)`, little-endian | RGB SDK `encodeColor` | no |
| Matrix size | 6 rows, 14 columns | RGB SDK 60HE+ metadata | no |

The read-only Windows report (`31e3:1322`) lists the collection as interface 2, usage page `0xFF55`,
usage `0x0001`, with report ids 1-6 and a maximum output length of 2047 bytes. Report ids 1-6 carry
constant padding up to that length; the keyboard reads only the data item, so the 256-byte RGB frame fits
report id 5. The analog `0xFF53` collection and the keyboard (`0x01`) / consumer (`0x0C`) collections are
never opened.

## Not verified / not done

- Actuation point, Rapid Trigger, dead zones, profile switching, gamepad mode and polling rate. The
  Wooting RGB SDK does not document their write layouts; they need feature commands whose payloads are
  only known from reverse engineering, so no bytes are sent.
- Per-key colours and host-driven animations (breathing, wave, ...). The firmware has no on-board effect
  command in the SDK; brightness is applied by scaling the static colour.
- Reading the firmware version, active profile or stored lighting: no read command is implemented.

Please report what happens on your board with `npm run probe -- --vid 0x31e3 --pid 0x1322`.
