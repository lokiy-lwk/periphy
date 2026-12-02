# Razer Kraken V3

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver). It stays inactive unless Experimental mode **and** *Allow Razer device writes* are both on.

## What works

- Sidetone (0-97), microphone gain, microphone mute and active profile over the 36-byte control interface (`1532:0549`, usage page `0xFF00`).
- Battery poll (inferred, feature-report read).
- The effect is stored only: this headset lights up through a consumer-control collection (usage page `0x0C`), which Periphy never writes to.
- Nothing is polled on connect: the response parsers are inferred and their layouts are unverified, so asking for state could not be decoded yet.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `1532:0549` | OpenRazer / OpenRGB (via catalog) | observed id |
| Interface: usage page `0xFF00`, usage `1`, 36-byte report, report ID 0 | HeadsetControl Razer family | external, not re-checked on this model |
| Interface number 3 | HeadsetControl chooses by usage page, not interface number | inferred |
| Command ids and raw ranges: `0x05` sidetone 0-97, `0x1f 0x01` mic brightness, `0x07` mute `0xF0`/`0x00`, `0x03`/`0x09` battery, `0x28` profile, `0x0c` lights | [HeadsetControl](https://github.com/Sapd/HeadsetControl) (GPL-3.0) | external, never seen on the wire by Periphy |
| Lighting effects, on usage page `0x0C` | OpenRazer (facts only) | external |

Facts were read from the local catalog (`D:\vendor-analysis\catalog\razer.json`). No vendor software was analysed or decompiled for this pack.

## Safety

- Razer hardware is gated twice by Periphy: Experimental mode **and** *Allow Razer device writes*. This pack changes neither gate.
- Only the vendor usage page `0xFF00` is opened; `0x01` and `0x0C` are listed in `denyUsagePages` and rejected by the driver anyway.
- Every slider clamps to 0-97 before it reaches the device. No firmware, bootloader or DFU command exists in this pack.

## Not verified

- No command has been confirmed on real hardware by a Periphy maintainer.
- `0x05` clash: HeadsetControl uses `0x05` for either sidetone or lights depending on the model. This pack sends sidetone with `0x05`; the lights toggle is stubbed.
- The transaction byte: writes send `0x00`, the battery read sends `0x09 0x09`. If a command is ignored, try another transaction byte first.
- Interface number `3`, report length `36`, and every parser layout.

## Test log

No hardware test recorded yet. If you own this headset, turn on Experimental mode and *Allow Razer device writes*, try each setting (the log shows the `tx` bytes and any `rx` reply), and add a `tested` entry to `device.json`. Paste the `rx` bytes in the pull request: they will let us fix the parsers.
