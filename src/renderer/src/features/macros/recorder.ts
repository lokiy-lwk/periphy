import type { MacroStep } from '../../../../shared/app-features';

/** Pure helper: turn timestamped in-window input events into macro steps (delays between them, capped). */
export interface RecEvent { at: number; step: Exclude<MacroStep, { type: 'delay' }> }

export function eventsToSteps(events: RecEvent[], minDelayMs = 10, maxDelayMs = 5000): MacroStep[] {
  const out: MacroStep[] = [];
  let prev: number | null = null;
  for (const e of events) {
    if (prev !== null) {
      const gap = Math.round(Math.min(maxDelayMs, e.at - prev));
      if (gap >= minDelayMs) out.push({ type: 'delay', ms: gap });
    }
    out.push(e.step);
    prev = e.at;
  }
  return out;
}

export const MOUSE_BUTTONS: Array<'left' | 'middle' | 'right' | 'back' | 'forward'> = ['left', 'middle', 'right', 'back', 'forward'];

/** KeyboardEvent.code is layout independent, which is what a replayer needs. */
export function keyName(e: { code: string; key: string }): string {
  return e.code || e.key;
}
