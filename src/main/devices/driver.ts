// Vendor-neutral device driver contract.
import type { DeviceCategory, DeviceImageKey, DeviceStatus, SetResult, SettingDescriptor, SettingValue } from '../../shared/types';

/** One HID interface as reported by node-hid enumeration. */
export interface HidInterfaceInfo {
  vendorId: number;
  productId: number;
  path: string;
  serialNumber?: string;
  manufacturer?: string;
  product?: string;
  release?: number;
  interface: number;
  usagePage?: number;
  usage?: number;
}

/** All HID interfaces belonging to one physical USB device (same VID/PID/serial). */
export interface DetectedHardware {
  key: string;
  vendorId: number;
  productId: number;
  serial: string;
  product: string;
  interfaces: HidInterfaceInfo[];
}

export type DriverEvent =
  | { type: 'status'; status: DeviceStatus }
  | { type: 'setting'; key: string; value: SettingValue; source: 'device' | 'app' }
  | { type: 'button'; name: string; value?: unknown }
  | { type: 'error'; message: string }
  | { type: 'log'; message: string; data?: unknown };

/** HID usage pages the OS uses for keyboard/mouse/media input: a protocol never opens them (generic desktop, consumer control). */
export const FORBIDDEN_WRITE_PAGES: readonly number[] = [0x01, 0x0c];
/** Vendor-defined HID usage pages start here; data-driven protocols may only open these. */
export const VENDOR_PAGE_MIN = 0xff00;

/** Vendors whose hardware may only be written after an explicit opt-in (see AppSettings). */
export const GATED_VENDORS: Record<number, { name: string; setting: 'allowRazerWrites' }> = {
  0x1532: { name: 'Razer', setting: 'allowRazerWrites' }
};

/** Default policy when no context says otherwise: gated vendors are denied. */
export function vendorAllowed(vendorId: number, policy?: (vendorId: number) => boolean): boolean {
  if (!(vendorId in GATED_VENDORS)) return true;
  return policy ? policy(vendorId) : false;
}

export function gateMessage(vendorId: number): string {
  const v = GATED_VENDORS[vendorId];
  return `${v?.name ?? 'Vendor'} device writes are disabled (turn on "Allow ${v?.name ?? 'vendor'} device writes" and Experimental mode in Settings)`;
}

export interface DriverContext {
  experimental: () => boolean;
  /** Per-vendor write opt-in. Absent = gated vendors (e.g. Razer 0x1532) are denied. */
  vendorWritesAllowed?: (vendorId: number) => boolean;
  log: (msg: string, data?: unknown) => void;
}

export interface DeviceDriver {
  readonly id: string;
  readonly driverId: string;
  readonly name: string;
  readonly model: string;
  readonly vendorId: number;
  readonly productId: number;
  readonly mock: boolean;
  readonly experimental: boolean;
  readonly protocolSource: string;
  /** Device category; when absent the manager uses the factory's category, then HID usage detection. */
  readonly category?: DeviceCategory;
  readonly imageKey?: DeviceImageKey;

  connect(): Promise<void>;
  disconnect(): Promise<void>;
  getStatus(): Promise<DeviceStatus>;
  /** Cached status, no I/O. */
  peekStatus(): DeviceStatus;
  describe(): SettingDescriptor[];
  getSettings(): Record<string, SettingValue>;
  setSetting(key: string, value: SettingValue): Promise<SetResult>;
  runAction?(action: string): Promise<SetResult>;
  onEvent(listener: (e: DriverEvent) => void): () => void;
}

export interface DriverFactory {
  readonly driverId: string;
  readonly label: string;
  /** Category of the hardware this factory drives (carried into DeviceSummary). */
  readonly category?: DeviceCategory;
  readonly imageKey?: DeviceImageKey;
  /** VID/PID pairs this factory handles. */
  readonly ids: Array<{ vendorId: number; productId: number }>;
  /** Decide whether this factory can drive the hardware (e.g. required interface present). */
  detect(hw: DetectedHardware): boolean;
  create(hw: DetectedHardware, ctx: DriverContext): DeviceDriver;
}

export function offlineStatus(): DeviceStatus {
  return { connected: false, connection: 'offline', battery: null, charging: null, extra: {}, updatedAt: Date.now() };
}

/** How often drivers re-read on-device state that the user can change on the hardware (e.g. the DPI button). */
export const LIVE_WATCH_MS = 1000;

/**
 * Repeating read for state the user changes on the device itself (DPI button, onboard profile keys).
 * Never overlaps two runs, never keeps the process alive, and stays quiet after repeated errors
 * (one error event, then silent until a run succeeds again).
 */
export class Watcher {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private failing = false;
  constructor(private run: () => Promise<void>, private onError: (message: string) => void, private ms = LIVE_WATCH_MS) {}
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.ms);
    (this.timer as { unref?: () => void }).unref?.();
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
  get active(): boolean { return this.timer !== null; }
  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try { await this.run(); this.failing = false; } catch (e) {
      if (!this.failing) this.onError((e as Error).message);
      this.failing = true;
    } finally { this.running = false; }
  }
}

/** Small typed emitter used by drivers. */
export class Emitter<T> {
  private listeners = new Set<(e: T) => void>();
  on(l: (e: T) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  emit(e: T): void {
    for (const l of this.listeners) {
      try { l(e); } catch { /* listener errors must not break drivers */ }
    }
  }
  clear(): void { this.listeners.clear(); }
}
