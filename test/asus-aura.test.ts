// ASUS Aura script packs: exact frames and safety bounds (frames follow G-Helper / OpenRGB, unconfirmed on hardware).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NO_DEVICE, instantiate, type HostBridge } from '../src/main/devices/plugins/sandbox';

const code = (dir: string) => readFileSync(join(process.cwd(), 'devices', 'asus', dir, 'driver.js'), 'utf8');

/** Load a pack wired to a fake device through the sandbox's host bridge; `out` records every frame sent. */
function load(dir: string, reply?: (b: number[]) => number[] | null, write?: HostBridge['write']) {
  const out: Array<{ kind: string; bytes: number[] }> = [];
  const store = new Map<string, unknown>();
  const host: HostBridge = {
    ...NO_DEVICE,
    write: write ?? (async (b) => { out.push({ kind: 'write', bytes: Array.from(b) }); }),
    sendFeature: async (b) => { out.push({ kind: 'feature', bytes: Array.from(b) }); },
    request: async (b) => reply?.(Array.from(b)) ?? null,
    storeGet: (k) => store.get(k),
    storeSet: (k, v) => { store.set(k, v); }
  };
  return { p: instantiate(code(dir), `${dir}/driver.js`, host), out };
}

test('Aura motherboard controller uses a vendor page and only 0xEC frames', async () => {
  const cfg = new Array(65).fill(0); cfg[0] = 0xec; cfg[1] = 0x30; cfg[4 + 0x1b] = 3;
  const { p, out } = load('aura-led-controller', (b) => (b[1] === 0xb0 ? cfg : null));
  assert.equal(p.shape.transport.usagePage, 0xff72);
  await p.call('connect');
  await p.call('apply', 'lighting.color', '#ff8000', { 'lighting.effect': 'static', 'lighting.color': '#ff8000', 'lighting.brightness': 50 });
  assert.equal(out.length, 2);
  for (const o of out) { assert.equal(o.bytes.length, 65); assert.equal(o.bytes[0], 0xec); assert.equal(o.kind, 'write'); }
  assert.deepEqual(out[0].bytes.slice(0, 6), [0xec, 0x35, 0, 0, 0, 1]);
  assert.deepEqual(out[1].bytes.slice(0, 14), [0xec, 0x36, 0, 0b111, 0, 128, 64, 0, 128, 64, 0, 128, 64, 0]);
  out.length = 0;
  await p.call('apply', 'lighting.effect', 'off', { 'lighting.effect': 'off', 'lighting.color': '#ffffff' });
  assert.equal(out[0].bytes[5], 0);
  assert.deepEqual(out[1].bytes.slice(5, 8), [0, 0, 0]);
  assert.ok(out.every((o) => o.bytes[1] !== 0x3f && o.bytes[1] !== 0x40), 'no commit and no direct mode');
});

test('ROG laptop keyboard pack sends the G-Helper 0x5D sequence', async () => {
  const { p, out } = load('rog-laptop-keyboard');
  assert.equal(p.shape.transport.usagePage, 0xff31);
  const all = { 'lighting.effect': 'breathing', 'lighting.color1': '#ff0000', 'lighting.color2': '#0000ff', 'lighting.brightness': 100, 'aura.speed': 'fast' };
  await p.call('apply', 'lighting.effect', 'breathing', all);
  assert.equal(out.length, 6);
  for (const o of out) { assert.equal(o.kind, 'write'); assert.equal(o.bytes.length, 17); assert.equal(o.bytes[0], 0x5d); }
  assert.deepEqual(out[0].bytes.slice(0, 2), [0x5d, 0xb9]);
  assert.equal(String.fromCharCode(...out[1].bytes.slice(1, 15)), 'ASUS Tech.Inc.');
  assert.deepEqual(out[2].bytes.slice(0, 6), [0x5d, 0x05, 0x20, 0x31, 0x00, 0x20]);
  assert.deepEqual(out[3].bytes.slice(0, 13), [0x5d, 0xb3, 0, 1, 255, 0, 0, 0xf5, 0, 1, 0, 0, 255]);
  assert.deepEqual(out[4].bytes.slice(0, 2), [0x5d, 0xb4]);
  assert.deepEqual(out[5].bytes.slice(0, 5), [0x5d, 0xb5, 0, 0, 0]);
  out.length = 0;
  await p.call('apply', 'lighting.effect', 'off', { ...all, 'lighting.effect': 'off' });
  assert.equal(out.length, 3, 'init is sent once');
  assert.deepEqual(out[0].bytes.slice(3, 10), [0, 0, 0, 0, 0xf5, 0, 0xff]);
});

test('ROG laptop keyboard pack retries at 65 bytes when the short frame is rejected', async () => {
  const attempts: number[][] = [];
  const { p } = load('rog-laptop-keyboard', undefined, async (b) => {
    const bytes = Array.from(b);
    attempts.push(bytes);
    if (bytes.length === 17) throw new Error('could not write output report');
  });
  await p.call('apply', 'lighting.effect', 'static', { 'lighting.effect': 'static', 'lighting.color1': '#ffffff' });
  assert.deepEqual(attempts.map((b) => b.length), Array(6).fill([17, 65]).flat());
  for (let i = 0; i < attempts.length; i += 2) {
    assert.deepEqual(attempts[i + 1].slice(0, 6), attempts[i].slice(0, 6), `fallback frame ${i / 2} keeps the command`);
  }
});

test('ROG laptop keyboard pack does not retry a safety-gate refusal', async () => {
  let writes = 0;
  const { p } = load('rog-laptop-keyboard', undefined, async () => {
    writes += 1;
    throw new Error('Experimental mode is off: setting commands are not sent');
  });
  await assert.rejects(
    () => p.call('apply', 'lighting.effect', 'static', { 'lighting.effect': 'static', 'lighting.color1': '#ffffff' }),
    /Experimental mode is off/
  );
  assert.equal(writes, 1, 'the 65-byte fallback must not run after a gate refusal');
});
