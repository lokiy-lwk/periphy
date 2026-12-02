// Device packs: one folder of data files per device (devices/<vendor>/<model>/device.json, "tonedeck.device/1").
// This is the runtime loader. The full JSON-Schema + lint validation lives in scripts/validate-devices.mjs
// (run in CI); here we only enforce what the app needs to stay safe when it reads a user-supplied pack.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { DeviceCategory, DeviceImageKey, Model3D } from '../../../shared/types';
import { loadProtocolJson } from '../protocol/import';
import { validateDefinition } from '../protocol/engine';
import type { ProtocolDefinition } from '../protocol/schema';
import { validateFeatureRef, type FeatureRef } from '../../../shared/features';
import { sanitizeModel3d } from '../../../shared/model3d';
import { applyFeaturesToProtocol } from '../features/merge';
import { FORBIDDEN_WRITE_PAGES, VENDOR_PAGE_MIN } from '../driver';
import { instantiate, type PluginShape } from '../plugins/sandbox';

export const DEVICE_SCHEMA = 'tonedeck.device/1';
export const BUILTIN_DRIVER_IDS = ['builtin:razer-kraken-v3-pro', 'builtin:usb-audio', 'builtin:sinowealth-mouse', 'builtin:razer-hid', 'builtin:logitech-hidpp', 'builtin:logitech-hidpp10', 'builtin:wooting-rgb'] as const;
export type BuiltinDriverId = (typeof BUILTIN_DRIVER_IDS)[number];
const CATEGORIES: DeviceCategory[] = ['headset', 'mouse', 'keyboard', 'microphone', 'controller', 'lighting'];
export { FORBIDDEN_WRITE_PAGES } from '../driver';

export interface PackUsb { vendorId: number; productId: number; role?: 'dongle' | 'device' | 'bootloader'; interface?: number; usagePage?: number }
export interface PackManifest {
  schema: typeof DEVICE_SCHEMA;
  id: string;
  name: string;
  vendor: string;
  category: DeviceCategory;
  imageKey: DeviceImageKey;
  /** Optional 3D shape params (mouse length/width, keyboard size, headset cups, or a glb file next to device.json). */
  model?: Model3D;
  usb: PackUsb[];
  support: 'verified' | 'experimental' | 'basic';
  driver: { type: 'protocol'; file: string } | { type: 'builtin'; id: BuiltinDriverId; options?: Record<string, unknown> } | { type: 'script'; file: string };
  maintainers: string[];
  sources: Array<{ title: string; url: string; license?: string; note?: string }>;
  tested?: Array<{ os: string; firmware?: string; by: string; date: string }>;
  /** Feature templates the device opts in to (see src/shared/features and docs/FEATURES.md). */
  features?: FeatureRef[];
  notes?: string;
}

export interface LoadedPack {
  id: string;
  dir: string;
  origin: 'bundled' | 'user';
  manifest: PackManifest;
  protocol?: ProtocolDefinition;
  /** driver.js of a script pack (see docs/PLUGINS.md), checked at load time. */
  script?: { code: string; file: string; shape: PluginShape };
  /** A user script pack that was not evaluated because user scripts are off. */
  scriptBlocked?: boolean;
  /** Absolute path of eq-presets.json when present. */
  eqFile?: string;
  /** Non-fatal warnings. */
  problems: string[];
}

export interface RejectedPack { dir: string; origin: 'bundled' | 'user'; reason: string }

const hex = (v: unknown): number | null => {
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{1,4}$/.test(v)) return null;
  return parseInt(v, 16);
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Parse and sanity-check a device.json. Throws an Error with a friendly message on the first fatal problem. */
export function parseManifest(raw: unknown, folderName: string): PackManifest {
  if (!isObj(raw)) throw new Error('device.json must be a JSON object');
  if (raw.schema !== DEVICE_SCHEMA) throw new Error(`"schema" must be "${DEVICE_SCHEMA}"`);
  for (const k of ['id', 'name', 'vendor'] as const) if (typeof raw[k] !== 'string' || !(raw[k] as string).trim()) throw new Error(`"${k}" must be a non-empty string`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(raw.id as string)) throw new Error('"id" must be lower-case kebab-case');
  if (raw.id !== folderName) throw new Error(`"id" (${String(raw.id)}) must equal the folder name (${folderName})`);
  if (!CATEGORIES.includes(raw.category as DeviceCategory)) throw new Error(`"category" must be one of ${CATEGORIES.join(', ')}`);
  if (typeof raw.imageKey !== 'string') throw new Error('"imageKey" must be a string');
  if (!['verified', 'experimental', 'basic'].includes(raw.support as string)) throw new Error('"support" must be verified, experimental or basic');
  if (!Array.isArray(raw.usb) || !raw.usb.length) throw new Error('"usb" must list at least one {vendorId, productId}');
  const usb: PackUsb[] = raw.usb.map((u, i) => {
    const e = isObj(u) ? u : {};
    const vendorId = hex(e.vendorId), productId = hex(e.productId);
    if (vendorId === null || productId === null) throw new Error(`usb[${i}]: vendorId and productId must be hex strings like "0x1038"`);
    const usagePage = e.usagePage === undefined ? undefined : hex(e.usagePage);
    if (usagePage === null) throw new Error(`usb[${i}].usagePage must be a hex string like "0xffc0"`);
    return { vendorId, productId, role: e.role as PackUsb['role'], interface: typeof e.interface === 'number' ? e.interface : undefined, usagePage };
  });
  const d = raw.driver;
  if (!isObj(d)) throw new Error('"driver" must be {type:"protocol",file} or {type:"builtin",id}');
  if (d.type === 'protocol') {
    if (typeof d.file !== 'string' || !/^[A-Za-z0-9._-]+\.json$/.test(d.file)) throw new Error('driver.file must be a plain file name like "protocol.json"');
  } else if (d.type === 'builtin') {
    if (!(BUILTIN_DRIVER_IDS as readonly string[]).includes(d.id as string)) throw new Error(`driver.id must be one of ${BUILTIN_DRIVER_IDS.join(', ')}`);
    if (d.options !== undefined && !isObj(d.options)) throw new Error('driver.options must be an object');
  } else if (d.type === 'script') {
    if (typeof d.file !== 'string' || !/^[A-Za-z0-9._-]+\.js$/.test(d.file)) throw new Error('driver.file must be a plain file name like "driver.js"');
  } else throw new Error('driver.type must be "protocol", "builtin" or "script"');
  if (raw.features !== undefined) {
    if (!Array.isArray(raw.features)) throw new Error('"features" must be a list of {"id", "params"}');
    const ids = new Set<string>();
    raw.features.forEach((f, i) => {
      const errs = validateFeatureRef(f, raw.category as DeviceCategory);
      if (errs.length) throw new Error(`features[${i}]: ${errs[0]}`);
      const id = (f as FeatureRef).id;
      if (ids.has(id)) throw new Error(`features[${i}]: ${id} is declared twice`);
      ids.add(id);
    });
  }
  const m3 = sanitizeModel3d(raw.model, raw.category as DeviceCategory);
  return { ...(raw as unknown as PackManifest), model: m3.model, usb, maintainers: Array.isArray(raw.maintainers) ? (raw.maintainers as string[]) : [], sources: Array.isArray(raw.sources) ? (raw.sources as PackManifest['sources']) : [] };
}

/** Safety checks a protocol pack must pass before its definition may be registered. Returns fatal problems. */
export function checkProtocolSafety(def: ProtocolDefinition, usb: PackUsb[]): string[] {
  const errs: string[] = [];
  const t = def.transport;
  if (t.usagePage !== undefined && FORBIDDEN_WRITE_PAGES.includes(t.usagePage)) {
    errs.push(`transport.usagePage 0x${t.usagePage.toString(16)} is forbidden: writing to generic desktop (0x01) or consumer control (0x0c) could disturb the keyboard/mouse`);
  } else if (t.usagePage === undefined || t.usagePage < VENDOR_PAGE_MIN) {
    errs.push(`transport.usagePage must name the vendor-defined page (0xff00-0xffff) of the control interface${t.usagePage === undefined ? '' : `, not 0x${t.usagePage.toString(16)}`}; without it the driver could open an input collection`);
  }
  for (const u of t.denyUsagePages ?? []) if (u === t.usagePage) errs.push('denyUsagePages must not contain the transport usagePage');
  const pages = new Set<number>([...usb.map((u) => u.usagePage).filter((p): p is number => p !== undefined && p >= 0xff00), ...(t.usagePage !== undefined && t.usagePage >= 0xff00 ? [t.usagePage] : [])]);
  if (pages.size > 1 && !t.denyUsagePages?.length) errs.push('the device exposes several vendor usage pages, so transport.denyUsagePages must list the ones that must never be opened');
  const known = new Set(usb.filter((u) => u.role !== 'bootloader').map((u) => `${u.vendorId}:${u.productId}`));
  for (const pid of def.productIds) if (!known.has(`${def.vendorId}:${pid}`)) errs.push(`protocol product id 0x${pid.toString(16)} (vendor 0x${def.vendorId.toString(16)}) is not listed in device.json "usb"`);
  return errs;
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
}

/** Load every pack under `<root>/<vendor>/<model>/device.json`. Bad packs are reported, never thrown. */
/**
 * `runUserScripts`: evaluate driver.js of user packs (only after the user's opt-in). Bundled packs are reviewed and
 * always evaluated. A user script pack that is not evaluated is returned with `scriptBlocked` and no `script`.
 */
export function loadPacks(root: string, origin: 'bundled' | 'user', opts: { runUserScripts?: boolean } = {}): { packs: LoadedPack[]; rejected: RejectedPack[] } {
  const packs: LoadedPack[] = [];
  const rejected: RejectedPack[] = [];
  if (!existsSync(root)) return { packs, rejected };
  const subdirs = (d: string) => readdirSync(d).filter((n) => { try { return statSync(join(d, n)).isDirectory(); } catch { return false; } }).sort();
  for (const vendor of subdirs(root)) {
    for (const model of subdirs(join(root, vendor))) {
      const dir = join(root, vendor, model);
      if (!existsSync(join(dir, 'device.json'))) continue;
      try {
        const manifest = parseManifest(readJson(join(dir, 'device.json')), model);
        const problems: string[] = [];
        let protocol: ProtocolDefinition | undefined;
        if (manifest.driver.type === 'protocol') {
          const file = join(dir, manifest.driver.file);
          if (!existsSync(file)) throw new Error(`protocol file ${manifest.driver.file} not found`);
          protocol = loadProtocolJson(readJson(file), `${vendor}/${model}/${manifest.driver.file}`);
          const unsafe = checkProtocolSafety(protocol, manifest.usb);
          if (unsafe.length) throw new Error(unsafe.join('; '));
          if (manifest.features?.length) {
            const merged = applyFeaturesToProtocol(protocol, manifest.features, manifest.category);
            protocol = merged.def;
            problems.push(...merged.problems);
          }
          problems.push(...validateDefinition(protocol));
        }
        let script: LoadedPack['script'];
        let scriptBlocked = false;
        if (manifest.driver.type === 'script' && origin === 'user' && !opts.runUserScripts) {
          // Never evaluate code the user has not allowed: only check that the file is there.
          if (!existsSync(join(dir, manifest.driver.file))) throw new Error(`driver file ${manifest.driver.file} not found`);
          scriptBlocked = true;
        } else if (manifest.driver.type === 'script') {
          const file = join(dir, manifest.driver.file);
          if (!existsSync(file)) throw new Error(`driver file ${manifest.driver.file} not found`);
          const code = readFileSync(file, 'utf8');
          // Evaluating once validates the syntax and the static shape (transport, settings, actions); no hook runs.
          const { shape } = instantiate(code, `${vendor}/${model}/${manifest.driver.file}`);
          for (const u of manifest.usb) if (u.usagePage !== undefined && u.usagePage >= VENDOR_PAGE_MIN && u.usagePage !== shape.transport.usagePage && !(shape.transport.denyUsagePages ?? []).length) {
            problems.push(`usb usagePage 0x${u.usagePage.toString(16)} differs from the script transport (0x${shape.transport.usagePage.toString(16)}); list unused vendor pages in transport.denyUsagePages`);
          }
          script = { code, file: manifest.driver.file, shape };
        }
        if (manifest.model?.file && !existsSync(join(dir, manifest.model.file))) { problems.push(`model file ${manifest.model.file} not found`); delete manifest.model.file; }
        const eq = join(dir, 'eq-presets.json');
        packs.push({ id: manifest.id, dir, origin, manifest, protocol, script, scriptBlocked, eqFile: existsSync(eq) ? eq : undefined, problems });
      } catch (e) {
        rejected.push({ dir, origin, reason: (e as Error).message });
      }
    }
  }
  return { packs, rejected };
}
