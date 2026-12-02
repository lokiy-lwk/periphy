/** @type {import('../../../sdk/periphy-driver').DriverPlugin} */
// ASUS ROG laptop keyboard lighting (Aura, report 0x5D) as a Periphy script pack (docs/PLUGINS.md).
//
// Packet layouts reused from G-Helper (GPL-3.0, by seerge and contributors; app/USB/Aura.cs and app/USB/AsusHid.cs).
// This file is GPL-3.0-or-later like the rest of Periphy.
//
// Frames: OUTPUT report 0x5D. G-Helper writes the 17-byte message with HidStream.Write (output report), not
// SetFeature; the Windows HID driver pads short writes to the output report length. Feature writes fail with
// "could not send feature report", which is what users saw. If a device rejects the 17-byte frame, retry padded
// to 65 bytes (report id + 64-byte payload) for stacks that need the full length.
//   init (once)     [5D B9], [5D 'ASUS Tech.Inc.'], [5D 05 20 31 00 20]   (G-Helper AuraProbe primers)
//   set effect      [5D B3 00 mode r g b speed 00 (FF if black, 01 if breathing, else 00) r2 g2 b2]
//   apply           [5D B4]
//   set             [5D B5 00 00 00]   (G-Helper MESSAGE_SET, sent after APPLY)
// Mode: static 0, breathing 1, colour cycle 2. Speed byte: slow E1, normal EB, fast F5.
// Not sent on purpose: hardware brightness (report 0x5A, a different report), power-state messages (0xBD), direct
// mode (0xBC), anything else. "Off" is a black static colour and brightness scales the colour.

const AURA = 0x5d;
const LEN = 17;
const LEN_LONG = 65;
const MODE = { static: 0, breathing: 1, spectrum: 2 };
const SPEED = { slow: 0xe1, normal: 0xeb, fast: 0xf5 };

function frame(len, ...bytes) {
  const out = new Array(len).fill(0);
  bytes.forEach((b, i) => { out[i] = b & 0xff; });
  return out;
}

async function send(dev, ...bytes) {
  try {
    await dev.hid.write(frame(LEN, ...bytes));
  } catch (e) {
    const msg = String((e && e.message) || e);
    // Never retry a safety-gate refusal: the driver must report it as deferred, not as a device error.
    if (/experimental mode|writes are disabled|not allowed|denied/i.test(msg)) throw e;
    await dev.hid.write(frame(LEN_LONG, ...bytes));
  }
}

function scale(rgb, brightness) {
  const k = Math.max(0, Math.min(100, Number(brightness == null ? 100 : brightness))) / 100;
  return rgb.map((c) => Math.max(0, Math.min(255, Math.round(c * k))));
}

module.exports = {
  transport: { usagePage: 0xff31 },

  settings: [
    {
      key: 'aura.speed', label: 'Effect speed', kind: 'select', group: 'Lighting', default: 'normal', order: 45,
      options: [{ value: 'slow', label: 'Slow' }, { value: 'normal', label: 'Normal' }, { value: 'fast', label: 'Fast' }]
    }
  ],

  async connect(dev) {
    dev.emit.status({ connected: true, connection: 'usb' });
  },

  async apply(dev, key, value, all) {
    if (!(key.startsWith('lighting.') || key === 'aura.speed')) return;
    const effect = String(all['lighting.effect'] || 'static');
    const off = effect === 'off';
    const mode = off ? MODE.static : MODE[effect];
    if (mode === undefined) throw new Error('unknown effect ' + effect);
    const bright = all['lighting.brightness'];
    const c1 = off ? [0, 0, 0] : scale(dev.util.rgb(String(all['lighting.color1'] || '#ffffff')), bright);
    const c2 = off ? [0, 0, 0] : scale(dev.util.rgb(String(all['lighting.color2'] || '#000000')), bright);
    const speed = SPEED[String(all['aura.speed'] || 'normal')] || SPEED.normal;
    if (!dev.store.get('init')) {
      await send(dev, AURA, 0xb9);
      await send(dev, AURA, ...Array.from('ASUS Tech.Inc.').map((ch) => ch.charCodeAt(0)));
      await send(dev, AURA, 0x05, 0x20, 0x31, 0x00, 0x20);
      dev.store.set('init', true);
    }
    const black = c1[0] === 0 && c1[1] === 0 && c1[2] === 0;
    const flag = black ? 0xff : mode === MODE.breathing ? 0x01 : 0x00;
    await send(dev, AURA, 0xb3, 0x00, mode, ...c1, speed, 0x00, flag, ...c2);
    await send(dev, AURA, 0xb4);
    await send(dev, AURA, 0xb5, 0, 0, 0);
  },

  async disconnect() {}
};
