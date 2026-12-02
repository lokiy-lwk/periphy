// Runs a pack's driver.js in its own V8 context: no require, no process, no eval/new Function from strings,
// a 1 s CPU budget for the synchronous part of every call and 15 s for its promise.
//
// IMPORTANT: node:vm is isolation, not a security boundary. A determined script can reach the host. The trust model is:
//   * bundled packs are reviewed in pull requests (AGENTS.md);
//   * scripts from user packs only run after the user turns on Settings > Experimental commands > "Allow device scripts from user packs";
//   * whatever the script does, hardware access goes through HidBroker, which enforces the safety rules.
import vm from 'node:vm';
import { PLUGIN_HOOKS, type PluginAction, type PluginSetting, type PluginTransport } from './api';

export const SYNC_BUDGET_MS = 1000;
export const ASYNC_BUDGET_MS = 15000;
const KEY_RE = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/;
const KINDS = ['slider', 'toggle', 'select', 'color', 'readonly'] as const;

/** Static part of a plugin (data only), validated. */
export interface PluginShape {
  transport: PluginTransport;
  settings: PluginSetting[];
  actions: PluginAction[];
  pollMs: number;
  hooks: string[];
}

export interface PluginInstance {
  shape: PluginShape;
  call(hook: (typeof PLUGIN_HOOKS)[number], ...args: unknown[]): Promise<unknown>;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Validate the static fields a plugin exports. Returns the cleaned shape and fatal problems. */
export function checkShape(raw: unknown): { shape: PluginShape | null; problems: string[] } {
  const problems: string[] = [];
  if (!isObj(raw)) return { shape: null, problems: ['driver.js must set module.exports to an object'] };
  const t = raw.transport;
  let transport: PluginTransport | null = null;
  if (!isObj(t) || !Number.isInteger(t.usagePage)) problems.push('transport.usagePage is required (the vendor page 0xFF00-0xFFFF of the control interface)');
  else if ((t.usagePage as number) < 0xff00 || (t.usagePage as number) > 0xffff) problems.push(`transport.usagePage 0x${(t.usagePage as number).toString(16)} is not a vendor-defined page; generic desktop (0x01) and consumer control (0x0C) are never allowed`);
  else {
    transport = { usagePage: t.usagePage as number };
    if (t.usage !== undefined) { if (Number.isInteger(t.usage)) transport.usage = t.usage as number; else problems.push('transport.usage must be an integer'); }
    if (t.interface !== undefined) { if (Number.isInteger(t.interface)) transport.interface = t.interface as number; else problems.push('transport.interface must be an integer'); }
    if (t.denyUsagePages !== undefined) {
      if (Array.isArray(t.denyUsagePages) && t.denyUsagePages.every((x) => Number.isInteger(x))) transport.denyUsagePages = [...t.denyUsagePages as number[]];
      else problems.push('transport.denyUsagePages must be a list of integers');
      if (transport.denyUsagePages?.includes(transport.usagePage)) problems.push('transport.denyUsagePages must not contain transport.usagePage');
    }
  }
  const settings: PluginSetting[] = [];
  const keys = new Set<string>();
  const rawSettings = raw.settings ?? [];
  if (!Array.isArray(rawSettings)) problems.push('settings must be a list');
  else rawSettings.forEach((s, i) => {
    const at = `settings[${i}]`;
    if (!isObj(s)) { problems.push(`${at} must be an object`); return; }
    if (typeof s.key !== 'string' || !KEY_RE.test(s.key)) { problems.push(`${at}.key must look like "myFeature" or "lighting.mode"`); return; }
    if (keys.has(s.key)) problems.push(`${at}: key "${s.key}" is declared twice`);
    keys.add(s.key);
    if (typeof s.label !== 'string' || !s.label.trim()) problems.push(`${at} (${s.key}): label is required`);
    if (!KINDS.includes(s.kind as (typeof KINDS)[number])) { problems.push(`${at} (${s.key}): kind must be one of ${KINDS.join(', ')}`); return; }
    if (s.kind === 'slider' && !(Number.isFinite(s.min) && Number.isFinite(s.max) && (s.min as number) < (s.max as number))) problems.push(`${at} (${s.key}): a slider needs min < max`);
    if (s.kind === 'select' && !(Array.isArray(s.options) && s.options.length && s.options.every((o) => isObj(o) && 'value' in o && typeof o.label === 'string'))) problems.push(`${at} (${s.key}): a select needs options [{ value, label }]`);
    if (s.kind === 'color' && !(typeof s.default === 'string' && /^#[0-9a-f]{6}$/i.test(s.default))) problems.push(`${at} (${s.key}): a color default must be "#rrggbb"`);
    if (s.kind === 'toggle' && typeof s.default !== 'boolean') problems.push(`${at} (${s.key}): a toggle default must be true or false`);
    if (s.kind === 'slider' && typeof s.default !== 'number') problems.push(`${at} (${s.key}): a slider default must be a number`);
    if (s.scope !== undefined && s.scope !== 'profile' && s.scope !== 'device') problems.push(`${at} (${s.key}): scope must be "profile" or "device"`);
    settings.push(JSON.parse(JSON.stringify({
      key: s.key, label: String(s.label ?? s.key), kind: s.kind, group: typeof s.group === 'string' ? s.group : undefined,
      min: s.min, max: s.max, step: s.step, unit: s.unit, options: s.options, default: s.default ?? null,
      description: typeof s.description === 'string' ? s.description : undefined, order: s.order, scope: s.scope
    })));
  });
  const actions: PluginAction[] = [];
  const ids = new Set<string>();
  const rawActions = raw.actions ?? [];
  if (!Array.isArray(rawActions)) problems.push('actions must be a list');
  else rawActions.forEach((a, i) => {
    if (!isObj(a) || typeof a.id !== 'string' || !KEY_RE.test(a.id) || typeof a.label !== 'string') { problems.push(`actions[${i}] needs an id and a label`); return; }
    if (ids.has(a.id)) problems.push(`actions[${i}]: id "${a.id}" is declared twice`);
    if (/bootloader|dfu|flash|firmware.?(update|upgrade|write|erase)|(update|upgrade|write|erase).?firmware/i.test(`${a.id} ${a.label}`)) problems.push(`actions[${i}] (${a.id}): firmware, bootloader or flashing actions are forbidden`);
    ids.add(a.id);
    actions.push({ id: a.id, label: a.label, group: typeof a.group === 'string' ? a.group : undefined, description: typeof a.description === 'string' ? a.description : undefined, confirm: typeof a.confirm === 'string' ? a.confirm : undefined });
  });
  const poll = raw.pollMs === undefined ? 0 : Number(raw.pollMs);
  if (!Number.isFinite(poll) || (poll !== 0 && poll < 250) || poll > 600000) problems.push('pollMs must be 0 or between 250 and 600000');
  const hooks = PLUGIN_HOOKS.filter((h) => typeof raw[h] === 'function');
  for (const k of Object.keys(raw)) if (typeof raw[k] === 'function' && !(PLUGIN_HOOKS as readonly string[]).includes(k)) problems.push(`unknown hook "${k}" (known: ${PLUGIN_HOOKS.join(', ')})`);
  if (!hooks.includes('apply') && settings.some((s) => s.kind !== 'readonly')) problems.push('settings are declared but there is no apply(dev, key, value) hook');
  if (!hooks.includes('action') && actions.length) problems.push('actions are declared but there is no action(dev, id) hook');
  if (problems.length || !transport) return { shape: null, problems };
  return { shape: { transport, settings, actions, pollMs: poll, hooks }, problems };
}

/**
 * Host side of the sandbox bridge. Only primitives and JSON text cross the boundary: the script never receives a
 * host-realm object (whose `.constructor.constructor` would be the host Function and reach `process`).
 */
export interface HostBridge {
  info: { vendorId: number; productId: number; name: string };
  experimental(): boolean;
  write(bytes: number[]): Promise<void>;
  sendFeature(bytes: number[]): Promise<void>;
  getFeature(reportId: number, length: number): Promise<number[]>;
  request(bytes: number[], opts: { match: number[] | null; timeoutMs?: number; feature?: boolean }, match: ((hex: string) => boolean) | null): Promise<number[] | null>;
  emitSetting(key: string, value: unknown): void;
  emitStatus(patch: unknown): void;
  emitButton(name: string, value: unknown): void;
  log(msg: string): void;
  sleep(ms: number): Promise<void>;
  storeGet(key: string): unknown;
  storeSet(key: string, value: unknown): void;
}

/** A bridge for load-time validation: no device, every I/O call fails. */
export const NO_DEVICE: HostBridge = {
  info: { vendorId: 0, productId: 0, name: '' }, experimental: () => false,
  write: async () => { throw new Error('no device'); }, sendFeature: async () => { throw new Error('no device'); },
  getFeature: async () => { throw new Error('no device'); }, request: async () => { throw new Error('no device'); },
  emitSetting: () => undefined, emitStatus: () => undefined, emitButton: () => undefined, log: () => undefined,
  sleep: async () => undefined, storeGet: () => undefined, storeSet: () => undefined
};

// Runs inside the context before the plugin: builds module, console and the `dev` object out of context-realm
// objects only, around one host function (__bridge) that it captures in a closure and removes from the global.
const PRELUDE = String.raw`(function () {
  'use strict';
  var B = globalThis.__bridge; delete globalThis.__bridge;
  var freeze = Object.freeze;
  function err(e) { return new Error(String(e && e.message ? e.message : e)); }
  function call(op, args) { try { return B(op, JSON.stringify(args === undefined ? null : args)); } catch (e) { throw err(e); } }
  async function acall(op, args) { var r; try { r = await call(op, args); } catch (e) { throw err(e); } return r == null ? undefined : JSON.parse(r); }
  function u8(a) { return new Uint8Array(a || []); }
  function arr(b) { return Array.prototype.slice.call(b || []); }
  function text(x) { if (typeof x === 'string') return x; try { return JSON.stringify(x, function (k, y) { return y instanceof Uint8Array ? arr(y) : y; }); } catch (e) { return String(x); } }
  var util = freeze({
    hex: function (b) { return arr(b).map(function (x) { return (x & 255).toString(16).padStart(2, '0'); }).join(' '); },
    bytes: function (n, fill) { return new Array(Math.max(0, Math.min(4096, Math.trunc(n)))).fill((fill || 0) & 255); },
    clamp: function (n, lo, hi) { return Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo)); },
    u16le: function (n) { return [n & 255, (n >> 8) & 255]; },
    u16be: function (n) { return [(n >> 8) & 255, n & 255]; },
    s16le: function (n) { var u = n < 0 ? 65536 + n : n; return [u & 255, (u >> 8) & 255]; },
    readU16le: function (b, at) { return (b[at] | (b[at + 1] << 8)) & 65535; },
    readU16be: function (b, at) { return ((b[at] << 8) | b[at + 1]) & 65535; },
    rgb: function (h) { var m = /^#?([0-9a-f]{6})$/i.exec(String(h).trim()); if (!m) throw new Error('bad colour "' + h + '"'); var v = parseInt(m[1], 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; },
    toHexColor: function (r, g, b) { return '#' + [r, g, b].map(function (x) { return (x & 255).toString(16).padStart(2, '0'); }).join(''); },
    xor: function (b, from, to) { from = from || 0; to = to === undefined ? b.length - 1 : to; var x = 0; for (var i = from; i <= to; i++) x ^= b[i]; return x & 255; },
    sum8: function (b, from, to) { from = from || 0; to = to === undefined ? b.length - 1 : to; var x = 0; for (var i = from; i <= to; i++) x = (x + b[i]) & 255; return x; },
    crc8: function (b, poly, init) { poly = poly === undefined ? 7 : poly; var c = (init || 0) & 255; for (var i = 0; i < b.length; i++) { c ^= b[i] & 255; for (var k = 0; k < 8; k++) c = c & 128 ? ((c << 1) ^ poly) & 255 : (c << 1) & 255; } return c; },
    crc16ccitt: function (b, init) { var c = (init === undefined ? 65535 : init) & 65535; for (var i = 0; i < b.length; i++) { c ^= (b[i] & 255) << 8; for (var k = 0; k < 8; k++) c = c & 32768 ? ((c << 1) ^ 4129) & 65535 : (c << 1) & 65535; } return c; },
    crc32: function (b) { var c = 0xffffffff; for (var i = 0; i < b.length; i++) { c ^= b[i] & 255; for (var k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return (c ^ 0xffffffff) >>> 0; }
  });
  var info = JSON.parse(call('info'));
  var log = function () { call('log', Array.prototype.map.call(arguments, text).join(' ')); };
  var dev = freeze({
    vendorId: info.vendorId, productId: info.productId, name: info.name,
    get experimental() { return call('experimental') === 'true'; },
    hid: freeze({
      write: function (b) { return acall('write', arr(b)); },
      sendFeature: function (b) { return acall('sendFeature', arr(b)); },
      getFeature: async function (id, len) { return u8(await acall('getFeature', [id, len])); },
      request: async function (b, o) {
        o = o || {}; var m = o.match;
        var fn = typeof m === 'function' ? function (s) { return !!m(u8(JSON.parse(s))); } : null;
        var r; try { r = await B('request', JSON.stringify({ bytes: arr(b), match: Array.isArray(m) ? arr(m) : null, timeoutMs: o.timeoutMs, feature: !!o.feature }), fn); } catch (e) { throw err(e); }
        return r == null ? null : u8(JSON.parse(r));
      }
    }),
    emit: freeze({
      setting: function (k, v) { call('emitSetting', [String(k), v]); },
      status: function (p) { call('emitStatus', p); },
      button: function (n, v) { call('emitButton', [String(n), v === undefined ? null : v]); }
    }),
    log: log,
    sleep: function (ms) { return acall('sleep', Number(ms) || 0); },
    store: freeze({
      get: function (k) { var r = call('storeGet', String(k)); return r == null ? undefined : JSON.parse(r); },
      set: function (k, v) { call('storeSet', [String(k), v === undefined ? null : v]); }
    }),
    util: util
  });
  globalThis.console = freeze({ log: log, info: log, warn: function () { log.apply(null, ['warn:'].concat(arr(arguments))); }, error: function () { log.apply(null, ['error:'].concat(arr(arguments))); } });
  globalThis.module = { exports: {} };
  globalThis.exports = globalThis.module.exports;
  var mod = globalThis.module;
  globalThis.__td_invoke = function (hook, argsJson) {
    var f = mod.exports[hook];
    if (typeof f !== 'function') return undefined;
    var args = JSON.parse(argsJson);
    if (hook === 'onReport') args[0] = u8(args[0]);
    return f.apply(mod.exports, [dev].concat(args));
  };
})();`;

/** Evaluate driver.js in a fresh context wired to `host`. Throws with a readable message. */
export function instantiate(code: string, filename: string, host: HostBridge = NO_DEVICE): PluginInstance {
  const json = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
  const bridge = (op: string, argJson: string, fn?: unknown): unknown => {
    const a = JSON.parse(argJson) as never;
    switch (op) {
      case 'info': return JSON.stringify(host.info);
      case 'experimental': return String(host.experimental());
      case 'write': return host.write(a).then(() => null);
      case 'sendFeature': return host.sendFeature(a).then(() => null);
      case 'getFeature': return host.getFeature((a as number[])[0], (a as number[])[1]).then(json);
      case 'request': {
        const o = a as { bytes: number[]; match: number[] | null; timeoutMs?: number; feature?: boolean };
        // The predicate is a context function: call it only with a string.
        const m = typeof fn === 'function' ? (hex: string) => Boolean((fn as (s: string) => unknown)(hex)) : null;
        return host.request(o.bytes, { match: o.match, timeoutMs: o.timeoutMs, feature: o.feature }, m).then(json);
      }
      case 'emitSetting': host.emitSetting((a as [string, unknown])[0], (a as [string, unknown])[1]); return undefined;
      case 'emitStatus': host.emitStatus(a); return undefined;
      case 'emitButton': host.emitButton((a as [string, unknown])[0], (a as [string, unknown])[1]); return undefined;
      case 'log': host.log(String(a)); return undefined;
      case 'sleep': return host.sleep(Number(a)).then(() => null);
      case 'storeGet': return json(host.storeGet(String(a)));
      case 'storeSet': host.storeSet((a as [string, unknown])[0], (a as [string, unknown])[1]); return undefined;
      default: throw new Error(`unknown bridge call ${op}`);
    }
  };
  // Null-prototype global: `this.constructor` inside the context cannot reach the host Object/Function.
  const sandbox = Object.create(null) as Record<string, unknown>;
  sandbox.__bridge = bridge;
  const ctx = vm.createContext(sandbox, { name: filename, codeGeneration: { strings: false, wasm: false } });
  vm.runInContext(PRELUDE, ctx, { timeout: SYNC_BUDGET_MS });
  const invoke = vm.runInContext('__td_invoke', ctx) as (hook: string, argsJson: string) => unknown;
  try {
    new vm.Script(code, { filename }).runInContext(ctx, { timeout: SYNC_BUDGET_MS, displayErrors: true });
  } catch (e) {
    throw new Error(`${filename}: ${(e as Error).message}`);
  }
  const exported = vm.runInContext('module.exports', ctx) as unknown;
  const { shape, problems } = checkShape(exported);
  if (!shape) throw new Error(`${filename}: ${problems.join('; ')}`);
  const runner = new vm.Script('__td_run(__td_hook, __td_args)', { filename: `${filename}#call` });
  sandbox.__td_run = invoke;
  return {
    shape,
    async call(hook, ...args) {
      if (!shape.hooks.includes(hook)) return undefined;
      sandbox.__td_hook = hook;
      sandbox.__td_args = JSON.stringify(args, (_k, x) => (x instanceof Uint8Array ? Array.from(x) : x));
      let out: unknown;
      try {
        out = runner.runInContext(ctx, { timeout: SYNC_BUDGET_MS });
      } finally {
        delete sandbox.__td_args;
      }
      if (out && typeof (out as Promise<unknown>).then === 'function') {
        let timer: NodeJS.Timeout | undefined;
        const limit = new Promise<never>((_, ko) => { timer = setTimeout(() => ko(new Error(`${hook}() did not finish within ${ASYNC_BUDGET_MS / 1000} s`)), ASYNC_BUDGET_MS); });
        try { return await Promise.race([out as Promise<unknown>, limit]); } finally { clearTimeout(timer); }
      }
      return out;
    }
  };
}

