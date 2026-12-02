// Device-pack emulator CLI. Bundles the TypeScript emulator and runs it against an in-memory HID
// device; never opens real hardware.
//
//   npm run emulate -- devices/asus/rog-laptop-keyboard emulate.json
//   npm run emulate -- <pack-dir> <scenario.json> --json
//
// See docs/EMULATOR.md for the scenario format.
//
// The bundle is CommonJS on purpose: the JSON protocol driver loads node-hid through a lazy
// `require()`, which the emulator intercepts. An ES module bundle would replace `require` with a
// shim and the interception would miss.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(repo, 'src', 'main', 'devices', 'emulator', 'cli.ts');
const outFile = join(repo, 'out', 'emulate.cjs');
mkdirSync(dirname(outFile), { recursive: true });

buildSync({
  entryPoints: [entry],
  bundle: true,
  outfile: outFile,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  external: ['node-hid', 'electron', 'koffi', 'serialport'],
  logLevel: 'silent'
});

const require = createRequire(import.meta.url);
const mod = require(outFile);
process.exitCode = await mod.runCli(process.argv.slice(2), process.cwd());
