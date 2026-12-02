# Glorious Model D / D-

Support level: **experimental**. Every write needs *Experimental mode* in Periphy's settings, and the
write path has not been tested on a Model D yet.

Wired Glorious Model D and Model D- (both enumerate as VID 0x258a / PID 0x0033, PixArt PMW3360
sensor). The Model D is the right-handed sibling of the Model O and uses the same SinoWealth config
report, according to libratbag and OpenRGB, but no Periphy capture of this exact mouse exists yet.

Driver: `builtin:sinowealth-mouse` (`src/main/devices/drivers/sinowealth-mouse-driver.ts`). DPI,
polling rate and lighting share one 520-byte config report that has to be read, modified and written
back as a whole; debounce uses a separate 6-byte command report. The data-only protocol format cannot
express that.

## What works

| Setting | How | Status |
|---|---|---|
| DPI stages (1-8 stages, 100-12000 DPI in steps of 100, active stage) | config report bytes 11-20, read-modify-write | same layout as the verified Model O; **not yet checked on a Model D** |
| Polling rate (125 / 250 / 500 / 1000 Hz) | low nibble of config byte 10 | same layout as the verified Model O; **not yet checked on a Model D** |
| Lighting: effect, colour, brightness, speed | config bytes 53-128 (effect at 53; colour at the effect's own slot: 57, 62, 117 or 126) | vendor-confirmed effect ids, same layout as the Model O; **not yet checked on a Model D** |
| Click debounce (4-16 ms, even values) | set `05 1a <ms/2> 00 00 00`; read `05 1a 00 00 00 00` then GET_FEATURE 0x05, raw at reply byte 2 | protocol confirmed on the vendor's Model O build and by libratbag; **not yet checked on a Model D** |

On connect, Periphy reads the mouse's current DPI, polling rate, lighting and debounce, and the
Default profile starts from those values. Every config write is verified by reading the config back
and every debounce write by reading the debounce value back; if the
mouse does not keep the values (for example because its config size differs from 131 bytes), the
write is reported as failed and the mouse keeps its old settings. Bytes the driver does not
understand are copied unchanged, including lift-off distance at offset 129 (libratbag: never
overwrite it). Short or malformed replies and failed command reports are reported as device errors.

## Evidence

| Item | Bytes | Source | Confidence |
|------|-------|--------|------------|
| USB ids `258a:0033` for Model D / D- | | libratbag `glorious-model-d.device`; OpenRGB detect table; Linux hid-glorious | observed upstream |
| Same SinoWealth config report as the Model O (id 0x04, GET_CONFIG 0x11, 520 bytes; command 0x05, 6 bytes) | | libratbag `glorious-model-d.device` (Driver=sinowealth, PMW3360, RBG, V102); OpenRGB Sinowealth mouse path on usage page 0xff00 | upstream, not captured here |
| Vendor collection on usage page 0xff00 | | OpenRGB `REGISTER_HID_DETECTOR_P("Glorious Model D / D-", ..., 0xFF00)` | upstream |
| Polling rate nibble, DPI stage count/active/disabled mask, DPI slots, DPI = (raw + 1) x 100 | | libratbag driver-sinowealth.c (MIT); confirmed on the Model O capture | layout confirmed on sibling hardware |
| Write: offset 3 = config size - 8 (`7b` for 131 bytes) | | libratbag; size from the Model O capture | **inferred for the Model D** |
| Lighting: effect ids 0x00/0x01/0x02/0x03/0x04/0x05/0x07/0x09/0x0a; mode bytes at 54, 56, 60, 83, 84, 116, 124, 125; colours at 57, 62, 117, 126 | | vendor `Cfg.ini`/`text.xml` (Model O build) + libratbag | layout confirmed on the Model O; RBG colour order assumed for the D (libratbag lists LedType=RBG) |
| Debounce: set `05 1a <ms/2>`, read `05 1a 00 00 00 00` + GET_FEATURE 0x05; reply byte 2 = raw 2..8 | `05 1a 05` = 10 ms | vendor `OemDrv.exe` static analysis + libratbag `get_debounce_time` (MIT) | protocol confirmed; not yet exercised on a Model D |

## Not verified / not mapped

- The 131-byte config size and the HID interface number (1) on the Model D: inferred from the
  verified Model O. If a write fails with "read-back differs", capture the real size and update
  `SINOWEALTH_MODELS` in `src/main/devices/drivers/sinowealth-mouse-driver.ts`.
- The RBG colour order on this exact board (assumed from libratbag's `LedType=RBG`).
- Click debounce and the 7-colour breathing / rave mode offsets on a Model D (confirmed on the
  vendor's Model O build; the code path is shared).
- `random` (0x08) is not offered by the vendor build; it is parsed but not shown in the effect list.
- X/Y-independent DPI, per-stage DPI colours (29-52), per-LED colours, button remapping
  (0x12/0x22/0x32), macros (0x30), on-device mode banks (0x02/0x21/0x31) and lift-off distance
  (129): their bytes are kept unchanged and none of these commands is sent.
- Linux (hidraw path written but not tested).
- Any firmware/DFU command (0x75 intentionally not implemented).

## Test log

None yet on a Model D. To make this pack `verified`, connect the mouse, change DPI, polling rate and
one lighting effect, confirm the app reports success and the mouse changes, then add a `tested` entry
(os, firmware, your GitHub handle, date) to `device.json` and change `support` to `verified`.
