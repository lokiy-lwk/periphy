# ASUS support

## Implemented (experimental, unconfirmed on hardware)

| Pack | USB ids | Collection | Protocol | Source |
|---|---|---|---|---|
| `devices/asus/aura-led-controller` | `0b05:19af` | vendor page `0xFF72`, usage `0xA1`, 65-byte output report `0xEC` | effect `35`, colour `36` | OpenRGB (facts only, GPL-2.0) |
| `devices/asus/rog-laptop-keyboard` | `0b05:1866`, `0b05:1869`, `0b05:19b6` | vendor page `0xFF31` (inferred), OUTPUT report `0x5D`, 17-byte frames (65-byte fallback) | `B3` effect, `B4` apply, `B5` set | G-Helper (GPL-3.0, code reused) |

Only lighting (off, static, breathing, colour cycle, speed on laptops, brightness by colour scaling). The motherboard
controller has its own `lighting` category (generic art); laptop keyboards use `keyboard`. No save/commit frame, no
per-key or direct mode, no hardware brightness (G-Helper report `0x5A`), no power-state messages.

## Design note (not implemented): performance modes, fan curves, charge limit

These are not HID. G-Helper talks to the ASUS ACPI/WMI device through `\\.\ATKACPI` (ATK0100) with
`DeviceIoControl` (control code `0x0022240C`, input `DSTS`/`DEVS` method id + 4-byte argument; see G-Helper
`app/AsusACPI.cs`). Device ids used by G-Helper include performance mode (`0x00120075`), fan curves (`0x00110024`
CPU, `0x00110025` GPU, `0x00110032` mid) and battery charge limit (`0x00120057`). Verify each against the source before use.

What it would need in Periphy:

1. A Windows-only builtin driver in `src/main/devices/drivers/` calling `CreateFileW`/`DeviceIoControl` via `koffi`
   (new pinned dependency), not a script pack: scripts have no OS API access and Periphy only opens vendor HID pages.
2. Detection by the presence of `\\.\ATKACPI` plus DMI vendor "ASUSTeK", not a USB id; a new device source in the manager.
3. Read-first design: `DSTS` queries (current mode, limit, fan table) shown as read-only status.
4. Writes (`DEVS`) behind Experimental mode and a new explicit gate (like *Allow Razer device writes*), with hard clamps:
   charge limit 40-100 %, fan curve points monotonic and never below the firmware's minimum duty at high temperature,
   only the three documented performance modes. Restore the previous state on disconnect and on any failed step.
5. Never expose anything that can disable thermal protection, flash BIOS/EC or change power limits beyond ASUS's own modes.
6. Tests with a fake IOCTL layer. Linux would use `asus-wmi` sysfs (`platform_profile`, `charge_control_end_threshold`)
   instead, which is a separate implementation.
