# SteelSeries Arctis Nova 3

Wired USB headset (0x1038:0x12ec). Nothing in this pack has been confirmed on hardware.

## What works

- Sidetone 0-3.
- Microphone volume 0-10.
- Mic mute LED brightness 0-3.
- Six-band gain equalizer, -6 to +6 dB in 0.5 dB steps.

## Evidence

| Setting | Bytes (report ID first) | Source | Confirmed? |
|---|---|---|---|
| Sidetone | `06 39 <0-3>` | HeadsetControl `steelseries_arctis_nova_3.hpp` | No |
| Mic volume | `06 37 <0-10>` | HeadsetControl | No |
| Mute LED | `06 AE <0-3>` | HeadsetControl | No |
| EQ | `06 33 <6 gains>` | HeadsetControl | No |
| Save | `06 09` | HeadsetControl | No |

## Not verified

- The EQ is encoded as raw `0x14 + 2 * dB`; the six band frequencies are not documented by HeadsetControl, so the editor shows 32 Hz to 1 kHz.
- The wired headset has no battery or status reply, so no query is polled.
- Every write and the save are inferred. Experimental mode is required.
