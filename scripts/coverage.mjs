// Coverage summary for the shipped device packs. Read-only.
//
//   node scripts/coverage.mjs
//   node scripts/coverage.mjs --json
//
// Counts support tiers, categories, drivers, vendors, detection-only protocol packs and
// packs whose writes are all inferred. Uses the real pack loader, like the app.
import { buildSync } from 'esbuild';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(repo, 'src', 'main', 'devices', 'packs', 'load.ts').replaceAll('\\', '/');
const built = buildSync({
  stdin: { contents: `export * from ${JSON.stringify(entry)};`, resolveDir: repo, loader: 'ts' },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent'
});
const { loadPacks } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));

const { packs, rejected } = loadPacks(join(repo, 'devices'), 'bundled');
const tally = (values) => values.reduce((acc, v) => ((acc[v] = (acc[v] ?? 0) + 1), acc), {});
const driverOf = (p) => p.manifest.driver.type === 'builtin' ? p.manifest.driver.id : p.manifest.driver.type;
const protocolWrites = (p) => (p.protocol?.settings ?? []).filter((s) => s.write?.length && !s.stubbed);
const detectionOnly = packs.filter((p) => p.protocol && protocolWrites(p).length === 0 && !(p.protocol.actions ?? []).some((a) => a.write?.length));
const inferredOnly = packs.filter((p) => p.protocol && protocolWrites(p).length > 0 && protocolWrites(p).every((s) => s.inferred));
const withProblems = packs.filter((p) => p.problems.length);
const tested = packs.filter((p) => ((p.manifest.tested) ?? []).length > 0);

const summary = {
  packs: packs.length,
  rejected: rejected.length,
  withProblems: withProblems.length,
  support: tally(packs.map((p) => p.manifest.support)),
  categories: tally(packs.map((p) => p.manifest.category)),
  drivers: tally(packs.map(driverOf)),
  vendors: tally(packs.map((p) => p.manifest.vendor)),
  protocolPacks: packs.filter((p) => p.protocol).length,
  protocolWithWrites: packs.filter((p) => p.protocol && protocolWrites(p).length > 0).length,
  detectionOnly: detectionOnly.length,
  inferredOnly: inferredOnly.length,
  testedEntries: tested.length,
  detectionOnlyPacks: detectionOnly.map((p) => p.id).sort()
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(summary, null, 2));
  process.exit(summary.rejected || summary.withProblems ? 1 : 0);
}

const rows = (obj) => Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)).map(([k, n]) => `| ${k} | ${n} |`).join('\n');
console.log(`# Periphy device coverage\n`);
console.log(`Packs: **${summary.packs}** · rejected: ${summary.rejected} · packs with problems: ${summary.withProblems}\n`);
console.log(`| Support | Count |\n|---|---|\n${rows(summary.support)}\n`);
console.log(`| Category | Count |\n|---|---|\n${rows(summary.categories)}\n`);
console.log(`| Driver | Count |\n|---|---|\n${rows(summary.drivers)}\n`);
console.log(`| Vendor | Count |\n|---|---|\n${rows(summary.vendors)}\n`);
console.log(`Protocol packs: ${summary.protocolPacks} (${summary.protocolWithWrites} with commands, ${summary.detectionOnly} detection-only, ${summary.inferredOnly} inferred-only)`);
console.log(`Packs with a hardware test log: ${summary.testedEntries}`);
if (detectionOnly.length) console.log(`\nDetection-only: ${summary.detectionOnlyPacks.join(', ')}`);
process.exit(summary.rejected || summary.withProblems ? 1 : 0);
