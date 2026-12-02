import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateObsUrl, validateDiscordClientId, validateDiscordButton, validButtons,
  validateTemplate, normalizeSceneKey, parseSceneMap, formatSceneMap,
  validateWebhookUrl, validateHomeAssistantUrl, validateEntityPrefix, entityIds
} from '../src/renderer/src/lib/integration-form';

test('validateObsUrl accepts loopback ws URLs only', () => {
  assert.equal(validateObsUrl('ws://127.0.0.1:4455'), null);
  assert.equal(validateObsUrl('  ws://localhost '), null);
  assert.equal(validateObsUrl('ws://[::1]:9000'), null);
  assert.equal(validateObsUrl(''), 'empty');
  assert.equal(validateObsUrl('   '), 'empty');
  assert.equal(validateObsUrl('not a url'), 'invalid');
  assert.equal(validateObsUrl('wss://127.0.0.1:4455'), 'protocol');
  assert.equal(validateObsUrl('http://127.0.0.1:4455'), 'protocol');
  assert.equal(validateObsUrl('ws://user:pass@127.0.0.1:4455'), 'credentials');
  assert.equal(validateObsUrl('ws://192.168.1.4:4455'), 'host');
  assert.equal(validateObsUrl('ws://example.com:4455'), 'host');
  assert.equal(validateObsUrl('ws://127.0.0.1:4455/path'), 'path');
  assert.equal(validateObsUrl('ws://127.0.0.1:4455?x=1'), 'path');
});

test('validateDiscordClientId enforces 15-25 digits', () => {
  assert.equal(validateDiscordClientId(''), 'empty');
  assert.equal(validateDiscordClientId('   '), 'empty');
  assert.equal(validateDiscordClientId('123456789012345'), null);
  assert.equal(validateDiscordClientId('1234567890123456789012345'), null);
  assert.equal(validateDiscordClientId('12345678901234'), 'format');
  assert.equal(validateDiscordClientId('12345678901234567890123456'), 'format');
  assert.equal(validateDiscordClientId('12345678901234a'), 'format');
  assert.equal(validateDiscordClientId(' 123456789012345 '), null);
});

test('validateDiscordButton reports field-level errors', () => {
  assert.deepEqual(validateDiscordButton({ label: 'Site', url: 'https://example.com' }), {});
  assert.deepEqual(validateDiscordButton({ label: '', url: '' }), { label: 'empty', url: 'empty' });
  assert.deepEqual(validateDiscordButton({ label: 'x'.repeat(65), url: 'ftp://example.com' }), { label: 'toolong', url: 'protocol' });
  assert.deepEqual(validateDiscordButton({ label: 'a', url: 'https://example.com/' + 'x'.repeat(500) }), { url: 'toolong' });
  assert.deepEqual(validateDiscordButton({ label: 'a', url: 'example.com' }), { url: 'protocol' });
});

test('validButtons drops invalid rows, trims and caps at two', () => {
  const list = [
    { label: ' One ', url: ' https://one.example ' },
    { label: '', url: 'https://bad.example' },
    { label: 'Two', url: 'https://two.example' },
    { label: 'Three', url: 'https://three.example' }
  ];
  assert.deepEqual(validButtons(list), [
    { label: 'One', url: 'https://one.example' },
    { label: 'Two', url: 'https://two.example' }
  ]);
});

test('validateTemplate detects overlength only', () => {
  assert.equal(validateTemplate(''), null);
  assert.equal(validateTemplate('x'.repeat(200)), null);
  assert.equal(validateTemplate('x'.repeat(201)), 'toolong');
  assert.equal(validateTemplate('x'.repeat(10), 9), 'toolong');
});

test('normalizeSceneKey lowercases basenames', () => {
  assert.equal(normalizeSceneKey('  Overwatch.EXE '), 'overwatch.exe');
  assert.equal(normalizeSceneKey('C:\\Games\\Overwatch\\Overwatch.exe'), 'overwatch.exe');
  assert.equal(normalizeSceneKey('/opt/game/game.bin'), 'game.bin');
  assert.equal(normalizeSceneKey('   '), '');
});

test('parseSceneMap handles paths, comments, blank lines and errors', () => {
  const parsed = parseSceneMap([
    '# comment',
    '',
    'Overwatch.exe = Gameplay',
    'C:\\Games\\Deep Rock\\DRG.exe=Deep Rock',
    'bad line',
    '= Missing key',
    'missing.scene =',
    'good = Scene = with equals'
  ].join('\n'));

  assert.deepEqual(parsed.map, {
    'overwatch.exe': 'Gameplay',
    'drg.exe': 'Deep Rock',
    'good': 'Scene = with equals'
  });
  assert.deepEqual(parsed.errors, [
    { line: 5, reason: 'missingSeparator' },
    { line: 6, reason: 'emptyKey' },
    { line: 7, reason: 'emptyScene' }
  ]);
  assert.equal(parsed.map['missing.scene'], undefined);
});

test('parseSceneMap rejects prototype keys', () => {
  const parsed = parseSceneMap('__proto__ = Bad\nconstructor = Bad\nok = Good');
  assert.deepEqual(parsed.map, { ok: 'Good' });
  assert.deepEqual(parsed.errors, [
    { line: 1, reason: 'reservedKey' },
    { line: 2, reason: 'reservedKey' }
  ]);
});

test('parseSceneMap caps key and scene lengths', () => {
  const parsed = parseSceneMap(`${'k'.repeat(120)} = ${'s'.repeat(240)}`);
  assert.equal(parsed.errors.length, 0);
  assert.equal(Object.keys(parsed.map)[0].length, 100);
  assert.equal(Object.values(parsed.map)[0].length, 200);
});

test('formatSceneMap sorts keys and round-trips', () => {
  const text = formatSceneMap({ 'b.exe': 'B', 'a.exe': 'A' });
  assert.equal(text, 'a.exe = A\nb.exe = B');
  assert.deepEqual(parseSceneMap(text).map, { 'a.exe': 'A', 'b.exe': 'B' });
  assert.equal(formatSceneMap({}), '');
});

test('webhook and Home Assistant URLs require https on remote hosts', () => {
  assert.equal(validateWebhookUrl('https://example.com/hook'), null);
  assert.equal(validateWebhookUrl('http://127.0.0.1:9000/hook'), null);
  assert.equal(validateWebhookUrl('http://example.com/hook'), 'protocol');
  assert.equal(validateWebhookUrl('ftp://example.com/hook'), 'protocol');
  assert.equal(validateWebhookUrl('https://user:pass@example.com/hook'), 'credentials');
  assert.equal(validateWebhookUrl(''), 'empty');
  assert.equal(validateWebhookUrl('nope'), 'invalid');
  assert.equal(validateHomeAssistantUrl('https://ha.example:8123'), null);
  assert.equal(validateHomeAssistantUrl('http://localhost:8123'), null);
  assert.equal(validateHomeAssistantUrl('http://ha.example:8123'), 'protocol');
  assert.equal(validateHomeAssistantUrl('https://ha.example/?q=1'), 'invalid');
});

test('entity prefix validation and preview match the main-process sanitiser', () => {
  assert.equal(validateEntityPrefix(''), null);
  assert.equal(validateEntityPrefix('desk_one'), null);
  assert.equal(validateEntityPrefix('Desk One'), 'format');
  assert.equal(validateEntityPrefix('x'.repeat(25)), 'toolong');
  assert.deepEqual(entityIds('Desk'), [
    'sensor.desk_battery', 'sensor.desk_charging', 'sensor.desk_device', 'sensor.desk_profile', 'sensor.desk_muted'
  ]);
  assert.equal(entityIds('')[0], 'sensor.periphy_battery');
});
