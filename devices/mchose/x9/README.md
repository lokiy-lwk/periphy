# MCHOSE X9 Wireless

Support level: **experimental**. Data-only pack (`protocol.json`).

## What works

- Battery percentage (polled). Read-only: no setting writes are documented.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| USB id `3837:6045` | [HeadsetControl](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/mchose_x9.hpp) (GPL-3.0) | external |
| Usage page `0xff90` usage `0x01`, 64-byte report `0x55` | HeadsetControl | external |
| Request `55 65 01`, reply `55 65 <percent> <field 0x02>` | HeadsetControl | external, checked against the M HUB percentage |

The protocol was reverse-engineered from a Wireshark/USBPcap capture of M HUB and checked against the value that app displayed. GPL-3.0, re-expressed as data.

## Not verified

- No Periphy hardware test. The parser is inferred and only runs in Experimental mode.
- No charging flag is documented; battery status is reported as available.

## Test log

None yet.
