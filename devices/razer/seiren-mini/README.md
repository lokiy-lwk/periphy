# Razer Seiren Mini

Support level: **basic** (detection and Windows audio endpoints only, no vendor commands).
USB id: `1532:0531` (`RZ19-03450`), USB Audio Class 01-01-00, input-only (no headphone jack).

## What works

- Detection by USB id and the "microphone" category with the USB-microphone illustration.
- Microphone level and mute through the built-in `builtin:usb-audio` driver, which uses the
  Windows capture endpoint of the Seiren Mini (the same UAC Feature-Unit volume/mute the
  Windows sound panel exposes). The driver never opens a HID interface, so the config is a
  plain OS audio operation and is available without Experimental mode.
- The hardware mute button is expected to toggle the same UAC mute state, so the switch should
  be reflected in Periphy's microphone status; this needs a real-hardware test to confirm.

## What does not work

- Noise reduction / voice processing: the Seiren Mini has no vendor control channel for it
  in this pack; it would need a DSP/APO or virtual audio device and is not implemented.
- Sample-rate switching, mute-LED colour or any lighting: no confirmed command exists and
  none is guessed. The pack is read-only by construction (`support: basic`, no `protocol.json`
  and no `driver.js`).
- Per-device gain (the mic has no gain knob; Windows applies the endpoint level).

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `1532:0531` = Razer Seiren Mini | linux-hardware.org probe database, 237 probes | observed in the community database |
| USB class 01-01-00 (Audio control) and MI_00 | DriverIdentifier hardware-id page, Linux probe class | observed |
| Volume/mute are UAC Feature-Unit controls, not vendor HID | Seiren protocol notes (yterry/razer-seiren-macos, MIT) plus the USB Audio Class descriptor | external, consistent with the class |
| No vendor HID audio command | No public capture documents one for the original Seiren Mini | unverified absence |

Attachments on the original request (device-report.json/.md) were no longer downloadable, so
no capture from the reporter was available to Periphy.

## Not verified

- No Periphy maintainer has run this pack on a Seiren Mini; `tested` is empty.
- The Windows endpoint name is matched case-insensitively by "Seiren Mini"; a localized
  endpoint name could fall back to the vendor/product id match.
- The exact HID report descriptor of the original Mini is not in this pack (the mic's mute is
  handled by the audio class, so it is not needed for the features above).

## Safety

This pack only declares `builtin:usb-audio`, a driver that never performs HID writes and never
opens the device's HID collection (verified by `test/manager-safety.test.ts`). No firmware,
bootloader or DFU id is listed. No value is written outside 0-100 % / on-off.
