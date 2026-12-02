// Bundled EQ presets (protocols/eq/<model>.json). Built-in presets are
// returned eagerly; the large game preset list is only searched on demand.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EqPreset } from '../../shared/types';
import { bundledProtocolsDir } from '../paths';
import { packEqFile } from '../devices/packs/eq-registry';

interface PresetFile { builtIn: EqPreset[]; game: EqPreset[]; source?: string }
const cache = new Map<string, PresetFile | null>();

function load(model: string): PresetFile | null {
  if (cache.has(model)) return cache.get(model)!;
  const p = packEqFile(model) ?? join(bundledProtocolsDir(), 'eq', `${model}.json`);
  let f: PresetFile | null = null;
  if (existsSync(p)) {
    try {
      const j = JSON.parse(readFileSync(p, 'utf8'));
      f = { builtIn: j.builtIn ?? [], game: j.game ?? [], source: j.source };
    } catch { f = null; }
  }
  cache.set(model, f);
  return f;
}

const FLAT: EqPreset = {
  id: 'flat', name: 'Flat', category: 'Built-in', builtIn: true,
  bands: [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000].map((frequency) => ({ enabled: true, type: 'peaking', frequency, gain: 0, q: 1.414 }))
};

export function builtInPresets(model: string): EqPreset[] {
  return load(model)?.builtIn ?? [FLAT];
}

export function gamePresetCount(model: string): number {
  return load(model)?.game.length ?? 0;
}

export function searchGamePresets(model: string, query: string, limit = 40): EqPreset[] {
  const list = load(model)?.game ?? [];
  const q = query.trim().toLowerCase();
  const hits = q ? list.filter((p) => p.name.toLowerCase().includes(q)) : list;
  return hits.slice(0, Math.max(1, Math.min(200, limit)));
}

export function presetById(model: string, id: string): EqPreset | undefined {
  const f = load(model);
  return f?.builtIn.find((p) => p.id === id) ?? f?.game.find((p) => p.id === id);
}
