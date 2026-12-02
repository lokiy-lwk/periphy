/** @type {import('../../../sdk/periphy-driver').DriverPlugin} */
// ASUS "AURA LED Controller" (0b05:19af, motherboard header controller) as a Periphy script pack (docs/PLUGINS.md).
//
// Sources (recorded in device.json "sources"). Facts only were taken from OpenRGB (GPL-2.0-or-later), re-expressed here:
//   * OpenRGB Controllers/AsusAuraUSBController: AsusAuraUSBController.h (AURA_MODE_* values, request ids 0x82/0xB0),
//     AsusAuraMainboardController.{h,cpp} (control ids 0x35 effect / 0x36 effect colour, packet layouts, effect channel),
//     AsusAuraUSBControllerDetect.cpp (0x19AF is opened on usage page 0xFF72, usage 0x00A1).
//   * G-Helper (GPL-3.0) documents the same Aura vocabulary for laptops (mode numbers); the laptop pack reuses its packets.
//     This desktop controller uses a different framing (report 0xEC, 65 bytes).
//
// Frames (output report 0xEC, 65 bytes with the report id, zero padded):
//   firmware query   [0xEC, 0x82]            -> reply [0xEC, 0x02, 16 ASCII bytes]
//   config table     [0xEC, 0xB0]            -> reply [0xEC, 0x30, ?, ?, table...] (table[i] = reply[4 + i])
//   effect mode      [0xEC, 0x35, channel, 0x00, 0x00, mode]
//   effect colours   [0xEC, 0x36, maskHi, maskLo, 0x00, r, g, b, ...]   (mask bit n = LED n, colours from byte 5)
// Not sent on purpose: the "commit" frame [0xEC, 0x3F, 0x55] (OpenRGB uses it to save to the controller), the "Gen1" init
// [0xEC, 0x52, 0x53, 0x00, 0x01] (purpose unknown), direct mode (0x40) and anything outside this list. Effects are
// therefore live only: nothing is stored in the controller.

const REPORT_ID = 0xec;
const LEN = 65;
const MODE = { off: 0, static: 1, breathing: 2, spectrum: 4 };

function frame(...bytes) {
  const out = new Array(LEN).fill(0);
  bytes.forEach((b, i) => { out[i] = b & 0xff; });
  return out;
}

function scale(rgb, brightness) {
  const k = Math.max(0, Math.min(100, Number(brightness == null ? 100 : brightness))) / 100;
  return rgb.map((c) => Math.max(0, Math.min(255, Math.round(c * k))));
}

module.exports = {
  transport: { usagePage: 0xff72, usage: 0x00a1 },

  async connect(dev) {
    // Read-only requests: firmware string and config table (LED count of the onboard zone, addressable headers).
    let leds = 1;
    let channel = 0;
    const fw = await dev.hid.request(frame(REPORT_ID, 0x82), { match: [REPORT_ID, 0x02], timeoutMs: 800 });
    const version = fw ? String.fromCharCode(...Array.from(fw.slice(2, 18)).filter((c) => c >= 0x20 && c < 0x7f)).trim() : '';
    const cfg = await dev.hid.request(frame(REPORT_ID, 0xb0), { match: [REPORT_ID, 0x30], timeoutMs: 800 });
    if (cfg && cfg.length >= 4 + 0x1e) {
      leds = cfg[4 + 0x1b];
      // Firmware "AULA3-AR32*" puts the onboard zone after the addressable headers (OpenRGB).
      if (version.startsWith('AULA3-AR32')) channel = cfg[4 + 0x02];
    }
    leds = Math.max(1, Math.min(16, leds || 1));
    channel = Math.max(0, Math.min(8, channel));
    dev.store.set('leds', leds);
    dev.store.set('channel', channel);
    dev.log('Aura controller', { version, leds, channel });
    dev.emit.status({ connected: true, connection: 'usb', extra: { firmware: version || null, leds } });
  },

  async apply(dev, key, value, all) {
    if (!key.startsWith('lighting.')) return;
    const effect = String(all['lighting.effect'] || 'static');
    const mode = MODE[effect];
    if (mode === undefined) throw new Error('unknown effect ' + effect);
    const leds = Math.max(1, Math.min(16, Number(dev.store.get('leds') || 1)));
    const channel = Math.max(0, Math.min(8, Number(dev.store.get('channel') || 0)));
    const rgb = effect === 'off' ? [0, 0, 0] : scale(dev.util.rgb(String(all['lighting.color'] || '#ffffff')), all['lighting.brightness']);
    await dev.hid.write(frame(REPORT_ID, 0x35, channel, 0x00, 0x00, mode));
    const mask = (1 << leds) - 1;
    const colours = [];
    for (let i = 0; i < leds; i++) colours.push(...rgb);
    await dev.hid.write(frame(REPORT_ID, 0x36, (mask >> 8) & 0xff, mask & 0xff, 0x00, ...colours));
  },

  async disconnect() {}
};
