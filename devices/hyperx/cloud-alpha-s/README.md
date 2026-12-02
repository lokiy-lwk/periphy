# HyperX Cloud Alpha S

Support level: **experimental**. Data-only pack (`protocol.json`, run by the generic JSON HID driver).
No command is written; the status reply is read as an input report when the box pushes it or the
engine has buffered it, and both controls stay stored/live-state only.

## What works

- The pack is detected and its two controls are shown; values are kept in the profile.
- A status parser decodes sidetone on/off, mic mute and the raw game/chat attenuation from a
  report-6 input report.

## Framing

- Control collection: interface 5, usage page `0xff13`, usage `1`.
- Every command is a 62-byte output report: report ID `0x06`, then
  `[0x00, kind, 0x00, 0x9b, value, 0x00, 0x68, 0x4a, 0x8e, param]`, zero padded (61 payload bytes).
- The status reply is fetched by the box with GET_REPORT (input report) for report `0x06`; it echoes
  the header and sets bit 7 of byte 5. `byte 14 bit 0` = sidetone on, `bit 1` = mic muted, bytes
  16-17 / 20-21 = game / chat attenuation as Q8.8 big-endian.
- The query is modelled as `"input": true, "reportId": 6, "reportLength": 61, "request": []`: the
  driver matches a 62-byte input report starting with `0x06`, strips the report ID and decodes the
  61-byte payload (parser offsets below are payload offsets, one less than the wire offsets).
- Sidetone (`param 0x07`) and 7.1 (`param 0x02`, kind `0x0d`) are **toggles**, not setters.

## Evidence

| Item | Source | Confidence |
|------|--------|------------|
| Id `0951:16ed`, interface 5, usage page `0xff13` usage `1`, 62-byte report with report ID `0x06`, status offsets, toggle commands | [HeadsetControl `hyperx_cloud_alpha_s.hpp`](https://github.com/Sapd/HeadsetControl/blob/master/lib/devices/hyperx_cloud_alpha_s.hpp) (GPL-3.0) | external |
| Report ID `0x06` and payload layout, GET_REPORT reply, box blocks until the reply is read, status offsets | [Nogenuity `docs/PROTOCOL.md`](https://github.com/esdedev/nogenuity/blob/main/docs/PROTOCOL.md) (GPL-3.0) | external, verified on Windows 11 |

## Fixes made in the audit

- `reportLength` 62 -> 61: HeadsetControl's `std::array<uint8_t, 62>` includes the report ID.
- The status read is now an input-report query (`input: true`) instead of a removed feature. The
  protocol format's input mode matches the report by ID and length and strips the report ID, so the
  documented reply can be decoded.
- The parser exposes sidetone/mute as extras and updates the stored sidetone value; game/chat
  attenuation is exposed as raw Q8.8 words because the balance arithmetic cannot be a parser field.
- Sidetone is still not written: it toggles, so a blind write flips the wrong way when the state
  already matches. Chat-mix has no setter.

## Not verified

- The engine only subscribes to input reports; it cannot issue the GET_INPUT control transfer the box
  uses to hand back the status. The input query therefore waits for a pushed/buffered report and may
  time out. It is inferred and Experimental-only, and sends nothing to the box.
- Whether a future engine that issues GET_INPUT reads the same status layout; the offsets above
  include the report ID and are shifted by one for the payload parser.
- The 7.1 toggle and the EQ packet set (Q8.23, one packet per band and channel) are documented in
  Nogenuity but not implemented here.

## Test log

No hardware test recorded yet. The JSON layout is checked by `test/corsair-hyperx.test.ts` and the
input-report matching by `test/corsair-hyperx-multireport.test.ts`.
