// Bundles test/*.test.ts with esbuild and runs them with node:test.
import { build } from 'esbuild';
import { readdirSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'out', 'test');
mkdirSync(outDir, { recursive: true });
const entries = readdirSync(join(root, 'test')).filter((f) => f.endsWith('.test.ts')).map((f) => join(root, 'test', f));
await build({ entryPoints: entries, bundle: true, platform: 'node', format: 'cjs', outdir: outDir, external: ['electron', 'node-hid', 'koffi', 'serialport'], logLevel: 'warning' });
const files = readdirSync(outDir).filter((f) => f.endsWith('.test.js')).map((f) => join(outDir, f));
const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit', cwd: root });
process.exit(r.status ?? 1);
