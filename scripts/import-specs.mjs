// Copies analysis spec files into the app's bundled data folders.
//
//   node scripts/import-specs.mjs
//
// - <name>-protocol.json files are copied verbatim into protocols/ (the app's
//   protocol loader converts them to tonedeck.protocol/1 at runtime).
// - gg-analysis/eq-presets.json is converted to protocols/eq/<model>.json
//   (only numeric EQ parameters and preset names are kept).
// Missing inputs are skipped, so the script can be re-run as specs arrive.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
const SOURCES = [
  { from: join(home, 'gg-analysis', 'nova3x-protocol.json'), to: join(root, 'protocols', 'arctis-nova-3x-wireless.spec.json') },
  // Serial (not HID) protocol: kept in protocols/serial so the HID protocol loader never sees it.
  { from: join(home, 'razer-analysis', 'kraken-v3-pro-protocol.json'), to: join(root, 'protocols', 'serial', 'razer-kraken-v3-pro.spec.json') }
];

mkdirSync(join(root, 'protocols', 'eq'), { recursive: true });
mkdirSync(join(root, 'protocols', 'serial'), { recursive: true });
for (const s of SOURCES) {
  if (!existsSync(s.from)) { console.log(`skip (missing): ${s.from}`); continue; }
  JSON.parse(readFileSync(s.from, 'utf8')); // must be valid JSON
  copyFileSync(s.from, s.to);
  console.log(`copied ${s.from} -> ${s.to}`);
}

const TYPE = { peakingEQ: 'peaking', lowPass: 'lowPass', highPass: 'highPass', lowShelving: 'lowShelf', highShelving: 'highShelf', notchFilter: 'notch' };
const CODE = { 1: 'peaking', 2: 'lowPass', 3: 'highPass', 4: 'lowShelf', 5: 'highShelf', 6: 'notch' };

function band(b) {
  const type = TYPE[b.type] ?? CODE[b.filterType] ?? 'peaking';
  const freq = b.frequencyAsSentToDevice ?? b.frequency;
  return {
    enabled: !!b.enabled,
    type,
    frequency: b.enabled ? Math.round(freq) : 1000,
    gain: b.enabled ? Math.round((b.gain ?? 0) * 10) / 10 : 0,
    q: Math.round((b.qFactor ?? b.q_factor ?? 1.414) * 1000) / 1000
  };
}

const eqIn = join(home, 'gg-analysis', 'eq-presets.json');
if (existsSync(eqIn)) {
  const j = JSON.parse(readFileSync(eqIn, 'utf8'));
  const conv = (p, category) => ({ id: p.id, name: p.name, category, builtIn: true, bands: p.bands.sort((a, b) => a.band - b.band).map(band) });
  const order = j.builtInPresetOrder ?? [];
  const builtIn = (j.builtInPresets ?? []).map((p) => conv(p, 'Built-in'))
    .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  const game = (j.gamePresets ?? []).map((p) => conv(p, 'Game')).sort((a, b) => a.name.localeCompare(b.name));
  const out = {
    schema: 'periphy.eqpresets/1',
    model: 'arctis_nova_3x_wireless',
    source: 'gg-analysis/eq-presets.json (converted by scripts/import-specs.mjs)',
    limits: {
      minGain: j.limits?.gainDb?.min ?? -12, maxGain: j.limits?.gainDb?.max ?? 12, gainStep: j.limits?.gainDb?.step ?? 0.1,
      visibleMinGain: j.limits?.gainDb?.visibleMin ?? -14, visibleMaxGain: j.limits?.gainDb?.visibleMax ?? 14,
      minFreq: j.limits?.frequencyHz?.min ?? 20, maxFreq: j.limits?.frequencyHz?.max ?? 20000,
      minQ: j.limits?.q?.min ?? 0.2, maxQ: j.limits?.q?.max ?? 10, qStep: j.limits?.q?.step ?? 0.001
    },
    builtIn,
    game
  };
  const dest = join(root, 'protocols', 'eq', 'arctis_nova_3x_wireless.json');
  writeFileSync(dest, JSON.stringify(out));
  console.log(`wrote ${builtIn.length} built-in + ${game.length} game presets -> ${dest}`);
} else {
  console.log(`skip (missing): ${eqIn}`);
}

// Razer Kraken V3 Pro software-EQ presets (10 gains at fixed centres; applied by the stubbed software EQ).
const razerIn = join(home, 'razer-analysis', 'kraken-v3-pro-protocol.json');
if (existsSync(razerIn)) {
  const j = JSON.parse(readFileSync(razerIn, 'utf8'));
  const eq = (j.commands ?? []).find((c) => c.name === 'setEqualizer');
  const freqs = eq?.params?.[0]?.frequencies ?? [31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const mk = (id, name, gains, category) => ({
    id, name, category, builtIn: true,
    bands: freqs.map((frequency, i) => ({ enabled: true, type: 'peaking', frequency, gain: Math.max(-12, Math.min(12, gains[i] ?? 0)), q: 1.414 }))
  });
  const title = (k) => (k === 'default' ? 'Flat' : k[0].toUpperCase() + k.slice(1));
  const builtIn = Object.entries(eq?.presets ?? { default: new Array(10).fill(0) }).map(([k, g]) => mk(`razer-${k}`, title(k), g, 'Built-in'));
  const out = {
    schema: 'periphy.eqpresets/1', model: 'razer_kraken_v3_pro',
    source: 'razer-analysis/kraken-v3-pro-protocol.json setEqualizer.presets (converted by scripts/import-specs.mjs)',
    builtIn, game: [],
    micPresets: Object.entries(eq?.micPresets ?? {}).map(([k, g]) => mk(`razer-mic-${k}`, title(k), g, 'Microphone'))
  };
  const dest = join(root, 'protocols', 'eq', 'razer_kraken_v3_pro.json');
  writeFileSync(dest, JSON.stringify(out, null, 1));
  console.log(`wrote ${builtIn.length} Razer EQ presets -> ${dest}`);
}
