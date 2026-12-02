# Razer BlackShark V2 Pro (PlayStation) - 2.4 GHz dongle

Support level: **experimental**. Data-only pack (`protocol.json`). It stays inactive unless Experimental mode **and** *Allow Razer device writes* are both on.

## What works

- Detection of the dongle (`1532:1014`) and an inferred battery read: a feature-report GET_REPORT of the HeadsetControl battery request.
- **No setting writes.** The dongle expects a CRC16-CCITT trailer on every 64-byte report (HeadsetControl), and Periphy's protocol format can only compute xor/sum8 checksums. An uncorrected report would be ignored at best, so this pack deliberately writes nothing.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| Dongle `1532:1014`, usage page `0xFF00`, interface 3 | HeadsetControl (via catalog) | external |
| 64-byte report, 2-byte header, CRC16-CCITT trailer, report ID 0x02 | HeadsetControl `razer_blackshark_v2_pro_ps.hpp` | external |
| Battery request `0x03`, response `0x09`, byte 3 = charge | HeadsetControl battery handler | external, offsets beyond byte 3 unverified |

Facts were read from the local catalog (`D:\vendor-analysis\catalog\razer.json`). No vendor software was analysed or decompiled for this pack.

## Safety

- Razer hardware is gated twice by Periphy: Experimental mode **and** *Allow Razer device writes*. This pack changes neither gate.
- The transport opens only usage page `0xFF00`; `0x01` and `0x0C` are denied.
- Read-only: no setting writes, no actions, no firmware, bootloader or DFU command exists in this pack.

## Not verified

- No command has been confirmed on real hardware by a Periphy maintainer.
- Which USB or Bluetooth id belongs to the headset itself is not known, so only the dongle is listed.
- Battery reply layout beyond byte 3, and whether the GET_REPORT works at all without a prior SET_REPORT refreshing the dongle's buffer.

## Test log

No hardware test recorded yet. If you own this headset, turn on Experimental mode and *Allow Razer device writes*, plug the dongle in, and check the log for an `rx` line; add a `tested` entry to `device.json`.
