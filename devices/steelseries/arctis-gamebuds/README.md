# SteelSeries Arctis GameBuds

Wireless earbuds and USB-C dongle (0x1038:0x230a). Nothing in this pack has been confirmed on hardware.

## What works

- Battery percentage for one active bud, from the `B0` status query.

## Evidence

| Setting | Bytes (report ID first) | Source | Confirmed? |
|---|---|---|---|
| Status query | `B0` (64-byte report) | HeadsetControl `steelseries_arctis_gamebuds.hpp` | No |
| Left bud status | reply `data[3]`, 3 = out of case | HeadsetControl | No |
| Right bud status | reply `data[4]`, 3 = out of case | HeadsetControl | No |
| Battery | reply `data[5]` left, `data[6]` right, direct % | HeadsetControl | No |

## Not verified

- A docked bud reports status 2 and 0%, so only a bud with status 3 is decoded.
- The data format cannot compute the lower of two active buds. The right bud is preferred; the left-bud parser is the fallback. Both raw levels are kept in the status extras.
- The charging case has no wireless connection, so there is no charging state and no case battery.
- The query and both parsers are inferred. Experimental mode is required.
