// Macro data model: validation, dry-run timeline, and the MacroPlayer extension point.
import { randomUUID } from 'node:crypto';
import {
  MACRO_ACTION_PREFIX, MAX_MACRO_STEPS,
  type Macro, type MacroPlayResult, type MacroRepeat, type MacroStep, type MacroTimeline, type TimelineEntry
} from '../../../shared/app-features';

const MOUSE = ['left', 'right', 'middle', 'back', 'forward'];

export function macroActionId(id: string): string { return `${MACRO_ACTION_PREFIX}${id}`; }
export function parseMacroAction(action: string): string | null {
  return action.startsWith(MACRO_ACTION_PREFIX) && action.length > MACRO_ACTION_PREFIX.length ? action.slice(MACRO_ACTION_PREFIX.length) : null;
}

function cleanStep(s: unknown): MacroStep | null {
  if (!s || typeof s !== 'object') return null;
  const o = s as Record<string, unknown>;
  if (o.type === 'delay') {
    const ms = Number(o.ms);
    return Number.isFinite(ms) ? { type: 'delay', ms: Math.round(Math.min(60000, Math.max(0, ms))) } : null;
  }
  if (o.type === 'key' && typeof o.key === 'string' && o.key && ['down', 'up', 'press'].includes(String(o.action))) {
    return { type: 'key', key: o.key.slice(0, 40), action: o.action as 'down' | 'up' | 'press' };
  }
  if (o.type === 'mouse' && MOUSE.includes(String(o.button)) && ['down', 'up', 'click'].includes(String(o.action))) {
    return { type: 'mouse', button: o.button as 'left', action: o.action as 'down' | 'up' | 'click' };
  }
  return null;
}

function cleanRepeat(r: unknown): MacroRepeat {
  const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
  if (o.mode === 'count') return { mode: 'count', count: Math.round(Math.min(999, Math.max(1, Number(o.count) || 1))) };
  if (o.mode === 'whileHeld' || o.mode === 'toggle') return { mode: o.mode };
  return { mode: 'once' };
}

/** Normalise an untrusted macro. Keeps `id` when it looks sane, otherwise makes a new one. */
export function sanitizeMacro(raw: unknown, now = Date.now()): Macro {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const steps = (Array.isArray(o.steps) ? o.steps : []).slice(0, MAX_MACRO_STEPS).map(cleanStep).filter((s): s is MacroStep => !!s);
  const id = typeof o.id === 'string' && /^[\w-]{1,64}$/.test(o.id) ? o.id : randomUUID();
  return {
    id, name: (typeof o.name === 'string' ? o.name.trim() : '').slice(0, 50) || 'Macro', steps, repeat: cleanRepeat(o.repeat),
    createdAt: Number(o.createdAt) || now, updatedAt: now
  };
}

/** Approximate duration of a single key/mouse step in the dry run (ms). Playback may differ. */
export const STEP_COST_MS = 8;
const MAX_ENTRIES = 400;

function describe(s: MacroStep): string {
  if (s.type === 'delay') return `wait ${s.ms} ms`;
  if (s.type === 'key') return `key ${s.key} ${s.action}`;
  return `mouse ${s.button} ${s.action}`;
}

/** Preview the timeline without sending anything anywhere. */
export function dryRun(m: Macro): MacroTimeline {
  const warnings: string[] = [];
  const entries: TimelineEntry[] = [];
  const loops = m.repeat.mode === 'count' ? m.repeat.count : 1;
  if (m.repeat.mode === 'whileHeld') warnings.push('whileHeld: one pass is shown; the real run repeats while the trigger is held.');
  if (m.repeat.mode === 'toggle') warnings.push('toggle: one pass is shown; the real run repeats until the trigger is pressed again.');
  const down = new Set<string>();
  let t = 0;
  let truncated = false;
  outer: for (let loop = 0; loop < loops; loop++) {
    for (let i = 0; i < m.steps.length; i++) {
      if (entries.length >= MAX_ENTRIES) { truncated = true; break outer; }
      const s = m.steps[i];
      entries.push({ atMs: t, label: describe(s), step: i, loop });
      if (s.type === 'delay') t += s.ms; else t += STEP_COST_MS;
      const id = s.type === 'key' ? `k:${s.key}` : s.type === 'mouse' ? `m:${s.button}` : '';
      if (id && 'action' in s) { if (s.action === 'down') down.add(id); else if (s.action === 'up') down.delete(id); }
    }
  }
  if (down.size && !truncated) warnings.push(`Never released: ${[...down].map((d) => d.slice(2)).join(', ')}`);
  if (!m.steps.length) warnings.push('The macro has no steps.');
  return { entries, totalMs: t, truncated, warnings };
}

/**
 * EXTENSION POINT. Implement this to actually perform a macro (OS-level input injection, a device's
 * onboard macro memory, ...). Periphy ships only `NullMacroPlayer`; it never injects input by itself.
 * A real player must: honour `repeat`, release every key/button it pressed on `stop()`, and be
 * opt-in with a clear user setting.
 */
export interface MacroPlayer {
  readonly id: string;
  /** False for the null player. */
  readonly canInject: boolean;
  play(macro: Macro): Promise<MacroPlayResult>;
  stop(macroId?: string): void;
}

export class NullMacroPlayer implements MacroPlayer {
  readonly id = 'null';
  readonly canInject = false;
  async play(m: Macro): Promise<MacroPlayResult> {
    return { ok: false, supported: false, message: `No macro player is installed; "${m.name}" was not run. Use the dry run to preview it.` };
  }
  stop(): void { /* nothing to stop */ }
}
