# SteelSeries Arctis Nova 3P Wireless

Wireless headset on the 0x1038:0x2269 dongle. Nothing in this pack has been confirmed on hardware.

## What works

- Sidetone 0-10.
- Microphone volume 0-15.
- Inactive time 0-90 minutes.
- Ten-band parametric EQ (-12 to +12 dB, Q 0.2-10, six filter types).
- Battery and charging state from the `0xB0` status query.

## Evidence

| Setting | Bytes (report ID first) | Source | Confirmed? |
|---|---|---|---|
| Status query | `B0` (64-byte report) | HeadsetControl `steelseries_arctis_nova_3p_wireless.hpp` | No |
| Battery | reply `data[3]` percentage | HeadsetControl | No |
| Charging | reply `data[4]` == 1 | HeadsetControl | No |
| Sidetone | `39 <0-10>` | HeadsetControl `setSidetone` | No |
| Mic volume | `37 <0-15>` | HeadsetControl `setMicVolume` | No |
| Inactive time | `A3 <minutes>` | HeadsetControl `setInactiveTime` | No |
| EQ | `33` + 10 x 6 bytes | HeadsetControl `setParametricEqualizer` | No |
| Save | `00 09` | HeadsetControl | No |

## Not verified

- The 0xB0 reply offsets are HeadsetControl's: `data[1]` connection (2 = off), `data[3]` battery, `data[4]` charging.
- The ACK for the 0xB0 request is not documented, so the status query is marked lenient.
- The dongle also exposes vendor page 0xff00; the pack refuses to open it.
- Every write, the save and the status parser are inferred. Experimental mode is required.
