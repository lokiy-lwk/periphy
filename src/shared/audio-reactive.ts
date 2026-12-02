// Audio-reactive lighting: turn an AnalyserNode FFT into one colour per lighting zone.
// Pure math only (no Web Audio, DOM, Electron or device access), so the same code runs in the
// renderer, in main and in tests. The renderer owns the analyser; this module owns the mapping.

export interface Rgb { r: number; g: number; b: number }

export type AudioGradient = 'spectrum' | 'sunset' | 'ocean' | 'forest' | 'mono';

export const AUDIO_GRADIENTS: readonly AudioGradient[] = ['spectrum', 'sunset', 'ocean', 'forest', 'mono'];

/** Piecewise-linear palettes, evenly spaced from low to high frequencies. */
const GRADIENTS: Record<AudioGradient, ReadonlyArray<readonly [number, number, number]>> = {
  spectrum: [
    [255, 34, 51], [255, 138, 0], [255, 224, 0], [48, 209, 88], [0, 199, 190], [10, 132, 255], [191, 90, 242]
  ],
  sunset: [[255, 43, 0], [255, 111, 0], [255, 45, 120], [150, 40, 190], [80, 40, 180]],
  ocean: [[0, 214, 255], [0, 128, 255], [0, 70, 200], [0, 255, 190], [40, 90, 255]],
  forest: [[0, 255, 128], [110, 255, 0], [0, 200, 120], [0, 140, 90], [190, 255, 60]],
  mono: [[255, 255, 255], [210, 210, 210], [160, 160, 160]]
};

export interface AudioReactiveOptions {
  /** Number of log-spaced FFT bands, 2..64. */
  bands?: number;
  /** Linear gain applied to the normalized spectrum, 0.05..4 (1 = neutral). */
  sensitivity?: number;
  /** Envelope smoothing, 0..0.95. Higher = slower release. */
  smoothing?: number;
  gradient?: AudioGradient;
  /** Magnitudes under this normalized level are treated as silence (0..1). */
  silenceFloor?: number;
  /** Analyser sample rate; only used for the log frequency grouping. */
  sampleRate?: number;
  /** Lowest / highest band edge in Hz. */
  minHz?: number;
  maxHz?: number;
}

export interface ResolvedAudioReactiveOptions {
  bands: number;
  sensitivity: number;
  smoothing: number;
  gradient: AudioGradient;
  silenceFloor: number;
  sampleRate: number;
  minHz: number;
  maxHz: number;
  /** Envelope coefficient when the target rises. */
  attack: number;
  /** Envelope coefficient when the target falls. */
  release: number;
}

export interface AudioBandRange { lo: number; hi: number }

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const finite = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Resolve defaults and clamp every option; pure so tests can pin the exact values. */
export function resolveAudioOptions(options: AudioReactiveOptions = {}): ResolvedAudioReactiveOptions {
  const smoothing = clamp(finite(options.smoothing, 0.5), 0, 0.95);
  const minHz = clamp(finite(options.minHz, 40), 20, 2000);
  const maxHz = clamp(finite(options.maxHz, 16000), minHz + 100, 24000);
  return {
    bands: Math.round(clamp(finite(options.bands, 16), 2, 64)),
    sensitivity: clamp(finite(options.sensitivity, 1), 0.05, 4),
    smoothing,
    gradient: options.gradient && AUDIO_GRADIENTS.includes(options.gradient) ? options.gradient : 'spectrum',
    silenceFloor: clamp(finite(options.silenceFloor, 0.03), 0, 1),
    sampleRate: clamp(finite(options.sampleRate, 48000), 8000, 192000),
    minHz,
    maxHz,
    // Attack reacts faster than release so hits are visible while the tails stay smooth.
    attack: 1 - smoothing * 0.5,
    release: 1 - smoothing
  };
}

/** Default resolved options, exported for tests and diagnostics. */
export const DEFAULT_AUDIO_OPTIONS: ResolvedAudioReactiveOptions = resolveAudioOptions();

/** Colour at position `t` (0 = lowest band, 1 = highest) in a named palette. */
export function gradientColor(gradient: AudioGradient, t: number): Rgb {
  const stops = GRADIENTS[gradient] ?? GRADIENTS.spectrum;
  const x = clamp(Number.isFinite(t) ? t : 0, 0, 1) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const a = stops[i];
  const b = stops[i + 1] ?? a;
  return {
    r: Math.round(a[0] + (b[0] - a[0]) * f),
    g: Math.round(a[1] + (b[1] - a[1]) * f),
    b: Math.round(a[2] + (b[2] - a[2]) * f)
  };
}

/**
 * Log-frequency band edges over an FFT of `binCount` bins. Edges are strictly increasing, start at
 * `minHz` and end at `binCount`, so every band owns at least one bin when `bands <= binCount`.
 */
export function logBandRanges(
  binCount: number,
  bands: number,
  sampleRate = 48000,
  minHz = 40,
  maxHz = 16000
): AudioBandRange[] {
  const bins = Math.max(1, Math.floor(binCount));
  const count = Math.max(1, Math.min(Math.round(bands), bins));
  const nyquist = Math.max(1000, sampleRate / 2);
  const low = clamp(minHz, 20, nyquist - 200);
  const high = clamp(maxHz, low + 100, nyquist);
  const hzPerBin = nyquist / bins;
  const ratio = high / low;
  const edges = new Array<number>(count + 1);
  edges[0] = clamp(Math.floor(low / hzPerBin), 0, bins - count);
  for (let i = 1; i < count; i++) {
    const hz = low * Math.pow(ratio, i / count);
    const remaining = count - i;
    // Strictly increasing edges keep every band non-empty even when `bands` approaches `bins`
    // (the raw Hz-to-bin floor can otherwise repeat, making adjacent bands share a bin).
    edges[i] = clamp(Math.floor(hz / hzPerBin), edges[i - 1] + 1, bins - remaining);
  }
  edges[count] = bins;
  return Array.from({ length: count }, (_, i) => ({ lo: edges[i], hi: Math.max(edges[i], edges[i + 1] - 1) }));
}

/** Average a normalized spectrum chunk. Out-of-range bins read as silence. */
function bandLevel(spectrum: ArrayLike<number>, range: AudioBandRange): number {
  let sum = 0;
  let n = 0;
  for (let i = range.lo; i <= range.hi; i++) {
    const v = spectrum[i];
    sum += typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 1) : 0;
    n++;
  }
  return n ? sum / n : 0;
}

/**
 * Stateful per-band envelope follower. Feed it normalized magnitudes (`byte / 255` from
 * `AnalyserNode.getByteFrequencyData`), get back one RGB colour per requested zone.
 */
export class AudioReactiveEngine {
  private options: ResolvedAudioReactiveOptions;
  private levels: Float32Array = new Float32Array(0);
  private bins = -1;
  private ranges: AudioBandRange[] = [];

  constructor(options: AudioReactiveOptions = {}) {
    this.options = resolveAudioOptions(options);
    this.levels = new Float32Array(this.options.bands);
  }

  setOptions(options: AudioReactiveOptions = {}): void {
    const next = resolveAudioOptions({ ...this.options, ...options });
    if (next.bands !== this.options.bands) {
      const levels = new Float32Array(next.bands);
      levels.set(this.levels.subarray(0, Math.min(this.levels.length, levels.length)));
      this.levels = levels;
    }
    this.options = next;
  }

  /** Bands after smoothing; mostly useful for diagnostics and tests. */
  get envelope(): Float32Array { return this.levels; }

  reset(): void {
    this.levels.fill(0);
    this.bins = -1;
    this.ranges = [];
  }

  /**
   * One FFT frame -> `zones` colours. `spectrum` is normalized to 0..1. The range cache follows
   * the spectrum length so a changed `fftSize` cannot silently read stale bins.
   */
  compute(spectrum: ArrayLike<number>, zones: number): Rgb[] {
    const count = Math.max(1, Math.min(64, Math.round(Number.isFinite(zones) ? zones : 1)));
    const binCount = typeof spectrum?.length === 'number' ? spectrum.length : 0;
    if (binCount <= 0) return Array.from({ length: count }, () => ({ r: 0, g: 0, b: 0 }));
    if (binCount !== this.bins || this.ranges.length !== this.options.bands) {
      this.bins = binCount;
      this.ranges = logBandRanges(binCount, this.options.bands, this.options.sampleRate, this.options.minHz, this.options.maxHz);
    }

    const { sensitivity, silenceFloor, attack, release } = this.options;
    for (let i = 0; i < this.levels.length; i++) {
      const range = this.ranges[i] ?? { lo: 0, hi: binCount - 1 };
      const target = bandLevel(spectrum, range) * sensitivity;
      const normalized = target < silenceFloor ? 0 : clamp(target, 0, 1);
      const current = this.levels[i];
      const coeff = normalized > current ? attack : release;
      this.levels[i] = current + (normalized - current) * coeff;
    }

    const bands = this.levels.length;
    const out: Rgb[] = [];
    for (let z = 0; z < count; z++) {
      const from = Math.floor((z * bands) / count);
      const to = Math.max(from + 1, Math.floor(((z + 1) * bands) / count));
      let level = 0;
      for (let i = from; i < Math.min(to, bands); i++) level += this.levels[i];
      level /= Math.max(1, Math.min(to, bands) - from);
      if (level < silenceFloor) {
        out.push({ r: 0, g: 0, b: 0 });
        continue;
      }
      const center = bands === 1 ? 0 : (from + Math.min(to, bands) - 1) / 2 / (bands - 1);
      const color = gradientColor(this.options.gradient, center);
      out.push({
        r: Math.round(color.r * level),
        g: Math.round(color.g * level),
        b: Math.round(color.b * level)
      });
    }
    return out;
  }
}
