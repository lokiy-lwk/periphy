// The DPI button: drivers report the active stage, the app shows it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveDpi } from '../src/shared/categories';
import { Watcher } from '../src/main/devices/driver';
import type { DpiStagesValue } from '../src/shared/types';

const st = (dpis: number[], active: number): DpiStagesValue => ({ stages: dpis.map((dpi) => ({ dpi, color: '#fff' })), active });

test('liveDpi: active stage follows the device, stage list stays the draft', () => {
  assert.deepEqual(liveDpi(st([400, 800, 1600], 0), st([400, 800, 1600], 2)), st([400, 800, 1600], 2));
  // matched by DPI value when the lists differ
  assert.deepEqual(liveDpi(st([400, 800, 1600], 0), st([3200], 0)), st([400, 800, 1600], 0));
  assert.deepEqual(liveDpi(st([400, 800, 1600], 0), st([800], 0)), st([400, 800, 1600], 1));
  // nothing reported, or nothing in the draft
  assert.deepEqual(liveDpi(st([400], 0), undefined), st([400], 0));
  assert.deepEqual(liveDpi(undefined, st([400], 0)), st([400], 0));
});

test('Watcher: no overlapping runs, one error event per failure streak', async () => {
  let runs = 0, errors = 0, fail = true;
  const w = new Watcher(async () => { runs++; await new Promise((r) => setTimeout(r, 30)); if (fail) throw new Error('x'); }, () => errors++, 10);
  w.start();
  await new Promise((r) => setTimeout(r, 120));
  assert.ok(runs >= 2 && runs <= 5, `runs ${runs}`);
  assert.equal(errors, 1);
  fail = false;
  await new Promise((r) => setTimeout(r, 60));
  w.stop();
  assert.equal(w.active, false);
});
