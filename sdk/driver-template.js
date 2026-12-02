// __NAME__ driver for Periphy (device pack script). Guide: docs/PLUGINS.md. Types: sdk/periphy-driver.d.ts.
//
// How it fits together
//   device.json "features"  -> standard controls Periphy already knows (DPI stages, RGB, per-key lighting, EQ, sidetone,
//                              battery, auto-off...). Their values arrive in apply() under the standard keys below.
//   settings / actions here -> anything else this device can do, with your own keys and labels.
//   connect / read          -> talk to the device to learn its state; report it with dev.emit.*.
//   apply / action          -> turn a value into reports. Only sent when Experimental mode is on (pack "experimental").
//
// Safety (enforced by Periphy, not optional): only the vendor HID collection in `transport` is opened; bytes are 0-255;
// never send firmware, bootloader or flash commands; clamp every value.
//
// Everything below is a worked example with placeholder bytes (0x__ comments). Replace the bytes with the real protocol,
// delete what the device does not have, and keep the source of every opcode in device.json "sources".

/** @type {import('../../../sdk/periphy-driver').DriverPlugin} */
module.exports = {
  transport: {
    usagePage: 0xff00, // TODO: vendor page of the control interface (device-report.json lists them)
    // usage: 0x01,
    // interface: 3,
    // denyUsagePages: [0xff01], // other vendor pages that must never be opened
  },

  // Re-run read() every 2 s while connected (battery, DPI button...). 0 = only on connect and status polls.
  pollMs: 2000,

  // Extra settings, beyond the device.json features. kind: slider | toggle | select | color | readonly.
  settings: [
    { key: 'lightBar', label: 'Light bar', kind: 'toggle', group: 'Lighting', default: true, description: 'Example toggle.' },
    { key: 'micBoost', label: 'Mic boost', kind: 'slider', group: 'Microphone', min: 0, max: 12, step: 3, unit: 'dB', default: 0 },
    { key: 'mode', label: 'Mode', kind: 'select', group: 'Device', default: 'normal', options: [{ value: 'normal', label: 'Normal' }, { value: 'game', label: 'Game' }] },
    { key: 'status.firmware', label: 'Firmware', kind: 'readonly', group: 'Device', default: '' },
  ],

  // Buttons on the device page. Never firmware/bootloader/flash.
  actions: [
    { id: 'restoreDefaults', label: 'Restore defaults', group: 'Device', confirm: 'Restore the onboard settings of the device?' },
  ],

  async connect(dev) {
    // Example handshake. dev.hid.request() writes, then waits for a matching input report (null on timeout).
    const r = await dev.hid.request([0x00, 0x01 /* 0x__ hello */], { match: [0x01], timeoutMs: 300 });
    dev.log('hello reply', r ? dev.util.hex(r) : 'none');
  },

  async read(dev) {
    // Battery: ask, then decode. Writes in read() are queries and are not gated.
    const r = await dev.hid.request([0x00, 0xb0 /* 0x__ get status */], { match: [0xb0] });
    if (r) {
      dev.emit.status({ connected: r[1] !== 0, connection: 'wireless', battery: dev.util.clamp(r[2], 0, 100), charging: r[3] === 1 });
    }
    // Feature reports can be read at any time:
    // const cfg = await dev.hid.getFeature(0x04, 64);
    // dev.emit.setting('dpi', { stages: [{ dpi: dev.util.readU16le(cfg, 2), color: '#ffffff' }], active: 0 });
    // dev.emit.setting('status.firmware', `${cfg[10]}.${cfg[11]}`);
  },

  async apply(dev, key, value, all) {
    switch (key) {
      // ---- custom settings (declared above) ----
      case 'lightBar':
        return dev.hid.write([0x00, 0x30 /* 0x__ */, value ? 1 : 0]);
      case 'micBoost':
        return dev.hid.write([0x00, 0x31 /* 0x__ */, dev.util.clamp(Number(value), 0, 12) / 3]);
      case 'mode':
        return dev.hid.write([0x00, 0x32 /* 0x__ */, value === 'game' ? 1 : 0]);

      // ---- standard keys from device.json features (keep the ones your device declares) ----
      case 'dpi': { // mouse.dpi: { stages: [{ dpi, color }], active }
        const stages = value.stages.slice(0, 5);
        const report = [0x00, 0x40 /* 0x__ */, stages.length, value.active];
        for (const s of stages) report.push(...dev.util.u16le(dev.util.clamp(s.dpi, 100, 26000)));
        return dev.hid.write(report);
      }
      case 'pollingRate': // mouse.pollingRate: 125 | 250 | 500 | 1000 ...
        return dev.hid.write([0x00, 0x41 /* 0x__ */, { 125: 8, 250: 4, 500: 2, 1000: 1 }[value] ?? 1]);
      case 'lighting.effect':
      case 'lighting.color':
      case 'lighting.brightness':
      case 'lighting.speed': { // lighting.rgb: one report carries all of them, so use `all`
        const effects = { off: 0, static: 1, breathing: 2, spectrum: 3 };
        const [r, g, b] = dev.util.rgb(String(all['lighting.color'] ?? '#ffffff'));
        return dev.hid.write([0x00, 0x50 /* 0x__ */, effects[all['lighting.effect']] ?? 1, r, g, b, dev.util.clamp(Number(all['lighting.brightness'] ?? 100), 0, 100)]);
      }
      case 'lighting.keys': { // lighting.perKey: { zones: { esc: '#ff0000', a: '#00ff00', ... } } (missing keys = fill colour)
        const KEY_INDEX = { esc: 0, f1: 1, f2: 2 /* ...your LED map: key id -> LED index */ };
        const frame = dev.util.bytes(3 * 128);
        for (const [id, hex] of Object.entries(value.zones)) {
          const i = KEY_INDEX[id];
          if (i === undefined) continue;
          frame.splice(i * 3, 3, ...dev.util.rgb(hex));
        }
        for (let off = 0; off < frame.length; off += 60) { // split into 64-byte reports
          const chunk = frame.slice(off, off + 60);
          await dev.hid.write([0x00, 0x51 /* 0x__ */, off / 60, chunk.length, ...chunk]);
        }
        return;
      }
      case 'sidetone': // headset.sidetone
        return dev.hid.write([0x00, 0x39 /* 0x__ */, dev.util.clamp(Number(value), 0, 10)]);
      case 'eq': { // headset.eq: { bands: [{ enabled, type, frequency, gain, q }] }
        const report = [0x00, 0x33 /* 0x__ */];
        for (const b of value.bands) report.push(...dev.util.u16le(b.frequency), Math.round((b.gain + 12) * 2), Math.round(b.q * 10));
        return dev.hid.write(report);
      }
      case 'power.autoOff': // power.autoOff: minutes
        return dev.hid.write([0x00, 0xa3 /* 0x__ */, dev.util.clamp(Number(value), 0, 90)]);
      default:
        dev.log(`no command for ${key} yet`);
    }
  },

  async action(dev, id) {
    if (id === 'restoreDefaults') await dev.hid.write([0x00, 0x7f /* 0x__ */]);
  },

  // Unsolicited input reports: buttons, battery events, DPI button...
  onReport(dev, report) {
    if (report[0] === 0x05 /* 0x__ battery event */) dev.emit.status({ battery: report[1] });
    if (report[0] === 0x06 /* 0x__ button */) dev.emit.button(`button${report[1]}`, report[2] === 1);
  },
};
