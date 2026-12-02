import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPeriphyUrl } from '../src/shared/urls';

test('isPeriphyUrl accepts only this repository on github.com over https', () => {
  assert.equal(isPeriphyUrl('https://github.com/lokiy-lwk/periphy'), true);
  assert.equal(isPeriphyUrl('https://github.com/lokiy-lwk/periphy/'), true);
  assert.equal(isPeriphyUrl('https://github.com/lokiy-lwk/periphy/issues/new?template=device-request.yml'), true);
  assert.equal(isPeriphyUrl('https://github.com/lokiy-lwk/periphy/releases/latest'), true);
});

test('isPeriphyUrl rejects lookalike hosts, paths and schemes', () => {
  for (const url of [
    'http://github.com/lokiy-lwk/periphy',
    'https://github.com/lokiy-lwk/periphy-evil',
    'https://github.com/lokiy-lwk/periphy.evil.example',
    'https://github.com/lokiy-lwk/periphyfoo',
    'https://github.com/other/periphy',
    'https://github.com/lokiy-lwk/periphy/../other',
    'https://github.com@evil.example/lokiy-lwk/periphy',
    'https://user:pass@github.com/lokiy-lwk/periphy',
    'https://github.com:8443/lokiy-lwk/periphy',
    'not a url'
  ]) {
    assert.equal(isPeriphyUrl(url), false, url);
  }
});
