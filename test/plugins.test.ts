import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pluginUtil, PLUGIN_HOOKS } from '../src/main/devices/plugins/api';
import { NO_DEVICE, checkShape, instantiate } from '../src/main/devices/plugins/sandbox';
import { loadPacks } from '../src/main/devices/packs/load';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { HidBroker, pickPluginInterface, type RawHid } from '../src/main/devices/plugins/hid-broker';
import { ScriptDriver } from '../src/main/devices/drivers/script-driver';
import type { PackManifest } from '../src/main/devices/packs/load';
import type { DetectedHardware, HidInterfaceInfo } from '../src/main/devices/driver';

const root = process.cwd();
const enc = (s: string) => Array.from(Buffer.from(s));

test('plugin util checksums match the reference vectors', () => {
  assert.equal(pluginUtil.crc16ccitt(enc('123456789')), 0x29b1);
  assert.equal(pluginUtil.crc32(enc('123456789')), 0xcbf43926);
  assert.equal(pluginUtil.crc8(enc('123456789')), 0xf4);
  assert.equal(pluginUtil.xor([1, 2, 3]), 0);
  assert.deepEqual(pluginUtil.rgb('#102030'), [0x10, 0x20, 0x30]);
  assert.deepEqual(pluginUtil.s16le(-2), [0xfe, 0xff]);
});

test('plugin shape: transport must be a vendor page, firmware actions are refused', () => {
  assert.match(checkShape({}).problems.join(), /usagePage is required/);
  assert.match(checkShape({ transport: { usagePage: 0x0c } }).problems.join(), /not a vendor-defined page/);
  assert.match(checkShape({ transport: { usagePage: 0xff00 }, actions: [{ id: 'updateFirmware', label: 'Update firmware' }], action() {} }).problems.join(), /forbidden/);
  assert.match(checkShape({ transport: { usagePage: 0xff00 }, settings: [{ key: 'x', label: 'X', kind: 'toggle', default: false }] }).problems.join(), /no apply/);
  assert.match(checkShape({ transport: { usagePage: 0xff00 }, frobnicate() {} }).problems.join(), /unknown hook/);
  assert.ok(checkShape({ transport: { usagePage: 0xff00 } }).shape);
});

test('sandbox: no require, no process, no eval, runaway loops are stopped', async () => {
  const p = instantiate(`module.exports = { transport: { usagePage: 0xff00 },
    read() { return [typeof require, typeof process, typeof globalThis.process]; },
    connect() { return (function () { try { return eval('1+1'); } catch (e) { return 'blocked'; } })(); },
    disconnect() { for (;;) {} } };`, 't.js');
  assert.equal(JSON.stringify(await p.call('read')), JSON.stringify(['undefined', 'undefined', 'undefined']));
  assert.equal(await p.call('connect'), 'blocked');
  await assert.rejects(p.call('disconnect'), /timed out|Script execution/);
  assert.throws(() => instantiate('module.exports = {', 'bad.js'), /bad\.js/);
});

test('every hook in the SDK types exists in the host contract', () => {
  const dts = readFileSync(join(root, 'sdk', 'periphy-driver.d.ts'), 'utf8');
  for (const h of PLUGIN_HOOKS) assert.match(dts, new RegExp(`\\b${h}\\?\\(dev: Device`), h);
});

test('the driver template evaluates and declares a valid shape', () => {
  const p = instantiate(readFileSync(join(root, 'sdk', 'driver-template.js'), 'utf8'), 'driver-template.js');
  assert.equal(p.shape.transport.usagePage, 0xff00);
  assert.ok(p.shape.hooks.includes('apply'));
});

const iface = (usagePage: number, n: number): HidInterfaceInfo => ({ vendorId: 0x1234, productId: 1, path: `p${n}`, interface: n, usagePage, usage: 1 });

test('plugin interface picking never returns generic desktop or consumer control', () => {
  const ifaces = [iface(0x01, 0), iface(0x0c, 1), iface(0xff00, 2), iface(0xff01, 3)];
  assert.equal(pickPluginInterface({ usagePage: 0xff00 }, ifaces)?.path, 'p2');
  assert.equal(pickPluginInterface({ usagePage: 0x0c }, ifaces), null);
  assert.equal(pickPluginInterface({ usagePage: 0xff01, denyUsagePages: [0xff01] }, ifaces), null);
  assert.equal(pickPluginInterface({ usagePage: 0xff02 }, ifaces), null);
});

class FakeHid implements RawHid {
  writes: number[][] = [];
  private onData: ((b: Buffer) => void) | null = null;
  async write(d: number[] | Buffer) { const a = Array.from(d); this.writes.push(a); if (a[1] === 0xb0) setTimeout(() => this.onData?.(Buffer.from([0xb0, 1, 77, 0])), 1); return a.length; }
  async sendFeatureReport(d: number[] | Buffer) { this.writes.push(Array.from(d)); return 1; }
  async getFeatureReport(_id: number, len: number) { return Buffer.alloc(len, 7); }
  on(ev: string, l: (x: never) => void) { if (ev === 'data') this.onData = l as (b: Buffer) => void; return this; }
  close() { /* nothing */ }
}

const SCRIPT = `module.exports = {
  transport: { usagePage: 0xff00 },
  settings: [{ key: 'lightBar', label: 'Light bar', kind: 'toggle', default: true }],
  actions: [{ id: 'reset', label: 'Reset' }],
  async read(dev) { const r = await dev.hid.request([0, 0xb0], { match: [0xb0] }); if (r) dev.emit.status({ battery: r[2], connection: 'wireless' }); },
  async apply(dev, key, value) { if (key === 'lightBar') await dev.hid.write([0, 0x30, value ? 1 : 0]); if (key === 'sidetone') await dev.hid.write([0, 0x39, value]); },
  async action(dev, id) { await dev.hid.write([0, 0x7f]); }
};`;

function makeDriver(experimental: { on: boolean }, fake: FakeHid, vendorId = 0x1234) {
  const manifest = {
    schema: 'tonedeck.device/1', id: 'test-headset', name: 'Test Headset', vendor: 'Acme', category: 'headset', imageKey: 'headset-over-ear',
    usb: [{ vendorId, productId: 1 }], support: 'experimental', driver: { type: 'script', file: 'driver.js' }, maintainers: [], sources: [],
    features: [{ id: 'headset.sidetone', params: { max: 10 } }]
  } as unknown as PackManifest;
  const shape = instantiate(SCRIPT, 'driver.js').shape;
  const hw: DetectedHardware = { key: 'k', vendorId, productId: 1, serial: '', product: 'Test', interfaces: [iface(0x0c, 0), iface(0xff00, 3)] };
  return new ScriptDriver({ manifest, code: SCRIPT, file: 'driver.js', shape }, hw,
    { experimental: () => experimental.on, vendorWritesAllowed: () => true, log: () => undefined }, async (path) => { assert.equal(path, 'p3'); return fake; });
}

test('script driver: reads without Experimental mode, holds setting writes back until it is on', async () => {
  const exp = { on: false };
  const fake = new FakeHid();
  const d = makeDriver(exp, fake);
  assert.ok(d.describe().some((x) => x.key === 'sidetone'), 'feature template expanded');
  assert.ok(d.describe().some((x) => x.key === 'lightBar'), 'custom setting');
  assert.ok(d.describe().some((x) => x.key === 'action:reset'), 'action');
  await d.connect();
  assert.equal(d.peekStatus().battery, 77, 'status query ran in read()');
  const held = await d.setSetting('lightBar', false);
  assert.equal(held.deferred, true);
  assert.equal(fake.writes.filter((w) => w[1] === 0x30).length, 0, 'nothing written without Experimental mode');
  exp.on = true;
  const sent = await d.setSetting('sidetone', 99);
  assert.equal(sent.ok, true);
  assert.deepEqual(fake.writes.at(-1), [0, 0x39, 10], 'value clamped by the descriptor before reaching the script');
  assert.equal((await d.runAction('reset')).ok, true);
  assert.deepEqual(fake.writes.at(-1), [0, 0x7f]);
  await d.disconnect();
});

test('script driver: gated vendors (Razer) are refused without the opt-in', async () => {
  const fake = new FakeHid();
  const manifestVendor = 0x1532;
  const d = makeDriver({ on: true }, fake, manifestVendor);
  (d as unknown as { ctx: { vendorWritesAllowed: () => boolean } }).ctx.vendorWritesAllowed = () => false;
  await assert.rejects(d.connect(), /Razer device writes are disabled/);
});

test('broker: the Razer gate also blocks writes made during status queries', async () => {
  const fake = new FakeHid();
  const b = new HidBroker({ vendorId: 0x1532, verified: true, experimental: () => true, vendorWritesAllowed: () => false }, async () => fake);
  await b.open({ usagePage: 0xff00 }, [iface(0xff00, 0)]);
  b.phase = 'query';
  await assert.rejects(b.write([0, 0xb0]), /Razer device writes are disabled/);
  await assert.rejects(b.sendFeature([0, 0x01]), /Razer device writes are disabled/);
  assert.deepEqual(fake.writes, [], 'nothing reached the device');

  const allowed = new HidBroker({ vendorId: 0x1532, verified: true, experimental: () => true, vendorWritesAllowed: () => true }, async () => fake);
  await allowed.open({ usagePage: 0xff00 }, [iface(0xff00, 0)]);
  allowed.phase = 'query';
  await allowed.write([0, 0xb0]);
  assert.deepEqual(fake.writes, [[0, 0xb0]], 'an opt-in still lets status reads talk to the device');
});

test('broker refuses non-byte values and oversize reports', async () => {
  const b = new HidBroker({ vendorId: 1, verified: true, experimental: () => true }, async () => new FakeHid());
  await b.open({ usagePage: 0xff00 }, [iface(0xff00, 0)]);
  await assert.rejects(b.write([0, 256]), /not a byte/);
  await assert.rejects(b.write(new Array(2000).fill(0)), /bytes/);
});

test('sandbox: no path from the script back to the host realm (process stays unreachable)', async () => {
  const probes = `
    const tries = {
      thisCtor: () => this.constructor.constructor('return process')(),
      moduleCtor: () => module.constructor.constructor('return process')(),
      consoleCtor: () => console.log.constructor('return process')(),
      devCtor: (dev) => dev.hid.write.constructor('return process')(),
      utilCtor: (dev) => dev.util.hex.constructor('return process')(),
      protoOfDev: (dev) => Object.getPrototypeOf(dev).constructor.constructor('return process')()
    };
    module.exports = {
      transport: { usagePage: 0xff00 },
      async read(dev) {
        const out = {};
        for (const [k, f] of Object.entries(tries)) { try { const p = f(dev); out[k] = typeof p === 'object' && p && typeof p.pid === 'number' ? 'ESCAPED' : 'blocked'; } catch (e) { out[k] = 'blocked'; } }
        try { await dev.hid.write([0, 1]); } catch (e) { try { out.errCtor = typeof e.constructor.constructor('return process')() === 'object' ? 'ESCAPED' : 'blocked'; } catch (x) { out.errCtor = 'blocked'; } }
        const got = await dev.hid.getFeature(1, 4);
        try { out.bufCtor = typeof got.constructor.constructor('return process')() === 'object' ? 'ESCAPED' : 'blocked'; } catch (x) { out.bufCtor = 'blocked'; }
        out.typeofProcess = typeof process; out.typeofRequire = typeof require;
        return JSON.stringify(out);
      }
    };`;
  const host = { ...NO_DEVICE, getFeature: async () => [1, 2, 3, 4] };
  const p = instantiate(probes, 'probe.js', host);
  const out = JSON.parse(String(await p.call('read')));
  for (const [k, v] of Object.entries(out)) if (k !== 'typeofProcess' && k !== 'typeofRequire') assert.equal(v, 'blocked', k);
  assert.equal(out.typeofProcess, 'undefined');
  assert.equal(out.typeofRequire, 'undefined');
});

test('loader: a user script pack is not evaluated unless user scripts are allowed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'td-script-'));
  const pack = join(dir, 'acme', 'boom');
  mkdirSync(pack, { recursive: true });
  writeFileSync(join(pack, 'device.json'), JSON.stringify({ schema: 'tonedeck.device/1', id: 'boom', name: 'Boom', vendor: 'Acme', category: 'mouse', imageKey: 'mouse',
    usb: [{ vendorId: '0x1234', productId: '0x0001' }], support: 'experimental', driver: { type: 'script', file: 'driver.js' }, maintainers: ['x'], sources: [] }));
  // Top-level code that would run on evaluation.
  writeFileSync(join(pack, 'driver.js'), "globalThis.__ran = true; throw new Error('EVALUATED');");
  const off = loadPacks(dir, 'user');
  assert.equal(off.rejected.length, 0, 'not evaluated, so not rejected for throwing');
  assert.equal(off.packs[0].scriptBlocked, true);
  const on = loadPacks(dir, 'user', { runUserScripts: true });
  assert.match(on.rejected[0].reason, /EVALUATED/);
  rmSync(dir, { recursive: true, force: true });
});
