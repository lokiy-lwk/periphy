// Runs a pack's driver.js in its own V8 context: no require, no process, no eval/new Function from strings,
// a 1 s CPU budget for the synchronous part of every call and 15 s for its promise.
//
// IMPORTANT: node:vm is isolation, not a security boundary. A determined script can reach the host. The trust model is:
//   * bundled packs are reviewed in pull requests (AGENTS.md);
//   * scripts from user packs only run after the user turns on Settings > Devices > "Allow device scripts from user packs";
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

/** Evaluate driver.js in a fresh context. `log` receives console output. Throws with a readable message. */
export function instantiate(code: string, filename: string, log: (msg: string) => void = () => undefined): PluginInstance {
  const fmt = (parts: unknown[]) => parts.map((p) => (typeof p === 'string' ? p : safeJson(p))).join(' ');
  const sandbox: Record<string, unknown> = {
    module: { exports: {} },
    console: Object.freeze({ log: (...a: unknown[]) => log(fmt(a)), warn: (...a: unknown[]) => log(`warn: ${fmt(a)}`), error: (...a: unknown[]) => log(`error: ${fmt(a)}`) })
  };
  const ctx = vm.createContext(sandbox, { name: filename, codeGeneration: { strings: false, wasm: false } });
  vm.runInContext('var exports = module.exports;', ctx);
  try {
    new vm.Script(code, { filename }).runInContext(ctx, { timeout: SYNC_BUDGET_MS, displayErrors: true });
  } catch (e) {
    throw new Error(`${filename}: ${(e as Error).message}`);
  }
  const exported = vm.runInContext('module.exports', ctx) as unknown;
  const { shape, problems } = checkShape(exported);
  if (!shape) throw new Error(`${filename}: ${problems.join('; ')}`);
  const invoker = new vm.Script('(function () { var f = module.exports[__td_hook]; return typeof f === "function" ? f.apply(module.exports, __td_args) : undefined; })()', { filename: `${filename}#call` });
  return {
    shape,
    async call(hook, ...args) {
      if (!shape.hooks.includes(hook)) return undefined;
      sandbox.__td_hook = hook;
      sandbox.__td_args = args;
      let out: unknown;
      try {
        out = invoker.runInContext(ctx, { timeout: SYNC_BUDGET_MS });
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

function safeJson(v: unknown): string {
  try { return JSON.stringify(v, (_k, x) => (x instanceof Uint8Array ? Array.from(x) : x)) ?? String(v); } catch { return String(v); }
}
