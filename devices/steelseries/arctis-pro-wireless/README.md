# SteelSeries Arctis Pro Wireless

Wireless headset on the 0x1038:0x1290 base station. Nothing in this pack has been confirmed on hardware.

## What works

- Sidetone level 0-9.
- Auto power-off in 10-minute steps (0-90 minutes).
- Battery level from the `40 AA` request, mapped from the device's 0-4 scale to 0-100%.

## Evidence

| Setting | Bytes (report ID first) | Source | Confirmed? |
|---|---|---|---|
| Sidetone | `39 AA <0-9>` | HeadsetControl `steelseries_arctis_pro_wireless.hpp` | No |
| Auto-off | `3C AA <minutes/10>` | HeadsetControl | No |
| Battery | request `40 AA`, reply byte 0-4 | HeadsetControl | No |
| Save | `90 AA` | HeadsetControl | No |

## Not verified

- The base station also answers a `41 AA` status request (0x02 = headset offline). The JSON query model cannot branch on that reply, so the pack polls only the battery request; a disconnected headset may report a low battery.
- Every write and the battery parser are inferred. Experimental mode is required.
