// Generates devices/catalog.json: a deterministic index of every device pack
// (devices/<vendor>/<model>/device.json) with per-file SHA-256 hashes and an
// aggregate contentHash. The same module (src/main/devices/catalog.ts) parses
// this file at runtime and installs packs from a remote copy of it.
//
//   npm run catalog:packs
//   node scripts/catalog-packs.mjs --root <dir> --out <file> --generated-at <ISO date>
//   node scripts/catalog-packs.mjs --check    (exit 1 when the committed catalogue is stale)
//
// The pack catalogue only advertises packs whose device.json the app's own parser
// accepts; those are reported as warnings and left out. The generated document is
// validated against schemas/pack-catalog.schema.json; any validation error exits 1
// without writing the file.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { buildSync } from 'esbuild';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const root = resolve(opt('--root') ?? join(repo, 'devices'));
const out = resolve(opt('--out') ?? join(root, 'catalog.json'));
const schemaFile = resolve(opt('--schema') ?? join(repo, 'schemas', 'pack-catalog.schema.json'));
const check = args.includes('--check');
let generatedAt = opt('--generated-at') ?? new Date().toISOString();
if (check) {
  if (!existsSync(out)) {
    console.error(`catalogue ${out} does not exist; run npm run catalog:packs`);
    process.exit(1);
  }
  generatedAt = JSON.parse(readFileSync(out, 'utf8')).generatedAt ?? generatedAt;
}

/* Bundle the TypeScript module so the catalogue is built and validated by exactly
   the code the app runs (no second implementation of the hashing rules). */
const lib = await (async () => {
  const entry = join(repo, 'src', 'main', 'devices', 'catalog.ts').replaceAll('\\', '/');
  const built = buildSync({
    stdin: { contents: `export * from ${JSON.stringify(entry)};`, resolveDir: repo, loader: 'ts' },
    bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent'
  });
  return import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
})();

const { catalog, warnings } = lib.buildPackCatalog(root, { generatedAt });
for (const warning of warnings) console.warn(`warning: ${warning}`);

const schema = JSON.parse(readFileSync(schemaFile, 'utf8').replace(/^\uFEFF/, ''));
const ajv = new Ajv2020({ allErrors: true, strict: false });
const validate = ajv.compile(schema);
if (!validate(catalog)) {
  for (const e of validate.errors ?? []) console.error(`error: ${e.instancePath || '(top level)'}: ${e.message}`);
  console.error(`catalogue schema validation failed (${(validate.errors ?? []).length} errors); ${out} not written`);
  process.exit(1);
}

const text = lib.serializeCatalog(catalog);
if (check) {
  const current = readFileSync(out, 'utf8');
  if (text !== current) {
    console.error(`catalogue ${out} is stale; run npm run catalog:packs`);
    process.exit(1);
  }
  console.log(`catalogue is up to date (${catalog.packs.length} packs)`);
  process.exit(0);
}
writeFileSync(out, text);
const scripts = catalog.packs.filter((p) => p.driver.type === 'script').length;
console.log(`wrote ${catalog.packs.length} packs (${scripts} with a driver script) to ${out}`);
console.log(`schema: ${schemaFile} — 0 errors`);
