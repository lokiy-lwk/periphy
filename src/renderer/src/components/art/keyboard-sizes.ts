// Board layouts for every keyboard form factor: 60 %, 65 %, 75 % (defined here) plus the TKL and
// full-size grids of keyboard-layout.ts. Every key reuses the id it has on the bigger boards, so saved
// per-key colours stay valid when the detected size changes; keys a smaller board lacks are not shown.
import type { KeyboardSize } from '../../../../shared/keyboard-size';
import { FULL_KEYS, TKL_KEYS, type KeySpec } from './keyboard-layout';

type K = [id: string, label: string, w?: number];
type Item = K | number; // a number is empty space (key units)

const DIGITS: K[] = [['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6'], ['7', '7'], ['8', '8'], ['9', '9'], ['0', '0'], ['minus', '-'], ['equal', '=']];
const TOP: K[] = [['q', 'Q'], ['w', 'W'], ['e', 'E'], ['r', 'R'], ['t', 'T'], ['y', 'Y'], ['u', 'U'], ['i', 'I'], ['o', 'O'], ['p', 'P'], ['lbracket', '['], ['rbracket', ']']];
const HOME: K[] = [['a', 'A'], ['s', 'S'], ['d', 'D'], ['f', 'F'], ['g', 'G'], ['h', 'H'], ['j', 'J'], ['k', 'K'], ['l', 'L'], ['semicolon', ';'], ['quote', "'"]];
const BOTTOM: K[] = [['z', 'Z'], ['x', 'X'], ['c', 'C'], ['v', 'V'], ['b', 'B'], ['n', 'N'], ['m', 'M'], ['comma', ','], ['period', '.'], ['slash', '/']];
const FKEYS: K[] = Array.from({ length: 12 }, (_, i) => [`f${i + 1}`, `F${i + 1}`] as K);
const MODS_LEFT: K[] = [['lctrl', 'Ctrl', 1.25], ['lwin', 'Win', 1.25], ['lalt', 'Alt', 1.25], ['space', '', 6.25]];

/** Same zones as the TKL / full grids (left, alpha-left, alpha-right, nav, arrows). */
function zoneFor(id: string, x: number, w: number): string {
  if (['up', 'down', 'left', 'right'].includes(id)) return 'arrows';
  if (['prtsc', 'scrlk', 'pause', 'ins', 'home', 'pgup', 'del', 'end', 'pgdn'].includes(id)) return 'nav';
  const c = x + w / 2;
  return c < 2.6 ? 'left' : c < 8 ? 'alpha-left' : 'alpha-right';
}

function build(rows: Array<{ y: number; items: Item[] }>): KeySpec[] {
  const keys: KeySpec[] = [];
  for (const { y, items } of rows) {
    let x = 0;
    for (const it of items) {
      if (typeof it === 'number') { x += it; continue; }
      const [id, label, w = 1] = it;
      keys.push({ id, label, x, y, w, zone: zoneFor(id, x, w), legend: ['w', 'a', 's', 'd'].includes(id) });
      x += w;
    }
  }
  return keys;
}

/** 60 %: 61 keys, no arrows or F-row; Esc takes the place of the grave key. */
export const SIXTY_KEYS = build([
  { y: 0, items: [['esc', 'Esc'], ...DIGITS, ['backspace', 'Backspace', 2]] },
  { y: 1, items: [['tab', 'Tab', 1.5], ...TOP, ['backslash', '\\', 1.5]] },
  { y: 2, items: [['caps', 'Caps', 1.75], ...HOME, ['enter', 'Enter', 2.25]] },
  { y: 3, items: [['lshift', 'Shift', 2.25], ...BOTTOM, ['rshift', 'Shift', 2.75]] },
  { y: 4, items: [...MODS_LEFT, ['ralt', 'Alt', 1.25], ['fn', 'Fn', 1.25], ['menu', 'Menu', 1.25], ['rctrl', 'Ctrl', 1.25]] }
]);

/** 65 %: 68 keys, the 60 % block plus arrows and a navigation column. */
export const SIXTY_FIVE_KEYS = build([
  { y: 0, items: [['esc', 'Esc'], ...DIGITS, ['backspace', 'Backspace', 2], ['del', 'Del']] },
  { y: 1, items: [['tab', 'Tab', 1.5], ...TOP, ['backslash', '\\', 1.5], ['pgup', 'PgUp']] },
  { y: 2, items: [['caps', 'Caps', 1.75], ...HOME, ['enter', 'Enter', 2.25], ['pgdn', 'PgDn']] },
  { y: 3, items: [['lshift', 'Shift', 2.25], ...BOTTOM, ['rshift', 'Shift', 1.75], ['up', '↑'], ['end', 'End']] },
  { y: 4, items: [...MODS_LEFT, ['ralt', 'Alt'], ['fn', 'Fn'], ['rctrl', 'Ctrl'], ['left', '←'], ['down', '↓'], ['right', '→']] }
]);

/** 75 %: 84 keys, the 65 % block with a function row and a slightly taller navigation column. */
export const SEVENTY_FIVE_KEYS = build([
  { y: 0, items: [['esc', 'Esc'], ...FKEYS, ['prtsc', 'PrtSc'], ['ins', 'Ins'], ['del', 'Del']] },
  { y: 1.25, items: [['grave', '`'], ...DIGITS, ['backspace', 'Backspace', 2], ['home', 'Home']] },
  { y: 2.25, items: [['tab', 'Tab', 1.5], ...TOP, ['backslash', '\\', 1.5], ['pgup', 'PgUp']] },
  { y: 3.25, items: [['caps', 'Caps', 1.75], ...HOME, ['enter', 'Enter', 2.25], ['pgdn', 'PgDn']] },
  { y: 4.25, items: [['lshift', 'Shift', 2.25], ...BOTTOM, ['rshift', 'Shift', 1.75], ['up', '↑'], ['end', 'End']] },
  { y: 5.25, items: [...MODS_LEFT, ['ralt', 'Alt'], ['fn', 'Fn'], ['rctrl', 'Ctrl'], ['left', '←'], ['down', '↓'], ['right', '→']] }
]);

const BY_SIZE: Record<KeyboardSize, KeySpec[]> = { '60': SIXTY_KEYS, '65': SIXTY_FIVE_KEYS, '75': SEVENTY_FIVE_KEYS, tkl: TKL_KEYS, full: FULL_KEYS };

/** Keys of a board of this size (unknown sizes get the full-size board). */
export function keysForSize(size: KeyboardSize | null | undefined): KeySpec[] {
  return (size && BY_SIZE[size]) || FULL_KEYS;
}

export function boardExtent(keys: KeySpec[]): { width: number; depth: number } {
  return { width: Math.max(...keys.map((k) => k.x + k.w)), depth: Math.max(...keys.map((k) => k.y + (k.h ?? 1))) };
}

/** Zone colour lookup that accepts both id styles packs use ("alpha-left" and "alphaLeft"). */
export function zoneColor(zones: Record<string, string> | undefined, zone: string): string | undefined {
  if (!zones) return undefined;
  return zones[zone] ?? zones[zone.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())];
}

export interface BoardExtras { macroKeys?: number; mediaKeys?: boolean }

/**
 * Add a column of macro keys (g1..gN) on the left and a media cluster above the right block, as on boards like the
 * Logitech G815/G915 or Corsair K95. Existing key ids are kept (the main block just moves right), so per-key colours
 * stay valid; the new keys get their own ids and zones ('macro', 'media').
 */
export function withExtras(keys: KeySpec[], extras: BoardExtras): KeySpec[] {
  const g = Math.max(0, Math.min(6, Math.trunc(extras.macroKeys ?? 0)));
  const shift = g ? 1.5 : 0;
  const out = keys.map((k) => (shift ? { ...k, x: k.x + shift } : k));
  for (let i = 0; i < g; i++) out.push({ id: `g${i + 1}`, label: `G${i + 1}`, x: 0, y: 1.5 + i, w: 1, zone: 'macro' });
  if (extras.mediaKeys) {
    const right = Math.max(...out.map((k) => k.x + k.w));
    const media: Array<[string, string]> = [['mediaprev', '|<'], ['mediaplay', '>'], ['medianext', '>|'], ['mediamute', 'M']];
    media.forEach(([id, label], i) => out.push({ id, label, x: right - 4 * 0.85 - 1.6 + i * 0.85, y: -1.05, w: 0.75, h: 0.6, zone: 'media' }));
  }
  return out;
}
