// Main-process ambient screen lighting. Captures a small desktop thumbnail, averages it into one
// colour per device zone and applies the result through DeviceManager.set only (never HID
// directly). The frame source and scheduler are injectable so this can be tested without Electron
// or real timers; without a display source the service fails closed (no writes).
import { desktopCapturer, screen } from 'electron';
import type { AmbientConfig, AmbientMode, AmbientStatus } from '../../shared/app-features';
import type { DeviceSummary, SetResult, SettingValue } from '../../shared/types';
import { AmbientEngine, zoneRects, type Rgb, type ScreenFrame, type ZoneRect } from './lighting/ambient';

export interface AmbientFrameSource {
  /** One screen thumbnail, or null when no display can be captured. */
  capture(): Promise<ScreenFrame | null>;
}

export interface AmbientLightingTarget {
  list(): DeviceSummary[];
  /** The gated setting path; the manager applies experimental/vendor-write rules. */
  set(id: string, key: string, value: SettingValue): Promise<SetResult>;
}

export interface AmbientScheduler {
  schedule(fn: () => void, ms: number): unknown;
  cancel(handle: unknown): void;
}

export interface AmbientServiceOptions {
  manager: AmbientLightingTarget;
  getConfig: () => AmbientConfig;
  /** Null when desktop capture is unavailable: start() then fails closed. */
  frameSource: AmbientFrameSource | null;
  now?: () => number;
  scheduler?: AmbientScheduler;
  log?: (message: string) => void;
  onState?: (state: AmbientStatus) => void;
}

interface DevicePlan {
  id: string;
  mode: 'zones' | 'color';
  zoneIds: string[];
  rects: ZoneRect[];
}

interface AudioDevicePlan {
  id: string;
  mode: 'zones' | 'color';
  zoneIds: string[];
}

const MAX_FPS = 30;
const MAX_AUDIO_COLORS = 64;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const hexOf = (r: number, g: number, b: number): string =>
  `#${[r, g, b].map((c) => Math.round(clamp(c, 0, 255)).toString(16).padStart(2, '0')).join('')}`;

/** Validate a renderer colour frame: bounded count and channels, integers. */
function sanitizeAudioColors(value: unknown): Rgb[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const out: Rgb[] = [];
  for (const item of value.slice(0, MAX_AUDIO_COLORS)) {
    if (!item || typeof item !== 'object') return null;
    const { r, g, b } = item as Partial<Rgb>;
    if (![r, g, b].every((c) => typeof c === 'number' && Number.isFinite(c))) return null;
    out.push({ r: Math.round(clamp(r as number, 0, 255)), g: Math.round(clamp(g as number, 0, 255)), b: Math.round(clamp(b as number, 0, 255)) });
  }
  return out;
}

/** One colour per device zone; a single-zone device receives the frame average. */
function resampleAudioColors(colors: Rgb[], count: number): Rgb[] {
  if (!colors.length || count < 1) return [];
  if (count === 1) {
    const [r, g, b] = averageColor(colors);
    return [{ r, g, b }];
  }
  if (colors.length === count) return colors;
  return Array.from({ length: count }, (_, i) => colors[Math.round((i * (colors.length - 1)) / (count - 1))]);
}

function audioPlanForDevice(device: DeviceSummary): AudioDevicePlan | null {
  if (!device.status.connected && !device.mock) return null;
  const zoneDescriptor = device.descriptors.find((d) => d.key === 'lighting.zones' && d.kind === 'colorZones' && !!d.zones);
  const zoneIds = zoneDescriptor?.zones?.zones.map((zone) => zone.id) ?? [];
  if (zoneDescriptor && zoneIds.length > 0) return { id: device.id, mode: 'zones', zoneIds };
  if (device.descriptors.some((d) => d.key === 'lighting.color' && d.kind === 'color')) {
    return { id: device.id, mode: 'color', zoneIds: [] };
  }
  return null;
}

/** Pick `count` samples out of `rects` (nearest-neighbour, stable) so every device zone gets one. */
function resampleRects(rects: ZoneRect[], count: number): ZoneRect[] {
  if (!rects.length || count < 1) return [];
  if (rects.length === count) return rects;
  if (count === 1) return [rects[0]];
  return Array.from({ length: count }, (_, i) => rects[Math.round((i * (rects.length - 1)) / (count - 1))]);
}

function rectsFor(screenSize: { width: number; height: number }, layout: AmbientConfig['layout'], count: number): ZoneRect[] {
  const thickness = clamp(layout.thickness, 0, 0.5);
  if (layout.kind === 'edge') {
    const edge = layout.edge === 'bottom' || layout.edge === 'left' || layout.edge === 'right' ? layout.edge : 'top';
    return zoneRects(screenSize, { kind: 'edge', edge, count: Math.max(1, count), thickness });
  }
  if (layout.kind === 'grid') {
    const cols = Math.round(clamp(layout.cols, 1, 32));
    const rows = Math.round(clamp(layout.rows, 1, 32));
    return resampleRects(zoneRects(screenSize, { kind: 'grid', cols, rows }), Math.max(1, count));
  }
  const perEdge = Math.max(1, Math.ceil(count / 4));
  return resampleRects(zoneRects(screenSize, { kind: 'border', count: perEdge, thickness }), Math.max(1, count));
}

function planForDevice(device: DeviceSummary, screenSize: { width: number; height: number }, layout: AmbientConfig['layout']): DevicePlan | null {
  if (!device.status.connected && !device.mock) return null;
  const zoneDescriptor = device.descriptors.find((d) => d.key === 'lighting.zones' && d.kind === 'colorZones' && !!d.zones);
  const zoneIds = zoneDescriptor?.zones?.zones.map((zone) => zone.id) ?? [];
  if (zoneDescriptor && zoneIds.length > 0) {
    // A keys-layout board lists no zones; its key geometry is not part of the descriptor, so skip
    // it rather than painting a single arbitrary colour over the whole board.
    const rects = rectsFor(screenSize, layout, zoneIds.length);
    return rects.length ? { id: device.id, mode: 'zones', zoneIds, rects } : null;
  }
  if (device.descriptors.some((d) => d.key === 'lighting.color' && d.kind === 'color')) {
    // One colour has no zone geometry: the whole screen is its sample region.
    return { id: device.id, mode: 'color', zoneIds: [], rects: [{ x: 0, y: 0, width: screenSize.width, height: screenSize.height }] };
  }
  return null;
}

const hasLighting = (device: DeviceSummary): boolean =>
  (device.status.connected || device.mock)
  && device.descriptors.some((d) =>
    (d.key === 'lighting.zones' && d.kind === 'colorZones' && (d.zones?.zones.length ?? 0) > 0)
    || (d.key === 'lighting.color' && d.kind === 'color'));

export class AmbientService {
  private readonly manager: AmbientLightingTarget;
  private readonly getConfig: () => AmbientConfig;
  private readonly frameSource: AmbientFrameSource | null;
  private readonly now: () => number;
  private readonly scheduler: AmbientScheduler;
  private readonly log: (message: string) => void;
  private readonly onState: ((state: AmbientStatus) => void) | undefined;
  private readonly engines = new Map<string, { engine: AmbientEngine; options: string }>();
  private readonly applied = new Map<string, string>();
  private timer: unknown = null;
  private running = false;
  private mode: AmbientMode = 'off';
  private inFlight = false;
  private generation = 0;
  private devices = 0;
  private lastAt: number | null = null;
  private error: string | null = null;
  private latestAudio: Rgb[] | null = null;
  private audioDirty = false;

  constructor(options: AmbientServiceOptions) {
    this.manager = options.manager;
    this.getConfig = options.getConfig;
    this.frameSource = options.frameSource;
    this.now = options.now ?? Date.now;
    this.scheduler = options.scheduler ?? {
      schedule: (fn, ms) => setTimeout(fn, ms),
      cancel: (handle) => clearTimeout(handle as NodeJS.Timeout)
    };
    this.log = options.log ?? (() => { /* no logging installed */ });
    this.onState = options.onState;
  }

  state(): AmbientStatus {
    const config = this.getConfig();
    return {
      enabled: config.enabled,
      running: this.running,
      mode: this.running ? this.mode : 'off',
      source: config.audio?.source ?? 'system',
      fps: Math.round(clamp(config.fps, 1, MAX_FPS)),
      devices: this.devices,
      lastAt: this.lastAt,
      error: this.error
    };
  }

  /**
   * Start the loop for the configured mode. Audio mode is fed by renderer frames and needs no
   * display source; screen mode fails closed without one.
   */
  start(): void {
    if (this.running) return;
    const config = this.getConfig();
    const audio = config.audio?.enabled === true;
    if (!audio && !config.enabled) return;
    if (!audio && !this.frameSource) {
      this.setError('no display source');
      return;
    }
    this.running = true;
    this.mode = audio ? 'audio' : 'screen';
    this.generation++;
    this.error = null;
    this.engines.clear();
    this.applied.clear();
    this.latestAudio = null;
    this.audioDirty = false;
    if (this.mode === 'screen') this.scheduleNext(0);
    this.notify();
  }

  stop(): void {
    if (this.timer !== null) {
      this.scheduler.cancel(this.timer);
      this.timer = null;
    }
    const was = this.running;
    this.running = false;
    this.mode = 'off';
    this.generation++;
    this.inFlight = false;
    this.devices = 0;
    this.engines.clear();
    this.applied.clear();
    this.latestAudio = null;
    this.audioDirty = false;
    if (was) this.notify();
  }

  /** Reconcile with the current config/devices (called on config and device-list changes). */
  sync(): void {
    const config = this.getConfig();
    const desired: AmbientMode = config.audio?.enabled ? 'audio' : config.enabled ? 'screen' : 'off';
    if (desired === 'off') {
      this.stop();
      return;
    }
    if (!this.manager.list().some(hasLighting)) {
      this.stop();
      return;
    }
    if (desired === 'screen' && !this.frameSource) {
      this.setError('no display source');
      this.stop();
      return;
    }
    if (this.running && this.mode !== desired) this.stop();
    this.start();
  }

  /**
   * Bounded latest-only audio slot: the renderer may push faster than the devices are written, so
   * only the newest frame is kept. Returns false when audio mode is not running or the frame is bad.
   */
  setAudioFrame(value: unknown): boolean {
    if (!this.running || this.mode !== 'audio') return false;
    const colors = sanitizeAudioColors(value);
    if (!colors) {
      this.setError('invalid audio frame');
      return false;
    }
    this.latestAudio = colors;
    this.audioDirty = true;
    this.setError(null);
    return true;
  }

  /** One capture/apply pass. Public so tests can drive it without timers. */
  async tick(): Promise<void> {
    if (!this.running || this.inFlight) return;
    this.inFlight = true;
    const generation = this.generation;
    const stale = () => generation !== this.generation || !this.running;
    try {
      if (this.mode === 'audio') {
        await this.applyAudioPass(stale);
        return;
      }
      const config = this.getConfig();
      if (!config.enabled) {
        this.stop();
        return;
      }
      const source = this.frameSource;
      if (!source) {
        this.setError('no display source');
        return;
      }
      const frame = await source.capture();
      if (stale()) return;
      if (!frame) {
        this.setError('no display source');
        return;
      }
      const screenSize = { width: frame.width, height: frame.height };
      const plans: DevicePlan[] = [];
      for (const device of this.manager.list()) {
        const plan = planForDevice(device, screenSize, config.layout);
        if (plan) plans.push(plan);
      }
      const seen = new Set(plans.map((plan) => plan.id));
      for (const id of [...this.applied.keys()]) if (!seen.has(id)) this.applied.delete(id);

      const now = this.now();
      for (const plan of plans) {
        if (stale()) return;
        await this.applyPlan(plan, frame, config, now);
      }
      if (stale()) return;

      // Devices may all disappear between ticks; the list listener normally stops us first, but
      // this keeps a one-off tick honest too.
      if (!this.manager.list().some(hasLighting)) {
        this.stop();
        return;
      }
      this.devices = plans.length;
      this.lastAt = now;
      this.setError(null);
    } catch (e) {
      this.setError((e as Error).message);
    } finally {
      this.inFlight = false;
      if (this.mode === 'screen') this.scheduleNext();
      else if (this.running && this.audioDirty) queueMicrotask(() => void this.tick());
    }
  }

  private async applyAudioPass(stale: () => boolean): Promise<void> {
    const colors = this.latestAudio;
    if (!colors) return;
    this.audioDirty = false;
    const config = this.getConfig();
    const brightness = clamp(config.brightness, 0, 100) / 100;
    const scaled = colors.map((c) => ({ r: c.r * brightness, g: c.g * brightness, b: c.b * brightness }));
    const plans: AudioDevicePlan[] = [];
    for (const device of this.manager.list()) {
      const plan = audioPlanForDevice(device);
      if (plan) plans.push(plan);
    }
    const seen = new Set(plans.map((plan) => plan.id));
    for (const id of [...this.applied.keys()]) if (!seen.has(id)) this.applied.delete(id);

    const now = this.now();
    for (const plan of plans) {
      if (stale()) return;
      await this.applyAudioPlan(plan, scaled);
    }
    if (stale()) return;
    if (!this.manager.list().some(hasLighting)) {
      this.stop();
      return;
    }
    this.devices = plans.length;
    this.lastAt = now;
    this.setError(null);
  }

  dispose(): void {
    this.stop();
  }

  private async applyAudioPlan(plan: AudioDevicePlan, colors: Rgb[]): Promise<void> {
    if (plan.mode === 'zones') {
      const zoneColors = resampleAudioColors(colors, plan.zoneIds.length);
      if (!zoneColors.length) return;
      await this.commit(plan.id, 'lighting.zones', {
        zones: Object.fromEntries(plan.zoneIds.map((id, i) => [id, hexOf(zoneColors[i].r, zoneColors[i].g, zoneColors[i].b)]))
      });
    } else {
      await this.commit(plan.id, 'lighting.color', hexOf(...averageColor(colors)));
    }
  }

  private async applyPlan(plan: DevicePlan, frame: ScreenFrame, config: AmbientConfig, now: number): Promise<void> {
    const { engine } = this.engineFor(plan.id, config);
    const colors = engine.compute(frame, plan.rects, now);
    if (!colors.length) return;
    let key: 'lighting.zones' | 'lighting.color';
    let value: SettingValue;
    if (plan.mode === 'zones') {
      key = 'lighting.zones';
      value = { zones: Object.fromEntries(plan.zoneIds.map((id, i) => [id, hexOf(colors[i].r, colors[i].g, colors[i].b)])) };
    } else {
      key = 'lighting.color';
      value = hexOf(...averageColor(colors));
    }
    await this.commit(plan.id, key, value);
  }

  private async commit(deviceId: string, key: 'lighting.zones' | 'lighting.color', value: SettingValue): Promise<void> {
    const signature = JSON.stringify(value);
    if (this.applied.get(deviceId) === signature) return;
    try {
      const result = await this.manager.set(deviceId, key, value);
      if (result.ok) this.applied.set(deviceId, signature);
      else this.setError(`${deviceId}: ${result.error ?? 'lighting write failed'}`);
    } catch (e) {
      this.setError(`${deviceId}: ${(e as Error).message}`);
    }
  }

  private engineFor(deviceId: string, config: AmbientConfig): { engine: AmbientEngine; options: string } {
    // Engine options exclude fps: the service owns the capture rate so explicit (test) ticks are
    // never swallowed by the engine's own throttle.
    const options = {
      brightness: clamp(config.brightness, 0, 100) / 100,
      saturation: clamp(config.saturation, 0, 200) / 100,
      smoothing: clamp(config.smoothing, 0, 95) / 100,
      intervalMs: 0
    };
    const signature = JSON.stringify(options);
    const current = this.engines.get(deviceId);
    if (current) {
      if (current.options !== signature) {
        current.engine.setOptions(options);
        current.options = signature;
      }
      return current;
    }
    const engine = new AmbientEngine(options);
    const entry = { engine, options: signature };
    this.engines.set(deviceId, entry);
    return entry;
  }

  private scheduleNext(delay?: number): void {
    if (!this.running) return;
    if (this.timer !== null) this.scheduler.cancel(this.timer);
    const interval = 1000 / Math.round(clamp(this.getConfig().fps, 1, MAX_FPS));
    this.timer = this.scheduler.schedule(() => {
      this.timer = null;
      void this.tick();
    }, delay ?? interval);
  }

  private setError(message: string | null): void {
    if (this.error === message) return;
    this.error = message;
    if (message) this.log(`ambient: ${message}`);
    this.notify();
  }

  private notify(): void {
    this.onState?.(this.state());
  }
}

function averageColor(colors: Rgb[]): [number, number, number] {
  let r = 0;
  let g = 0;
  let b = 0;
  for (const color of colors) {
    r += color.r;
    g += color.g;
    b += color.b;
  }
  const n = colors.length || 1;
  return [r / n, g / n, b / n];
}

/**
 * Convert Electron's raw bitmap to the RGBA layout `AmbientEngine` expects. Chromium hands back
 * BGRA on Windows and RGBA elsewhere; alpha is forced opaque so a transparent thumbnail averages
 * to black rather than skewing channels.
 */
export function normalizeBitmapFrame(
  bitmap: ArrayLike<number>,
  width: number,
  height: number,
  platform: NodeJS.Platform = process.platform
): ScreenFrame {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError('bitmap size must be positive integers');
  }
  const need = width * height * 4;
  if (typeof bitmap.length !== 'number' || bitmap.length < need) {
    throw new RangeError(`bitmap has ${bitmap.length} bytes, expected ${need}`);
  }
  const data = new Uint8ClampedArray(need);
  const bgra = platform === 'win32';
  for (let i = 0; i < need; i += 4) {
    data[i] = bitmap[bgra ? i + 2 : i];
    data[i + 1] = bitmap[i + 1];
    data[i + 2] = bitmap[bgra ? i : i + 2];
    data[i + 3] = 255;
  }
  return { data, width, height };
}

export interface DesktopFrameSourceOptions {
  /** Longest thumbnail edge in pixels; small frames are enough for zone averages. */
  maxDimension?: number;
  platform?: NodeJS.Platform;
}

/** Electron desktopCapturer-backed frame source (primary display). Returns null on any failure. */
export function createDesktopCapturerFrameSource(options: DesktopFrameSourceOptions = {}): AmbientFrameSource {
  const maxDimension = Math.round(clamp(options.maxDimension ?? 320, 32, 1280));
  const platform = options.platform ?? process.platform;
  return {
    async capture() {
      try {
        const display = screen.getPrimaryDisplay().size;
        const scale = Math.min(1, maxDimension / Math.max(display.width, display.height));
        const width = Math.max(1, Math.round(display.width * scale));
        const height = Math.max(1, Math.round(display.height * scale));
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width, height },
          fetchWindowIcons: false
        });
        const thumbnail = sources.find((source) => source.display_id !== '')?.thumbnail ?? sources[0]?.thumbnail;
        if (!thumbnail || thumbnail.isEmpty()) return null;
        const size = thumbnail.getSize();
        return normalizeBitmapFrame(thumbnail.toBitmap(), size.width, size.height, platform);
      } catch {
        return null;
      }
    }
  };
}
