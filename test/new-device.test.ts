// Scaffolder: prefills a pack from an exported device report and refuses unsafe/ambiguous reports.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const repo = process.cwd();
const script = join(repo, 'scripts', 'new-device.mjs');
const fixture = join(repo, 'test', 'fixtures', 'device-report-min.json');
const tmps: string[] = [];
after(() => { for (const t of tmps) rmSync(t, { recursive: true, force: true }); });

const temp = (): string => { const d = mkdtempSync(join(tmpdir(), 'periphy-new-device-')); tmps.push(d); return d; };
const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: 'utf8' });
const report = () => JSON.parse(readFileSync(fixture, 'utf8'));

test('--from-report scaffolds identity, transport and README evidence', () => {
  const root = temp();
  const r = run('--from-report', fixture, '--root', root);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const dir = join(root, 'acme', 'test-pad');
  const device = JSON.parse(readFileSync(join(dir, 'device.json'), 'utf8'));
  assert.equal(device.vendor, 'Acme');
  assert.deepEqual(device.usb[0], { vendorId: '0x1234', productId: '0x5678', role: 'device', usagePage: '0xff00', interface: 2 });
  const protocol = JSON.parse(readFileSync(join(dir, 'protocol.json'), 'utf8'));
  assert.deepEqual(protocol.transport, {
    usagePage: 0xff00, usage: 1, interface: 2, reportId: 5, reportLength: 63, method: 'output', responseTimeoutMs: 600, writeGapMs: 15
  });
  assert.match(protocol.notes.join(' '), /Protocol family hint: Test family/);
  assert.match(readFileSync(join(dir, 'README.md'), 'utf8'), /\| 2 \| 0xff00 \| 0x0001 \| 64 \| 0 \| 0x5 \|/);
});

test('--from-report refuses an already supported id unless forced', () => {
  const root = temp();
  const json = report();
  json.alreadySupported = { driver: 'protocol:acme_test', name: 'Test Pad' };
  const file = join(root, 'report.json');
  writeFileSync(file, JSON.stringify(json));
  const refused = run('--from-report', file, '--root', join(root, 'packs'));
  assert.equal(refused.status, 1);
  assert.match(refused.stdout + refused.stderr, /already has a pack/);
  const forced = run('--from-report', file, '--root', join(root, 'packs'), '--force');
  assert.equal(forced.status, 0, forced.stderr + forced.stdout);
});

test('--from-report stops when there is no writable vendor collection', () => {
  const root = temp();
  const json = report();
  delete json.advice.transport;
  json.advice.candidates = [];
  const file = join(root, 'report.json');
  writeFileSync(file, JSON.stringify(json));
  const r = run('--from-report', file, '--root', join(root, 'packs'));
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /no writable vendor-defined HID collection/);
});

test('--from-report fails on a missing report folder', () => {
  const r = run('--from-report', join(temp(), 'missing'), '--root', temp());
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /No device-report\.json/);
});
