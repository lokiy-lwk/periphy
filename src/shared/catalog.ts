// Types for the device-pack library (devices/catalog.json, src/main/devices/catalog.ts).
// Shared by main, preload and the renderer: no runtime code lives here.
import type { DeviceCategory } from './types';

export const PACK_CATALOG_SCHEMA = 'tonedeck.pack-catalog/1';
export const PACK_CATALOG_VERSION = 1;

/** Review level of a pack, mirrored from device.json "support". */
export type PackSupport = 'verified' | 'experimental' | 'basic';

export interface CatalogPackFile {
  /** Path relative to the pack folder, '/'-separated. Never absolute, never contains "..". */
  name: string;
  /** Lower-case hex SHA-256 of the file bytes. */
  sha256: string;
  size: number;
}

export interface CatalogPackUsb {
  /** Hex string like "0x1038". */
  vendorId: string;
  productId: string;
  role?: string;
}

export interface CatalogPackDriver {
  type: 'protocol' | 'builtin' | 'script';
  /** protocol.json / driver.js (relative to the pack folder). */
  file?: string;
  /** Builtin driver id. */
  id?: string;
}

/** One device pack as listed in devices/catalog.json. */
export interface CatalogPack {
  /** "<vendor-folder>/<pack-folder>", e.g. "audeze/maxwell". */
  path: string;
  id: string;
  /** Display name of the vendor (device.json "vendor"). */
  vendor: string;
  name: string;
  category: DeviceCategory;
  imageKey: string;
  support: PackSupport;
  usb: CatalogPackUsb[];
  driver: CatalogPackDriver;
  /** Number of hardware reports in device.json "tested". */
  tested: number;
  files: CatalogPackFile[];
  /** SHA-256 over every file hash+name: identical only when the pack contents match. */
  contentHash: string;
}

export interface PackCatalog {
  schema: typeof PACK_CATALOG_SCHEMA;
  version: number;
  /** ISO timestamp of generation (not part of a pack's identity). */
  generatedAt: string;
  packs: CatalogPack[];
}

export type CatalogSource = 'bundled' | 'remote';

/** Where an installed copy of a pack came from ("bundled" ships with the app, "user" was installed). */
export type InstalledOrigin = 'bundled' | 'user';

export interface CatalogEntry {
  pack: CatalogPack;
  source: CatalogSource;
  installed: InstalledOrigin | null;
  /** Content hash of the installed user pack (null for bundled copies: they cannot be replaced). */
  installedHash: string | null;
  /** A user-installed copy differs from the catalogue entry. */
  updateAvailable: boolean;
  /** The pack ships a driver.js and needs an explicit opt-in before it can run. */
  script: boolean;
}

export interface InstalledPackInfo {
  id: string;
  path: string;
  name: string;
  vendor: string;
  category: DeviceCategory;
  support: PackSupport;
  origin: InstalledOrigin;
  contentHash: string | null;
}

export interface CatalogView {
  bundledGeneratedAt: string | null;
  remoteGeneratedAt: string | null;
  /** Remote catalogue URL as configured by the user ('' when unset). */
  url: string;
  fetchedAt: number | null;
  /** Why the last remote fetch failed, if it did. */
  remoteError: string | null;
  entries: CatalogEntry[];
  /** Installed packs that no catalogue lists (user packs, usually). */
  extraInstalled: InstalledPackInfo[];
  /** Folder community packs are installed into. */
  userDir: string;
}

export interface CatalogResult {
  ok: boolean;
  error?: string;
  path?: string;
  dir?: string;
  view?: CatalogView;
}

export interface CatalogExportResult {
  ok: boolean;
  error?: string;
  dir?: string;
  /** Pull-request description written next to the exported pack (publish only). */
  description?: string;
  files?: number;
}
