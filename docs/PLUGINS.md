# Device plugins (driver.js)

A device pack can drive its hardware three ways. Pick the simplest one that works:

| `device.json` → `driver` | You write | Use it when |
|---|---|---|
| `{ "type": "protocol", "file": "protocol.json" }` | JSON only | Each setting is one fixed report with the value at a fixed place. |
| `{ "type": "script", "file": "driver.js" }` | A small JavaScript file | Anything else: checksums or CRCs, handshakes, request/reply, read-modify-write configs, several settings in one report, per-key lighting frames, custom features, device buttons. |
| `{ "type": "builtin", "id": "..." }` | Nothing (picks a driver inside Periphy) | The protocol is already implemented in the app (Razer 90-byte, SinoWealth, Kraken V3 Pro serial). |

A script pack is still a normal pack: `device.json`, `README.md`, optional `eq-presets.json` and 3D `model`. Only the
driver changes.

## Start

```
npm run new-device -- --vendor Acme --model "Blaster X" --category mouse --vid 0x1234 --pid 0x5678 --driver script
```

This writes `devices/acme/blaster-x/` with:

- `device.json`: `driver: { type: "script" }` and the standard features of the category (delete what the device lacks);
- `driver.js`: a complete, commented template with every hook and examples for DPI, RGB, per-key lighting, EQ,
  sidetone, auto-off, custom settings, actions, button events and checksums. Replace the `0x__` placeholder bytes;
- `README.md`: the evidence table to fill in.

Then `npm run validate:devices` (it evaluates `driver.js` and checks its shape) and `npm test`.

Editors autocomplete everything when the file starts with
`/** @type {import('../../../sdk/periphy-driver').DriverPlugin} */` (the template already does).

## How a script works

```js
module.exports = {
  transport: { usagePage: 0xff00, usage: 0x01, interface: 3 },   // which vendor HID collection to open
  pollMs: 2000,                                                   // re-run read() while connected (optional)
  settings: [ /* your own controls */ ],
  actions:  [ /* buttons */ ],
  async connect(dev) {},          // handshake after the collection is open
  async read(dev) {},             // ask the device, report with dev.emit.*
  async apply(dev, key, value, all) {},   // send one setting
  async action(dev, id) {},
  onReport(dev, report) {},       // unsolicited input reports (buttons, battery events)
  async disconnect(dev) {},
};
```

**Two kinds of controls, one page.** Standard controls come from `device.json` `"features"` (the same templates protocol
packs use: `mouse.dpi`, `mouse.pollingRate`, `lighting.rgb`, `lighting.perKey`, `lighting.zones`, `headset.eq`,
`headset.sidetone`, `mic.gain`, `power.autoOff`, `status.battery`... see `docs/FEATURES.md`). They get translated
labels, the right widgets (DPI stage editor, per-key keyboard painter, EQ curve) and profile support for free; your
`apply()` receives their standard keys (`dpi`, `lighting.keys`, `eq`, ...). Anything else goes in `settings` with your
own key (`slider`, `toggle`, `select`, `color`, `readonly`) and appears in the group you name.

**Values are clean before they reach you.** Periphy clamps and checks every value against its descriptor (range,
step, options, colour format) before `apply()` runs, and again for values you report with `dev.emit.setting()`.

**Profiles, live preview, per-app switching, OSD, tray** all work unchanged: `apply()` is called for live preview, on
Save and when a profile is deployed. `scope: "device"` settings are live state and are never stored in profiles.

### `dev` API

| Call | What it does |
|---|---|
| `dev.hid.write(bytes)` | Output report; `bytes[0]` is the report id (0 if none). |
| `dev.hid.sendFeature(bytes)` | SET_FEATURE. |
| `dev.hid.getFeature(id, length)` | GET_FEATURE (always allowed: it changes nothing). |
| `dev.hid.request(bytes, { match, timeoutMs, feature })` | Send, then wait for the first input report whose first bytes equal `match` (or for which `match(r)` is true). `null` on timeout. |
| `dev.emit.status({ connected, connection, battery, charging, extra })` | Update the status shown in the app (battery ring, OSD alerts, battery history). |
| `dev.emit.setting(key, value)` | Report a value read from the device (e.g. the DPI button changed the stage). |
| `dev.emit.button(name, value)` | A device event; macro bindings and the event API can react to it. |
| `dev.log(...)` | Diagnostics panel log. |
| `dev.sleep(ms)`, `dev.store.get/set` | Wait (max 5 s); remember small values while the app runs. |
| `dev.util.*` | `hex`, `bytes`, `clamp`, `u16le/u16be/s16le`, `readU16le/readU16be`, `rgb('#rrggbb')`, `toHexColor`, `xor`, `sum8`, `crc8`, `crc16ccitt`, `crc32`. |
| `dev.experimental` | Whether Experimental mode is on. |

## Get it working on the real device

Most packs that "do nothing" have one of these three problems. Check them in this order.

**1. Wrong collection.** On Windows one USB interface is split into one HID collection per top-level usage, and each has
its own input/output/feature report lengths (report-id byte included). A write only works on a collection whose output
(or feature) length equals the size of what you send; otherwise Windows answers "Cannot write to hid device". The same
protocol can sit on two vendor collections: a Logitech G815 has `0xFF43/0x0602` (20-byte HID++ long reports) and
`0xFF43/0x0604` (64-byte reports), and only `0x0602` takes the 20-byte frames. The exported device report
(Add a device > Export for AI) lists every collection with what it accepts and proposes a `transport`; `npm run probe`
prints the same table.

**2. Unconfirmed bytes.** Before writing `apply()`, send single reports by hand and look at the replies:

```
npm run probe -- --vid 0x046d --pid 0xc33f                                   # collections and lengths
npm run probe -- --vid 0x046d --pid 0xc33f --page 0xff43 --usage 0x602 --send "11 ff 00 0a 00 03" --pad
```

Start with read-only requests (version, battery, feature lookup). For anything visible, ask the person at the device what
changed (colour, LED, sound): a reply byte only proves the command was understood.

**3. Software mode left on.** Many devices (most lighting) must be switched to a host/software mode before they accept
settings. Always switch them back: when a step fails (catch, release, rethrow) and in `disconnect()`. Otherwise a failed
write leaves the user with dark LEDs or a dead setting. `devices/logitech/g815/driver.js` shows the pattern (`claim`,
`release`).

Then in the app: Settings > Experimental commands on, open the device page and change a setting. The Diagnostics panel
at the bottom shows every report sent, every `dev.log()` and every error. Run the app with `PERIPHY_DEBUG_EVENTS=1` to
also print them in the terminal.

**Saved values win.** On connect Periphy re-applies the active profile, so a value saved earlier (for example a lighting
effect left on "Off") is sent again every time. Picking a colour or painting keys switches an "Off" effect to Static /
Per key automatically, but check the profile when something looks stuck.

## Test it without hardware

`npm run emulate -- <pack-folder> <scenario.json>` runs a pack against an in-memory HID device that enforces the exact
report kind, report ID, length and collection. Frames that a permissive fake would swallow fail loudly, and the
transcript shows every byte. See [docs/EMULATOR.md](EMULATOR.md) for the scenario format and the API.

The rule of thumb: **if your test fake accepts any buffer, it is not testing the device.**

## Safety: what Periphy enforces

Whatever the script does, it only reaches hardware through Periphy's broker (`src/main/devices/plugins/hid-broker.ts`):

- only the vendor-defined collection named in `transport` (usage page `0xFF00`-`0xFFFF`) is opened. Generic desktop
  (`0x01`), consumer control (`0x0C`) and `denyUsagePages` are never opened;
- writes made from `apply()` and `action()` are held back unless Experimental mode is on (packs with `"support":
  "verified"` excepted) and the vendor gate allows it (Razer needs *Allow Razer device writes*). Writes from `connect()`
  and `read()` are status queries and are not gated, so batteries and current values show without Experimental mode:
  only put read-only queries there;
- bytes must be integers 0-255, reports at most 1024 bytes, writes are spaced;
- actions whose id or label mentions firmware updates, bootloader, DFU or flashing are rejected, and the validator
  rejects such code;
- each call gets 1 s of CPU for its synchronous part and 15 s for its promise.

Scripts run in a separate JavaScript context with no `require`, `process`, file access or `eval`. That is isolation,
not a security boundary: **a script is code**. Packs that ship with Periphy are reviewed in pull requests; scripts from
packs the user installs in their own `devices` folder only run after they turn on Settings > Experimental commands > *Allow device
scripts from user packs*.

## Review checklist (pull requests)

- Every opcode has a source in `device.json` `"sources"` (licence-compatible, see `docs/SOURCES.md`) or a capture.
- `read()`/`connect()` only send status queries.
- No firmware, bootloader, DFU, flash-erase, factory-mode or device-mode commands.
- `npm run validate:devices`, `npm test`, `npm run typecheck` pass.
