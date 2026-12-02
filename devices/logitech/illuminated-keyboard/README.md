# Logitech Illuminated Keyboard

Support level: **experimental**. Every command below is implemented from open-source protocol
documentation (Solaar, libratbag) and has **not been confirmed on real hardware** yet.

Periphy drives this keyboard over **HID++ 1.0** through the builtin driver `builtin:logitech-hidpp10`
(`src/main/devices/drivers/logitech-hidpp10-driver.ts`, framing and register builders in
`src/main/devices/logitech/hidpp10.ts`, transport in `src/main/devices/logitech/link.ts`).

## USB ids

| USB id | Role | Addressed via |
|--------|------|---------------|
| `046d:c318` | device, interface 1 | the device itself, soft index 0 |

## What works

- **Firmware version** (read-only, register 0xF1 sub 1/2).
- **Reads** run as soon as the device is connected. The driver sends no write to this keyboard: it declares no
  writable setting.

## Not implemented

- Battery: Solaar's descriptor lists no battery register for this wired keyboard.
- Polling rate, device name and lighting: HID++ 1.0 has no device register for them. Register 0x17 is only an
  illumination notification id; register 0x51 is a battery-indicator LED, not a backlight control.
- Key remapping, macros and onboard profiles: no safe HID++ 1.0 register path was established.

## How the transport stays safe

- Only HID collections on a **vendor usage page (0xFF00-0xFFFF)** are opened. Generic desktop (0x01) and
  consumer control (0x0C) collections are never written.
- Only report id **0x10 (short, 7 bytes)** is used, with request id `0x8100|register` (read) or
  `0x8000|register` (write).
- The only writable register in the module is **0x63** (mouse DPI), and this pack never reaches it. Every other
  register is refused by `registerWrite`; notification flags, receiver pairing/connection, profile memory,
  firmware update and reset have no builder at all.

## Evidence

| Setting | Register / request | Bytes | Source | Confirmed on hardware? |
|---------|--------------------|-------|--------|------------------------|
| Framing | report 0x10, `[0x10, device, request hi, request lo, p0, p1, p2]` | 7 bytes | Solaar `base.py`, `hidpp10.py`; libratbag `hidpp10.c` | No |
| Register read | request id `0x8100 \| register`; reply echoes it, then up to 3 value bytes | `81 F1 01` for firmware | Solaar `hidpp10.read_register` | No |
| Error reply | byte 2 `0x8f`, then request id and error code | `8f 81 F1 <err>` | Solaar `base.py` | No |
| Firmware (read only) | register 0xF1 sub 1 `[echo, major, minor]`, sub 2 build bytes | `81 F1 01` | Solaar `hidpp10.get_firmware` | No |
| USB id / protocol | `046d:c318`, interface 1, protocol 1.0 | — | Solaar `descriptors.py` | Catalog fact |

Sources (also in `device.json` → `sources`):

- **Solaar** — https://github.com/pwr-Solaar/Solaar — GPL-2.0-or-later. Code reuse allowed; adapted with attribution.
- **libratbag** — https://github.com/libratbag/libratbag — MIT. Code reuse allowed.

## Not verified

- Every register access above: none has been tried on hardware.
- Whether this keyboard answers register 0xF1 with the two expected sub-registers. If it does not, the driver
  reports it as unavailable instead of claiming control.
- The USB interface number (1) comes from Solaar's descriptor and is used only as a hidraw hint on Linux.

## Test log

No hardware test recorded yet. After trying it, add a `tested` entry to `device.json`
(`{ "os": "...", "by": "...", "date": "..." }`) and move the confirmed rows above to "Yes".
