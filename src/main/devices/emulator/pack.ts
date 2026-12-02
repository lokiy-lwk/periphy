// Load one device pack folder for the emulator (CLI and tests). Read-only; reuses the app's own
// manifest parser, protocol importer and sandbox so an emulated run sees exactly what the app sees.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { applyFeaturesToProtocol } from '../features/merge';
import { checkProtocolSafety, parseManifest, type PackManifest } from '../packs/load';
import { validateDefinition } from '../protocol/engine';
import { loadProtocolJson } from '../protocol/import';
import type { ProtocolDefinition } from '../protocol/schema';
import { instantiate, type PluginShape } from '../plugins/sandbox';

export interface EmulatedPack {
  dir: string;
  manifest: PackManifest;
  /** Present for `"driver": { "type": "script" }` packs (validated shape, code loaded). */
  script?: { code: string; file: string; shape: PluginShape };
  /** Present for `"driver": { "type": "protocol" }` packs, with feature templates merged. */
  protocol?: ProtocolDefinition;
  /** Non-fatal problems, in the same spirit as loadPacks(). */
  problems: string[];
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new Error(`${file}: not valid JSON (${(e as Error).message})`);
  }
}

/** Load `<dir>/device.json` plus its driver.js or protocol.json. Throws with a readable message. */
export function loadPackDir(dir: string): EmulatedPack {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`pack folder not found: ${dir}`);
  const manifestFile = join(dir, 'device.json');
  if (!existsSync(manifestFile)) throw new Error(`${dir}: device.json not found`);
  const manifest = parseManifest(readJson(manifestFile), basename(dir));
  const problems: string[] = [];
  if (manifest.driver.type === 'script') {
    const file = join(dir, manifest.driver.file);
    if (!existsSync(file)) throw new Error(`${dir}: driver file ${manifest.driver.file} not found`);
    const code = readFileSync(file, 'utf8');
    const { shape } = instantiate(code, `${manifest.id}/${manifest.driver.file}`);
    return { dir, manifest, script: { code, file: manifest.driver.file, shape }, problems };
  }
  if (manifest.driver.type === 'protocol') {
    const file = join(dir, manifest.driver.file);
    if (!existsSync(file)) throw new Error(`${dir}: protocol file ${manifest.driver.file} not found`);
    let protocol = loadProtocolJson(readJson(file), `${manifest.id}/${manifest.driver.file}`);
    const unsafe = checkProtocolSafety(protocol, manifest.usb);
    if (unsafe.length) throw new Error(`${dir}: ${unsafe.join('; ')}`);
    if (manifest.features?.length) {
      const merged = applyFeaturesToProtocol(protocol, manifest.features, manifest.category);
      protocol = merged.def;
      problems.push(...merged.problems);
    }
    problems.push(...validateDefinition(protocol));
    return { dir, manifest, protocol, problems };
  }
  return { dir, manifest, problems };
}
