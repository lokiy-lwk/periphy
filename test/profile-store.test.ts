import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProfileStore } from '../src/main/store/profile-store';
import type { SettingDescriptor } from '../src/shared/types';

const desc: SettingDescriptor[] = [
  { key: 'sidetone', label: 'S', group: 'g', kind: 'slider', default: 3 },
  { key: 'extendedRange', label: 'X', group: 'g', kind: 'toggle', default: false, scope: 'global' },
  { key: 'vol', label: 'V', group: 'g', kind: 'slider', default: 1, scope: 'device' },
  { key: 'action:reset', label: 'R', group: 'g', kind: 'action', default: '' }
];
const M = 'model_a';
function fresh() {
  const dir = mkdtempSync(join(tmpdir(), 'td-prof-'));
  return { dir, store: new ProfileStore(dir), done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('ensureDefault creates Default profile, splits globals, skips device/action keys', () => {
  const { store, done } = fresh();
  const p = store.ensureDefault(M, desc);
  assert.equal(p.name, 'Default');
  assert.deepEqual(p.settings, { sidetone: 3 });
  assert.deepEqual(store.globalsFor(M), { extendedRange: false });
  assert.equal(store.ensureDefault(M, desc).id, p.id);
  assert.equal(store.forModel(M).length, 1);
  done();
});

test('ensureDefault back-fills settings added later', () => {
  const { store, done } = fresh();
  const p = store.ensureDefault(M, desc.slice(0, 1));
  store.ensureDefault(M, [...desc, { key: 'new', label: 'N', group: 'g', kind: 'slider', default: 7 }]);
  assert.equal(store.byId(p.id)!.settings.new, 7);
  done();
});

test('duplicate (create from existing settings) is an independent copy', () => {
  const { store, done } = fresh();
  const base = store.ensureDefault(M, desc);
  store.setValue(base.id, 'sidetone', 8);
  const copy = store.create(M, 'Default copy', store.byId(base.id)!.settings);
  assert.notEqual(copy.id, base.id);
  assert.equal(copy.settings.sidetone, 8);
  store.setValue(copy.id, 'sidetone', 1);
  assert.equal(store.byId(base.id)!.settings.sidetone, 8);
  done();
});

test('create trims/truncates names and falls back', () => {
  const { store, done } = fresh();
  assert.equal(store.create(M, '  Hello  ', {}).name, 'Hello');
  assert.equal(store.create(M, 'x'.repeat(80), {}).name.length, 50);
  assert.equal(store.create(M, '   ', {}).name, 'New profile');
  done();
});

test('rename via update; empty rename keeps old name; unknown id null', () => {
  const { store, done } = fresh();
  const p = store.create(M, 'A', {});
  assert.equal(store.update(p.id, { name: ' B ' })!.name, 'B');
  assert.equal(store.update(p.id, { name: '  ' })!.name, 'B');
  assert.equal(store.update('nope', { name: 'x' }), null);
  done();
});

test('update merges settings and does not alias input', () => {
  const { store, done } = fresh();
  const p = store.create(M, 'A', { a: 1 });
  const nested = { nested: 1 };
  store.update(p.id, { settings: { b: nested as unknown as number } });
  nested.nested = 99;
  assert.deepEqual(store.byId(p.id)!.settings, { a: 1, b: { nested: 1 } });
  done();
});

test('delete: refuses last profile and "Default"; removes rules; reassigns default', () => {
  const { store, done } = fresh();
  const def = store.ensureDefault(M, desc);
  assert.equal(store.delete(def.id), false);
  const b = store.create(M, 'B', {});
  assert.equal(store.delete(def.id), false, 'Default cannot be deleted');
  store.setDefault(M, b.id);
  store.setRules([{ id: 'r', exe: 'Game.EXE', profileId: b.id, enabled: true }]);
  const c = store.create(M, 'C', {});
  assert.equal(store.delete(b.id), true);
  assert.equal(store.get().appRules.length, 0);
  assert.ok(store.defaultFor(M));
  assert.notEqual(store.defaultFor(M)!.id, b.id);
  assert.equal(store.delete(c.id), true);
  assert.equal(store.delete('nope'), false);
  done();
});

test('setDefault validates model', () => {
  const { store, done } = fresh();
  const a = store.create(M, 'A', {});
  assert.equal(store.setDefault('other', a.id), false);
  assert.equal(store.setDefault(M, a.id), true);
  done();
});

test('globals: set merges, effective overrides profile, returned copy is detached', () => {
  const { store, done } = fresh();
  const p = store.ensureDefault(M, desc);
  store.setGlobals(M, { extendedRange: true });
  store.setGlobals(M, { other: 1 });
  assert.deepEqual(store.globalsFor(M), { extendedRange: true, other: 1 });
  assert.equal(store.effective(p).extendedRange, true);
  store.globalsFor(M).extendedRange = false;
  assert.equal(store.globalsFor(M).extendedRange, true);
  const q = store.create(M, 'Q', { extendedRange: false });
  assert.equal(store.effective(q).extendedRange, true, 'globals win over per-profile value');
  done();
});

test('app rules: normalise exe, drop unknown profiles, ruleFor honours enabled+model', () => {
  const { store, done } = fresh();
  const a = store.create(M, 'A', {});
  const rules = store.setRules([
    { id: '', exe: ' Game.EXE ', profileId: a.id, enabled: true },
    { id: 'x', exe: 'ghost.exe', profileId: 'missing', enabled: true },
    { id: 'y', exe: '', profileId: a.id, enabled: true }
  ]);
  assert.equal(rules.length, 1);
  assert.equal(rules[0].exe, 'game.exe');
  assert.ok(rules[0].id);
  assert.equal(store.ruleFor('game.exe', M)!.id, a.id);
  assert.equal(store.ruleFor('game.exe', 'other'), undefined);
  assert.equal(store.ruleFor(null, M), undefined);
  store.setRules([{ ...rules[0], enabled: false }]);
  assert.equal(store.ruleFor('game.exe', M), undefined);
  done();
});

test('user presets: save, update by id, delete', () => {
  const { store, done } = fresh();
  const bands = [{ enabled: true, type: 'peaking' as const, frequency: 100, gain: 1, q: 1 }];
  let l = store.saveUserPreset(M, { id: '', name: ' Mine ', builtIn: true, bands });
  assert.equal(l.length, 1);
  assert.equal(l[0].name, 'Mine');
  assert.equal(l[0].builtIn, false);
  const id = l[0].id;
  l = store.saveUserPreset(M, { id, name: 'Renamed', builtIn: false, bands });
  assert.equal(l.length, 1);
  assert.equal(l[0].name, 'Renamed');
  assert.equal(store.deleteUserPreset(M, id).length, 0);
  done();
});

test('persistence: flush then reload; corrupt file falls back to empty', () => {
  const { dir, store, done } = fresh();
  const p = store.create(M, 'Persist', { a: 1 });
  store.setGlobals(M, { g: 1 });
  store.flush();
  const again = new ProfileStore(dir);
  assert.equal(again.byId(p.id)!.name, 'Persist');
  assert.deepEqual(again.globalsFor(M), { g: 1 });
  writeFileSync(join(dir, 'profiles.json'), '{not json');
  assert.equal(new ProfileStore(dir).get().profiles.length, 0);
  done();
});

test('change events fire on mutations', () => {
  const { store, done } = fresh();
  let n = 0;
  store.changes.on(() => n++);
  const p = store.create(M, 'A', {});
  store.setValue(p.id, 'k', 1);
  store.update(p.id, { name: 'Z' });
  assert.equal(n, 3);
  done();
});
