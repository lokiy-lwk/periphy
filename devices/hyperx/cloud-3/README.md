# HyperX Cloud 3 (wired)

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).
The command comes from HeadsetControl and is only sent when Experimental mode is on.

## What works

- Sidetone on/off (slider 0-1): SET_FEATURE report ID `0x20`, payload `[0x86, 0|1]`, 61 bytes.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| Ids `03f0:089d` (Cloud 3 Wired) and `03f0:03cc` (Cloud 3 Wired 2026) | [HeadsetControl `hyperx_cloud_3.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/hyperx_cloud_3.hpp) (GPL-3.0) | external |
| Feature report `20 86 <level > 0 ? 1 : 0>`, 62 bytes | same | external |
| Report ID `0x20`, command `0x86`, interface 3, usage page `0x01c0` usage 1 | [Nogenuity `docs/PROTOCOL.md`](https://github.com/esdedev/nogenuity/blob/main/docs/PROTOCOL.md) (GPL-3.0) | external, independent |

## Fixes made in the audit

- The transport used report ID 0 with the report's `0x20` as payload, which would send
  `00 20 86 ...`. HeadsetControl's array is a HIDAPI buffer whose first byte is the report ID;
  it is now `reportId: 32`, payload `[0x86, value]`, `reportLength: 61` (62-byte wire report).

## Not verified

- **Usage page**: Nogenuity records the control collection as usage page `0x01c0`, which is below
  the vendor range (`0xff00-0xffff`) Periphy allows for write-capable packs. `0xff00` in
  `protocol.json` is a placeholder, so the driver will not open the headset under the current
  safety rule. The newer per-write `reportId` support does not change this: the page check is a hard
  gate, so the pack stays blocked as documented. It needs either a reviewed exception or a device
  report showing a vendor collection on the same interface.
- No read path: HeadsetControl exposes no status; GET_FEATURE reads would need a query shape this
  pack does not test.
- This is the wired Cloud 3 only; the Cloud III Wireless (`0x66` command set) is a different
  product and is not covered.

## Test log

No hardware test recorded yet. The JSON layout is checked by `test/corsair-hyperx.test.ts`.
