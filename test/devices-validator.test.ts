// scripts/validate-devices.mjs on good and bad fixture packs, and the scaffolder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const REF = join(root, 'devices', 'steelseries', 'arctis-nova-3x-wireless');
const tmps: string[] = [];
after(() => { for (const t of tmps) rmSync(t, { recursive: true, force: true }); });

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

function fixture(mutate?: (dir: string, dev: Json, proto: Json) => void): string {
  const base = mkdtempSync(join(tmpdir(), 'td-dev-'));
  tmps.push(base);
  const dir = join(base, 'steelseries', 'arctis-nova-3x-wireless');
  mkdirSync(dir, { recursive: true });
  for (const f of ['device.json', 'protocol.json', 'README.md']) cpSync(join(REF, f), join(dir, f));
  if (mutate) {
    const dev = JSON.parse(readFileSync(join(dir, 'device.json'), 'utf8'));
    const proto = JSON.parse(readFileSync(join(dir, 'protocol.json'), 'utf8'));
    mutate(dir, dev, proto);
    writeFileSync(join(dir, 'device.json'), JSON.stringify(dev, null, 2));
    if (existsSync(join(dir, 'protocol.json'))) writeFileSync(join(dir, 'protocol.json'), JSON.stringify(proto, null, 2));
  }
  return base;
}
function run(base: string, ...extra: string[]) {
  const r = spawnSync(process.execPath, [join(root, 'scripts', 'validate-devices.mjs'), '--root', base, ...extra], { encoding: 'utf8', cwd: root });
  return { code: r.status, out: r.stdout + r.stderr };
}

test('the shipped devices/ folder is valid', () => {
  const r = run(join(root, 'devices'));
  assert.equal(r.code, 0, r.out);
});

test('good fixture passes', () => {
  const r = run(fixture());
  assert.equal(r.code, 0, r.out);
});

test('SignalRGB sources are rejected', () => {
  const r = run(fixture((_d, dev) => { dev.sources = [{ title: 'SignalRGB plugin', url: 'https://signalrgb.com', license: 'none' }]; }));
  assert.equal(r.code, 1);
  assert.match(r.out, /SignalRGB is a prohibited source/);
});

test('--strict turns warnings into failures', () => {
  const base = fixture((dir) => {
    writeFileSync(join(dir, 'README.md'), `${readFileSync(join(dir, 'README.md'), 'utf8')}\nTODO: still editing\n`);
  });
  const strict = run(base, '--strict');
  assert.equal(strict.code, 1);
  assert.match(strict.out, /--strict treats warnings as errors/);
  assert.equal(run(base).code, 0);
});

const bad: Array<[string, (d: string, dev: Json, p: Json) => void, RegExp]> = [
  ['id differs from folder', (_d, dev) => { dev.id = 'something-else'; }, /folder is/],
  ['sources empty for experimental', (_d, dev) => { dev.sources = []; }, /"sources" is empty/],
  ['unknown field is rejected by the schema', (_d, dev) => { dev.colour = 'red'; }, /unknown field "colour"/],
  ['byte out of range', (_d, _v, p) => { p.settings[0].write[0].bytes[0] = 300; }, /out of range/],
  ['query expects missing parser', (_d, _v, p) => { p.queries[0].expect = ['nope']; }, /parser "nope"/],
  ['parser offset outside reportLength', (_d, _v, p) => { p.parsers[0].fields[0].offset = 200; }, /outside reportLength/],
  ['duplicate setting key', (_d, _v, p) => { p.settings.push({ ...p.settings[0] }); }, /duplicate setting key/],
  ['write to consumer control page', (_d, _v, p) => { p.transport.usagePage = 0x0c; }, /forbidden/],
  ['write to generic desktop page', (_d, _v, p) => { p.transport.usagePage = 0x01; }, /forbidden/],
  ['transport without a usage page', (_d, _v, p) => { delete p.transport.usagePage; }, /usagePage is missing/],
  ['transport on a non-vendor page', (_d, _v, p) => { p.transport.usagePage = 0x0b; }, /not a vendor-defined page/],
  ['several vendor pages without denyUsagePages', (_d, dev, p) => { dev.usb[1].usagePage = '0xff01'; delete p.transport.denyUsagePages; }, /denyUsagePages is missing/],
  ['firmware action', (_d, _v, p) => { p.actions = [...(p.actions ?? []), { id: 'updateFirmware', label: 'Update', write: [{ bytes: [1] }] }]; }, /forbidden/],
  ['README missing', (d) => { rmSync(join(d, 'README.md')); }, /README.md is missing/],
  ['protocol file missing', (d) => { rmSync(join(d, 'protocol.json')); }, /does not exist/]
];
for (const [name, mutate, re] of bad) {
  test(`bad fixture: ${name}`, () => {
    const base = fixture((d, dev, p) => { mutate(d, dev, p); });
    const r = run(base);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, re);
  });
}

function addCopy(base: string, vendorDir: string, modelDir: string, edit?: (dev: Json) => void) {
  const dir2 = join(base, vendorDir, modelDir);
  mkdirSync(dir2, { recursive: true });
  for (const f of ['device.json', 'protocol.json', 'README.md']) cpSync(join(REF, f), join(dir2, f));
  const dev = JSON.parse(readFileSync(join(dir2, 'device.json'), 'utf8'));
  edit?.(dev);
  writeFileSync(join(dir2, 'device.json'), JSON.stringify(dev));
}

test('duplicate USB id across packs is an error', () => {
  const base = fixture();
  addCopy(base, 'acme', 'clone', (dev) => { dev.id = 'clone'; dev.vendor = 'Acme'; });
  const r = run(base);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /already claimed/);
});

test('duplicate pack id across vendors is an error', () => {
  const base = fixture();
  addCopy(base, 'acme', 'arctis-nova-3x-wireless', (dev) => { dev.vendor = 'Acme'; });
  const r = run(base);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /duplicate pack id/);
});

test('--index writes README.md', () => {
  const base = fixture();
  const r = run(base, '--index');
  assert.equal(r.code, 0, r.out);
  assert.match(readFileSync(join(base, 'README.md'), 'utf8'), /Arctis Nova 3X Wireless/);
});

test('new-device scaffolds a pack that validates', () => {
  const base = mkdtempSync(join(tmpdir(), 'td-new-'));
  tmps.push(base);
  const r = spawnSync(process.execPath, [join(root, 'scripts', 'new-device.mjs'), '--root', base, '--vendor', 'Acme Audio', '--model', 'Boom 1', '--category', 'headset', '--vid', '0x1234', '--pid', '0x5678'], { encoding: 'utf8', input: '' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const v = run(base);
  assert.equal(v.code, 0, v.out);
});
