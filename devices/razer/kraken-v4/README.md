# Razer Kraken V4 (Wired)

Support level: **experimental**. Data-only pack (`protocol.json`). It stays inactive unless Experimental mode **and** *Allow Razer device writes* are both on.

## What works

- Detection and an inferred battery read: a feature-report GET_REPORT of `[0x03, 0x6b, 0x6b, 0, 0, 0, 0]` on the `0xFF00` collection, decoded with the `0x09` battery parser.
- The effect is stored only: this headset lights up on usage page `0xFF14` (interface 5), which Periphy does not open.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `1532:056b`, lighting usage page `0xFF14`, interface 5 | OpenRGB (via catalog) | observed id / external |
| `0xFF00` 36-byte family and the `0x03`/`0x09` battery request | HeadsetControl Razer family | external, for the family, not this model |
| Battery reply byte 3 = charge | HeadsetControl battery handler | external, offsets beyond byte 3 unverified |

Facts were read from the local catalog (`D:\vendor-analysis\catalog\razer.json`). No vendor software was analysed or decompiled for this pack.

## Safety

- Razer hardware is gated twice by Periphy: Experimental mode **and** *Allow Razer device writes*. This pack changes neither gate.
- The transport opens only usage page `0xFF00` and denies `0x01`, `0x0C` and the model's own `0xFF14` lighting page.
- The only traffic is a feature-report read; there are no setting writes and no firmware, bootloader or DFU command.

## Not verified

- No command has been confirmed on real hardware by a Periphy maintainer.
- No source used here describes this model's audio control interface. If there is no `0xFF00` collection, the pack does not claim the device and nothing is sent.
- The transaction byte (`0x6b 0x6b`, from the product id) is assumed.

## Test log

No hardware test recorded yet. If you own this headset, turn on Experimental mode and *Allow Razer device writes* and note whether the log shows an `rx` line after connect; add a `tested` entry to `device.json`.
