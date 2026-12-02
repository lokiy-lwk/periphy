# Logitech G900 Chaos Spectrum

Support level: **experimental**. Every command below is implemented from open-source protocol
documentation (Solaar, libratbag) and has **not been confirmed on real hardware** yet.

Periphy drives this mouse over **HID++ 2.0** through the builtin driver `builtin:logitech-hidpp`
(`src/main/devices/drivers/logitech-hidpp-driver.ts`, framing and command builders in
`src/main/devices/logitech/hidpp.ts`, transport in `src/main/devices/logitech/link.ts`). The driver
looks each feature up through the root feature (0x0000) at connect time and only offers the settings
this device actually reports.

## USB ids

| USB id | Role | Addressed via |
|--------|------|---------------|
| `046d:4053` | dongle, interface 2 | receiver bundle: the driver finds the paired device on this receiver |
| `046d:c081` | device, interface 1 | the device itself, soft index 1 (or the first paired device on a receiver) |

## What works

- **DPI**: one value, 200-12000 DPI (feature 0x2201 or 0x2202; the current DPI is read from the device). The number here is the published fallback; the device-reported sensor list replaces it at connect.
- **Polling rate**: 125 / 250 / 500 / 1000 Hz (feature 0x8060 or 0x8061; the device's own list replaces this fallback at connect).
- **Lighting**: effect (off / static / breathing / spectrum / wave) and colour via 0x8070 (zone boards) or 0x8071 (keyboards). The device decides which one it supports.
- **Battery**: charge level and charging state (feature 0x1004 / 0x1000 / 0x1001).
- **HID++ protocol version and firmware version** (read-only, feature 0x0003; the device name comes from 0x0005/0x0007). Periphy never updates firmware.
- **Device name** as reported by the device (0x0005, fallback 0x0007; read-only).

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
| DPI | 0x2201 fn1 getSensorDpiList / fn2 getSensorDpi / fn3 setSensorDpi | reply `[sensor, X hi,lo, default hi,lo]`; set `[sensor, X hi,lo]` (short report) | libratbag `hidpp20_adjustable_dpi_*`, Solaar `AdjustableDpi` | No |
| DPI (newer) | 0x2202 fn1 capabilities / fn2 getSensorDpiList / fn5 getSensorDpi / fn6 setSensorDpi | reply `[sensor, X, default X, Y, default Y, LOD]`; set `[sensor, X, Y, LOD]` (long report) | Solaar `ExtendedAdjustableDpi` | No |
| Polling rate | 0x8060 getReportRateList / getReportRate / setReportRate | set: period in ms (`1000/hz`) | Solaar, libratbag | No |
| Polling rate (newer) | 0x8061 getReportRateList / getReportRate / setReportRate | set: `[lo, hi]` Hz | Solaar | No |
| Zone lighting | 0x8070 getNumZones / getZoneInfo / getZoneEffectList / setZoneEffect(zone, persist=0, effectIndex) / setZoneEffectConfigParam(zone, 2, r, g, b) | see `hidpp.ts` | Solaar `RGBCluster`, libratbag | No |
| Keyboard lighting | 0x8071 fn0 getInfo / fn1 setEffect / fn5 SW control | claim `[1, 1, 3, 4]`; static `[cluster, effect, R, G, B, 0 x7, 1]` | Solaar `RGBEffectSetting`, `rgb_power` | No |
| Brightness | 0x8040 fn0 getInfo `[max hi,lo, steps, caps, min hi,lo]` / fn1 get / fn2 set | set: 16-bit level, mapped from the 0-100 % slider | Solaar `BrightnessControl` | No |
| Firmware (read only) | 0x0003 fn0 getEntityCount / fn1 getEntityInfo(index) | `[level, 3-char name, major, minor, build hi,lo, ...]` | Solaar `Hidpp20.get_firmware` | No |
| Device name (read only) | 0x0005 fn0 getCount / fn1 chunk(offset); 0x0007 friendly name | short reply carries 3 name bytes; the loop advances by the bytes received | Solaar `get_name` / `get_friendly_name` | No |
| Battery | 0x1004 getStatus `[flags, %]`, getStatusTime; fallback 0x1000, 0x1001 | see `hidpp.ts` | Solaar `Battery`, `UnifiedBattery` | No |
| Protocol version | 0x0001 getFeatureSet → `(major, minor)` (HID++, not firmware) | — | Solaar `FeatureSet` | No |
| Receiver pairing (read only) | HID++ 1.0 registers 0x02 / 0x2B5, sub 0x50+n (Bolt) or 0x20+n-1 (Unifying) | request id `0x8100 \| reg` (e.g. `83 B5`); WPID from the reply params | Solaar `receiver.py`, `hidpp10.py` | No |
| Device limits | published DPI range and report rate | see *What works* | Logitech G900 datasheet | No |
| USB ids | see table above | — | Solaar `base_usb.py`, libratbag `*.device`, OpenRGB | Catalog facts |

Sources (also in `device.json` → `sources`):

- **Solaar** — https://github.com/pwr-Solaar/Solaar — GPL-2.0-or-later. Code reuse allowed; adapted with attribution.
- **libratbag** — https://github.com/libratbag/libratbag — MIT. Code reuse allowed.
- **OpenRGB** — https://gitlab.com/CalcProgrammer1/OpenRGB — GPL-2.0, facts only (USB ids, the 0xFF00 interface).
- **Periphy device catalog** — `D:/vendor-analysis/catalog/logitech.json`, aggregated from the projects above.

- **Logitech G900 datasheet** — https://images-eu.ssl-images-amazon.com/images/I/71ACrSXHSvS.pdf — proprietary specification, facts only (published DPI range and report rate).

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
