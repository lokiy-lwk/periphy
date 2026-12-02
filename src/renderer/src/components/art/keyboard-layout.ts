// Generic ANSI TKL / full-size key grid in key units. Every key has a stable id (used as the per-key
// lighting key), a printed label, and a lighting zone (simulated keyboard contract: left, alpha-left,
// alpha-right, nav, arrows, numpad).
export interface KeySpec { id: string; label: string; x: number; y: number; w: number; h?: number; zone: string; legend?: boolean }

export const KEY_U = 22;

type K = [id: string, label: string, w?: number];
type Item = K | number; // a number is empty space (in key units)

// Main block (15u wide).
const MAIN: Item[][] = [
  [['esc', 'Esc'], 1, ['f1', 'F1'], ['f2', 'F2'], ['f3', 'F3'], ['f4', 'F4'], 0.5, ['f5', 'F5'], ['f6', 'F6'], ['f7', 'F7'], ['f8', 'F8'], 0.5, ['f9', 'F9'], ['f10', 'F10'], ['f11', 'F11'], ['f12', 'F12']],
  [['grave', '`'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6'], ['7', '7'], ['8', '8'], ['9', '9'], ['0', '0'], ['minus', '-'], ['equal', '='], ['backspace', 'Backspace', 2]],
  [['tab', 'Tab', 1.5], ['q', 'Q'], ['w', 'W'], ['e', 'E'], ['r', 'R'], ['t', 'T'], ['y', 'Y'], ['u', 'U'], ['i', 'I'], ['o', 'O'], ['p', 'P'], ['lbracket', '['], ['rbracket', ']'], ['backslash', '\\', 1.5]],
  [['caps', 'Caps', 1.75], ['a', 'A'], ['s', 'S'], ['d', 'D'], ['f', 'F'], ['g', 'G'], ['h', 'H'], ['j', 'J'], ['k', 'K'], ['l', 'L'], ['semicolon', ';'], ['quote', "'"], ['enter', 'Enter', 2.25]],
  [['lshift', 'Shift', 2.25], ['z', 'Z'], ['x', 'X'], ['c', 'C'], ['v', 'V'], ['b', 'B'], ['n', 'N'], ['m', 'M'], ['comma', ','], ['period', '.'], ['slash', '/'], ['rshift', 'Shift', 2.75]],
  [['lctrl', 'Ctrl', 1.25], ['lwin', 'Win', 1.25], ['lalt', 'Alt', 1.25], ['space', '', 6.25], ['ralt', 'Alt', 1.25], ['fn', 'Fn', 1.25], ['menu', 'Menu', 1.25], ['rctrl', 'Ctrl', 1.25]]
];
// Y position of each row: the function row sits half a unit above the rest.
const ROW_Y = [0, 1.5, 2.5, 3.5, 4.5, 5.5];

function zoneFor(x: number, w: number, row: number): string {
  const c = x + w / 2;
  if (row === 0) return c < 7.5 ? 'left' : 'alpha-right';
  if (c < 2.6) return 'left';
  if (c < 8) return 'alpha-left';
  return 'alpha-right';
}

const NAV_X = 15.25;
const NAV: Array<[string, string, number, number]> = [
  ['prtsc', 'PrtSc', 0, 0], ['scrlk', 'ScrLk', 1, 0], ['pause', 'Pause', 2, 0],
  ['ins', 'Ins', 0, 1.5], ['home', 'Home', 1, 1.5], ['pgup', 'PgUp', 2, 1.5],
  ['del', 'Del', 0, 2.5], ['end', 'End', 1, 2.5], ['pgdn', 'PgDn', 2, 2.5]
];
const ARROWS: Array<[string, string, number, number]> = [['up', '↑', 1, 4.5], ['left', '←', 0, 5.5], ['down', '↓', 1, 5.5], ['right', '→', 2, 5.5]];
const PAD_X = 18.5;
const PAD: Array<[string, string, number, number, number?, number?]> = [
  ['numlock', 'Num', 0, 1.5], ['numslash', '/', 1, 1.5], ['numstar', '*', 2, 1.5], ['numminus', '-', 3, 1.5],
  ['num7', '7', 0, 2.5], ['num8', '8', 1, 2.5], ['num9', '9', 2, 2.5], ['numplus', '+', 3, 2.5, 1, 2],
  ['num4', '4', 0, 3.5], ['num5', '5', 1, 3.5], ['num6', '6', 2, 3.5],
  ['num1', '1', 0, 4.5], ['num2', '2', 1, 4.5], ['num3', '3', 2, 4.5], ['numenter', 'Ent', 3, 4.5, 1, 2],
  ['num0', '0', 0, 5.5, 2], ['numdot', '.', 2, 5.5]
];

function build(full: boolean): KeySpec[] {
  const keys: KeySpec[] = [];
  MAIN.forEach((row, r) => {
    let x = 0;
    for (const item of row) {
      if (typeof item === 'number') { x += item; continue; }
      const [id, label, w = 1] = item;
      keys.push({ id, label, x, y: ROW_Y[r], w, zone: zoneFor(x, w, r), legend: id === 'w' || id === 'a' || id === 's' || id === 'd' });
      x += w;
    }
  });
  for (const [id, label, dx, y] of NAV) keys.push({ id, label, x: NAV_X + dx, y, w: 1, zone: 'nav' });
  for (const [id, label, dx, y] of ARROWS) keys.push({ id, label, x: NAV_X + dx, y, w: 1, zone: 'arrows' });
  if (full) for (const [id, label, dx, y, w = 1, h] of PAD) keys.push({ id, label, x: PAD_X + dx, y, w, ...(h ? { h } : {}), zone: 'numpad' });
  return keys;
}

export const TKL_KEYS = build(false);
export const FULL_KEYS = build(true);
export const TKL_WIDTH = 18.25;
export const FULL_WIDTH = 22.5;
export const BOARD_DEPTH = 6.5;

/** Handy groups for the per-key editor. */
export const KEY_GROUPS: Record<string, string[]> = {
  wasd: ['w', 'a', 's', 'd'],
  fn: ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12'],
  numbers: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  arrows: ['up', 'left', 'down', 'right'],
  nav: NAV.map(([id]) => id)
};

export function boardKeys(board: 'tkl' | 'full'): KeySpec[] { return board === 'full' ? FULL_KEYS : TKL_KEYS; }
