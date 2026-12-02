// CLI implementation behind `npm run emulate` (scripts/emulate.mjs bundles and calls this).
//
//   npm run emulate -- <pack-folder> <scenario.json> [--json] [--no-vendor-writes]
//
// Read-only: the scenario runs against the in-memory emulator, never node-hid.
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { formatEntry } from './transcript';
import { runScenario, type ScenarioResult } from './scenario';

const USAGE = `Usage: npm run emulate -- <pack-folder> <scenario.json> [options]

  pack-folder            e.g. devices/asus/rog-laptop-keyboard
  scenario.json          device, replies, faults, steps and expectations (see docs/EMULATOR.md)

Options:
  --json                 print the result as JSON (transcript included)
  --no-vendor-writes     make gated vendor writes (e.g. Razer) fail, as the app does by default
  --help                 show this help

The run is read-only: it uses the emulator, never real HID hardware.`;

function findOpt(argv: string[], name: string): boolean {
  return argv.includes(name);
}

function positional(argv: string[]): string[] {
  return argv.filter((a) => !a.startsWith('--'));
}

function printHuman(result: ScenarioResult, packDir: string): void {
  const { pack, transcript, steps, failures, warnings } = result;
  console.log(`pack:     ${relative(process.cwd(), packDir).split('\\').join('/')} — ${pack.name} (${pack.driver}, ${pack.support})`);
  console.log(`device:   emulated (no hardware touched), experimental=${result.experimental ? 'on' : 'off'}`);
  if (steps.length) {
    console.log('steps:');
    for (const step of steps) console.log(`  ${step.ok ? 'ok  ' : 'FAIL'} ${step.step}${step.message ? `  (${step.message})` : ''}`);
  }
  console.log(`transcript (${transcript.length}):`);
  if (!transcript.length) console.log('  (empty)');
  for (const entry of transcript) console.log(`  ${formatEntry(entry)}`);
  const writes = transcript.filter((e) => e.direction === 'out').length;
  const errors = transcript.filter((e) => !e.ok).length;
  console.log(`summary:  ${writes} write(s), ${transcript.length - writes} read/input(s), ${errors} error(s), ${result.inputsEmitted} input(s) pushed`);
  for (const warning of warnings) console.log(`warning:  ${warning}`);
  for (const failure of failures) console.log(`failure:  ${failure}`);
  console.log(result.ok ? 'result:   PASS' : 'result:   FAIL');
}

/** Run the CLI. Returns a process exit code: 0 pass, 1 failed assertions, 2 usage/load error. */
export async function runCli(argv: string[], cwd = process.cwd()): Promise<number> {
  if (findOpt(argv, '--help') || findOpt(argv, '-h')) {
    console.log(USAGE);
    return 0;
  }
  const args = positional(argv);
  if (args.length !== 2) {
    console.error(USAGE);
    return 2;
  }
  const packDir = resolve(cwd, args[0]);
  const scenarioFile = resolve(cwd, args[1]);
  let scenario: unknown;
  try {
    scenario = JSON.parse(readFileSync(scenarioFile, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    console.error(`emulate: cannot read ${scenarioFile}: ${(e as Error).message}`);
    return 2;
  }
  try {
    const result = await runScenario({
      packDir,
      scenario,
      vendorWritesAllowed: findOpt(argv, '--no-vendor-writes') ? false : undefined
    });
    if (findOpt(argv, '--json')) console.log(JSON.stringify(result, null, 2));
    else printHuman(result, packDir);
    return result.ok ? 0 : 1;
  } catch (e) {
    console.error(`emulate: ${(e as Error).message}`);
    return 2;
  }
}
