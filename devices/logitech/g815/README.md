# Logitech G815

Support level: **experimental**. Every command below is implemented from open-source protocol
documentation (Solaar, libratbag) and has **not been confirmed on real hardware** yet.

Periphy drives this keyboard over **HID++ 2.0** through the builtin driver `builtin:logitech-hidpp`
(`src/main/devices/drivers/logitech-hidpp-driver.ts`, framing and command builders in
`src/main/devices/logitech/hidpp.ts`, transport in `src/main/devices/logitech/link.ts`). The driver
looks each feature up through the root feature (0x0000) at connect time and only offers the settings
this device actually reports.

## USB ids

| USB id | Role | Addressed via |
|--------|------|---------------|
| `046d:c33f` | device, interface 1 | the device itself, soft index 1 (or the first paired device on a receiver) |

## What works

- **Polling rate**: 125 / 500 / 1000 Hz (feature 0x8060 or 0x8061).
- **Lighting**: effect (off / static / breathing / spectrum / wave) and colour via 0x8070 (zone boards) or 0x8071 (keyboards). The device decides which one it supports.
- **Battery**: charge level and charging state (feature 0x1004 / 0x1000 / 0x1001).
- **HID++ protocol version** (read-only). Firmware versions are not exposed and Periphy never updates firmware.
- **Device name** as reported by the device (0x0005, read-only).

- **Reads** (feature discovery, DPI, polling rate, battery, brightness) run as soon as the device is connected.
  They are pure GET functions and change nothing.
- **Writes** (DPI, polling rate, lighting) are sent only when Experimental mode is on. With it off, values are
  kept in the profile and reported as deferred.
- Lighting is written to RAM only (HID++ "persist = 0"): it lasts until the device is unplugged and never
  touches onboard profile memory.

## How the transport stays safe

- Only HID collections on a **vendor usage page (0xFF00-0xFFFF)** are opened. Generic desktop (0x01) and
  consumer control (0x0C) collections are never written (on Windows a generic-desktop collection of the
  receiver may be opened read-only as a handshake aid, as Solaar does).
- Only HID++ report ids **0x10 (short, 7 bytes)** and **0x11 (long, 20 bytes)** are used.
- Feature 0x0020 (RESET) and any feature id >= 0x00c0 (bootloader area) are refused by the framing module.
  There is no firmware-update, DFU, bootloader or flash command anywhere in the driver.

## Evidence

| Setting | HID++ feature / function | Bytes | Source | Confirmed on hardware? |
|---------|--------------------------|-------|--------|------------------------|
| Framing | report 0x10 / 0x11, `[id, devIndex, featureIndex, fn*4\|swId, params...]` | short 7 / long 20 bytes | Solaar `hidpp20.py`, libratbag `hidpp20.h` | No |
| Feature lookup | 0x0000 getFeature(id) → feature index (0 / error 0x0B = absent) | `[idHi, idLo]` | Solaar, libratbag | No |
| DPI | 0x2201 getSensorDpiList / getSensorDpi / setSensorDpi | set: `[loX, hiX, loY, hiY]` | Solaar `AdjustableDpi` | No |
| DPI (newer) | 0x2202 getSensorDpiList / setSensorDpi | set: `[lo, hi]` (one 16-bit value) | Solaar | No |
| Polling rate | 0x8060 getReportRateList / getReportRate / setReportRate | set: period in ms (`1000/hz`) | Solaar, libratbag | No |
| Polling rate (newer) | 0x8061 getReportRateList / getReportRate / setReportRate | set: `[lo, hi]` Hz | Solaar | No |
| Zone lighting | 0x8070 getNumZones / getZoneInfo / getZoneEffectList / setZoneEffect(zone, persist=0, effectIndex) / setZoneEffectConfigParam(zone, 2, r, g, b) | see `hidpp.ts` | Solaar `RGBCluster`, libratbag | No |
| Keyboard lighting | 0x8071 getInfo / setEffect(cluster, effect, period, ramp, speed, colours...) | long report | Solaar `RgbEffects`, OpenRGB facts | No |
| Battery | 0x1004 getStatus `[flags, %]`, getStatusTime; fallback 0x1000, 0x1001 | see `hidpp.ts` | Solaar `Battery`, `UnifiedBattery` | No |
| Protocol version | 0x0001 getFeatureSet → `(major, minor)` (HID++, not firmware) | — | Solaar `FeatureSet` | No |
| USB ids | see table above | — | Solaar `base_usb.py`, libratbag `*.device`, OpenRGB | Catalog facts |

Sources (also in `device.json` → `sources`):

- **Solaar** — https://github.com/pwr-Solaar/Solaar — GPL-2.0-or-later. Code reuse allowed; adapted with attribution.
- **libratbag** — https://github.com/libratbag/libratbag — MIT. Code reuse allowed.
- **OpenRGB** — https://gitlab.com/CalcProgrammer1/OpenRGB — GPL-2.0, facts only (USB ids, the 0xFF00 interface).
- **Periphy device catalog** — `D:/vendor-analysis/catalog/logitech.json`, aggregated from the projects above.

## Not verified

- Every command in the table above: none has been tried on hardware.
- Which of 0x8070 / 0x8071 a particular board uses, its zone count, and its effect names (the driver reads
  them at runtime, but the mapping from Periphy effects to device effect names is untested).
- Whether the Lightspeed receiver path (connection notification → soft index) finds the device on every OS.
- DPI maxima: the driver uses the highest value the sensor reports (0x2201/0x2202 getSensorDpiList) when the
  device answers. The number in `device.json` is only the fallback (from Logitech's published specification).
- Onboard profiles / onboard memory and button remapping are **not** implemented.
- Per-key lighting is not sent (it needs a key-layout table for the board).

## Test log

No hardware test recorded yet. After trying it, add a `tested` entry to `device.json`
(`{ "os": "...", "by": "...", "date": "..." }`) and move the confirmed rows above to "Yes".
