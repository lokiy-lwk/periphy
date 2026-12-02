// Device pack catalogue: generation determinism/schema, install from a fake fetch,
// unsafe input rejection, hash-based update detection, rollback and uninstall.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import {
  buildPackCatalog, catalogBaseUrl, contentHashOf, exportPack, hashPackDir, installPack, parseCatalog,
  readCatalogFile, serializeCatalog, uninstallUserPack, CatalogService,
  type FetchLike
} from '../src/main/devices/catalog';
import { loadPacks } from '../src/main/devices/packs/load';
import type { CatalogPack, PackCatalog } from '../src/shared/catalog';

const ROOT = process.cwd();
const SCHEMA = JSON.parse(readFileSync(join(ROOT, 'schemas', 'pack-catalog.schema.json'), 'utf8'));
const MAXWELL = join(ROOT, 'devices', 'audeze', 'maxwell');
const CATALOG_URL = 'https://cdn.test/packs/catalog.json';
const BASE_URL = catalogBaseUrl(CATALOG_URL);

const tmps: string[] = [];
after(() => { for (const t of tmps) rmSync(t, { recursive: true, force: true }); });

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), `td-${prefix}-`));
  tmps.push(dir);
  return dir;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** A minimal valid builtin-driver pack ("acme/<model>"). */
function writeBuiltinPack(root: string, vendor: string, model: string, productId: string, support = 'experimental'): string {
  const dir = join(root, vendor, model);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'device.json'), JSON.stringify({
    schema: 'tonedeck.device/1',
    id: model,
    name: `Test ${model}`,
    vendor: 'Acme',
    category: 'headset',
    imageKey: 'headset-over-ear',
    usb: [{ vendorId: '0x1abc', productId }],
    support,
    driver: { type: 'builtin', id: 'builtin:usb-audio' },
    maintainers: ['tester'],
    sources: [{ title: 'Vendor datasheet', url: 'https://example.test/doc' }],
    tested: []
  }, null, 2));
  writeFileSync(join(dir, 'README.md'), '# pack\n');
  return dir;
}

function writeScriptPack(root: string, vendor: string, model: string): string {
  const dir = writeBuiltinPack(root, vendor, model, '0x0007');
  const manifest = JSON.parse(readFileSync(join(dir, 'device.json'), 'utf8'));
  manifest.driver = { type: 'script', file: 'driver.js' };
  writeFileSync(join(dir, 'device.json'), JSON.stringify(manifest, null, 2));
  writeFileSync(join(dir, 'driver.js'), 'module.exports = { transport: { usagePage: 0xff00 }, settings: [], actions: [] };\n');
  return dir;
}

/** Copy the real Audeze Maxwell pack (valid protocol) and optionally break its transport. */
function writeProtocolPack(root: string, vendor: string, unsafeUsagePage: boolean): string {
  const dir = join(root, vendor, 'maxwell');
  mkdirSync(dir, { recursive: true });
  cpSync(join(MAXWELL, 'device.json'), join(dir, 'device.json'));
  const proto = JSON.parse(readFileSync(join(MAXWELL, 'protocol.json'), 'utf8'));
  if (unsafeUsagePage) proto.transport.usagePage = 0x01;
  writeFileSync(join(dir, 'protocol.json'), JSON.stringify(proto, null, 2));
  cpSync(join(MAXWELL, 'README.md'), join(dir, 'README.md'));
  return dir;
}

interface FakeNet { calls: string[]; map: Map<string, Uint8Array> }

/** Serve a generated catalogue and all of its pack files from memory. */
function fakeNet(sourceRoot: string, catalog: PackCatalog): FakeNet {
  const net: FakeNet = { calls: [], map: new Map() };
  net.map.set(CATALOG_URL, Buffer.from(serializeCatalog(catalog)));
  for (const pack of catalog.packs) {
    for (const file of pack.files) {
      const url = new URL(`${pack.path}/${file.name}`, BASE_URL).toString();
      net.map.set(url, readFileSync(join(sourceRoot, ...pack.path.split('/'), ...file.name.split('/'))));
    }
  }
  return net;
}

const fakeFetch = (net: FakeNet): FetchLike => async (url) => {
  net.calls.push(url);
  const bytes = net.map.get(url);
  if (!bytes) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  };
};

const entry = (catalog: PackCatalog, path: string): CatalogPack => {
  const pack = catalog.packs.find((p) => p.path === path);
  assert.ok(pack, `missing pack ${path}`);
  return pack;
};

// ---- generation -----------------------------------------------------------------------------

test('catalogue generation is deterministic and matches the schema', () => {
  const root = temp('cat-build');
  writeBuiltinPack(root, 'acme', 'one', '0x0001');
  const protocolDir = join(root, 'acme', 'maxwell');
  mkdirSync(protocolDir, { recursive: true });
  cpSync(join(MAXWELL, 'device.json'), join(protocolDir, 'device.json'));
  cpSync(join(MAXWELL, 'protocol.json'), join(protocolDir, 'protocol.json'));

  const generatedAt = '2026-01-01T00:00:00.000Z';
  const first = buildPackCatalog(root, { generatedAt });
  assert.deepEqual(first.warnings, []);
  assert.equal(first.catalog.packs.length, 2);
  assert.deepEqual(first.catalog.packs.map((p) => p.path), ['acme/maxwell', 'acme/one']);

  const validate = new Ajv2020({ allErrors: true, strict: false }).compile(SCHEMA);
  assert.equal(validate(first.catalog), true, JSON.stringify(validate.errors));

  const text = serializeCatalog(first.catalog);
  assert.equal(serializeCatalog(buildPackCatalog(root, { generatedAt }).catalog), text, 'same inputs must give identical bytes');
  assert.ok(text.endsWith('\n'));

  const maxwell = entry(first.catalog, 'acme/maxwell');
  assert.equal(maxwell.driver.type, 'protocol');
  assert.equal(maxwell.contentHash, contentHashOf(maxwell.files));
  assert.deepEqual(maxwell.files.map((f) => f.name), [...maxwell.files.map((f) => f.name)].sort());
  assert.ok(maxwell.files.some((f) => f.name === 'device.json'));
  assert.ok(maxwell.usb.length > 0);

  // Rewriting a file with identical bytes must not change the catalogue.
  writeFileSync(join(root, 'acme', 'one', 'README.md'), '# pack\n');
  assert.equal(serializeCatalog(buildPackCatalog(root, { generatedAt }).catalog), text);

  // The bundled catalogue in the repo is itself valid and current-shaped.
  const bundled = readCatalogFile(join(ROOT, 'devices', 'catalog.json'));
  assert.ok(bundled.packs.length >= 312);
  assert.equal(validate(bundled), true, JSON.stringify(validate.errors));
});

// ---- parsing untrusted catalogues ------------------------------------------------------------

test('catalogue parser rejects traversal, unknown files, tampering and duplicates', () => {
  const root = temp('cat-parse');
  writeBuiltinPack(root, 'acme', 'one', '0x0001');
  const catalog = buildPackCatalog(root, { generatedAt: '2026-01-01T00:00:00.000Z' }).catalog;
  const good = catalog.packs[0];

  assert.throws(() => parseCatalog({ ...catalog, schema: 'tonedeck.pack-catalog/2' }), /schema/);

  const traversal = clone(catalog);
  traversal.packs[0].path = '../evil';
  assert.throws(() => parseCatalog(traversal), /path/);

  const absoluteFile = clone(catalog);
  absoluteFile.packs[0].files[0].name = '/etc/passwd';
  assert.throws(() => parseCatalog(absoluteFile), /file name/);

  const dotdotFile = clone(catalog);
  dotdotFile.packs[0].files[0].name = 'assets/../../escape.json';
  assert.throws(() => parseCatalog(dotdotFile), /file name/);

  const executable = clone(catalog);
  executable.packs[0].files.push({ name: 'payload.exe', sha256: 'a'.repeat(64), size: 1 });
  executable.packs[0].contentHash = contentHashOf(executable.packs[0].files);
  assert.throws(() => parseCatalog(executable), /file type/);

  const oversized = clone(catalog);
  oversized.packs[0].files[0].size = 64 * 1024 * 1024;
  assert.throws(() => parseCatalog(oversized), /size/);

  const tampered = clone(catalog);
  tampered.packs[0].files[0].sha256 = 'b'.repeat(64);
  assert.throws(() => parseCatalog(tampered), /contentHash/);

  const duplicateId = clone(catalog);
  duplicateId.packs.push({ ...clone(good), path: 'other/one' });
  assert.throws(() => parseCatalog(duplicateId), /duplicate pack id/);

  const duplicatePath = clone(catalog);
  duplicatePath.packs.push(clone(good));
  assert.throws(() => parseCatalog(duplicatePath), /twice/);
});

// ---- install ---------------------------------------------------------------------------------

test('install downloads and verifies a pack, then rejects a script pack without opt-in', async () => {
  const source = temp('cat-src');
  writeBuiltinPack(source, 'acme', 'one', '0x0001');
  writeScriptPack(source, 'acme', 'scripted');
  const catalog = buildPackCatalog(source, { generatedAt: '2026-01-01T00:00:00.000Z' }).catalog;
  const net = fakeNet(source, catalog);
  const userRoot = temp('cat-user');

  const result = await installPack({ pack: entry(catalog, 'acme/one'), baseUrl: CATALOG_URL, userRoot, fetchImpl: fakeFetch(net) });
  assert.equal(result.ok, true, result.error);
  assert.equal(readFileSync(join(userRoot, 'acme', 'one', 'README.md'), 'utf8'), '# pack\n');
  const loaded = loadPacks(userRoot, 'user');
  assert.equal(loaded.rejected.length, 0);
  assert.deepEqual(loaded.packs.map((p) => p.id), ['one']);
  assert.equal(loaded.packs[0].manifest.vendor, 'Acme');

  const callsBefore = net.calls.length;
  const scripted = await installPack({ pack: entry(catalog, 'acme/scripted'), baseUrl: CATALOG_URL, userRoot, fetchImpl: fakeFetch(net) });
  assert.equal(scripted.ok, false);
  assert.match(scripted.error ?? '', /script/i);
  assert.equal(net.calls.length, callsBefore, 'a refused pack must not download anything');
  assert.equal(existsSync(join(userRoot, 'acme', 'scripted')), false);

  const allowed = await installPack({ pack: entry(catalog, 'acme/scripted'), baseUrl: CATALOG_URL, userRoot, allowScripts: true, fetchImpl: fakeFetch(net) });
  assert.equal(allowed.ok, true, allowed.error);

  // The manager refuses to register user script packs while user scripts are off;
  // the library must still report what is installed on disk.
  const userData = temp('cat-user-off');
  const view = new CatalogService({
    userData,
    bundledRoot: join(userData, 'bundled'),
    bundledCatalogFile: join(userData, 'bundled', 'catalog.json'),
    userRoot,
    installed: () => []
  }).view();
  assert.equal(view.extraInstalled.some((p) => p.path === 'acme/scripted' && p.origin === 'user'), true);
});

test('install refuses tampered downloads and leaves the installed pack alone', async () => {
  const source = temp('cat-src2');
  const dir = writeBuiltinPack(source, 'acme', 'one', '0x0001');
  const catalog = buildPackCatalog(source, { generatedAt: '2026-01-01T00:00:00.000Z' }).catalog;
  const net = fakeNet(source, catalog);
  const userRoot = temp('cat-user2');
  const first = await installPack({ pack: entry(catalog, 'acme/one'), baseUrl: CATALOG_URL, userRoot, fetchImpl: fakeFetch(net) });
  assert.equal(first.ok, true, first.error);
  const before = readFileSync(join(userRoot, 'acme', 'one', 'device.json'), 'utf8');

  // Corrupt one served file (same length, different bytes): the checksum must stop the install.
  const url = new URL('acme/one/device.json', BASE_URL).toString();
  const tampered = Buffer.from(net.map.get(url)!);
  tampered[0] = tampered[0] ^ 0xff;
  net.map.set(url, tampered);
  const second = await installPack({ pack: entry(catalog, 'acme/one'), baseUrl: CATALOG_URL, userRoot, fetchImpl: fakeFetch(net) });
  assert.equal(second.ok, false);
  assert.match(second.error ?? '', /checksum/);
  assert.equal(readFileSync(join(userRoot, 'acme', 'one', 'device.json'), 'utf8'), before);
  assert.equal(existsSync(join(userRoot, '.backups')), false);
  assert.equal(readFileSync(join(dir, 'device.json'), 'utf8').length > 0, true);
});

test('a pack that fails the real loader is not installed (rollback)', async () => {
  const userRoot = temp('cat-user3');
  const goodSource = temp('cat-good');
  writeBuiltinPack(goodSource, 'acme', 'maxwell', '0x0001');
  const goodCatalog = buildPackCatalog(goodSource, { generatedAt: '2026-01-01T00:00:00.000Z' }).catalog;
  const good = await installPack({ pack: entry(goodCatalog, 'acme/maxwell'), baseUrl: CATALOG_URL, userRoot, fetchImpl: fakeFetch(fakeNet(goodSource, goodCatalog)) });
  assert.equal(good.ok, true, good.error);
  const before = hashPackDir(join(userRoot, 'acme', 'maxwell')).contentHash;

  const badSource = temp('cat-bad');
  writeProtocolPack(badSource, 'acme', true);
  const badCatalog = buildPackCatalog(badSource, { generatedAt: '2026-01-01T00:00:00.000Z' }).catalog;
  const bad = await installPack({ pack: entry(badCatalog, 'acme/maxwell'), baseUrl: CATALOG_URL, userRoot, fetchImpl: fakeFetch(fakeNet(badSource, badCatalog)) });
  assert.equal(bad.ok, false);
  assert.match(bad.error ?? '', /usagePage|forbidden/i);
  assert.equal(hashPackDir(join(userRoot, 'acme', 'maxwell')).contentHash, before, 'the previous pack must survive a failed update');
  assert.equal(existsSync(join(userRoot, '.backups')), false);
});

// ---- updates and uninstall -------------------------------------------------------------------

test('update detection compares content hashes, and uninstall keeps the other packs', async () => {
  const source = temp('cat-src4');
  writeBuiltinPack(source, 'acme', 'one', '0x0001');
  writeBuiltinPack(source, 'acme', 'two', '0x0002');
  const catalog = buildPackCatalog(source, { generatedAt: '2026-01-01T00:00:00.000Z' }).catalog;
  const net = fakeNet(source, catalog);
  const userRoot = temp('cat-user4');
  const userData = temp('cat-data');
  const fetchImpl = fakeFetch(net);
  const installed = () => loadPacks(userRoot, 'user').packs.map((p) => ({
    id: p.id, dir: p.dir, origin: 'user' as const,
    name: p.manifest.name, vendor: p.manifest.vendor, category: p.manifest.category, support: p.manifest.support
  }));
  let reloads = 0;
  const service = new CatalogService({
    userData,
    bundledRoot: join(userData, 'bundled'),
    bundledCatalogFile: join(userData, 'bundled', 'catalog.json'),
    userRoot,
    installed,
    reload: () => { reloads += 1; },
    fetchImpl,
    now: () => 1_700_000_000_000
  });

  let view = await service.refresh(CATALOG_URL);
  assert.equal(view.remoteError, null);
  assert.equal(view.entries.length, 2);
  const one = view.entries.find((e) => e.pack.path === 'acme/one');
  assert.ok(one);
  assert.equal(one.installed, null);

  const installedOne = await service.install('acme/one');
  assert.equal(installedOne.ok, true, installedOne.error);
  assert.equal(reloads, 1);
  view = installedOne.view!;
  assert.equal(view.entries.find((e) => e.pack.path === 'acme/one')?.installed, 'user');
  assert.equal(view.entries.find((e) => e.pack.path === 'acme/one')?.updateAvailable, false);

  // The upstream pack changes: same path, different bytes.
  writeBuiltinPack(source, 'acme', 'one', '0x0001', 'verified');
  const updatedCatalog = buildPackCatalog(source, { generatedAt: '2026-01-02T00:00:00.000Z' }).catalog;
  const updatedNet = fakeNet(source, updatedCatalog);
  net.map = updatedNet.map;
  net.calls = [];
  const refreshed = await service.refresh();
  assert.equal(refreshed.entries.find((e) => e.pack.path === 'acme/one')?.updateAvailable, true);

  const updated = await service.update('acme/one');
  assert.equal(updated.ok, true, updated.error);
  assert.equal(loadPacks(userRoot, 'user').packs.find((p) => p.id === 'one')?.manifest.support, 'verified');
  assert.equal(updated.view?.entries.find((e) => e.pack.path === 'acme/one')?.updateAvailable, false);
  assert.equal(reloads, 2);

  const second = await service.install('acme/two');
  assert.equal(second.ok, true, second.error);
  const removed = service.uninstall('acme/one');
  assert.equal(removed.ok, true, removed.error);
  assert.equal(existsSync(join(userRoot, 'acme', 'one')), false);
  assert.equal(loadPacks(userRoot, 'user').packs.some((p) => p.id === 'two'), true);
  assert.equal(reloads, 4);

  const bundled = service.uninstall('../etc');
  assert.equal(bundled.ok, false);
  const missing = service.uninstall('acme/one');
  assert.equal(missing.ok, false);

  // Uninstalling a pack written by hand (not via the library) still only moves it.
  writeBuiltinPack(userRoot, 'acme', 'three', '0x0003');
  const loose = uninstallUserPack(userRoot, 'acme/three');
  assert.equal(loose.ok, true, loose.error);
  assert.equal(existsSync(join(userRoot, 'acme', 'three')), false);
});

// ---- export / publish ------------------------------------------------------------------------

test('export copies the pack and publish adds a pull-request description', () => {
  const source = temp('cat-src5');
  const packDir = writeBuiltinPack(source, 'acme', 'one', '0x0001');
  const exportRoot = temp('cat-exports');

  const exported = exportPack({ packDir, packPath: 'acme/one', exportRoot, publish: false });
  assert.equal(exported.ok, true, exported.error);
  assert.ok(exported.dir);
  assert.equal(existsSync(join(exported.dir, 'devices', 'acme', 'one', 'device.json')), true);
  assert.equal(existsSync(join(exported.dir, 'PR.md')), false);

  const published = exportPack({ packDir, packPath: 'acme/one', exportRoot, publish: true, now: 1_700_000_000_000 });
  assert.equal(published.ok, true, published.error);
  assert.ok(published.dir && published.dir !== exported.dir, 'a second export must not overwrite the first');
  const pr = readFileSync(join(published.dir, 'PR.md'), 'utf8');
  assert.match(pr, /# Add device pack: Acme Test one/);
  assert.match(pr, /Vendor datasheet/);
  assert.match(pr, /npm run validate:devices/);
  assert.equal(existsSync(join(published.dir, 'devices', 'acme', 'one', 'README.md')), true);

  assert.equal(exportPack({ packDir, packPath: '../x', exportRoot }).ok, false);
});
