// Automatic keyboard size detection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectKeyboardSize, observeKey, sizeFromMatrix, sizeFromName } from '../src/shared/keyboard-size';

test('matrix: Razer layouts map to form factors', () => {
  assert.equal(sizeFromMatrix([6, 22]), 'full');
  assert.equal(sizeFromMatrix([6, 18]), 'tkl');
  assert.equal(sizeFromMatrix([6, 17]), '75');
  assert.equal(sizeFromMatrix([6, 16]), '75');
  assert.equal(sizeFromMatrix([5, 16]), '65');
  assert.equal(sizeFromMatrix([5, 15]), '60');
  assert.equal(sizeFromMatrix([1, 10]), null);
  assert.equal(sizeFromMatrix(null), null);
});

test('names', () => {
  assert.equal(sizeFromName('Huntsman Mini'), '60');
  assert.equal(sizeFromName('BlackWidow V4 75%'), '75');
  assert.equal(sizeFromName('Apex Pro TKL'), 'tkl');
  assert.equal(sizeFromName('Alloy Origins 65'), '65');
  assert.equal(sizeFromName('K70 RGB PRO'), null);
  assert.equal(sizeFromName('GMMK 2 96%'), 'full');
});

test('key presses only raise the size', () => {
  let s = observeKey(null, 'KeyA');
  assert.equal(s, null);
  s = observeKey(s, 'ArrowUp'); assert.equal(s, '65');
  s = observeKey(s, 'F5'); assert.equal(s, '75');
  s = observeKey(s, 'KeyQ'); assert.equal(s, '75');
  s = observeKey(s, 'Numpad7'); assert.equal(s, 'full');
  s = observeKey(s, 'ArrowUp'); assert.equal(s, 'full');
});

test('evidence priority: pack > matrix > name > default, keys raise', () => {
  assert.deepEqual(detectKeyboardSize({ declared: '65', matrix: [6, 22], name: 'X TKL', observed: 'full' }), { size: '65', source: 'pack' });
  assert.deepEqual(detectKeyboardSize({ matrix: [5, 15], name: 'Huntsman Mini' }), { size: '60', source: 'matrix' });
  assert.deepEqual(detectKeyboardSize({ name: 'Mini' }), { size: '60', source: 'name' });
  assert.deepEqual(detectKeyboardSize({ name: 'Mini', observed: 'tkl' }), { size: 'tkl', source: 'keys' });
  assert.deepEqual(detectKeyboardSize({ name: 'Board', observed: '65' }), { size: '65', source: 'keys' });
  assert.deepEqual(detectKeyboardSize({}), { size: 'full', source: 'default' });
  assert.deepEqual(detectKeyboardSize({ matrix: [6, 18], observed: '65' }), { size: 'tkl', source: 'matrix' });
});
