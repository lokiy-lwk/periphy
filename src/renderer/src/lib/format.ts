export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const roundTo = (v: number, step: number) => Math.round(v / step) * step;

export function fmtHz(f: number, unit = false): string {
  if (f >= 1000) {
    const k = f / 1000;
    return `${+k.toFixed(k >= 10 ? 1 : 2)}${unit ? ' kHz' : 'k'}`;
  }
  return `${Math.round(f)}${unit ? ' Hz' : ''}`;
}

export const fmtDb = (g: number) => `${g > 0 ? '+' : g < 0 ? '−' : ''}${Math.abs(g).toFixed(1)}`;

/** Deep-ish equality for setting values (numbers, strings, booleans, EQ objects). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Read and write small per-viewer UI preferences; never throws. */
export function loadPref<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`periphy:${key}`);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch { return fallback; }
}
export function savePref(key: string, value: unknown): void {
  try { localStorage.setItem(`periphy:${key}`, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

/** Returns "base", "base 2", "base 3"... the first that is not in `taken` (case-insensitive). */
export function uniqueName(base: string, taken: string[], max = 40): string {
  const set = new Set(taken.map((t) => t.toLowerCase()));
  const b = base.slice(0, max);
  if (!set.has(b.toLowerCase())) return b;
  for (let n = 2; n < 999; n++) {
    const suffix = ` ${n}`;
    const name = `${b.slice(0, max - suffix.length)}${suffix}`;
    if (!set.has(name.toLowerCase())) return name;
  }
  return b;
}
