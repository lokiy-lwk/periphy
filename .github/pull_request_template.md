## What this PR does

<!-- One device or one feature per PR. -->

## New or updated device pack (delete if not a device PR)

- Device: <!-- Brand Model, USB ID 0x1234:0x5678 -->
- Pack folder: `devices/<vendor>/<model>/`
- Support level: <!-- experimental / verified / basic -->

<details><summary>device-report.md</summary>

<!-- Paste the report exported by Periphy here. -->

</details>

### Evidence

| Setting | Bytes / command | Source | Confirmed on hardware? |
|---|---|---|---|
|  |  |  |  |

## Checklist

- [ ] `npm run validate:devices`, `npm test` and `npm run typecheck` pass
- [ ] Device packs changed: `npm run catalog:packs` was run and `npm run catalog:packs -- --check` is clean
- [ ] `devices/README.md` regenerated with `npm run validate:devices -- --index`
- [ ] Pack README has an Evidence table and a "Not verified" section
- [ ] Every source is listed in `device.json` → `sources`, and reused code comes only from GPL-3.0-compatible projects (see `docs/SOURCES.md`)
- [ ] No SignalRGB code, plugins or device data (its ToS forbids reverse engineering)
- [ ] Unconfirmed commands are marked `"inferred": true` (sent only in Experimental mode)
- [ ] `support: "verified"` includes a real `tested` entry (OS, tester, date)
- [ ] No writes to HID usage pages 0x01 / 0x0C, no firmware/bootloader commands
- [ ] New UI strings exist in both `fr.ts` and `en.ts`
- [ ] Bug fix: a regression test fails before the fix and passes after
- [ ] HID writes: tests assert report kind (output vs feature), id, length and collection (device emulator)
- [ ] Clipboard/UI actions: failures are surfaced; renderer copy uses the `app:copyText` IPC
- [ ] Written with an AI assistant: <!-- yes (which?) / no --> (that is welcome, just say so)
