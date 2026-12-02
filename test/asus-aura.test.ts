// ASUS Aura script packs: exact frames and safety bounds (frames follow G-Helper / OpenRGB, unconfirmed on hardware).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { instantiate } from '../src/main/devices/plugins/sandbox';
import { pluginUtil } from '../src/main/devices/plugins/api';

const load = (dir: string) => instantiate(readFileSync(join(process.cwd(), 'devices', 'asus', dir, 'driver.js'), 'utf8'), `${dir}/driver.js`);

function fakeDev(reply?: (b: number[]) => number[] | null) {
  const out: Array<{ kind: string; bytes: number[] }> = [];
  const store = new Map<string, unknown>();
  const dev = {
    hid: {
      write: async (b: number[]) => { out.push({ kind: 'write', bytes: Array.from(b) }); },
      sendFeature: async (b: number[]) => { out.push({ kind: 'feature', bytes: Array.from(b) }); },
      request: async (b: number[]) => { const r = reply?.(Array.from(b)); return r ? Uint8Array.from(r) : null; }
    },
    emit: { status() {}, setting() {}, button() {} },
    log() {}, sleep: async () => {},
    store: { get: (k: string) => store.get(k), set: (k: string, v: unknown) => { store.set(k, v); } },
    util: pluginUtil
  };
  return { dev, out };
}

test('Aura motherboard controller uses a vendor page and only 0xEC frames', async () => {
  const p = load('aura-led-controller');
  assert.equal(p.shape.transport.usagePage, 0xff72);
  const cfg = new Array(65).fill(0); cfg[0] = 0xec; cfg[1] = 0x30; cfg[4 + 0x1b] = 3;
  const { dev, out } = fakeDev((b) => (b[1] === 0xb0 ? cfg : null));
  await (p as any).call('connect', dev);
  await (p as any).call('apply', dev, 'lighting.color', '#ff8000', { 'lighting.effect': 'static', 'lighting.color': '#ff8000', 'lighting.brightness': 50 });
  assert.equal(out.length, 2);
  for (const o of out) { assert.equal(o.bytes.length, 65); assert.equal(o.bytes[0], 0xec); assert.equal(o.kind, 'write'); }
  assert.deepEqual(out[0].bytes.slice(0, 6), [0xec, 0x35, 0, 0, 0, 1]);
  assert.deepEqual(out[1].bytes.slice(0, 14), [0xec, 0x36, 0, 0b111, 0, 128, 64, 0, 128, 64, 0, 128, 64, 0]);
  out.length = 0;
  await (p as any).call('apply', dev, 'lighting.effect', 'off', { 'lighting.effect': 'off', 'lighting.color': '#ffffff' });
  assert.equal(out[0].bytes[5], 0);
  assert.deepEqual(out[1].bytes.slice(5, 8), [0, 0, 0]);
  assert.ok(out.every((o) => o.bytes[1] !== 0x3f && o.bytes[1] !== 0x40), 'no commit and no direct mode');
});

test('ROG laptop keyboard pack sends the G-Helper 0x5D sequence', async () => {
  const p = load('rog-laptop-keyboard');
  assert.equal(p.shape.transport.usagePage, 0xff31);
  const { dev, out } = fakeDev();
  const all = { 'lighting.effect': 'breathing', 'lighting.color1': '#ff0000', 'lighting.color2': '#0000ff', 'lighting.brightness': 100, 'aura.speed': 'fast' };
  await (p as any).call('apply', dev, 'lighting.effect', 'breathing', all);
  assert.equal(out.length, 6);
  for (const o of out) { assert.equal(o.kind, 'feature'); assert.equal(o.bytes.length, 64); assert.equal(o.bytes[0], 0x5d); }
  assert.deepEqual(out[0].bytes.slice(0, 2), [0x5d, 0xb9]);
  assert.equal(String.fromCharCode(...out[1].bytes.slice(1, 15)), 'ASUS Tech.Inc.');
  assert.deepEqual(out[3].bytes.slice(0, 13), [0x5d, 0xb3, 0, 1, 255, 0, 0, 0xf5, 0, 1, 0, 0, 255]);
  assert.deepEqual(out[4].bytes.slice(0, 2), [0x5d, 0xb4]);
  assert.deepEqual(out[5].bytes.slice(0, 5), [0x5d, 0xb5, 0, 0, 0]);
  out.length = 0;
  await (p as any).call('apply', dev, 'lighting.effect', 'off', { ...all, 'lighting.effect': 'off' });
  assert.equal(out.length, 3, 'init is sent once');
  assert.deepEqual(out[0].bytes.slice(3, 10), [0, 0, 0, 0, 0xf5, 0, 0xff]);
});
