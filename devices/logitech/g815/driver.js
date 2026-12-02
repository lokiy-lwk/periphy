// Logitech G815 (046d:c33f) lighting over HID++ 2.0, as a Periphy script pack (docs/PLUGINS.md).
//
// Sources (recorded in device.json "sources"):
//   * Solaar (GPL-2.0-or-later, code reuse allowed): lib/logitech_receiver/base.py (framing),
//     hidpp20_constants.py (feature ids), settings_templates.py PerKeyLighting (0x8081 functions 1/5/6/7) and
//     RGBControl (software-control claim), rgb_power.py (SetSWControl payloads), special_keys.py KEYCODES (zone ids).
//   * libratbag (MIT): src/hidpp20.c (feature lookup through ROOT).
//
// Protocol (all long reports, report 0x11, 20 bytes, wired device index 0xFF, sent on collection 0xFF43/0x0602):
//   [0x11, 0xFF, featureIndex, function << 4 | softwareId, 16 parameter bytes]
//   error reply: [0x11, 0xFF, 0xFF, featureIndex, function << 4 | softwareId, errorCode]
//   ROOT (index 0) fn 0 getFeature(idHi, idLo) -> params[0] = feature index (0 = absent)
//   Take control:  ONBOARD_PROFILES 0x8100 fn 1 [0x02] (host mode), RGB_EFFECTS 0x8071 fn 5 [0x01, 0x03, 0x04]
//   Paint:         PER_KEY_LIGHTING_V2 0x8081 fn 5 [first, last, r, g, b] (range), fn 6 [r, g, b, up to 13 zone ids],
//                  fn 7 [0x00] (frame end: shows the frame)
//   Give back:     RGB_EFFECTS fn 5 [0x01, 0x00, 0x00], ONBOARD_PROFILES fn 1 [0x01]
// Zone ids are the HID usage ids minus 3 (A = 1 ... Z = 26), plus G1-G5 = 180-184, media 156-158, logo 210.

const DEV = 0xff;
const SW = 0x0a;
const F = { ROOT: 0x0000, FW: 0x0003, RGB_EFFECTS: 0x8071, PER_KEY: 0x8081, ONBOARD: 0x8100 };

/** Periphy key id -> Logitech zone id. */
const ZONE = (() => {
  const z = {};
  'abcdefghijklmnopqrstuvwxyz'.split('').forEach((c, i) => { z[c] = 1 + i; });
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].forEach((c, i) => { z[c] = 27 + i; });
  Object.assign(z, {
    enter: 37, esc: 38, backspace: 39, tab: 40, space: 41, minus: 42, equal: 43, lbracket: 44, rbracket: 45, backslash: 46,
    semicolon: 48, quote: 49, grave: 50, comma: 51, period: 52, slash: 53, caps: 54,
    f1: 55, f2: 56, f3: 57, f4: 58, f5: 59, f6: 60, f7: 61, f8: 62, f9: 63, f10: 64, f11: 65, f12: 66,
    prtsc: 67, scrlk: 68, pause: 69, ins: 70, home: 71, pgup: 72, del: 73, end: 74, pgdn: 75,
    right: 76, left: 77, down: 78, up: 79,
    numlock: 80, numslash: 81, numstar: 82, numminus: 83, numplus: 84, numenter: 85,
    num1: 86, num2: 87, num3: 88, num4: 89, num5: 90, num6: 91, num7: 92, num8: 93, num9: 94, num0: 95, numdot: 96,
    menu: 98, lctrl: 104, lshift: 105, lalt: 106, lwin: 107, rctrl: 108, rshift: 109, ralt: 110, rwin: 111,
    g1: 180, g2: 181, g3: 182, g4: 183, g5: 184, mediamute: 156, medianext: 157, mediaprev: 158, logo: 210
  });
  return z;
})();
const ALL_ZONES = Object.values(ZONE);

function frame(index, fn, params) {
  const out = [0x11, DEV, index, (fn << 4) | SW];
  for (let i = 0; i < 16; i++) out.push(params && i < params.length ? params[i] & 0xff : 0);
  return out;
}

/** One HID++ call: send a long report, wait for its reply (or error). Returns the 16 parameter bytes. */
async function call(dev, index, fn, params) {
  const fnSw = (fn << 4) | SW;
  const r = await dev.hid.request(frame(index, fn, params), {
    timeoutMs: 800,
    match: (x) => x[0] === 0x11 && x[1] === DEV && ((x[2] === index && x[3] === fnSw) || (x[2] === 0xff && x[3] === index && x[4] === fnSw))
  });
  if (!r) throw new Error(`no HID++ reply (feature index ${index}, function ${fn})`);
  if (r[2] === 0xff) throw new Error(`HID++ error 0x${r[5].toString(16)} (feature index ${index}, function ${fn})`);
  return r.slice(4);
}

async function featureIndex(dev, id) {
  const p = await call(dev, 0, 0, [id >> 8, id & 0xff]);
  return p[0] || 0;
}

function scale(hex, brightness) {
  const k = Math.max(0, Math.min(100, Number(brightness ?? 100))) / 100;
  return dev_rgb(hex).map((c) => Math.round(c * k));
}
function dev_rgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex));
  const n = m ? parseInt(m[1], 16) : 0xffffff;
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/** Take software control of the LEDs (onboard mode -> host, RGB_EFFECTS SW control). */
async function claim(dev, idx) {
  if (dev.store.get('claimed')) return;
  if (idx.onboard) await call(dev, idx.onboard, 1, [0x02]);
  if (idx.rgb) await call(dev, idx.rgb, 5, [0x01, 0x03, 0x04]);
  dev.store.set('claimed', true);
}

/** Give the lighting back to the keyboard's onboard memory if Periphy took it. */
async function release(dev) {
  if (!dev.store.get('claimed')) return;
  const idx = dev.store.get('idx') || {};
  try {
    if (idx.rgb) await call(dev, idx.rgb, 5, [0x01, 0x00, 0x00]);
    if (idx.onboard) await call(dev, idx.onboard, 1, [0x01]);
  } catch (e) {
    dev.log('release failed', String(e && e.message));
  }
  dev.store.set('claimed', false);
}

/** Paint the whole board from the current values, then show the frame. */
async function paint(dev, all) {
  const idx = dev.store.get('idx');
  if (!idx || !idx.perKey) throw new Error('this keyboard does not report per-key lighting (HID++ 0x8081)');
  await claim(dev, idx);
  const effect = String(all['lighting.effect'] ?? 'static');
  const bright = all['lighting.brightness'] ?? 100;
  const fill = effect === 'off' ? [0, 0, 0] : scale(all['lighting.color'] ?? '#ffffff', bright);
  // 1) every zone in the fill colour (range update over the whole id span)
  await call(dev, idx.perKey, 5, [Math.min(...ALL_ZONES), Math.max(...ALL_ZONES), ...fill]);
  // 2) painted keys, grouped by colour, 13 zone ids per report
  if (effect === 'perKey') {
    const painted = (all['lighting.keys'] && all['lighting.keys'].zones) || {};
    const groups = new Map();
    for (const [key, hex] of Object.entries(painted)) {
      const zone = ZONE[key];
      if (zone === undefined) continue;
      const rgb = scale(hex, bright).join(',');
      if (!groups.has(rgb)) groups.set(rgb, []);
      groups.get(rgb).push(zone);
    }
    for (const [rgb, zones] of groups) {
      const c = rgb.split(',').map(Number);
      for (let i = 0; i < zones.length; i += 13) await call(dev, idx.perKey, 6, [...c, ...zones.slice(i, i + 13)]);
    }
  }
  // 3) frame end: the keyboard shows what was sent
  await call(dev, idx.perKey, 7, [0x00]);
}

/** @type {import('../../../sdk/periphy-driver').DriverPlugin} */
module.exports = {
  // On Windows the 0x0602 collection takes the 20-byte long reports and carries the replies; 0x0604 refuses writes
  // (checked on a G815, 2026-12-01).
  transport: { usagePage: 0xff43, usage: 0x0602, interface: 1, denyUsagePages: [0xff00] },

  async connect(dev) {
    // Feature lookups are read-only requests.
    const idx = {
      fw: await featureIndex(dev, F.FW),
      rgb: await featureIndex(dev, F.RGB_EFFECTS),
      perKey: await featureIndex(dev, F.PER_KEY),
      onboard: await featureIndex(dev, F.ONBOARD)
    };
    dev.store.set('idx', idx);
    dev.log('HID++ feature indexes', idx);
    dev.emit.status({ connected: true, connection: 'usb', extra: { perKeyLighting: !!idx.perKey } });
  },

  async read(dev) {
    const idx = dev.store.get('idx');
    if (!idx || !idx.fw || dev.store.get('fwRead')) return;
    // DEVICE_FW_VERSION fn 1 getFwInfo(entity 0): [type, 3-char prefix, BCD major, BCD minor, build hi, build lo]
    const p = await call(dev, idx.fw, 1, [0]);
    const bcd = (b) => ((b >> 4) * 10 + (b & 0x0f)).toString().padStart(2, '0');
    const prefix = String.fromCharCode(p[1], p[2], p[3]).replace(/[^ -~]/g, '');
    dev.emit.setting('status.firmware', `${prefix} ${bcd(p[4])}.${bcd(p[5])}.${((p[6] << 8) | p[7]).toString(16).padStart(4, '0')}`);
    dev.store.set('fwRead', true);
  },

  async apply(dev, key, value, all) {
    if (!key.startsWith('lighting.')) return;
    try {
      await paint(dev, all);
    } catch (e) {
      // Never leave the keyboard dark under software control: hand the lighting back, then report the error.
      await release(dev);
      throw e;
    }
  },

  async disconnect(dev) {
    await release(dev);
  }
};
