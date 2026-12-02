import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCopyText, copyText } from '../src/renderer/src/lib/clipboard';

test('createCopyText asks main to copy and reports its confirmation', async () => {
  const calls: Array<[string, string]> = [];
  const copy = createCopyText(async (channel, text) => {
    calls.push([channel, text]);
    return true;
  });
  assert.equal(await copy('hello'), true);
  assert.deepEqual(calls, [['app:copyText', 'hello']]);
});

test('createCopyText never claims success unless main returned true', async () => {
  assert.equal(await createCopyText(async () => false)('x'), false);
  assert.equal(await createCopyText(async () => undefined)('x'), false);
  assert.equal(await createCopyText(async () => 'true')('x'), false);
  assert.equal(await createCopyText(async () => 1)('x'), false);
});

test('createCopyText swallows bridge errors', async () => {
  assert.equal(await createCopyText(async () => { throw new Error('ipc down'); })('x'), false);
});

test('copyText outside the renderer fails instead of throwing', async () => {
  assert.equal(await copyText('x'), false);
});
