# Razer Reclusa X Mini 65%

Support level: **experimental** (generated from public device tables; not tested on hardware).

USB id: 1532:02e3. Driver: `builtin:razer-hid` (90-byte HID feature report), transaction id `0x1f`.

## Evidence

| Setting | Bytes | Source | Confirmed? |
|---|---|---|---|
| USB id, transaction id | 1532:02e3, `0x1f` | OpenRazer | no |
| Lighting (off, static, breathing, spectrum, wave, reactive; zones: backlight) | class 0x0F / id 0x02 effect, 0x04 brightness | OpenRazer, Synapse 4 analysis | no |

## Not verified

- Everything above: no hardware test yet.
- Transaction id: OpenRazer uses 0x1f for off/wave/spectrum/breathing and 0x3f for static/reactive; the pack carries the most frequent value (0x1f). If static writes fail on hardware, try 0x3f in `driver.options.transactionId`.
- Per-key lighting is not exposed: OpenRazer reports a 5x16 matrix, while the driver key map is the 6x22/full-size layout, so key-to-column mapping would be wrong.
- Polling rate is not mapped: OpenRazer does not expose a polling-rate method for this model.

Nothing is sent unless *Experimental mode* and *Allow Razer device writes* are both on. Settings are
live-only: they are sent when you change them and never re-applied from a profile.

## Sources

- OpenRazer (GPL-2.0 (facts only)): USB id, name, effect methods, matrix dimensions and per-function transaction ids from daemon/openrazer_daemon/hardware/*.py and driver/razermouse_driver.c, razerkbd_driver.c. Facts only; no code copied.
- Razer Synapse 4 static analysis: 90-byte frame, checksum, Chroma class 0x0F extended-matrix effect commands, region and effect ids. Interoperability analysis, facts only.

## Test log

No hardware test recorded yet. If you own this device, try it and add a `tested` entry to `device.json`.
