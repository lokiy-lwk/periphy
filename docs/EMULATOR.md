# Device emulator

A deterministic, in-memory HID device for pack authors and tests. It plugs into the same seams the app uses —
`RawHid`, `HidOpener`, `HidInterfaceInfo` — so a script pack, the JSON protocol driver or a builtin driver can run
against it with no production change.

> **If your test fake accepts any buffer, it is not testing the device.**

The emulator exists because a fake that accepted anything hid the ASUS Aura bug (GitHub issue #4): the pack sent
report `0x5D` with `sendFeatureReport`, but the device only has a 17-byte *output* report. On real hardware every
write failed with "could not send feature report"; the tests passed. Here that frame fails with an exact message.

## Guarantees

- **Exact framing.** Every write, feature read and input notification must match a declared report's kind, report ID,
  length and collection. Wrong kind, wrong length, unknown ID and wrong interface are separate, readable errors.
- **Deterministic.** The emulator never sleeps and never uses a timer. Replies are delivered synchronously where the
  driver expects them; "timeout" means the operation rejects. The transcript has a virtual clock (`advance(ms)`).
- **Complete transcript.** Every attempt is recorded (including failures, with `ok: false` and the error) with direction,
  kind, report ID, length, interface, path, bytes and virtual time.
- **No hardware.** Nothing here calls node-hid; `npm run emulate` is read-only.

## Report lengths

`length` is the HID report payload length, excluding the report-ID byte — the number in a HID report descriptor.
Buffers follow node-hid's conventions:

| report         | `length` | `write()` / `sendFeatureReport()` | `getFeatureReport()` | `data` event |
|----------------|----------|-----------------------------------|----------------------|--------------|
| ID `n` ≠ 0     | payload  | `length + 1` (ID first)           | `length + 1`         | `length + 1` |
| ID `0`         | payload  | `length + 1` (0 first)            | `length + 1`         | `length`     |

node-hid strips a zero report ID from incoming `data` but still expects the leading byte on writes. The helpers
`writeBufferLength(length)` and `inputBufferLength(id, length)` encode this.

## API

```ts
import {
  createEmulatedDevice, assertFrame, assertFrames,
  EmulatorProtocolError, EmulatorBusyError, EmulatorDisconnectedError
} from '../src/main/devices/emulator';

const device = createEmulatedDevice({
  vendorId: 0x0b05, productId: 0x1866, product: 'ROG Laptop Keyboard (Aura)',
  interfaces: [{
    interface: 2, usagePage: 0xff31, usage: 0x0080,
    output: [{ id: 0x5d, length: 16, label: 'Aura 0x5D' }],   // 17-byte buffers
    feature: [],
    input: []
  }]
});

device.onOutput(0x5d, (report) => {
  // report.frame is the full buffer; report.payload excludes the report ID
  if (report.payload[0] === 0xb0) report.emitInput(0x5d, /* 16-byte payload */ new Array(16).fill(0));
});

const frameOf17Bytes = new Array(17).fill(0);
frameOf17Bytes[0] = 0x5d;                      // report ID first, then 16 payload bytes
frameOf17Bytes[1] = 0xb9;

const handle = await device.openInterface(2);   // or device.opener(path) / device.openByPath(path)
await handle.write(frameOf17Bytes);             // passes
await handle.sendFeatureReport(frameOf17Bytes); // EmulatorProtocolError: declared OUTPUT only
assertFrame(device.transcript.writes()[0], { kind: 'output', reportId: 0x5d, length: 17, interface: 2, bytes: [0x5d, 0xb9] });
```

- `device.interfaces()` / `device.hardware()` feed `pickPluginInterface`, `HidBroker`, `ScriptDriver` and
  `JsonHidDriver`. `device.opener` is a `HidOpener`.
- `device.onOutput(id, handler)` / `onFeatureWrite(id, handler)` / `onFeatureRead(id, handler)` / `onInput(id, handler)`;
  pass an interface number third when two collections declare the same report ID. `onInput` observes notifications
  emitted with `emitInput` (handlers are synchronous; the emulator has no timers).
- `device.emitInput(id, payload)` / `emitRawInput(buffer)` push device-initiated reports.
- `device.fault({ kind: 'output' | 'feature' | 'featureRead' | 'open', reportId?, interface?, error: 'busy' | 'io' | 'timeout', times? })`.
  Faults reject the next matching operation (default once; `times: Infinity` for every one).
- `device.disconnect()` fires `error` on open handles and rejects later I/O; `device.reconnect()` allows new opens.
  Handles opened before the unplug stay dead, like real HID handles.
- `device.transcript.all()` / `.writes()` / `.reads()` / `.inputs()` / `.errors()`; `assertFrames` checks an ordered list
  of `{ kind, direction, reportId, length, interface, bytes, ok }` expectations (`bytes` is a prefix; `null` wildcards).

`assertFrame` and `assertFrames` are also exported standalone for tables of expected frames.

### Script packs

`new ScriptDriver({ manifest, code, file, shape }, device.hardware(), ctx, device.opener)` runs the real sandbox,
broker, clamping and gates. `runScenario()` (below) does this for you.

### JSON protocol packs

`installEmulatedHidModule(device)` patches `require('node-hid')` before `driver.connect()`, then
`new JsonHidDriver(pack.protocol, device.hardware(), ctx)` talks to the emulator. `hidModule()` caches the module, so
install before the first connect in the process; call the returned function to restore `Module._load`.

## CLI

```bash
npm run emulate -- devices/asus/rog-laptop-keyboard aura.json
npm run emulate -- devices/steelseries/arctis-nova-3x-wireless nova.json --json
npm run emulate -- devices/asus/rog-laptop-keyboard aura.json --no-vendor-writes
```

It prints the steps, the transcript, warnings and the assertion result, then exits 0 (pass), 1 (assertion/step failure)
or 2 (bad arguments or a pack/scenario that cannot be loaded). `--json` prints the result object instead. Vendor writes
are allowed in scenarios by default (it is virtual hardware); pass `--no-vendor-writes` to exercise the app's gate, or
set `"vendorWritesAllowed": false` in the scenario.

Scenario example (`aura.json`):

```json
{
  "experimental": true,
  "device": {
    "interfaces": [
      { "interface": 2, "usagePage": "0xff31", "usage": "0x0080",
        "output": [{ "id": "0x5d", "bufferLength": 17, "label": "Aura 0x5D" }] }
    ]
  },
  "steps": [
    { "step": "connect" },
    { "step": "set", "key": "lighting.effect", "value": "static" },
    { "step": "disconnect" }
  ],
  "expect": {
    "writes": [
      { "kind": "output", "reportId": "0x5d", "length": 17, "interface": 2, "bytes": ["0x5d", "0xb9"] },
      { "kind": "output", "reportId": "0x5d", "length": 17, "interface": 2, "bytes": ["0x5d", "0x41", "0x53", "0x55", "0x53"] },
      { "kind": "output", "reportId": "0x5d", "length": 17, "interface": 2, "bytes": ["0x5d", "0x05"] },
      { "kind": "output", "reportId": "0x5d", "length": 17, "interface": 2, "bytes": ["0x5d", "0xb3", "0x00", "0x00"] },
      { "kind": "output", "reportId": "0x5d", "length": 17, "interface": 2, "bytes": ["0x5d", "0xb4"] },
      { "kind": "output", "reportId": "0x5d", "length": 17, "interface": 2, "bytes": ["0x5d", "0xb5"] }
    ]
  }
}
```

- `device.vendorId` / `productId` default to the pack's first USB id.
- Reports use `length` (payload) or `bufferLength` (buffer on the wire), never both. `value` is the initial feature
  payload; `feature` reports can also be filled by a handler in the API.
- `replies`: `{ "on": { "kind": "output", "id": 0, "match": ["0x00", "0xb0"] }, "emit": { "id": 0, "payload": [...] } }`.
  `match` is a full-buffer prefix; `times` defaults to "every time".
- `faults`: same fields as `device.fault()`, with `"times": "always"` for every operation.
- `steps`: `connect`, `status`, `disconnect`, `set` (`key`, `value`), `action` (`id`), `input` (`id`, `payload`, optional
  `interface`), `advance` (`ms`). `allowError: true` expects the step to fail.
- `expect.frames` checks every transcript entry; `expect.writes` checks outgoing reports only.

## Limitations

- Builtin drivers (Razer HID++, Logitech HID++, serial) are not wired up here: they need their own protocol fakes
  (`test/helpers/fake-hid.ts`, `fake-serial.ts`). `runScenario` rejects builtin packs with a clear message.
- Report declarations are explicit; the emulator does not parse HID report descriptors. Declared payloads are capped at
  1024 bytes; the broker's 1024-byte write cap and write gates are untouched.
- `hidModule()` caches node-hid for the process; install the emulated module before the first HID use. The script-pack
  path does not need it (the opener is injected).
- Driver-internal waits are real: the broker spaces writes with real 2 ms sleeps, and `request()` timeouts are wall-clock
  milliseconds. The emulator itself adds no delay, so use short timeouts (20-50 ms) in tests.
