// Automatic keyboard form-factor detection (60 % / 65 % / 75 % / TKL / full-size).
//
// Signals, strongest first:
//   1. explicit pack data: device.json "model".size, or the LED matrix of per-key boards (rows x columns);
//   2. the product name ("Mini", "65", "75", "TKL", "Tenkeyless", ...);
//   3. keys the user actually presses: a key that only exists on bigger boards raises the size
//      (numpad -> full, PrtSc/Ins/... -> TKL, F-keys -> 75 %, arrows -> 65 %). Observed keys only
//      ever raise the estimate, never lower it.
// Pure functions; the renderer feeds KeyboardEvent.code values and persists the result per device model.

export type KeyboardSize = '60' | '65' | '75' | 'tkl' | 'full';
export const KEYBOARD_SIZES: KeyboardSize[] = ['60', '65', '75', 'tkl', 'full'];
const rank = (s: KeyboardSize) => KEYBOARD_SIZES.indexOf(s);
export const largerSize = (a: KeyboardSize, b: KeyboardSize): KeyboardSize => (rank(a) >= rank(b) ? a : b);

export function isKeyboardSize(v: unknown): v is KeyboardSize {
  return typeof v === 'string' && (KEYBOARD_SIZES as string[]).includes(v);
}

/** Size from an LED matrix [rows, columns] (Razer-style per-key boards). */
export function sizeFromMatrix(matrix: readonly number[] | null | undefined): KeyboardSize | null {
  if (!matrix || matrix.length !== 2) return null;
  const [rows, cols] = matrix;
  if (rows < 5 || cols < 12) return null; // single-zone strips and odd devices
  if (cols >= 20) return 'full';
  if (rows >= 6 && cols >= 18) return 'tkl';
  if (rows >= 6) return '75';
  if (cols >= 16) return '65';
  return '60';
}

/** Size hinted by a product name, or null when the name says nothing. */
export function sizeFromName(name: string | null | undefined): KeyboardSize | null {
  const n = (name ?? '').toLowerCase();
  const has = (alts: string) => new RegExp(`(?<![a-z0-9])(?:${alts})(?![a-z0-9])`).test(n);
  if (has('full[- ]?size|100 ?%|104|108|96 ?%|98 ?%|1800')) return 'full';
  if (has('tkl|tenkeyless|ten[- ]keyless|80 ?%|87')) return 'tkl';
  if (has('75 ?%?|84')) return '75';
  if (has('65 ?%?|68')) return '65';
  if (has('60 ?%?|61|mini')) return '60';
  return null;
}

/** Smallest size that has a key with this KeyboardEvent.code, or null when every size has it. */
export function minSizeForKey(code: string): KeyboardSize | null {
  if (/^Numpad/.test(code) || code === 'NumLock') return 'full';
  if (['PrintScreen', 'ScrollLock', 'Pause', 'Insert'].includes(code)) return 'tkl';
  if (/^F([1-9]|1[0-2])$/.test(code)) return '75';
  if (/^Arrow(Up|Down|Left|Right)$/.test(code) || ['Delete', 'PageUp', 'PageDown', 'Home', 'End'].includes(code)) return '65';
  return null;
}

/** Raise `current` (or null) with one observed key press. */
export function observeKey(current: KeyboardSize | null, code: string): KeyboardSize | null {
  const min = minSizeForKey(code);
  if (!min) return current;
  return current ? largerSize(current, min) : min;
}

export interface SizeEvidence {
  /** Explicit size from the pack ("model".size). */
  declared?: unknown;
  matrix?: readonly number[] | null;
  name?: string | null;
  /** Size learned from key presses (persisted). */
  observed?: KeyboardSize | null;
}

/** Best estimate plus where it came from; observed key presses can only raise the estimate. */
export function detectKeyboardSize(e: SizeEvidence): { size: KeyboardSize; source: 'pack' | 'matrix' | 'name' | 'keys' | 'default' } {
  const base: { size: KeyboardSize; source: 'pack' | 'matrix' | 'name' | 'default' } =
    isKeyboardSize(e.declared) ? { size: e.declared, source: 'pack' }
      : sizeFromMatrix(e.matrix) ? { size: sizeFromMatrix(e.matrix)!, source: 'matrix' }
        : sizeFromName(e.name) ? { size: sizeFromName(e.name)!, source: 'name' }
          : { size: 'full', source: 'default' };
  if (e.observed && base.source !== 'pack' && (base.source === 'default' ? true : rank(e.observed) > rank(base.size))) {
    return base.source === 'default' ? { size: e.observed, source: 'keys' } : { size: largerSize(base.size, e.observed), source: 'keys' };
  }
  return base;
}
