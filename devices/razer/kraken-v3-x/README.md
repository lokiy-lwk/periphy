# Razer Kraken V3 X

Support level: **experimental**. Data-only pack (`protocol.json`). It stays inactive unless Experimental mode **and** *Allow Razer device writes* are both on.

## What works

- Lighting effect (static, breathing, spectrum, wave, reactive) on the 36-byte vendor interface (`1532:0537`, usage page `0xFF00`).
- Nothing else is mapped: HeadsetControl's `RazerMiceStandalone` family exposes no status call, so there is no battery poll, and volume and mute go through the Windows audio endpoint as usual.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `1532:0537` | OpenRGB (via catalog) | observed id |
| 36-byte `0xFF00` family, no transaction id, Chroma effect ids 0x01-0x05 (+ 0x00 off), full-range flag at byte 4 | HeadsetControl `razer_mice_standalone.hpp` | external |
| Interface number 3 | HeadsetControl picks by usage page, not interface number | inferred |
| Lighting collection on usage page `0x0C` | OpenRGB | external |

Facts were read from the local catalog (`D:\vendor-analysis\catalog\razer.json`). No vendor software was analysed or decompiled for this pack.

## Safety

- Razer hardware is gated twice by Periphy: Experimental mode **and** *Allow Razer device writes*. This pack changes neither gate.
- Only the vendor usage page `0xFF00` is opened; `0x01` and `0x0C` are denied.
- The only command is a one-byte effect id plus its full-range flag; no firmware, bootloader or DFU command exists in this pack.

## Not verified

- No command has been confirmed on real hardware by a Periphy maintainer.
- Whether this model accepts `wave` or `reactive`, and whether the control interface is number 3 and has 36-byte reports.
- No hardware Chroma brightness, volume, sidetone or battery support: HeadsetControl has none for this family, so this pack does not claim any.

## Test log

No hardware test recorded yet. If you own this headset, turn on Experimental mode and *Allow Razer device writes*, change the lighting effect, and add a `tested` entry to `device.json`.
