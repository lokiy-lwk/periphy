# Glorious Model O / O-

Support level: **experimental**. Every write needs *Experimental mode* in Periphy's settings.

Wired Glorious Model O and Model O- (both enumerate as VID 0x258a / PID 0x0036, PixArt PMW3360
sensor). The same SinoWealth board is sold under many brands (Machenike M620, Everest GT-100,
Mad Dog GM905, ...), so this pack also matches those clones.

Driver: `builtin:sinowealth-mouse` (`src/main/devices/drivers/sinowealth-mouse-driver.ts`). DPI,
polling rate and lighting share one 520-byte config report, which has to be read, modified and
written back as a whole; debounce uses a separate 6-byte command report. The data-only protocol
format cannot express that, so this pack uses a builtin driver.

## What works

| Setting | How | Status |
|---|---|---|
| DPI stages (1-8 stages, 100-12000 DPI in steps of 100, active stage) | config report byte 11-20, read-modify-write | **checked on hardware** (written, read back, restored) |
| Polling rate (125 / 250 / 500 / 1000 Hz) | low nibble of config byte 10 | **checked on hardware** |
| Lighting: effect, colour, brightness, speed | config bytes 53-128: effect at 53, mode byte per effect, colour at the effect's own slot (57, 62 for 7-colour breathing, 117 for rave, 126 for single-colour breathing) | effect ids confirmed in the vendor INI/UI (0x00-0x07, 0x09, 0x0a; 0x08 random is not offered); colour order checked on hardware (00 ff 00 lit blue) |
| Click debounce (4-16 ms, even values) | set `05 1a <ms/2> 00 00 00`; read `05 1a 00 00 00 00` then GET_FEATURE 0x05, raw at reply byte 2 | read from the mouse on connect and checked after every write (vendor static analysis + libratbag; **not yet exercised by Periphy on this mouse**) |

When Periphy connects, it reads the mouse's current config. The Default profile starts from those
values, so connecting never replaces the mouse's own settings with template defaults. Pressing the
DPI button on the mouse shows up in the app within a few seconds.

Every config write is checked by reading the config back, and every debounce write by reading the
debounce value back. If the mouse did not keep the new values,
Periphy reports an error. Bytes the driver does not understand are copied unchanged, including
buttons and lift-off distance (offset 129, which libratbag says must never be overwritten). A short
or malformed config reply, a wrong report id and a failed command report are reported as device
errors instead of being written back.

## Evidence

| Item | Bytes | Source | Confidence |
|------|-------|--------|------------|
| USB ids `258a:0036` | | Periphy device report; libratbag `glorious-model-o.device`; OpenRGB | observed |
| Config report: id 0x04, 520 bytes (Windows collection Col03) | | HidP_GetCaps on the user's mouse | observed |
| Command report: id 0x05, 6 bytes (Windows collection Col05) | | HidP_GetCaps on the user's mouse | observed |
| Read config: send `05 11 00 00 00 00`, then GET_FEATURE 0x04 | reply starts `04 11` | libratbag driver-sinowealth.c (MIT); same layout in OpenRGB | observed |
| Sensor id at offset 9 (`06` = PMW3360, DPI = (raw+1) x 100, max 12000) | `06` | libratbag | observed (`03 07 0f 1f` = 400/800/1600/3200) |
| Polling rate: low nibble of offset 10 (1=125, 2=250, 3=500, 4=1000 Hz) | `04` | libratbag | written and read back |
| Offset 10 high nibble bit 3 = X/Y independent DPI (16 DPI bytes) | | libratbag | not seen on this mouse (always 0) |
| Offset 11: low nibble = enabled stages, high nibble = active stage (1-based) | `14` | libratbag | written and read back |
| Offset 12: disabled-slot mask; offsets 13-20: DPI slots | `f0`, `03 07 0f 1f 31 63 ..` | libratbag | written and read back |
| Write: offset 3 = config size - 8 = `7b` (131-byte config) | `7b` | libratbag; size from the capture (lift-off at 129, 130 last) | written and read back |
| Lighting effect at offset 53; ids 0x00 off, 0x01 Glorious mode, 0x02 static, 0x03 7-colour breathing, 0x04 tail, 0x05 seamless breathing, 0x07 rave, 0x09 wave, 0x0a single-colour breathing | `01` | vendor `Cfg.ini` `LedOpt*` + `text.xml`; also libratbag driver-sinowealth.c (MIT) | ids confirmed in the vendor build |
| Lighting mode byte (brightness high nibble, speed low nibble) at 54, 56, 60, 83, 84, 116, 124, 125; 7-colour count at 61 | `41` | libratbag | static/spectrum mode bytes checked on hardware; other offsets not re-derived from the vendor binary |
| Lighting colours: 57 (single/static/rainbow), 62 (7-colour breathing, first of seven), 117 (rave, first of two), 126 (single-colour breathing), stored RBG on this board | `00 00 ff` = green | Periphy test write (00 ff 00 lit blue) | colour order observed; per-effect slots from libratbag |
| Debounce: set `05 1a <ms/2>`, read `05 1a 00 00 00 00` then GET_FEATURE 0x05; reply byte 2 = raw 2..8 (4..16 ms) | `05 1a 05` = 10 ms | vendor `OemDrv.exe` `GetDebounce`/`SetDebounce` (static analysis) + libratbag `get_debounce_time` (MIT) | protocol confirmed statically; Periphy read-back not yet checked on this mouse |

## Not verified / not mapped

- The debounce read-back on this exact hardware (the protocol is confirmed by the vendor binary and
  libratbag, but Periphy's new read has not been run against the user's mouse yet).
- The X/Y-independent DPI layout (code path written, never seen on this mouse).
- `random` (0x08) is not offered by this vendor build; it is parsed but not shown in the effect list.
- Per-stage DPI colours (offsets 29-52), button remapping (opcodes 0x12/0x22/0x32), macros (0x30),
  on-device mode banks 2/3 (0x21/0x31, active mode 0x02) and the vendor's unexplained report byte 8
  check (`0x64`). Their bytes are kept unchanged; none of these commands is sent.
- Lift-off distance (offset 129) is never written, as libratbag requires.
- Other PIDs or sensors. Add them to `SINOWEALTH_MODELS` only after checking the config size.
- Linux (hidraw path written but not tested).
- Any firmware/DFU command (0x75 intentionally not implemented).

## Test log

- 2026-11-30, Windows 11: config read; DPI stages 400/800/1600/3200 changed to 5 stages with 6400
  and active stage 2; polling rate 1000 to 500 Hz; static RGB colour written. Every change was
  confirmed by reading the config back, then the original config was restored byte for byte. Add a
  `tested` entry to `device.json` with your GitHub handle to confirm it yourself.
