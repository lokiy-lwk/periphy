// EQ magnitude response, per eq-spec.md section 3: analog prototypes mapped
// with the bilinear transform prewarped at f0 (fs = 48 kHz). Equivalent to the
// RBJ Audio-EQ-Cookbook biquads. The total curve is the sum in dB of the
// enabled bands; low-pass, high-pass and notch ignore gain.
import type { EqBand } from '../../../shared/types';

export const FS = 48000;

function prototype(type: EqBand['type'], A: number, Q: number): [number, number, number, number, number, number] {
  const sA = Math.sqrt(A);
  switch (type) {
    case 'lowPass': return [1, 0, 0, 1, 1 / Q, 1];
    case 'highPass': return [0, 0, 1, 1, 1 / Q, 1];
    case 'notch': return [1, 0, 1, 1, 1 / Q, 1];
    case 'bandPass': return [0, 1 / Q, 0, 1, 1 / Q, 1];
    case 'peaking': return [1, A / Q, 1, 1, 1 / (A * Q), 1];
    case 'lowShelf': return [A * A, (A * sA) / Q, A, 1, sA / Q, A];
    case 'highShelf': return [A, (A * sA) / Q, A * A, A, sA / Q, 1];
    default: return [1, 0, 0, 1, 0, 0];
  }
}

export function bandResponseDb(b: EqBand, f: number, fs = FS): number {
  if (!b.enabled) return 0;
  const f0 = Math.min(Math.max(b.frequency, 1), fs / 2 - 1);
  const q = Math.max(b.q, 0.01);
  const A = Math.pow(10, b.gain / 40);
  const [b0, b1, b2, a0, a1, a2] = prototype(b.type, A, q);
  const w = Math.tan((Math.PI * Math.min(f, fs / 2 - 1)) / fs) / Math.tan((Math.PI * f0) / fs);
  const w2 = w * w;
  const num = (b0 - b2 * w2) ** 2 + b1 * b1 * w2;
  const den = (a0 - a2 * w2) ** 2 + a1 * a1 * w2;
  if (num <= 0) return -100;
  const db = 10 * Math.log10(num / den);
  return Number.isFinite(db) ? Math.max(db, -100) : -100;
}

export function responseDb(bands: EqBand[], freqs: number[], fs = FS): number[] {
  return freqs.map((f) => bands.reduce((acc, b) => acc + bandResponseDb(b, f, fs), 0));
}

export function logFreqs(fMin: number, fMax: number, n: number): number[] {
  const out: number[] = [];
  const a = Math.log10(fMin), b = Math.log10(fMax);
  for (let i = 0; i < n; i++) out.push(Math.pow(10, a + ((b - a) * i) / (n - 1)));
  return out;
}

export const gainUsed = (t: EqBand['type']) => t === 'peaking' || t === 'lowShelf' || t === 'highShelf';
