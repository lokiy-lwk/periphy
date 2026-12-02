# Logitech G700

Support level: **experimental**. Every command below is implemented from open-source protocol
documentation (Solaar, libratbag) and has **not been confirmed on real hardware** yet.

Periphy drives this mouse over **HID++ 1.0** through the builtin driver `builtin:logitech-hidpp10`
(`src/main/devices/drivers/logitech-hidpp10-driver.ts`, framing and register builders in
`src/main/devices/logitech/hidpp10.ts`, transport in `src/main/devices/logitech/link.ts`).

## USB ids

| USB id | Role | Addressed via |
|--------|------|---------------|
| `046d:c06b` | device, interface 1 | the device itself, soft index 0 |

The wireless receiver id `0xc531` is **not** in this pack: another pack declares it and Solaar identifies
it as a nano receiver, not the mouse.

## What works

- **DPI**: one value, 100-1400 DPI in steps of 100, through register 0x63. The driver hides the control when
  the register does not answer, and never writes onboard profile memory.
- **Battery** (read-only): register 0x07, falling back to 0x0D.
- **Firmware version** (read-only, register 0xF1 sub 1/2).
- **Reads** run as soon as the device is connected. **Writes** (DPI 0x63 only) need Experimental mode.

## Not implemented

- Polling rate, device name and lighting: HID++ 1.0 has no device register for them. Register 0x51 is a
  battery-indicator LED, not a lighting control; register 0x17 is only a notification id.
- Onboard profiles, macros, buttons and per-profile DPI: libratbag drives them through profile memory.
  That path is out of scope and is not implemented.

## How the transport stays safe

- Only HID collections on a **vendor usage page (0xFF00-0xFFFF)** are opened. Generic desktop (0x01) and
  consumer control (0x0C) collections are never written.
- Only report id **0x10 (short, 7 bytes)** is used, with request id `0x8100|register` (read) or
  `0x8000|register` (write).
- The only writable register in the module is **0x63**; every other register is refused by
  `registerWrite`. Notification flags, receiver pairing/connection, profile memory, firmware update and reset
  have no builder at all.

## Evidence

| Setting | Register / request | Bytes | Source | Confirmed on hardware? |
|---------|--------------------|-------|--------|------------------------|
| Framing | report 0x10, `[0x10, device, request hi, request lo, p0, p1, p2]` | 7 bytes | Solaar `base.py`, `hidpp10.py`; libratbag `hidpp10.c` | No |
| Register read | request id `0x8100 \| register`; reply echoes it, then up to 3 value bytes | `81 07` for battery | Solaar `hidpp10.read_register` | No |
| Register write | request id `0x8000 \| register`; reply echoes it | `80 63 <value>` | Solaar `hidpp10.write_register` | No |
| Error reply | byte 2 `0x8f`, then request id and error code | `8f 80 63 <err>` | Solaar `base.py` | No |
| Battery | register 0x07 `[level, charging, 0]`; 0x0D `[charge %, next %, status]` | `81 07` | Solaar `hidpp10.parse_battery_status` | No |
| DPI | register 0x63, one byte 0x81..0x8E = 100..1400 DPI | write `[0x80, 0x63, 0x81..0x8E]` | Solaar `settings_templates.RegisterDpi` | No |
| Firmware (read only) | register 0xF1 sub 1 `[echo, major, minor]`, sub 2 build bytes | `81 F1 01` | Solaar `hidpp10.get_firmware` | No |
| USB id | `046d:c06b` = G700 over USB | — | Solaar `descriptors.py`; libratbag `logitech-g700.device` | Catalog facts |

Sources (also in `device.json` → `sources`):

- **Solaar** — https://github.com/pwr-Solaar/Solaar — GPL-2.0-or-later. Code reuse allowed; adapted with attribution.
- **libratbag** — https://github.com/libratbag/libratbag — MIT. Code reuse allowed.

## Not verified

- Every register access above: none has been tried on hardware.
- Whether the G700 answers register 0x63 over USB. The driver hides the DPI control if it does not.
- The 100-1400 range is what register 0x63 documents, not the sensor maximum. libratbag lists up to 5700 DPI,
  but those values live in onboard profiles and are not written by this driver.

## Test log

No hardware test recorded yet. After trying it, add a `tested` entry to `device.json`
(`{ "os": "...", "by": "...", "date": "..." }`) and move the confirmed rows above to "Yes".
