// Tray quick actions and quick-action global hotkeys: accelerator parsing, duplicate detection,
// action dispatch, config sanitisation and the pure tray-menu model. No Electron, no hardware.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAccelerator, planActionHotkeys, validateAccelerator,
  type ActionHotkeysConfig
} from '../src/shared/hotkeys';
import { ActionHotkeyManager, type ShortcutRegistrar } from '../src/main/features/hotkeys/global';
import { executeHotkeyAction, type HotkeyRuntime } from '../src/main/features/hotkeys/actions';
import { lightingState, muteState, toggleLighting, toggleMute, type DeviceWriter } from '../src/main/features/device-actions';
import { sanitizeConfig } from '../src/main/features/config';
import { buildTrayMenu, type TrayNode } from '../src/main/tray-menu';
import type { DeviceSummary, Profile, ProfileStoreData, SetResult, SettingDescriptor, SettingValue } from '../src/shared/types';

function device(over: Partial<DeviceSummary> = {}, settings: Record<string, SettingValue> = {}): DeviceSummary {
  return {
    id: 'd1', driverId: 'test', name: 'Rig', model: 'm1', vendorId: 0, productId: 0, mock: false,
    experimental: false, protocolSource: '', category: 'headset', imageKey: 'headset',
    status: { connected: true, connection: 'usb', battery: 82, charging: false, extra: {}, updatedAt: 0 },
    settings, descriptors: [], activeProfileId: null, lastError: null,
    ...over
  };
}

const desc = (key: string, extra: Partial<SettingDescriptor> = {}): SettingDescriptor => ({
  key, label: key, group: 'Test', kind: 'toggle', default: false, ...extra
});

const effects: SettingDescriptor = {
  key: 'lighting.effect', label: 'Effect', group: 'Lighting', kind: 'select', default: 'static',
  options: [{ value: 'off', label: 'Off' }, { value: 'static', label: 'Static' }]
};

// ---- accelerator parsing --------------------------------------------------------------------
test('accelerators normalise modifiers and key casing', () => {
  assert.equal(normalizeAccelerator('ctrl+alt+1'), 'Control+Alt+1');
  assert.equal(normalizeAccelerator('CmdOrCtrl+Shift+F10'), 'CommandOrControl+Shift+F10');
  assert.equal(normalizeAccelerator('  shift + f9 '), 'Shift+F9');
  assert.equal(normalizeAccelerator('option+Space'), 'Alt+Space');
  assert.equal(normalizeAccelerator('meta+z'), 'Super+Z');
  assert.equal(normalizeAccelerator('F8'), 'F8');
  assert.equal(normalizeAccelerator('VolumeUp'), 'VolumeUp');
});

test('accelerators reject malformed, reserved and typing-hijacking combinations', () => {
  const error = (raw: unknown) => validateAccelerator(raw).error;
  assert.equal(error(''), 'empty');
  assert.equal(error('   '), 'empty');
  assert.equal(error('nope'), 'invalid');
  assert.equal(error('A'), 'no-modifier');
  assert.equal(error('PrintScreen'), 'no-modifier');
  assert.equal(error('Ctrl+Ctrl+A'), 'invalid');
  assert.equal(error('Ctrl+Alt'), 'invalid');
  assert.equal(error('Ctrl+Alt+A+B'), 'invalid');
  assert.equal(error('Ctrl+Alt+NotAKey'), 'invalid');
  assert.equal(error('Alt+F4'), 'reserved');
  assert.equal(error('super+l'), 'reserved');
  assert.equal(error('Control+Alt+Delete'), 'reserved');
  assert.equal(error('x'.repeat(80)), 'too-long');
});

test('plan reports duplicates, reserved keys and conflicts with other hotkeys', () => {
  const cfg: ActionHotkeysConfig = {
    enabled: true,
    bindings: [
      { id: 'a', accelerator: 'Ctrl+Alt+1', action: 'mute', enabled: true },
      { id: 'b', accelerator: 'control+alt+1', action: 'toggleWindow', enabled: true },
      { id: 'c', accelerator: 'Ctrl+Alt+2', action: 'toggleLighting', enabled: false },
      { id: 'd', accelerator: 'Alt+F4', action: 'mute', enabled: true },
      { id: 'e', accelerator: 'Ctrl+Alt+3', action: 'cycleProfile', enabled: true }
    ]
  };
  const plan = planActionHotkeys(cfg);
  assert.deepEqual(plan.register.map((b) => b.id), ['a', 'e']);
  assert.deepEqual(plan.register.map((b) => b.accelerator), ['Control+Alt+1', 'Control+Alt+3']);
  assert.deepEqual(plan.failed, [
    { id: 'b', accelerator: 'Control+Alt+1', reason: 'duplicate' },
    { id: 'd', accelerator: 'Alt+F4', reason: 'reserved' }
  ]);

  const taken = planActionHotkeys(cfg, ['Ctrl+Alt+3']);
  assert.deepEqual(taken.register.map((b) => b.id), ['a']);
  assert.ok(taken.failed.some((f) => f.id === 'e' && f.reason === 'duplicate'));
});

// ---- registration lifecycle -----------------------------------------------------------------
class FakeRegistrar implements ShortcutRegistrar {
  readonly calls: string[] = [];
  readonly unregistered: string[] = [];
  readonly callbacks = new Map<string, () => void>();
  constructor(private outcome: 'ok' | 'fail' | 'throw' = 'ok') {}

  register(accelerator: string, cb: () => void): boolean {
    this.calls.push(accelerator);
    if (this.outcome === 'throw') throw new Error('platform refused');
    if (this.outcome === 'fail') return false;
    this.callbacks.set(accelerator, cb);
    return true;
  }

  unregister(accelerator: string): void { this.unregistered.push(accelerator); }
}

function runtime(): HotkeyRuntime & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    cycleProfile: () => calls.push('cycleProfile'),
    mute: () => calls.push('mute'),
    toggleLighting: () => calls.push('toggleLighting'),
    toggleWindow: () => calls.push('toggleWindow')
  };
}

test('disabled hotkey config registers nothing', () => {
  const registrar = new FakeRegistrar();
  const manager = new ActionHotkeyManager(registrar, runtime());
  const status = manager.apply({ enabled: false, bindings: [{ id: 'a', accelerator: 'Ctrl+Alt+1', action: 'mute', enabled: true }] });
  assert.deepEqual(status, { registered: [], failed: [] });
  assert.deepEqual(registrar.calls, []);
  manager.dispose();
});

test('applying a config replaces previous registrations and dispatch reaches the runtime', () => {
  const registrar = new FakeRegistrar();
  const rt = runtime();
  const manager = new ActionHotkeyManager(registrar, rt);
  const first = manager.apply({ enabled: true, bindings: [{ id: 'a', accelerator: 'Ctrl+Alt+1', action: 'mute', enabled: true }] });
  assert.deepEqual(first, { registered: ['Control+Alt+1'], failed: [] });
  registrar.callbacks.get('Control+Alt+1')?.();
  assert.deepEqual(rt.calls, ['mute']);

  manager.apply({ enabled: true, bindings: [{ id: 'b', accelerator: 'Shift+F9', action: 'toggleWindow', enabled: true }] });
  assert.deepEqual(registrar.unregistered, ['Control+Alt+1']);
  registrar.callbacks.get('Shift+F9')?.();
  assert.deepEqual(rt.calls, ['mute', 'toggleWindow']);

  manager.dispose();
  assert.deepEqual(registrar.unregistered, ['Control+Alt+1', 'Shift+F9']);
});

test('registration failures and platform throws are reported without crashing', () => {
  for (const outcome of ['fail', 'throw'] as const) {
    const manager = new ActionHotkeyManager(new FakeRegistrar(outcome), runtime());
    const status = manager.apply({ enabled: true, bindings: [{ id: 'a', accelerator: 'Ctrl+Alt+1', action: 'mute', enabled: true }] });
    assert.deepEqual(status.registered, []);
    assert.deepEqual(status.failed, [{ id: 'a', accelerator: 'Control+Alt+1', reason: 'unavailable' }]);
    manager.dispose();
  }
});

test('action dispatch maps every action and ignores unknown ones', () => {
  const rt = runtime();
  assert.equal(executeHotkeyAction('cycleProfile', rt), true);
  assert.equal(executeHotkeyAction('mute', rt), true);
  assert.equal(executeHotkeyAction('toggleLighting', rt), true);
  assert.equal(executeHotkeyAction('toggleWindow', rt), true);
  assert.deepEqual(rt.calls, ['cycleProfile', 'mute', 'toggleLighting', 'toggleWindow']);
  assert.equal(executeHotkeyAction('nope', rt), false);
  assert.equal(executeHotkeyAction(null, rt), false);
});

// ---- config sanitisation --------------------------------------------------------------------
test('action hotkeys are sanitised, normalised and de-duplicated', () => {
  const cfg = sanitizeConfig({
    actionHotkeys: {
      enabled: true,
      bindings: [
        { id: 'a', accelerator: 'ctrl+alt+1', action: 'mute', enabled: true },
        { id: 'a', accelerator: 'Ctrl+Alt+2', action: 'toggleLighting' },
        { id: 'dup', accelerator: 'control+alt+1', action: 'mute' },
        { id: 'bad', accelerator: 'Alt+F4', action: 'mute' },
        { id: 'action', accelerator: 'Ctrl+Alt+4', action: 'explode' },
        { id: 'z', accelerator: 'Ctrl+Alt+3', action: 'toggleWindow', enabled: false }
      ]
    }
  });
  assert.equal(cfg.actionHotkeys.enabled, true);
  assert.deepEqual(cfg.actionHotkeys.bindings, [
    { id: 'a', accelerator: 'Control+Alt+1', action: 'mute', enabled: true },
    { id: 'hk_2', accelerator: 'Control+Alt+2', action: 'toggleLighting', enabled: true },
    { id: 'z', accelerator: 'Control+Alt+3', action: 'toggleWindow', enabled: false }
  ]);
  // A patch that only flips `enabled` keeps the stored bindings.
  const toggled = sanitizeConfig({ actionHotkeys: { enabled: false } }, cfg);
  assert.equal(toggled.actionHotkeys.enabled, false);
  assert.deepEqual(toggled.actionHotkeys.bindings, cfg.actionHotkeys.bindings);
});

test('action hotkeys keep defaults for junk input', () => {
  const cfg = sanitizeConfig({ actionHotkeys: { enabled: 'yes', bindings: 'nope' } });
  assert.deepEqual(cfg.actionHotkeys, { enabled: false, bindings: [] });
});

// ---- device actions -------------------------------------------------------------------------
test('mute and lighting helpers only use the manager set path', async () => {
  const d = device({ descriptors: [desc('input.mute'), effects] }, { 'input.mute': false, 'lighting.effect': 'static' });
  const writes: Array<[string, SettingValue]> = [];
  const writer: DeviceWriter = {
    get: () => d,
    set: async (id, key, value): Promise<SetResult> => { writes.push([`${id}:${key}`, value]); d.settings[key] = value; return { ok: true }; }
  };
  assert.equal(muteState(d), false);
  assert.equal(lightingState(d), true);
  await toggleMute(writer, d.id);
  await toggleLighting(writer, d.id);
  await toggleLighting(writer, d.id);
  assert.deepEqual(writes, [
    ['d1:input.mute', true],
    ['d1:lighting.effect', 'off'],
    ['d1:lighting.effect', 'static']
  ]);
});

test('devices without mute or lighting controls are ignored', async () => {
  const d = device();
  const writer: DeviceWriter = { get: () => d, set: async () => ({ ok: true }) };
  assert.equal(muteState(d), null);
  assert.equal(lightingState(d), null);
  assert.equal((await toggleMute(writer, d.id)).ok, false);
  assert.equal((await toggleLighting(writer, d.id)).ok, false);
});

// ---- tray menu model ------------------------------------------------------------------------
const profile = (id: string, name: string): Profile => ({
  id, name, model: 'm1', settings: {}, createdAt: 0, updatedAt: 0
});

const store = (): ProfileStoreData => ({
  version: 1,
  profiles: [profile('p1', 'Default'), profile('p2', 'Game')],
  defaults: { m1: 'p2' },
  appRules: [],
  userPresets: {},
  globals: {}
});

const flatten = (nodes: TrayNode[]): TrayNode[] => nodes.flatMap((n) => (n.type === 'submenu' ? [n, ...flatten(n.items)] : [n]));

test('tray model exposes summary, quick profile/mute/lighting actions and window/quit', () => {
  const d = device({ activeProfileId: 'p1', descriptors: [desc('input.mute'), effects] },
    { 'input.mute': true, 'lighting.effect': 'static' });
  const nodes = buildTrayMenu({
    appName: 'Periphy', lang: 'en', devices: [d], profiles: store(), startAtLogin: true, appSwitching: false
  });
  const all = flatten(nodes);
  assert.ok(all.some((n) => n.type === 'info' && n.label === 'Rig: 82%'));
  assert.ok(all.some((n) => n.type === 'item' && n.label === 'Open Periphy' && n.command.type === 'show'));
  assert.ok(all.some((n) => n.type === 'item' && n.label === 'Settings' && n.command.type === 'settings'));
  assert.ok(all.some((n) => n.type === 'check' && n.label === 'Mute microphone' && n.checked === true));
  assert.ok(all.some((n) => n.type === 'check' && n.label === 'Lighting' && n.checked === true));
  assert.ok(all.some((n) => n.type === 'check' && n.label === 'Start at login' && n.checked === true));
  assert.ok(all.some((n) => n.type === 'check' && n.label === 'Switch profiles per app' && n.checked === false));
  assert.ok(all.some((n) => n.type === 'item' && n.label === 'Quit Periphy' && n.command.type === 'quit'));

  const mute = all.find((n) => n.type === 'check' && n.label === 'Mute microphone');
  assert.deepEqual(mute?.type === 'check' ? mute.command : null, { type: 'mute', deviceId: 'd1' });
  const lighting = all.find((n) => n.type === 'check' && n.label === 'Lighting');
  assert.deepEqual(lighting?.type === 'check' ? lighting.command : null, { type: 'lighting', deviceId: 'd1' });

  const profiles = all.find((n) => n.type === 'submenu');
  assert.equal(profiles?.type === 'submenu' ? profiles.label : '', 'Profiles');
  const radios = profiles?.type === 'submenu' ? profiles.items : [];
  assert.deepEqual(radios.map((r) => r.type === 'radio' ? [r.label, r.checked] : null), [['Default', true], ['Game', false]]);
});

test('tray model localises labels and omits unsupported quick actions', () => {
  const d = device({ activeProfileId: null });
  const nodes = buildTrayMenu({
    appName: 'Periphy', lang: 'fr', devices: [d], profiles: store(), startAtLogin: false, appSwitching: true
  });
  const all = flatten(nodes);
  assert.ok(all.some((n) => n.type === 'item' && n.label === 'Ouvrir Periphy'));
  assert.ok(all.some((n) => n.type === 'item' && n.label === 'Paramètres'));
  assert.ok(all.some((n) => n.type === 'info' && n.label === 'Rig: 82%'));
  assert.ok(!all.some((n) => n.type === 'check' && (n.label === 'Couper le micro' || n.label === 'Éclairage')));
  // No active profile id: the stored default for the model is selected.
  const radios = all.find((n) => n.type === 'submenu');
  assert.deepEqual(radios?.type === 'submenu' ? radios.items.map((r) => r.type === 'radio' ? r.checked : null) : [], [false, true]);
  assert.ok(all.some((n) => n.type === 'item' && n.label === 'Quitter Periphy'));
});

test('tray model reports no device and keeps quit available', () => {
  const nodes = buildTrayMenu({
    appName: 'Periphy', lang: 'en', devices: [], profiles: store(), startAtLogin: false, appSwitching: false
  });
  const all = flatten(nodes);
  assert.ok(all.some((n) => n.type === 'info' && n.label === 'No device connected'));
  assert.ok(all.some((n) => n.type === 'item' && n.command.type === 'quit'));
  assert.ok(!all.some((n) => n.type === 'submenu'));
});
