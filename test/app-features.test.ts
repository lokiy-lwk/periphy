import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseBundle, safeFileName, toBundle } from '../src/main/features/profiles-plus/bundle';
import { parseVdf, steamLibraryPaths, parseAppManifest, scanGames } from '../src/main/features/profiles-plus/games';
import { cycle, HotkeyManager } from '../src/main/features/profiles-plus/hotkeys';
import { dryRun, NullMacroPlayer, parseMacroAction, sanitizeMacro } from '../src/main/features/macros/model';
import { MacroStore } from '../src/main/features/macros/store';
import { matchEffect, planDevice, syncScene } from '../src/main/features/lighting/scene';
import { decodeController, encodeLedColors, encodePacket, hexToRgb } from '../src/main/features/lighting/openrgb';
import { OsdDiffer } from '../src/main/features/osd/events';
import { osdBounds } from '../src/main/features/osd/window';
import { BatteryTracker } from '../src/main/features/battery/tracker';
import { HttpEventApi, parseEvent, tokenOk } from '../src/main/features/integrations/http-api';
import { checkForUpdates, isNewer, parseRepo } from '../src/main/features/updates/check';
import { defaultConfig, FeaturesConfigStore, sanitizeConfig } from '../src/main/features/config';
import { eventsToSteps } from '../src/renderer/src/features/macros/recorder';
import type { DeviceSummary, Profile, SettingDescriptor } from '../src/shared/types';
import type { LightingScene } from '../src/shared/app-features';

const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'td-af-')); return { d, done: () => rmSync(d, { recursive: true, force: true }) }; };

// ---- Profiles+ ------------------------------------------------------------------------------
const prof: Profile = { id: 'p1', name: 'Jeu / FPS', model: 'm_a', settings: { sidetone: 4, eq: 'x' }, createdAt: 1, updatedAt: 1 };

test('profile bundle round-trips and rejects junk', () => {
  const b = parseBundle(JSON.stringify(toBundle(prof, ['Game.EXE'])));
  assert.equal(b.profile.name, 'Jeu / FPS');
  assert.deepEqual(b.profile.settings, prof.settings);
  assert.deepEqual(b.rules, ['game.exe']);
  assert.ok(safeFileName(prof.name).endsWith('.periphy-profile.json'));
  assert.ok(!safeFileName('a/b:c').includes('/'));
  assert.throws(() => parseBundle('{'), /JSON/);
  assert.throws(() => parseBundle('{"format":"other"}'), /not a Periphy/);
  assert.throws(() => parseBundle(JSON.stringify({ ...toBundle(prof), version: 9 })), /version/);
  assert.throws(() => parseBundle(JSON.stringify({ format: 'periphy-profile', version: 1, profile: { name: 'x', model: '../x', settings: {} } })), /model/);
  assert.throws(() => parseBundle(JSON.stringify({ format: 'periphy-profile', version: 1, profile: { name: 'x', model: 'm', settings: { a: null } } })), /invalid value/);
});

const LIB = `"libraryfolders"
{
  "0" { "path" "C:\\\\Program Files (x86)\\\\Steam" "apps" { "730" "1" } }
  "1" { "path" "D:\\\\Games" }
}`;
const ACF = `"AppState" { "appid" "730" "name" "Counter-Strike 2" "installdir" "CS2" // comment
}`;

test('VDF parsing: library folders and app manifest', () => {
  assert.deepEqual(steamLibraryPaths(LIB), ['C:\\Program Files (x86)\\Steam', 'D:\\Games']);
  assert.deepEqual(parseAppManifest(ACF), { appid: '730', name: 'Counter-Strike 2', installdir: 'CS2' });
  assert.equal(parseAppManifest('"AppState" { }'), null);
  assert.deepEqual(parseVdf('"a" { "b" "c" }'), { a: { b: 'c' } });
});

test('scanGames finds Steam and Epic games read-only', () => {
  const { d, done } = tmp();
  const steam = join(d, 'Steam');
  mkdirSync(join(steam, 'steamapps', 'common', 'CS2', 'bin'), { recursive: true });
  writeFileSync(join(steam, 'steamapps', 'libraryfolders.vdf'), `"libraryfolders" { "0" { "path" "${steam.replace(/\\/g, '\\\\')}" } }`);
  writeFileSync(join(steam, 'steamapps', 'appmanifest_730.acf'), ACF);
  writeFileSync(join(steam, 'steamapps', 'common', 'CS2', 'bin', 'cs2.exe'), '');
  writeFileSync(join(steam, 'steamapps', 'common', 'CS2', 'unins000.exe'), '');
  const man = join(d, 'Manifests');
  const epicGame = join(d, 'Epic', 'Fortnite');
  mkdirSync(man, { recursive: true });
  mkdirSync(epicGame, { recursive: true });
  writeFileSync(join(man, 'a.item'), JSON.stringify({ DisplayName: 'Fortnite', InstallLocation: epicGame, LaunchExecutable: 'FortniteClient.exe', AppName: 'Fn' }));
  const r = scanGames({ steamRoots: [steam], epicManifestDirs: [man], epicInstallDirs: [join(d, 'Epic')] });
  const cs = r.games.find((g) => g.name === 'Counter-Strike 2');
  assert.deepEqual(cs?.exes, ['cs2.exe']);
  assert.deepEqual(r.games.find((g) => g.name === 'Fortnite')?.exes, ['fortniteclient.exe']);
  assert.equal(r.games.filter((g) => g.name === 'Fortnite').length, 1); // not duplicated by the folder scan
  done();
});

test('hotkeys cycle profiles and register accelerators', () => {
  assert.equal(cycle([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 'c', 1), 'a');
  assert.equal(cycle([{ id: 'a' }, { id: 'b' }], 'a', -1), 'b');
  assert.equal(cycle([], null, 1), null);
  const reg = new Map<string, () => void>();
  const activated: string[] = [];
  const list = [{ ...prof, id: 'a' }, { ...prof, id: 'b' }];
  let cur = 'a';
  const hk = new HotkeyManager({
    registrar: { register: (a, cb) => (a === 'BAD' ? false : (reg.set(a, cb), true)), unregister: (a) => void reg.delete(a) },
    models: () => ['m_a'], profilesFor: () => list, currentId: () => cur,
    activate: (_m, id) => { activated.push(id); cur = id; }, profileById: (id) => list.find((p) => p.id === id)
  });
  const st = hk.apply({ enabled: true, next: 'N', previous: 'BAD', select: { S: 'a' } });
  assert.deepEqual(st, { registered: ['N', 'S'], failed: ['BAD'] });
  reg.get('N')!();
  reg.get('S')!();
  assert.deepEqual(activated, ['b', 'a']);
  assert.deepEqual(hk.apply({ enabled: false, next: 'N', previous: '', select: {} }), { registered: [], failed: [] });
  assert.equal(reg.size, 0);
});

// ---- Macros ---------------------------------------------------------------------------------
test('macro sanitising, dry run and null player', async () => {
  const m = sanitizeMacro({
    name: '  Combo  ', repeat: { mode: 'count', count: 2 },
    steps: [{ type: 'key', key: 'KeyA', action: 'down' }, { type: 'delay', ms: 100 }, { type: 'bogus' }, { type: 'mouse', button: 'left', action: 'click' }, { type: 'delay', ms: -5 }]
  });
  assert.equal(m.name, 'Combo');
  assert.equal(m.steps.length, 4);
  const tl = dryRun(m);
  assert.equal(tl.entries.length, 8);
  assert.ok(tl.totalMs >= 200);
  assert.ok(tl.warnings.some((w) => w.includes('KeyA')), 'unreleased key is reported');
  assert.equal(parseMacroAction('macro:abc'), 'abc');
  assert.equal(parseMacroAction('default'), null);
  const r = await new NullMacroPlayer().play(m);
  assert.equal(r.supported, false);
  const many = sanitizeMacro({ steps: Array.from({ length: 900 }, () => ({ type: 'delay', ms: 1 })) });
  assert.equal(many.steps.length, 500);
});

test('macro store persists', () => {
  const { d, done } = tmp();
  const s = new MacroStore(d);
  const m = s.save({ name: 'A', steps: [{ type: 'delay', ms: 10 }] });
  s.flush();
  assert.equal(new MacroStore(d).get(m.id)?.name, 'A');
  assert.ok(s.delete(m.id));
  assert.deepEqual(s.list(), []);
  done();
});

test('recorder turns timestamps into delays', () => {
  const steps = eventsToSteps([
    { at: 0, step: { type: 'key', key: 'KeyA', action: 'down' } },
    { at: 3, step: { type: 'key', key: 'KeyA', action: 'up' } },
    { at: 250, step: { type: 'mouse', button: 'left', action: 'down' } }
  ]);
  assert.deepEqual(steps.map((s) => s.type), ['key', 'key', 'delay', 'mouse']);
});

// ---- Lighting -------------------------------------------------------------------------------
const lightDesc: SettingDescriptor[] = [
  { key: 'lighting.effect', label: 'E', group: 'L', kind: 'select', default: 'wave', options: [{ value: 'wave', label: 'Wave' }, { value: 'spectrum_cycle', label: 'Spectrum cycle' }, { value: 'static', label: 'Static' }] },
  { key: 'lighting.color1', label: 'C', group: 'L', kind: 'color', default: '#000000' },
  { key: 'lighting.color2', label: 'C2', group: 'L', kind: 'color', default: '#000000' },
  { key: 'lighting.brightness', label: 'B', group: 'L', kind: 'slider', min: 0, max: 255, step: 5, default: 100 },
  { key: 'lighting.speed', label: 'S', group: 'L', kind: 'slider', min: 1, max: 5, step: 1, default: 3 },
  { key: 'lighting.zones', label: 'Z', group: 'L', kind: 'colorZones', default: { zones: {} }, zones: { zones: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] } }
];
const scene: LightingScene = { effect: 'spectrum', color1: '#112233', color2: '#445566', brightness: 50, speed: 10 };
const dev = (id: string, descriptors: SettingDescriptor[], connected = true) => ({ id, name: id, descriptors, status: { connected }, mock: false } as unknown as DeviceSummary);

test('lighting plan maps the scene to the keys a device exposes', () => {
  assert.equal(matchEffect(lightDesc[0], 'spectrum'), 'spectrum_cycle');
  assert.equal(matchEffect(lightDesc[0], 'breathing'), undefined);
  const p = planDevice(dev('k', lightDesc), scene);
  assert.equal(p.settings['lighting.effect'], 'spectrum_cycle');
  assert.equal(p.settings['lighting.color1'], '#112233');
  assert.equal(p.settings['lighting.brightness'], 130);
  assert.equal(p.settings['lighting.speed'], 5);
  assert.deepEqual(p.settings['lighting.zones'], { zones: { a: '#112233', b: '#112233' } });
  const none = planDevice(dev('h', [{ key: 'sidetone', label: 'S', group: 'g', kind: 'slider', default: 1 }]), scene);
  assert.ok(none.unsupported);
  assert.deepEqual(none.settings, {});
});

test('lighting sync only touches connected devices with lighting keys', async () => {
  const sent: string[] = [];
  const list = [dev('k', lightDesc), dev('h', []), dev('off', lightDesc, false)];
  const res = await syncScene({ list: () => list, set: async (id, key) => { sent.push(`${id}:${key}`); return key === 'lighting.speed' ? { ok: true, deferred: true } : { ok: true }; } }, scene);
  assert.deepEqual(res.map((r) => r.deviceId), ['k', 'h']);
  assert.ok(res[1].unsupported);
  assert.deepEqual(res[0].deferred, ['lighting.speed']);
  assert.ok(sent.every((s) => s.startsWith('k:')));
});

test('OpenRGB protocol encoding and controller decoding', () => {
  const pkt = encodePacket(2, 1050, Buffer.from([1, 2, 3]));
  assert.equal(pkt.subarray(0, 4).toString(), 'ORGB');
  assert.equal(pkt.readUInt32LE(4), 2);
  assert.equal(pkt.readUInt32LE(8), 1050);
  assert.equal(pkt.readUInt32LE(12), 3);
  const leds = encodeLedColors([[1, 2, 3], [4, 5, 6]]);
  assert.equal(leds.readUInt32LE(0), leds.length);
  assert.equal(leds.readUInt16LE(4), 2);
  assert.deepEqual([...leds.subarray(6, 10)], [1, 2, 3, 0]);
  assert.deepEqual(hexToRgb('#ff8000'), [255, 128, 0]);

  const str = (s: string) => { const b = Buffer.from(s + '\0'); const h = Buffer.alloc(2); h.writeUInt16LE(b.length); return Buffer.concat([h, b]); };
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
  const data = Buffer.concat([
    u32(0), u32(5), str('Fake Board'), str('ACME'), str('d'), str('v'), str('s'), str('l'),
    u16(1), u32(0),
    str('Direct'), Buffer.alloc(48), u16(1), Buffer.alloc(4),           // one mode with one colour
    u16(1), str('Zone'), Buffer.alloc(16), u16(0),                       // one zone, no matrix
    u16(3), str('L0'), u32(0), str('L1'), u32(0), str('L2'), u32(0)      // three LEDs
  ]);
  assert.deepEqual(decodeController(4, data), { index: 4, name: 'Fake Board', vendor: 'ACME', ledCount: 3, zones: 1 });
});

// ---- OSD ------------------------------------------------------------------------------------
function osdDev(over: Partial<{ profile: string; battery: number; charging: boolean; mic: boolean; dpi: number }>): DeviceSummary {
  return {
    id: 'd', name: 'Mouse', activeProfileId: over.profile ?? 'p1',
    status: { connected: true, battery: over.battery ?? 80, charging: over.charging ?? false, extra: { micMuted: over.mic ?? false } },
    descriptors: [{ key: 'dpi', kind: 'dpiStages' }],
    settings: { dpi: { stages: [{ dpi: 800, color: '#fff' }, { dpi: 1600, color: '#fff' }], active: over.dpi ?? 0 } }
  } as unknown as DeviceSummary;
}

test('OSD differ reports profile, dpi, mic, low battery and charged once', () => {
  const df = new OsdDiffer();
  const th = () => 20;
  const name = (id: string | null) => id;
  assert.deepEqual(df.diff([osdDev({})], th, name), []); // first sight: silent
  const n = df.diff([osdDev({ profile: 'p2', dpi: 1, mic: true, battery: 15 })], th, name);
  assert.deepEqual(n.map((x) => x.kind).sort(), ['battery', 'dpi', 'mic', 'profile']);
  assert.equal(n.find((x) => x.kind === 'dpi')?.title, '1600 DPI');
  assert.deepEqual(df.diff([osdDev({ profile: 'p2', dpi: 1, mic: true, battery: 14 })], th, name), []); // low only once
  const c = df.diff([osdDev({ profile: 'p2', dpi: 1, mic: true, battery: 100, charging: true })], th, name);
  assert.deepEqual(c.map((x) => x.kind), ['charged']);
});

test('OSD bounds respect the position', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  assert.ok(osdBounds('top-left', area).x < osdBounds('top-right', area).x);
  assert.ok(osdBounds('top-center', area).y < osdBounds('bottom-center', area).y);
});

// ---- Battery --------------------------------------------------------------------------------
test('battery tracker keeps 24 h and persists', () => {
  const { d, done } = tmp();
  let now = 1_000_000_000;
  const mk = (b: number) => ({ id: 'd', name: 'Hs', model: 'm', status: { connected: true, battery: b, charging: false } } as unknown as DeviceSummary);
  const t = new BatteryTracker(d, () => now);
  t.record([mk(80)]);
  t.record([mk(80)]);           // same level, too soon: no new point
  now += 60_000; t.record([mk(79)]);
  assert.equal(t.snapshot({}, 15)[0].history.length, 2);
  assert.equal(t.snapshot({ d: 30 }, 15)[0].threshold, 30);
  t.flush();
  now += 25 * 3600 * 1000;      // everything is older than 24 h
  const t2 = new BatteryTracker(d, () => now);
  assert.deepEqual(t2.snapshot({}, 15), []);
  done();
});

// ---- Integrations ---------------------------------------------------------------------------
test('integration token and event validation', () => {
  assert.ok(tokenOk('Bearer abc', 'abc'));
  assert.ok(!tokenOk('Bearer abd', 'abc'));
  assert.ok(!tokenOk(undefined, 'abc'));
  assert.ok(!tokenOk('Bearer ', ''));
  assert.equal(parseEvent({ type: 'osd', title: 'Hi' })?.type, 'osd');
  assert.equal(parseEvent({ type: 'nuke' }), null);
  assert.equal(parseEvent({ type: 'osd' }), null);
});

test('HTTP event API: loopback, token, port file', async () => {
  const { d, done } = tmp();
  const got: unknown[] = [];
  const api = new HttpEventApi({ portFile: join(d, 'port.txt'), getToken: () => 'secret-token-123456', onEvent: (e) => { got.push(e); } });
  const port = await api.start();
  try {
    assert.equal(readFileSync(join(d, 'port.txt'), 'utf8'), String(port));
    const url = `http://127.0.0.1:${port}/v1/events`;
    const body = JSON.stringify({ type: 'osd', title: 'Boss' });
    assert.equal((await fetch(url, { method: 'POST', body })).status, 401);
    assert.equal((await fetch(url, { method: 'POST', body, headers: { authorization: 'Bearer secret-token-123456', origin: 'http://evil.example' } })).status, 403);
    assert.equal((await fetch(url, { method: 'POST', body: '{', headers: { authorization: 'Bearer secret-token-123456' } })).status, 400);
    assert.equal((await fetch(url, { method: 'POST', body: JSON.stringify({ type: 'x' }), headers: { authorization: 'Bearer secret-token-123456' } })).status, 400);
    assert.equal((await fetch(url, { method: 'POST', body, headers: { authorization: 'Bearer secret-token-123456' } })).status, 200);
    assert.deepEqual(got, [{ type: 'osd', title: 'Boss', detail: undefined }]);
    assert.equal((await fetch(url, { method: 'POST', body: 'x'.repeat(20000), headers: { authorization: 'Bearer secret-token-123456' } }).catch(() => ({ status: 413 }))).status, 413);
  } finally { api.stop(); done(); }
});

// ---- Updates, config ------------------------------------------------------------------------
test('update check does nothing without a repository', async () => {
  let called = false;
  const r = await checkForUpdates('', '0.1.0', (async () => { called = true; return new Response('{}'); }) as typeof fetch);
  assert.equal(r.configured, false);
  assert.equal(called, false);
  assert.deepEqual(parseRepo('https://github.com/a/b.git'), { owner: 'a', repo: 'b' });
  assert.equal(parseRepo('http://evil/a/b'), null);
  assert.ok(isNewer('v0.2.0', '0.1.9'));
  assert.ok(!isNewer('0.1.0', '0.1.0'));
  const ok = await checkForUpdates('https://github.com/a/b', '0.1.0', (async () => new Response(JSON.stringify({ tag_name: 'v0.2.0', html_url: 'https://github.com/a/b/releases/1' }))) as typeof fetch);
  assert.equal(ok.latest, 'v0.2.0');
});

test('features config: defaults are off, sanitising and persistence', () => {
  const c = defaultConfig();
  assert.equal(c.openrgb.enabled, false);
  assert.equal(c.integrations.httpEnabled, false);
  const bad = sanitizeConfig({ osd: { opacity: 9, position: 'nowhere', durationMs: 'x' }, openrgb: { host: 'a b', port: 99999 }, scene: { color1: 'red', brightness: -4 } });
  assert.equal(bad.osd.opacity, 1);
  assert.equal(bad.osd.position, c.osd.position);
  assert.equal(bad.openrgb.host, '127.0.0.1');
  assert.equal(bad.openrgb.port, 65535);
  assert.equal(bad.scene.color1, c.scene.color1);
  assert.equal(bad.scene.brightness, 0);
  const { d, done } = tmp();
  const s = new FeaturesConfigStore(d);
  s.set({ osd: { enabled: false } as never, batteryThresholds: { x: 20 } });
  s.flush();
  const again = new FeaturesConfigStore(d).get();
  assert.equal(again.osd.enabled, false);
  assert.equal(again.osd.durationMs, c.osd.durationMs);
  assert.equal(again.batteryThresholds.x, 20);
  done();
});
