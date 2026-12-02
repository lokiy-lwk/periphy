# Razer Kraken V3 Pro

Support level: **experimental**. Uses the built-in driver `builtin:razer-kraken-v3-pro` (serial control channel); there is no `protocol.json` because the device is not controlled over HID.

## What works

- Detection and Windows audio endpoint volume and mute (always available, no vendor commands).
- With Experimental mode **and** "Allow Razer device writes" both on: sidetone, auto power-off, haptics, Chroma lighting, battery and firmware reads over the CDC COM port (interface 4 of the dongle `1532:052c`).
- Software EQ presets (10 bands) are stored in `eq-presets.json`. Applying them needs a virtual audio driver and is not sent to hardware yet.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| Dongle `0x052c`, headset product `0x052d` | Synapse 4 device module (product 1325) | observed id, inferred role of `052d` |
| Serial control channel on interface 4, baud rate | Synapse 4 static analysis | observed |
| Command framing and parameters | Synapse 4 static analysis | observed in code, never run against hardware by Periphy |
| EQ preset gains | Synapse 4 `setEqualizer` presets | observed |

## Not verified

- No command has been confirmed on real hardware by a Periphy maintainer.
- The role of `0x052d` (probably wired USB).
- THX spatial audio and microphone commands exist in the analysis but are not exposed.

## Safety

Razer hardware is gated twice: Experimental mode and the Razer write setting. This pack does not change either gate, and a pack cannot assign this driver to a non-Razer vendor id.
