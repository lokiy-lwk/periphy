# Contributing to Periphy

Thanks for helping! Periphy aims to be the one app for every gaming peripheral, and that only
works if people add the devices they own. You do not need to be a programmer.

## Add your device

1. Install Periphy, plug in your device, open **Add a device** and click **Export for AI**.
   This writes a read-only report (nothing is sent to the device, serial numbers are removed).
2. Then pick one:
   - **With an AI assistant** (Claude Code, Copilot, Cursor…): clone this repository, give the AI the
     report folder, and ask it to follow `PROMPT-FOR-AI.md`. It will create a *device pack* and you
     open a pull request. See [AGENTS.md](AGENTS.md) for what the AI is told to do.
   - **Scaffold it yourself** from the exported report:
     ```bash
     npm run new-device -- --from-report path/to/device-report-folder
     ```
     This pre-fills the vendor/model, USB ids, transport usage page/report length and a README
     evidence table from `device-report.json`. Replace the TODOs, add one setting at a time, and
     mark anything not confirmed on real hardware with `"inferred": true`.
   - **Without an AI**: open a [New device issue](../../issues/new?template=device-request.yml) and
     paste the report (it is already in your clipboard). Someone from the community will build the pack.
3. Help test: when a pack for your device exists, try it with *Experimental commands* on and report
   what works. A pack becomes **verified** once real owners have confirmed it. Packs appear in the
   in-app Device library; see [docs/PACK-CATALOG.md](docs/PACK-CATALOG.md) for the catalog format,
   remote installs and the publish flow.

## Testing without hardware

You do not need the device to test a driver or protocol. The repo ships in-process fakes:

- `test/helpers/fake-hid.ts` — `FakeHidTransport`/`FakeHidDevice` for `node-hid` and the plugin
  broker: scripted HID++ replies, short/long frames, feature reports, receiver indexes, I/O errors.
- `test/helpers/fake-serial.ts` — `FakeSerialBus`/`FakeSerialPort` for `serialport`: enumeration,
  chunked replies, recorded writes.
- `test/fake-peripherals.test.ts` drives the real Logitech and Razer drivers through them.

Pattern for a new test:

```ts
const transport = new FakeHidTransport([{ info: interfaceInfo }]);
const device = transport.device('fake://my-device');
device.onHidpp({ deviceIndex: 1, featureIndex: 0x07, fn: 2 }, () => ({ params: [0, 0x06, 0x40, 0, 0] }));
// connect a real driver with transport.link('fake://my-device'), then assert reads/writes
```

Use `node --test` for a single bundled test, or `npm test` for everything. `npm run smoke` builds
and launches the app with `--smoke-test` (Windows; writes `out/smoke-report.json`). Simulated
devices are available in Settings when no hardware is connected.

After adding packs, regenerate the device index with
`npm run validate:devices -- --index`; CI fails if `devices/README.md` is stale.

## Code contributions

```bash
npm install
npm run dev               # run the app with hot reload
npm test                  # unit tests
npm run typecheck
npm run validate:devices  # check every device pack
```

- Keep pull requests focused: one device or one feature per PR.
- UI strings need both French and English (`src/renderer/src/i18n/`).
- Read [AGENTS.md](AGENTS.md) → *Hard safety rules*. PRs that add firmware flashing or writes to
  standard input channels (HID usage pages 0x01/0x0C) will not be merged.
- Long-form notes on the app, protocols, integrations and licensing start at [docs/README.md](docs/README.md).

## Licensing of contributions

Periphy is GPL-3.0-or-later. By contributing you agree your contribution is licensed the same way.
Only bring code you are allowed to share: see [docs/SOURCES.md](docs/SOURCES.md) for which
open-source projects can be reused and which can only be used as a source of facts.
Never paste code from proprietary vendor software.

## Conduct

Be kind and patient; many contributors are adding their very first device. See
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
