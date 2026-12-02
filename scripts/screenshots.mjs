// Dev-only: build the app and capture every screen as PNGs (see runScreenshots in src/main/index.ts).
//   npm run shots -- <round>          -> out/shots/<round>/{1280,960}-*.png
//   npm run shots -- <round> --no-build
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const round = args.find((a) => !a.startsWith('--')) ?? `r${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)}`;
const dir = join(root, 'out', 'shots', round);
mkdirSync(dir, { recursive: true });

if (!args.includes('--no-build')) {
  const b = spawnSync(process.execPath, [join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), 'build'], { stdio: 'inherit', cwd: root });
  if (b.status !== 0) process.exit(b.status ?? 1);
}

const electron = require('electron');
const r = spawnSync(electron, [root, `--screenshots=${dir}`], { stdio: 'inherit', cwd: root, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
console.log(`screenshots in ${dir}`);
process.exit(r.status ?? 1);
