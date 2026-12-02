// Device pack catalogue: builds/parses devices/catalog.json, compares installed
// packs by content hash and installs/updates/removes community packs safely.
//
// This module is bundled both by the app (main process) and by
// scripts/catalog-packs.mjs (`npm run catalog:packs`), so it must not import
// Electron, HID or driver modules. Everything a downloaded catalogue or pack
// says is treated as untrusted: paths, names, hashes, sizes and driver kinds
// are checked before anything touches the disk.
import { createHash } from 'node:crypto';
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { DeviceCategory } from '../../shared/types';
import {
  PACK_CATALOG_SCHEMA, PACK_CATALOG_VERSION,
  type CatalogEntry, type CatalogExportResult, type CatalogPack, type CatalogPackDriver, type CatalogPackFile,
  type CatalogResult, type CatalogView, type InstalledOrigin, type InstalledPackInfo, type PackCatalog, type PackSupport
} from '../../shared/catalog';
import { loadPacks, parseManifest, type PackManifest } from './packs/load';
import { JsonFile } from '../store/json-file';

export const CATALOG_FILE = 'catalog.json';

/** Remote catalogue document size limit (JSON text). */
export const MAX_CATALOG_BYTES = 8 * 1024 * 1024;
export const MAX_CATALOG_PACKS = 2000;
export const MAX_PACK_FILES = 64;
export const MAX_FILE_BYTES = 16 * 1024 * 1024;
export const MAX_PACK_BYTES = 48 * 1024 * 1024;
export const DEFAULT_FETCH_TIMEOUT_MS = 10_000;

/**
 * File types a pack may ship. Anything else (executables, libraries, installers)
 * is refused: a device pack is data plus, optionally, one reviewed driver.js.
 */
export const ALLOWED_PACK_EXTENSIONS: readonly string[] = [
  'json', 'md', 'markdown', 'txt', 'js', 'glb', 'gltf', 'bin', 'png', 'jpg', 'jpeg', 'webp', 'svg', 'wav', 'ogg', 'mp3', 'csv', 'yml', 'yaml'
];

const CATEGORIES: DeviceCategory[] = ['headset', 'mouse', 'keyboard', 'microphone', 'controller', 'lighting'];
const SUPPORT_LEVELS: PackSupport[] = ['verified', 'experimental', 'basic'];
const PACK_SEG = /^[a-z0-9][a-z0-9._-]*$/;
const FILE_SEG = /^[A-Za-z0-9._-]+$/;
const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const HEX_ID_RE = /^0x[0-9a-fA-F]{1,4}$/;
const DRIVER_FILE_RE = /^[A-Za-z0-9._-]+\.(json|js)$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/* ------------------------------------------------------------------ hashing */

export function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** True for "vendor/model"-style pack paths: exactly two lower-case segments, no traversal. */
export function isSafePackPath(p: unknown): p is string {
  if (typeof p !== 'string' || p.length > 160) return false;
  const parts = p.split('/');
  return parts.length === 2 && parts.every((s) => PACK_SEG.test(s) && s !== '.' && s !== '..');
}

/** True for a pack-relative file name ("protocol.json", "assets/model.glb"): no absolute/traversal/backslash. */
export function isSafeRelativeFile(name: unknown): name is string {
  if (typeof name !== 'string' || !name || name.length > 200) return false;
  if (name.includes('\\') || name.includes('\0') || name.startsWith('/') || name.includes('://')) return false;
  const parts = name.split('/');
  if (parts.length > 4) return false;
  return parts.every((s) => FILE_SEG.test(s) && s !== '.' && s !== '..');
}

export function hasAllowedExtension(name: string): boolean {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return false;
  return ALLOWED_PACK_EXTENSIONS.includes(name.slice(dot + 1).toLowerCase());
}

function inside(root: string, child: string): boolean {
  const rel = relative(root, child);
  return !!rel && !rel.startsWith('..') && !isAbsolute(rel);
}

/** SHA-256 over the sorted `${fileHash}  ${name}\n` lines: changes whenever any file changes. */
export function contentHashOf(files: CatalogPackFile[]): string {
  const lines = [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).map((f) => `${f.sha256.toLowerCase()}  ${f.name}\n`);
  return sha256(lines.join(''));
}

/**
 * Hash every file of a pack folder. Symlinks, special files, unsafe names and
 * unknown extensions are rejected instead of silently skipped.
 */
export function hashPackDir(dir: string): { files: CatalogPackFile[]; contentHash: string } {
  const files: CatalogPackFile[] = [];
  const walk = (rel: string, depth: number): void => {
    if (depth > 3) throw new Error(`pack folders nest deeper than 3 levels (${dir})`);
    const absDir = rel ? join(dir, rel) : dir;
    for (const name of readdirSync(absDir).sort()) {
      const abs = join(absDir, name);
      const relName = rel ? `${rel}/${name}` : name;
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) throw new Error(`symlinks are not allowed in packs: ${relName}`);
      if (st.isDirectory()) { walk(relName, depth + 1); continue; }
      if (!st.isFile()) throw new Error(`unsupported file type in pack: ${relName}`);
      if (!isSafeRelativeFile(relName)) throw new Error(`unsafe file name in pack: ${relName}`);
      if (!hasAllowedExtension(relName)) throw new Error(`file type not allowed in packs: ${relName}`);
      const bytes = readFileSync(abs);
      files.push({ name: relName, sha256: sha256(bytes), size: bytes.length });
    }
  };
  walk('', 0);
  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { files, contentHash: contentHashOf(files) };
}

/* ------------------------------------------------------- catalogue building */

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function subdirs(dir: string): string[] {
  return readdirSync(dir).filter((n) => { try { return statSync(join(dir, n)).isDirectory(); } catch { return false; } }).sort();
}

function hex(n: number): string {
  return `0x${n.toString(16).padStart(4, '0')}`;
}

export interface BuildCatalogResult { catalog: PackCatalog; warnings: string[] }

/**
 * Walk `<root>/<vendor>/<model>/device.json` and produce a deterministic catalogue.
 * Packs that fail manifest validation are skipped with a warning (the catalogue only
 * advertises packs the app can actually load).
 */
export function buildPackCatalog(root: string, opts: { generatedAt?: string } = {}): BuildCatalogResult {
  const warnings: string[] = [];
  const packs: CatalogPack[] = [];
  if (!existsSync(root)) warnings.push(`pack folder not found: ${root}`);
  else {
    for (const vendorDir of subdirs(root)) {
      for (const packDir of subdirs(join(root, vendorDir))) {
        const dir = join(root, vendorDir, packDir);
        if (!existsSync(join(dir, 'device.json'))) continue;
        try {
          const manifest = parseManifest(readJson(join(dir, 'device.json')), packDir);
          const { files, contentHash } = hashPackDir(dir);
          packs.push({
            path: `${vendorDir}/${packDir}`,
            id: manifest.id,
            vendor: manifest.vendor,
            name: manifest.name,
            category: manifest.category,
            imageKey: manifest.imageKey,
            support: manifest.support,
            usb: manifest.usb.map((u) => ({ vendorId: hex(u.vendorId), productId: hex(u.productId), ...(u.role ? { role: u.role } : {}) })),
            driver: driverOf(manifest),
            tested: Array.isArray(manifest.tested) ? manifest.tested.length : 0,
            files,
            contentHash
          });
        } catch (e) {
          warnings.push(`${vendorDir}/${packDir}: ${message(e)}`);
        }
      }
    }
  }
  packs.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const ids = new Map<string, string>();
  for (const p of packs) {
    const prev = ids.get(p.id);
    if (prev) warnings.push(`duplicate pack id "${p.id}": ${prev} and ${p.path}`);
    else ids.set(p.id, p.path);
  }
  return {
    catalog: { schema: PACK_CATALOG_SCHEMA, version: PACK_CATALOG_VERSION, generatedAt: opts.generatedAt ?? new Date().toISOString(), packs },
    warnings
  };
}

function driverOf(manifest: PackManifest): CatalogPackDriver {
  if (manifest.driver.type === 'builtin') return { type: 'builtin', id: manifest.driver.id };
  return { type: manifest.driver.type, file: manifest.driver.file };
}

/** Stable on-disk form: two-space JSON, LF, trailing newline. */
export function serializeCatalog(catalog: PackCatalog): string {
  return `${JSON.stringify(catalog, null, 2)}\n`;
}

export function emptyCatalog(): PackCatalog {
  return { schema: PACK_CATALOG_SCHEMA, version: PACK_CATALOG_VERSION, generatedAt: new Date(0).toISOString(), packs: [] };
}

/* -------------------------------------------------------- catalogue parsing */

function parseFileEntry(raw: unknown, where: string): CatalogPackFile {
  function bad(m: string): never { throw new Error(`${where}: ${m}`); }
  if (!isObj(raw)) bad('must be an object');
  const name = raw.name;
  if (!isSafeRelativeFile(name)) bad('"name" must be a safe pack-relative file name');
  if (!hasAllowedExtension(name)) bad(`file type not allowed in packs: ${name}`);
  if (typeof raw.sha256 !== 'string' || !HASH_RE.test(raw.sha256)) bad('"sha256" must be a lower-case hex SHA-256');
  if (typeof raw.size !== 'number' || !Number.isInteger(raw.size) || raw.size < 0) bad('"size" must be a non-negative integer');
  if ((raw.size as number) > MAX_FILE_BYTES) bad(`"size" exceeds the ${MAX_FILE_BYTES} byte file limit`);
  return { name, sha256: raw.sha256, size: raw.size as number };
}

function parsePackDriver(raw: unknown, where: string): CatalogPackDriver {
  function bad(m: string): never { throw new Error(`${where}: ${m}`); }
  if (!isObj(raw)) bad('must be an object');
  if (raw.type === 'builtin') {
    if (typeof raw.id !== 'string' || !raw.id) bad('builtin drivers need a non-empty "id"');
    return { type: 'builtin', id: String(raw.id) };
  }
  if (raw.type !== 'protocol' && raw.type !== 'script') bad('"type" must be "protocol", "builtin" or "script"');
  const file = raw.file;
  if (typeof file !== 'string' || !DRIVER_FILE_RE.test(file)) bad('"file" must be a plain file name like "protocol.json" or "driver.js"');
  if (raw.type === 'script' && !file.endsWith('.js')) bad('a script driver must point at a .js file');
  return { type: raw.type, file };
}

function parsePack(raw: unknown, where: string): CatalogPack {
  function bad(m: string): never { throw new Error(`${where}: ${m}`); }
  if (!isObj(raw)) bad('must be an object');
  const path = raw.path;
  if (!isSafePackPath(path)) bad('"path" must be a safe "<vendor>/<model>" path');
  const [modelSeg] = path.split('/').slice(1);
  const id = raw.id;
  if (typeof id !== 'string' || !ID_RE.test(id)) bad('"id" must be lower-case kebab-case');
  if (id !== modelSeg) bad(`"id" (${id}) must equal the folder name in "path" (${modelSeg})`);
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 200) bad('"name" must be a non-empty string');
  if (typeof raw.vendor !== 'string' || !raw.vendor.trim() || raw.vendor.length > 100) bad('"vendor" must be a non-empty string');
  if (!CATEGORIES.includes(raw.category as DeviceCategory)) bad(`"category" must be one of ${CATEGORIES.join(', ')}`);
  if (typeof raw.imageKey !== 'string' || !raw.imageKey) bad('"imageKey" must be a non-empty string');
  if (!SUPPORT_LEVELS.includes(raw.support as PackSupport)) bad(`"support" must be one of ${SUPPORT_LEVELS.join(', ')}`);
  if (!Array.isArray(raw.usb) || raw.usb.length === 0 || raw.usb.length > 64) bad('"usb" must list 1-64 {vendorId, productId} entries');
  const usb = (raw.usb as unknown[]).map((u, i) => {
    if (!isObj(u)) bad(`usb[${i}] must be an object`);
    if (typeof u.vendorId !== 'string' || !HEX_ID_RE.test(u.vendorId)) bad(`usb[${i}].vendorId must be a hex string like "0x1038"`);
    if (typeof u.productId !== 'string' || !HEX_ID_RE.test(u.productId)) bad(`usb[${i}].productId must be a hex string like "0x1234"`);
    return { vendorId: u.vendorId, productId: u.productId, ...(typeof u.role === 'string' ? { role: u.role } : {}) };
  });
  const driver = parsePackDriver(raw.driver, `${where}.driver`);
  if (typeof raw.tested !== 'number' || !Number.isInteger(raw.tested) || raw.tested < 0) bad('"tested" must be a non-negative integer');
  if (!Array.isArray(raw.files) || raw.files.length === 0 || raw.files.length > MAX_PACK_FILES) bad(`"files" must list 1-${MAX_PACK_FILES} files`);
  const files = (raw.files as unknown[]).map((f, i) => parseFileEntry(f, `${where}.files[${i}]`));
  const names = new Set<string>();
  let total = 0;
  for (const f of files) {
    if (names.has(f.name)) bad(`"files" lists ${f.name} twice`);
    names.add(f.name);
    total += f.size;
  }
  if (total > MAX_PACK_BYTES) bad(`pack is larger than the ${MAX_PACK_BYTES} byte limit`);
  if (!names.has('device.json')) bad('"files" must include device.json');
  if (driver.file && !names.has(driver.file)) bad(`driver file ${driver.file} is not listed in "files"`);
  if (typeof raw.contentHash !== 'string' || !HASH_RE.test(raw.contentHash)) bad('"contentHash" must be a hex SHA-256');
  if (contentHashOf(files) !== raw.contentHash) bad('"contentHash" does not match "files" (the entry was edited or corrupted)');
  return {
    path,
    id,
    vendor: raw.vendor,
    name: raw.name,
    category: raw.category as DeviceCategory,
    imageKey: raw.imageKey,
    support: raw.support as PackSupport,
    usb,
    driver,
    tested: raw.tested,
    files,
    contentHash: raw.contentHash
  };
}

/**
 * Parse and validate a catalogue document (bundled or downloaded).
 * Throws on the first structural problem: a catalogue is either trustworthy or refused.
 */
export function parseCatalog(raw: unknown, label = 'catalogue'): PackCatalog {
  function bad(m: string): never { throw new Error(`${label}: ${m}`); }
  if (!isObj(raw)) bad('must be a JSON object');
  if (raw.schema !== PACK_CATALOG_SCHEMA) bad(`"schema" must be "${PACK_CATALOG_SCHEMA}"`);
  if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) bad('"version" must be a positive integer');
  if (typeof raw.generatedAt !== 'string' || Number.isNaN(Date.parse(raw.generatedAt))) bad('"generatedAt" must be an ISO date string');
  if (!Array.isArray(raw.packs)) bad('"packs" must be an array');
  if (raw.packs.length > MAX_CATALOG_PACKS) bad(`"packs" lists more than ${MAX_CATALOG_PACKS} entries`);
  const packs = (raw.packs as unknown[]).map((p, i) => parsePack(p, `${label}: packs[${i}]`));
  const paths = new Set<string>();
  const ids = new Map<string, string>();
  for (const p of packs) {
    if (paths.has(p.path)) bad(`"packs" lists ${p.path} twice`);
    paths.add(p.path);
    const prev = ids.get(p.id);
    if (prev) bad(`duplicate pack id "${p.id}" (${prev} and ${p.path})`);
    ids.set(p.id, p.path);
  }
  packs.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { schema: PACK_CATALOG_SCHEMA, version: raw.version, generatedAt: raw.generatedAt, packs };
}

export function readCatalogFile(file: string): PackCatalog {
  return parseCatalog(readJson(file), file);
}

/* ------------------------------------------------------------------ network */

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  headers?: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
}
/** The subset of the fetch API the library uses (tests pass a fake). */
export type FetchLike = (url: string, init: { signal: AbortSignal; redirect?: 'error' | 'follow' | 'manual'; headers?: Record<string, string> }) => Promise<FetchResponseLike>;

const defaultFetch = (): FetchLike => {
  const f = (globalThis as { fetch?: unknown }).fetch;
  if (typeof f !== 'function') throw new Error('fetch is not available in this runtime');
  return f as unknown as FetchLike;
};

async function download(fetchImpl: FetchLike, url: string, opts: { timeoutMs?: number; maxBytes: number; accept?: string }): Promise<Uint8Array> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(1000, opts.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS));
  try {
    // No redirects: a redirect could downgrade the catalogue (the only trust anchor for the file hashes) to http.
    const res = await fetchImpl(url, { signal: ctrl.signal, redirect: 'error', headers: { accept: opts.accept ?? 'application/octet-stream' } });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const declared = Number(res.headers?.get('content-length') ?? '');
    if (Number.isFinite(declared) && declared > opts.maxBytes) throw new Error(`${url} is larger than the ${opts.maxBytes} byte limit`);
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > opts.maxBytes) throw new Error(`${url} is larger than the ${opts.maxBytes} byte limit`);
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

/** Validate an https catalogue URL and normalise it. */
export function normalizeCatalogUrl(input: string): string {
  const u = new URL(String(input).trim());
  if (u.protocol !== 'https:') throw new Error('the catalogue URL must start with https://');
  if (u.username || u.password) throw new Error('the catalogue URL must not contain credentials');
  return u.toString();
}

/** Base URL pack files are fetched from: the catalogue URL without its file name. */
export function catalogBaseUrl(catalogUrl: string): string {
  const u = new URL(catalogUrl);
  if (u.protocol !== 'https:') throw new Error('the catalogue URL must start with https://');
  u.search = '';
  u.hash = '';
  if (!u.pathname.endsWith('/')) u.pathname = u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1);
  return u.toString();
}

export async function fetchCatalog(url: string, opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {}): Promise<PackCatalog> {
  const normalized = normalizeCatalogUrl(url);
  const bytes = await download(opts.fetchImpl ?? defaultFetch(), normalized, {
    timeoutMs: opts.timeoutMs, maxBytes: MAX_CATALOG_BYTES, accept: 'application/json'
  });
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder().decode(bytes).replace(/^\uFEFF/, '')); } catch { throw new Error('the catalogue is not valid JSON'); }
  return parseCatalog(raw, normalized);
}

/* ------------------------------------------------------------------ install */

export interface InstallPackOptions {
  pack: CatalogPack;
  /** Catalogue URL without the file name (see catalogBaseUrl). */
  baseUrl: string;
  userRoot: string;
  allowScripts?: boolean;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  now?: number;
}

export interface InstallPackResult { ok: boolean; error?: string; dir?: string; backup?: string; contentHash?: string }

const fail = (error: string): InstallPackResult => ({ ok: false, error });

/**
 * Download one catalogue pack into `<userRoot>/<vendor>/<model>`.
 *
 * Download → verify (size, SHA-256, safe names, allowed types) → validate with the
 * real pack loader in a staging folder → move the old pack to `.backups/` and rename
 * the staging folder into place. Any failure leaves the previous pack untouched.
 */
export async function installPack(opts: InstallPackOptions): Promise<InstallPackResult> {
  const { pack } = opts;
  if (!isSafePackPath(pack.path)) return fail(`unsafe pack path: ${String(pack.path)}`);
  if (pack.driver.type === 'script' && !opts.allowScripts) {
    return fail('this pack ships a driver script; installing it needs the explicit "allow scripts" confirmation');
  }
  let base: string;
  try { base = catalogBaseUrl(opts.baseUrl); } catch (e) { return fail(message(e)); }
  const fetchImpl = opts.fetchImpl ?? defaultFetch();
  const userRoot = resolve(opts.userRoot);
  const [vendorSeg, modelSeg] = pack.path.split('/');
  const targetDir = resolve(userRoot, vendorSeg, modelSeg);
  if (!inside(userRoot, targetDir)) return fail(`unsafe pack path: ${pack.path}`);

  // A different folder already claiming this pack id would shadow it in a confusing way.
  const existing = loadPacks(userRoot, 'user');
  const conflict = existing.packs.find((p) => p.manifest.id === pack.id && resolve(p.dir) !== targetDir);
  if (conflict) return fail(`a different pack with id "${pack.id}" is already installed at ${conflict.dir}`);

  const stagingRoot = mkdtempSync(join(ensureDir(join(userRoot, '.staging')), 'pack-'));
  const packRoot = join(stagingRoot, vendorSeg, modelSeg);
  try {
    let total = 0;
    for (const file of pack.files) {
      if (!isSafeRelativeFile(file.name)) throw new Error(`unsafe file name in catalogue: ${String(file.name)}`);
      if (!hasAllowedExtension(file.name)) throw new Error(`file type not allowed in packs: ${file.name}`);
      if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is larger than the ${MAX_FILE_BYTES} byte limit`);
      const url = new URL(`${pack.path}/${file.name}`, base).toString();
      const bytes = await download(fetchImpl, url, { timeoutMs: opts.timeoutMs, maxBytes: MAX_FILE_BYTES });
      if (bytes.byteLength !== file.size) throw new Error(`${file.name}: expected ${file.size} bytes, received ${bytes.byteLength}`);
      if (sha256(bytes) !== file.sha256) throw new Error(`${file.name}: checksum does not match the catalogue`);
      total += bytes.byteLength;
      if (total > MAX_PACK_BYTES) throw new Error(`pack is larger than the ${MAX_PACK_BYTES} byte limit`);
      const dest = join(packRoot, ...file.name.split('/'));
      if (!inside(packRoot, dest)) throw new Error(`unsafe file name in catalogue: ${file.name}`);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, bytes);
    }

    // The real loader is the final authority: it parses device.json, protocol safety
    // (vendor pages only), features and script shape exactly like the app will.
    // The catalogue entry is not trusted on its own: the downloaded device.json decides whether this is a script pack.
    const staged = JSON.parse(readFileSync(join(packRoot, 'device.json'), 'utf8').replace(/^﻿/, '')) as { driver?: { type?: unknown; file?: unknown } };
    const realType = staged.driver?.type;
    if (realType !== pack.driver.type || (pack.driver.file !== undefined && staged.driver?.file !== pack.driver.file)) {
      throw new Error(`the downloaded device.json uses driver "${String(realType)}", but the catalogue said "${pack.driver.type}"`);
    }
    if (realType === 'script' && !opts.allowScripts) throw new Error('this pack ships a driver script; installing it needs the explicit "allow scripts" confirmation');
    const loaded = loadPacks(stagingRoot, 'user', { runUserScripts: realType === 'script' && opts.allowScripts === true });
    if (loaded.rejected.length) throw new Error(loaded.rejected[0].reason);
    if (loaded.packs.length !== 1) throw new Error(`expected one pack, the download contains ${loaded.packs.length}`);
    if (loaded.packs[0].manifest.id !== pack.id) throw new Error(`the downloaded pack calls itself "${loaded.packs[0].manifest.id}", expected "${pack.id}"`);

    const committed = commitPack({ packRoot, targetDir, userRoot, label: `${vendorSeg}-${modelSeg}`, now: opts.now });
    return { ok: true, dir: committed.dir, backup: committed.backup, contentHash: pack.contentHash };
  } catch (e) {
    return fail(message(e));
  } finally {
    rmSync(stagingRoot, { recursive: true, force: true });
  }
}

function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

function stamp(now?: number): string {
  return new Date(now ?? Date.now()).toISOString().replace(/[:.]/g, '-');
}

function commitPack(opts: { packRoot: string; targetDir: string; userRoot: string; label: string; now?: number }): { dir: string; backup?: string } {
  mkdirSync(dirname(opts.targetDir), { recursive: true });
  let backup: string | undefined;
  if (existsSync(opts.targetDir)) {
    backup = join(opts.userRoot, '.backups', `${opts.label}-${stamp(opts.now)}`);
    ensureDir(dirname(backup));
    renameSync(opts.targetDir, backup);
  }
  try {
    renameSync(opts.packRoot, opts.targetDir);
  } catch (e) {
    if (backup) { try { renameSync(backup, opts.targetDir); } catch { /* best effort restore */ } }
    throw e;
  }
  return { dir: opts.targetDir, backup };
}

export interface UninstallResult { ok: boolean; error?: string; backup?: string }

/** Remove a community pack from `<userRoot>` by moving it to `.backups/` (rollback-friendly). */
export function uninstallUserPack(userRoot: string, packPath: string, opts: { now?: number } = {}): UninstallResult {
  if (!isSafePackPath(packPath)) return { ok: false, error: `unsafe pack path: ${String(packPath)}` };
  const root = resolve(userRoot);
  const target = resolve(root, ...packPath.split('/'));
  if (!inside(root, target)) return { ok: false, error: `unsafe pack path: ${packPath}` };
  if (!existsSync(join(target, 'device.json'))) return { ok: false, error: `no installed pack at ${packPath}` };
  try {
    const backup = join(root, '.backups', `uninstalled-${packPath.replace('/', '-')}-${stamp(opts.now)}`);
    ensureDir(dirname(backup));
    renameSync(target, backup);
    return { ok: true, backup };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/* ------------------------------------------------------------- export/publish */

export interface ExportPackOptions {
  packDir: string;
  packPath: string;
  exportRoot: string;
  /** Write PR.md with a pull-request description next to the exported pack. */
  publish?: boolean;
  now?: number;
}

/**
 * Copy an installed pack into `<exportRoot>/<vendor>-<model>/devices/<vendor>/<model>/`
 * so it can be submitted as a pull request. Nothing is uploaded: the caller opens
 * the folder. `publish` also writes a ready-to-paste PR.md.
 */
export function exportPack(opts: ExportPackOptions): CatalogExportResult {
  try {
    if (!isSafePackPath(opts.packPath)) throw new Error(`unsafe pack path: ${String(opts.packPath)}`);
    const { files } = hashPackDir(opts.packDir);
    const manifest = parseManifest(readJson(join(opts.packDir, 'device.json')), opts.packPath.split('/')[1]);
    const slug = opts.packPath.replace('/', '-');
    let dest = join(resolve(opts.exportRoot), slug);
    if (existsSync(dest)) dest = join(resolve(opts.exportRoot), `${slug}-${stamp(opts.now)}`);
    const packDest = join(dest, 'devices', ...opts.packPath.split('/'));
    for (const file of files) {
      const source = join(opts.packDir, ...file.name.split('/'));
      const target = join(packDest, ...file.name.split('/'));
      if (!inside(packDest, target)) throw new Error(`unsafe file name: ${file.name}`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, readFileSync(source));
    }
    const description = pullRequestText(manifest, opts.packPath, files);
    if (opts.publish) writeFileSync(join(dest, 'PR.md'), description);
    return { ok: true, dir: dest, description: opts.publish ? description : undefined, files: files.length };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

function pullRequestText(manifest: PackManifest, packPath: string, files: CatalogPackFile[]): string {
  const usb = manifest.usb.map((u) => `${hex(u.vendorId)}:${hex(u.productId)}${u.role ? ` (${u.role})` : ''}`).join(', ');
  const sources = manifest.sources.length
    ? manifest.sources.map((s) => `- ${s.title}${s.url ? ` — ${s.url}` : ''}${s.license ? ` (${s.license})` : ''}${s.note ? `\n  ${s.note}` : ''}`).join('\n')
    : '- (none listed)';
  return `# Add device pack: ${manifest.vendor} ${manifest.name}

## Summary

- Pack: \`devices/${packPath}\`
- Category: ${manifest.category}
- Support level: ${manifest.support}
- USB IDs: ${usb}
- Driver: ${manifest.driver.type}${manifest.driver.type === 'builtin' ? ` (${manifest.driver.id})` : ` (${manifest.driver.file})`}
- Files: ${files.map((f) => f.name).join(', ')}

## Evidence

${sources}

## Checklist

- [ ] \`npm run validate:devices\` passes
- [ ] \`npm run catalog:packs\` regenerated \`devices/catalog.json\`
- [ ] Only vendor-defined HID usage pages are used (0xff00-0xffff)
- [ ] No firmware, bootloader, DFU or flash commands
- [ ] Settings write mappings have evidence; unconfirmed ones are marked "inferred"
- [ ] Read on real hardware (list OS/firmware when possible)

<!-- Generated by Periphy's device library. Review every line before opening a pull request. -->
`;
}

/* ------------------------------------------------------------------- service */

export interface InstalledRef {
  id: string;
  dir: string;
  origin: InstalledOrigin;
  name: string;
  vendor: string;
  category: DeviceCategory;
  support: PackSupport;
}

export interface CatalogServiceOptions {
  userData: string;
  /** Folder of bundled packs (app resources / repo `devices/`). */
  bundledRoot: string;
  /** Bundled catalogue document (`devices/catalog.json`). */
  bundledCatalogFile: string;
  /** Folder community packs are installed into (`<userData>/devices`). */
  userRoot: string;
  installed: () => InstalledRef[];
  /** Re-scan packs after install/uninstall (DeviceManager.reloadPacks). */
  reload?: () => void;
  log?: (msg: string) => void;
  /** Rebuild the bundled catalogue from disk instead of reading it (dev builds). */
  rebuildBundled?: boolean;
  fetchImpl?: FetchLike;
  now?: () => number;
}

/**
 * Stateful facade used by the main process: keeps the bundled catalogue, the last
 * remote catalogue and the user's URL, and turns them into a `CatalogView`.
 */
export class CatalogService {
  private bundled: PackCatalog | null = null;
  private remote: PackCatalog | null = null;
  private remoteError: string | null = null;
  private fetchedAt: number | null = null;
  private readonly cfg: JsonFile<{ url: string }>;

  constructor(private readonly opts: CatalogServiceOptions) {
    this.cfg = new JsonFile(join(opts.userData, 'catalog', 'config.json'), () => ({ url: '' }));
  }

  private get url(): string {
    const u = this.cfg.data.url;
    return typeof u === 'string' ? u : '';
  }

  get packRoots(): { bundled: string; user: string } {
    return { bundled: this.opts.bundledRoot, user: this.opts.userRoot };
  }

  private log(msg: string): void { this.opts.log?.(`catalog: ${msg}`); }

  private ensureBundled(): PackCatalog {
    if (this.bundled) return this.bundled;
    if (this.opts.rebuildBundled) {
      const built = buildPackCatalog(this.opts.bundledRoot);
      for (const w of built.warnings) this.log(w);
      this.bundled = built.catalog;
      return this.bundled;
    }
    try {
      this.bundled = readCatalogFile(this.opts.bundledCatalogFile);
    } catch (e) {
      this.log(`${this.opts.bundledCatalogFile}: ${message(e)}; rebuilding from ${this.opts.bundledRoot}`);
      const built = buildPackCatalog(this.opts.bundledRoot);
      for (const w of built.warnings) this.log(w);
      this.bundled = built.catalog;
    }
    return this.bundled;
  }

  private reloadBundled(): void {
    this.bundled = null;
    this.ensureBundled();
  }

  /** Installed packs on disk, including user packs the manager did not register (e.g. scripts while they are off). */
  private installedList(): Array<{ path: string; dir: string; info: InstalledPackInfo }> {
    const out: Array<{ path: string; dir: string; info: InstalledPackInfo }> = [];
    const seen = new Set<string>();
    const add = (info: InstalledPackInfo, dir: string): void => {
      const key = resolve(dir);
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ path: info.path, dir, info });
    };
    for (const ref of this.opts.installed()) {
      const root = ref.origin === 'user' ? this.opts.userRoot : this.opts.bundledRoot;
      const rel = relative(resolve(root), resolve(ref.dir)).split(sep).join('/');
      if (!isSafePackPath(rel)) continue;
      let hash: string | null = null;
      if (ref.origin === 'user') {
        try { hash = hashPackDir(ref.dir).contentHash; } catch { hash = null; }
      }
      add({ id: ref.id, path: rel, name: ref.name, vendor: ref.vendor, category: ref.category, support: ref.support, origin: ref.origin, contentHash: hash }, ref.dir);
    }
    // The manager refuses to register some valid user packs (script packs while user
    // scripts are off). Read their manifest so the library still reports them as
    // installed; scripts are never executed here, only parsed.
    const userRoot = resolve(this.opts.userRoot);
    try {
      if (existsSync(userRoot)) {
        for (const vendor of subdirs(userRoot)) {
          for (const model of subdirs(join(userRoot, vendor))) {
            const dir = join(userRoot, vendor, model);
            const rel = `${vendor}/${model}`;
            if (seen.has(resolve(dir)) || !isSafePackPath(rel) || !existsSync(join(dir, 'device.json'))) continue;
            try {
              const manifest = parseManifest(readJson(join(dir, 'device.json')), model);
              let hash: string | null = null;
              try { hash = hashPackDir(dir).contentHash; } catch { hash = null; }
              add({
                id: manifest.id, path: rel, name: manifest.name, vendor: manifest.vendor, category: manifest.category,
                support: manifest.support, origin: 'user', contentHash: hash
              }, dir);
            } catch { /* not a pack the app could load */ }
          }
        }
      }
    } catch { /* unreadable user folder: keep what the manager reported */ }
    return out;
  }

  view(): CatalogView {
    const bundled = this.ensureBundled();
    const installed = this.installedList();
    // User packs win over bundled copies with the same id (the loader works the same way).
    const byId = new Map<string, { path: string; dir: string; info: InstalledPackInfo }>();
    for (const i of installed) {
      const prev = byId.get(i.info.id);
      if (!prev || (prev.info.origin === 'bundled' && i.info.origin === 'user')) byId.set(i.info.id, i);
    }
    const entry = (pack: CatalogPack, source: CatalogEntry['source']): CatalogEntry => {
      const hit = byId.get(pack.id);
      const origin = hit?.info.origin ?? null;
      const installedHash = origin === 'user' ? hit?.info.contentHash ?? null : null;
      return {
        pack,
        source,
        installed: origin,
        installedHash,
        updateAvailable: source === 'remote' && origin === 'user' && installedHash !== pack.contentHash,
        script: pack.driver.type === 'script'
      };
    };
    const remotePaths = new Set((this.remote?.packs ?? []).map((p) => p.path));
    const entries: CatalogEntry[] = [];
    for (const pack of this.remote?.packs ?? []) entries.push(entry(pack, 'remote'));
    for (const pack of bundled.packs) if (!remotePaths.has(pack.path)) entries.push(entry(pack, 'bundled'));
    const known = new Set(entries.map((e) => e.pack.id));
    const extraInstalled = installed.filter((i) => !known.has(i.info.id)).map((i) => i.info);
    return {
      bundledGeneratedAt: bundled.generatedAt,
      remoteGeneratedAt: this.remote?.generatedAt ?? null,
      url: this.url,
      fetchedAt: this.fetchedAt,
      remoteError: this.remoteError,
      entries,
      extraInstalled,
      userDir: this.opts.userRoot
    };
  }

  /**
   * Re-read the bundled catalogue and, when a URL is configured, fetch the remote one.
   * Passing `url` (including '' to clear it) saves it first.
   */
  async refresh(url?: string | null): Promise<CatalogView> {
    if (url !== undefined) {
      const wanted = typeof url === 'string' ? url.trim() : '';
      if (!wanted) {
        this.cfg.data = { url: '' };
        this.cfg.flush();
        this.remote = null;
        this.remoteError = null;
      } else {
        try {
          const normalized = normalizeCatalogUrl(wanted);
          this.cfg.data = { url: normalized };
          this.cfg.flush();
          this.remoteError = null;
        } catch (e) {
          this.remoteError = message(e);
          return this.view();
        }
      }
    }
    this.reloadBundled();
    const configured = this.url;
    if (configured) {
      try {
        this.remote = await fetchCatalog(configured, { fetchImpl: this.opts.fetchImpl });
        this.remoteError = null;
      } catch (e) {
        this.remote = null;
        this.remoteError = message(e);
        this.log(`remote catalogue failed: ${message(e)}`);
      }
      this.fetchedAt = this.opts.now?.() ?? Date.now();
    } else {
      this.remote = null;
      this.fetchedAt = null;
    }
    return this.view();
  }

  private remotePack(path: string): CatalogPack | null {
    return this.remote?.packs.find((p) => p.path === path) ?? null;
  }

  private userInstall(path: string): { path: string; dir: string; info: InstalledPackInfo } | null {
    return this.installedList().find((i) => i.path === path && i.info.origin === 'user') ?? null;
  }

  /** Install a pack from the remote catalogue (also used by update). */
  async install(path: string, allowScripts = false): Promise<CatalogResult> {
    const pack = this.remotePack(path);
    if (!pack) return { ok: false, error: 'this pack is not in the remote catalogue' };
    if (!this.url) return { ok: false, error: 'set a catalogue URL first' };
    const result = await installPack({
      pack, baseUrl: this.url, userRoot: this.opts.userRoot, allowScripts, fetchImpl: this.opts.fetchImpl, now: this.opts.now?.()
    });
    if (!result.ok) return { ok: false, path, error: result.error };
    this.log(`installed ${path}${result.backup ? ' (previous copy backed up)' : ''}`);
    this.opts.reload?.();
    return { ok: true, path, dir: result.dir, view: this.view() };
  }

  /** Replace an installed user pack with the remote catalogue version. */
  async update(path: string, allowScripts = false): Promise<CatalogResult> {
    if (!this.userInstall(path)) return { ok: false, path, error: 'this pack is not installed as a community pack' };
    if (!this.remotePack(path)) return { ok: false, path, error: 'this pack is not in the remote catalogue' };
    return this.install(path, allowScripts);
  }

  /** Remove a community pack (never a bundled one). */
  uninstall(path: string): CatalogResult {
    if (!this.userInstall(path)) return { ok: false, path, error: 'only packs installed from a catalogue can be removed here' };
    const result = uninstallUserPack(this.opts.userRoot, path, { now: this.opts.now?.() });
    if (!result.ok) return { ok: false, path, error: result.error };
    this.log(`uninstalled ${path} (kept in ${result.backup})`);
    this.opts.reload?.();
    return { ok: true, path, view: this.view() };
  }

  export(path: string): CatalogExportResult {
    return this.exportOrPublish(path, false);
  }

  publish(path: string): CatalogExportResult {
    return this.exportOrPublish(path, true);
  }

  private exportOrPublish(path: string, publish: boolean): CatalogExportResult {
    if (!isSafePackPath(path)) return { ok: false, error: `unsafe pack path: ${String(path)}` };
    const installed = this.installedList().find((i) => i.path === path);
    if (!installed) return { ok: false, error: 'that pack is not installed' };
    const result = exportPack({
      packDir: installed.dir,
      packPath: path,
      exportRoot: join(this.opts.userData, 'exports'),
      publish,
      now: this.opts.now?.()
    });
    if (result.ok) this.log(`${publish ? 'exported for a pull request' : 'exported'} ${path} to ${result.dir}`);
    return result;
  }
}
