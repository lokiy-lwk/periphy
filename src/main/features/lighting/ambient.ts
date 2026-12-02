// Ambient screen lighting: map one captured RGBA frame to one colour per device zone.
// Pure math only (no Electron, DOM, IPC or device access), so it can run in a worker,
// in tests, or in the renderer without dragging in native modules.

export interface ScreenFrame {
  /** RGBA bytes, row-major, top-left origin. At least `width * height * 4` entries. */
  data: ArrayLike<number>;
  width: number;
  height: number;
}

/** Axis-aligned sampling region in frame pixels. `width`/`height` are spans, not the far edge. */
export interface ZoneRect {
  id?: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Rgb { r: number; g: number; b: number }

export type EdgeName = 'top' | 'bottom' | 'left' | 'right';

/**
 * Common layouts for `zoneRects`:
 * - `edge`: one strip on a screen edge, split into `count` segments along the long axis.
 * - `border`: all four edges, `count` segments per edge, ordered clockwise from the top-left
 *   (top left→right, right top→bottom, bottom right→left, left bottom→top).
 * - `grid`: `cols` × `rows` cells in row-major order.
 * `thickness` is a fraction of the perpendicular screen dimension (default 0.12).
 */
export type ZoneLayout =
  | { kind: 'edge'; edge: EdgeName; count: number; thickness?: number }
  | { kind: 'border'; count: number; thickness?: number }
  | { kind: 'grid'; cols: number; rows: number };

export interface AmbientOptions {
  /** Brightness cap, 0..1 (clamped). Default 1. */
  brightness?: number;
  /** Saturation multiplier, 0 = greyscale, 1 = unchanged (clamped 0..3). Default 1. */
  saturation?: number;
  /** Average in linear light. Default true. */
  linear?: boolean;
  /** Decode exponent used for linear averaging (clamped 0.5..4). Default 2.2. */
  gamma?: number;
  /** Exponential smoothing retention, 0 = off (clamped 0..0.999). Default 0. */
  smoothing?: number;
  /** Target capture rate; `compute` runs at most once per 1000/fps ms (clamped 1..240). */
  fps?: number;
  /** Explicit target interval in ms. Overrides `fps`. Clamped 0..10000. */
  intervalMs?: number;
}

/** Options after defaults and clamping. */
export interface ResolvedAmbientOptions {
  brightness: number;
  saturation: number;
  linear: boolean;
  gamma: number;
  smoothing: number;
  intervalMs: number;
}

const MAX_SCREEN_DIM = 16384;
const MAX_PIXELS = 8_192 * 8_192;
const DEFAULT_THICKNESS = 0.12;
const MAX_EDGE_ZONES = 64;
const MAX_GRID_SIDE = 32;
const MAX_GRID_ZONES = 1024;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

const monotonicNow = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();

// ---- validation -------------------------------------------------------------------------------

function positiveInt(value: number, name: string): number {
  if (!Number.isFinite(value) || !Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer`);
  }
  return value;
}

function checkScreen(screen: { width: number; height: number }): { width: number; height: number } {
  if (!screen || typeof screen !== 'object') throw new TypeError('screen must be an object');
  const width = positiveInt(screen.width, 'screen.width');
  const height = positiveInt(screen.height, 'screen.height');
  if (width > MAX_SCREEN_DIM || height > MAX_SCREEN_DIM || width * height > MAX_PIXELS) {
    throw new RangeError(`screen ${width}x${height} is too large`);
  }
  return { width, height };
}

function checkFrame(frame: ScreenFrame): { data: ArrayLike<number>; width: number; height: number } {
  if (!frame || typeof frame !== 'object') throw new TypeError('frame must be an object');
  const { width, height } = checkScreen(frame);
  const candidate: unknown = frame.data;
  if (!candidate || typeof candidate !== 'object' || !('length' in candidate)) {
    throw new TypeError('frame.data must be an array of RGBA bytes');
  }
  const { length } = candidate;
  if (typeof length !== 'number' || !Number.isFinite(length)) {
    throw new TypeError('frame.data must be an array of RGBA bytes');
  }
  const need = width * height * 4;
  if (!Number.isInteger(length) || length < need) {
    throw new RangeError(`frame.data too short: expected ${need} RGBA bytes, got ${length}`);
  }
  // The shape was validated above; individual channel reads are clamped by byteIndex.
  const data = candidate as ArrayLike<number>;
  return { data, width, height };
}

function normalizeZones(zones: ZoneRect[]): ZoneRect[] {
  if (!Array.isArray(zones)) throw new TypeError('zones must be an array');
  return zones.map((zone, i) => {
    if (!zone || typeof zone !== 'object') throw new TypeError(`zones[${i}] must be an object`);
    if (zone.id !== undefined && typeof zone.id !== 'string') {
      throw new TypeError(`zones[${i}].id must be a string`);
    }
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      if (!Number.isFinite(zone[key])) throw new RangeError(`zones[${i}].${key} must be a finite number`);
    }
    if (zone.width < 0 || zone.height < 0) {
      throw new RangeError(`zones[${i}] width/height must not be negative`);
    }
    return { id: zone.id, x: zone.x, y: zone.y, width: zone.width, height: zone.height };
  });
}

function zonesKey(zones: ZoneRect[]): string {
  let key = '';
  for (const z of zones) key += `${z.id ?? ''}|${z.x},${z.y},${z.width},${z.height};`;
  return key;
}

function clampNumber(value: unknown, fallback: number, lo: number, hi: number, name: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${name} must be a finite number`);
  return clamp(value, lo, hi);
}

export function resolveOptions(options: AmbientOptions = {}): ResolvedAmbientOptions {
  if (options === null || typeof options !== 'object') throw new TypeError('options must be an object');
  if (options.linear !== undefined && typeof options.linear !== 'boolean') {
    throw new TypeError('linear must be a boolean');
  }
  const fps = clampNumber(options.fps, 60, 1, 240, 'fps');
  const intervalMs = options.intervalMs === undefined
    ? (options.fps === undefined ? 0 : 1000 / fps)
    : clampNumber(options.intervalMs, 0, 0, 10_000, 'intervalMs');
  return {
    brightness: clampNumber(options.brightness, 1, 0, 1, 'brightness'),
    saturation: clampNumber(options.saturation, 1, 0, 3, 'saturation'),
    linear: options.linear ?? true,
    gamma: clampNumber(options.gamma, 2.2, 0.5, 4, 'gamma'),
    smoothing: clampNumber(options.smoothing, 0, 0, 0.999, 'smoothing'),
    intervalMs
  };
}

// ---- colour math ------------------------------------------------------------------------------

const gammaTables = new Map<number, Float32Array>();

function gammaTable(gamma: number): Float32Array {
  let table = gammaTables.get(gamma);
  if (!table) {
    table = new Float32Array(256);
    for (let i = 0; i < 256; i++) table[i] = Math.pow(i / 255, gamma);
    gammaTables.set(gamma, table);
  }
  return table;
}

/** Index for a channel value that should be a byte; tolerates floats out of range. */
const byteIndex = (v: number): number => (v <= 0 ? 0 : v >= 255 ? 255 : v | 0);

function styleChannel(value: number, options: ResolvedAmbientOptions): number {
  return clamp(value * options.brightness, 0, 255);
}

/** Saturation boost around Rec.709 luma, then the brightness cap. */
function styleColor(r: number, g: number, b: number, options: ResolvedAmbientOptions): [number, number, number] {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const sat = options.saturation;
  return [
    styleChannel(luma + (r - luma) * sat, options),
    styleChannel(luma + (g - luma) * sat, options),
    styleChannel(luma + (b - luma) * sat, options)
  ];
}

/**
 * Average every zone rectangle into float channels (0..255), already gamma/saturation/brightness
 * processed. Rects are clipped to the frame; fully clipped (or fully transparent) rects read black.
 */
function sampleZones(frame: ScreenFrame, zones: ZoneRect[], options: ResolvedAmbientOptions): Float64Array {
  const { data, width, height } = checkFrame(frame);
  const out = new Float64Array(zones.length * 3);
  const table = options.linear ? gammaTable(options.gamma) : null;
  const encode = table ? (linear: number) => Math.pow(clamp(linear, 0, 1), 1 / options.gamma) * 255 : null;

  for (let z = 0; z < zones.length; z++) {
    const zone = zones[z];
    const x0 = clamp(Math.floor(zone.x), 0, width);
    const y0 = clamp(Math.floor(zone.y), 0, height);
    const x1 = clamp(Math.ceil(zone.x + zone.width), 0, width);
    const y1 = clamp(Math.ceil(zone.y + zone.height), 0, height);

    let sr = 0;
    let sg = 0;
    let sb = 0;
    let sw = 0;
    if (x1 > x0 && y1 > y0) {
      for (let y = y0; y < y1; y++) {
        let i = (y * width + x0) * 4;
        for (let x = x0; x < x1; x++, i += 4) {
          const alpha = data[i + 3];
          if (!(alpha > 0)) continue;
          if (table) {
            sr += table[byteIndex(data[i])] * alpha;
            sg += table[byteIndex(data[i + 1])] * alpha;
            sb += table[byteIndex(data[i + 2])] * alpha;
          } else {
            sr += data[i] * alpha;
            sg += data[i + 1] * alpha;
            sb += data[i + 2] * alpha;
          }
          sw += alpha;
        }
      }
    }

    if (sw > 0) {
      let r = sr / sw;
      let g = sg / sw;
      let b = sb / sw;
      if (encode) { r = encode(r); g = encode(g); b = encode(b); }
      const [cr, cg, cb] = styleColor(r, g, b, options);
      out[z * 3] = cr;
      out[z * 3 + 1] = cg;
      out[z * 3 + 2] = cb;
    }
  }
  return out;
}

function toRgb(values: Float64Array): Rgb[] {
  const out: Rgb[] = new Array(values.length / 3);
  for (let i = 0; i < out.length; i++) {
    out[i] = {
      r: Math.round(clamp(values[i * 3], 0, 255)),
      g: Math.round(clamp(values[i * 3 + 1], 0, 255)),
      b: Math.round(clamp(values[i * 3 + 2], 0, 255))
    };
  }
  return out;
}

/** One-shot zone averaging with no temporal state. */
export function averageZones(frame: ScreenFrame, zones: ZoneRect[], options: AmbientOptions = {}): Rgb[] {
  const resolved = resolveOptions(options);
  const list = normalizeZones(zones);
  return toRgb(sampleZones(frame, list, resolved));
}

// ---- layout helpers ---------------------------------------------------------------------------

function zoneCount(value: number, name: string): number {
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 1 || value > MAX_EDGE_ZONES) {
    throw new RangeError(`${name} must be an integer between 1 and ${MAX_EDGE_ZONES}`);
  }
  return value;
}

function edgeThickness(thickness: number | undefined, perpendicular: number): number {
  const fraction = thickness === undefined ? DEFAULT_THICKNESS : thickness;
  if (!Number.isFinite(fraction) || fraction <= 0) throw new RangeError('layout.thickness must be a positive number');
  const wanted = Math.round(perpendicular * clamp(fraction, 0, 0.5));
  return clamp(wanted, 1, Math.max(1, Math.floor(perpendicular / 2)));
}

/** Split [0,total) into `count` near-equal spans without gaps or overlaps. */
function boundaries(total: number, count: number): number[] {
  const out: number[] = [0];
  for (let i = 1; i < count; i++) out.push(Math.round((i * total) / count));
  out.push(total);
  return out;
}

function edgeRects(
  width: number, height: number, edge: EdgeName, count: number, thickness: number | undefined
): ZoneRect[] {
  const rects: ZoneRect[] = [];
  if (edge === 'top' || edge === 'bottom') {
    const depth = edgeThickness(thickness, height);
    const xs = boundaries(width, count);
    const y = edge === 'top' ? 0 : height - depth;
    for (let i = 0; i < count; i++) {
      rects.push({ x: xs[i], y, width: xs[i + 1] - xs[i], height: depth });
    }
  } else {
    const depth = edgeThickness(thickness, width);
    const ys = boundaries(height, count);
    const x = edge === 'left' ? 0 : width - depth;
    for (let i = 0; i < count; i++) {
      rects.push({ x, y: ys[i], width: depth, height: ys[i + 1] - ys[i] });
    }
  }
  return rects;
}

/**
 * Rectangles for a common screen layout. All rects stay inside the screen and tile their region
 * without gaps; `border` edge strips overlap in the corners by design.
 */
export function zoneRects(
  screen: { width: number; height: number },
  layout: ZoneLayout
): ZoneRect[] {
  const { width, height } = checkScreen(screen);
  if (!layout || typeof layout !== 'object') throw new TypeError('layout must be an object');

  switch (layout.kind) {
    case 'edge': {
      if (layout.edge !== 'top' && layout.edge !== 'bottom' && layout.edge !== 'left' && layout.edge !== 'right') {
        throw new TypeError('layout.edge must be top, bottom, left or right');
      }
      return edgeRects(width, height, layout.edge, zoneCount(layout.count, 'layout.count'), layout.thickness);
    }
    case 'border': {
      const count = zoneCount(layout.count, 'layout.count');
      const top = edgeRects(width, height, 'top', count, layout.thickness);
      const right = edgeRects(width, height, 'right', count, layout.thickness);
      const bottom = edgeRects(width, height, 'bottom', count, layout.thickness).reverse();
      const left = edgeRects(width, height, 'left', count, layout.thickness).reverse();
      return [...top, ...right, ...bottom, ...left];
    }
    case 'grid': {
      if (!Number.isInteger(layout.cols) || layout.cols < 1 || layout.cols > MAX_GRID_SIDE) {
        throw new RangeError(`layout.cols must be an integer between 1 and ${MAX_GRID_SIDE}`);
      }
      if (!Number.isInteger(layout.rows) || layout.rows < 1 || layout.rows > MAX_GRID_SIDE) {
        throw new RangeError(`layout.rows must be an integer between 1 and ${MAX_GRID_SIDE}`);
      }
      if (layout.cols * layout.rows > MAX_GRID_ZONES) {
        throw new RangeError(`layout grid must not exceed ${MAX_GRID_ZONES} zones`);
      }
      const xs = boundaries(width, layout.cols);
      const ys = boundaries(height, layout.rows);
      const rects: ZoneRect[] = [];
      for (let row = 0; row < layout.rows; row++) {
        for (let col = 0; col < layout.cols; col++) {
          rects.push({
            x: xs[col],
            y: ys[row],
            width: xs[col + 1] - xs[col],
            height: ys[row + 1] - ys[row]
          });
        }
      }
      return rects;
    }
    default:
      throw new TypeError('unknown layout kind');
  }
}

// ---- stateful engine --------------------------------------------------------------------------

/**
 * Stateful per-device-zone mapper: averages a frame, applies colour processing, smooths across
 * frames and throttles to a target FPS. Timestamps are explicit (`now` in ms) so tests and
 * capture loops are deterministic.
 */
export class AmbientEngine {
  private raw: AmbientOptions;
  private resolved: ResolvedAmbientOptions;
  private previous: Float64Array | null = null;
  private previousCount = 0;
  private lastColors: Rgb[] = [];
  private lastKey = '';
  private lastNow: number | null = null;

  constructor(options: AmbientOptions = {}) {
    if (options === null || typeof options !== 'object') throw new TypeError('options must be an object');
    this.raw = { ...options };
    this.resolved = resolveOptions(this.raw);
  }

  get options(): Readonly<ResolvedAmbientOptions> {
    return { ...this.resolved };
  }

  /** Merge options at runtime (e.g. a brightness slider); out-of-range values are clamped. */
  setOptions(patch: AmbientOptions): void {
    if (!patch || typeof patch !== 'object') throw new TypeError('patch must be an object');
    const next: AmbientOptions = { ...this.raw, ...patch };
    // Only one of fps/intervalMs may be in force: a new fps clears a previously explicit interval.
    if ('fps' in patch && !('intervalMs' in patch)) delete next.intervalMs;
    this.raw = next;
    this.resolved = resolveOptions(next);
  }

  /** Forget temporal smoothing and throttle state (e.g. after capture stops). */
  reset(): void {
    this.previous = null;
    this.previousCount = 0;
    this.lastColors = [];
    this.lastKey = '';
    this.lastNow = null;
  }

  /**
   * Map `zones` of `frame` to colours. Returns cached colours (a copy) when called inside the
   * target interval; otherwise computes, smooths and returns the new colours.
   */
  compute(frame: ScreenFrame, zones: ZoneRect[], now: number = monotonicNow()): Rgb[] {
    const list = normalizeZones(zones);
    if (!list.length) return [];
    const timestamp = Number.isFinite(now) ? now : monotonicNow();
    const key = zonesKey(list);

    if (
      this.resolved.intervalMs > 0 &&
      this.lastNow !== null &&
      this.lastColors.length === list.length &&
      this.lastKey === key
    ) {
      const delta = timestamp - this.lastNow;
      if (delta >= 0 && delta < this.resolved.intervalMs) return this.lastColors.map((color) => ({ ...color }));
    }

    const values = sampleZones(frame, list, this.resolved);
    if (this.resolved.smoothing > 0 && this.previous && this.previousCount === list.length) {
      const alpha = 1 - this.resolved.smoothing;
      for (let i = 0; i < values.length; i++) {
        values[i] = this.previous[i] + (values[i] - this.previous[i]) * alpha;
      }
    }

    this.previous = values.slice();
    this.previousCount = list.length;
    this.lastColors = toRgb(values);
    this.lastKey = key;
    this.lastNow = timestamp;
    return this.lastColors.map((color) => ({ ...color }));
  }
}
