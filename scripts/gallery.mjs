// Dev-only: render the 3D mouse styles and save a PNG (out/gallery/<style|all>.png). Builds first unless --no-build.
//   npm run gallery            all styles side by side, one colour per lighting zone
//   npm run gallery -- ergo    one style, large
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const style = args.find((a) => !a.startsWith('--')) ?? '';
// Several model authors may run this at once: builds and captures share out/, so take a lock (stale after 3 min).
const lock = join(root, 'out', '.gallery-lock');
mkdirSync(join(root, 'out'), { recursive: true });
for (;;) {
  try { mkdirSync(lock); break; } catch {
    try { if (Date.now() - statSync(lock).mtimeMs > 180000) rmSync(lock, { recursive: true, force: true }); } catch { /* gone */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
const unlock = () => { try { rmSync(lock, { recursive: true, force: true }); } catch { /* ignore */ } };
process.on('exit', unlock);
if (!args.includes('--no-build')) {
  const b = spawnSync(process.execPath, [join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), 'build'], { stdio: 'inherit', cwd: root });
  if (b.status !== 0) process.exit(b.status ?? 1);
}
mkdirSync(join(root, 'out', 'gallery'), { recursive: true });
const out = join(root, 'out', 'gallery', `${style || 'all'}.png`);
const r = spawnSync(require('electron'), [root, `--gallery=${out}`, ...(style ? [`--gallery-style=${style}`] : [])], { stdio: 'inherit', cwd: root, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
process.exit(r.status ?? 1);
