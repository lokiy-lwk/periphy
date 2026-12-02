// Wooting keyboards on the ARM RGB/command protocol ("builtin:wooting-rgb").
//
// One driver for every pack with driver { "type": "builtin", "id": "builtin:wooting-rgb" }. The pack supplies the
// USB ids and the "features"; this driver owns the 0xFF55 command collection:
//   * an 8-byte FEATURE report (report id 1) for the color-init and reset-all commands;
//   * a 2047-byte OUTPUT report (report id 5) for the full 6 x 21 RGB565 matrix.
// The JSON protocol engine cannot express either shape (the script broker caps reports at 1024 bytes), which is
// why this is a builtin driver rather than protocol.json.
//
// What it writes:
//   * color init (command 33) once per session, before the first matrix frame;
//   * the full matrix with one solid colour (effect "off" = black, "static" = the chosen colour scaled by
//     brightness);
//   * reset all (command 32) on disconnect, so the board returns to its stored profile lighting.
// Nothing is written on connect, on profile load (all descriptors have scope "device"), or while Experimental
// mode is off.
//
// Sources (see devices/wooting/60he-plus/device.json): WootingKb/wooting-rgb-sdk (MPL-2.0) and
// WootingKb/wooting-analog-sdk (MPL-2.0). Facts re-expressed; no code copied. Not verified on hardware, so the
// pack stays "experimental" and every command is only sent in Experimental mode.
import type { DeviceStatus, SetResult, SettingDescriptor, SettingValue } from '../../../shared/types';
import { expandFeatures, type FeatureRef } from '../../../shared/features';
import { Emitter, offlineStatus, type DetectedHardware, type DeviceDriver, type DriverContext, type DriverEvent, type DriverFactory } from '../driver';
import { hidModule } from '../hid';
import {
  WOOTING_COLOR_INIT_COMMAND, WOOTING_RESET_ALL_COMMAND, WOOTING_RGB_REPORT_ID, WOOTING_RGB_REPORT_LENGTH,
  WOOTING_60HE_PLUS_COLS, featureCommand, parseHexColor, pickWootingInterface, scaleRgb,
  solidRgbBuffer, type WootingRgb
} from '../wooting/rgb';

/** Transport used by the driver. Only the 0xFF55 vendor collection is opened (see defaultOpener). */
export interface WootingRgbLink {
  /** Human-readable endpoint, for logs. */
  readonly endpoint: string;
  /** One 8-byte feature report. */
  feature(bytes: Uint8Array): Promise<void>;
  /** One output report (report id is the first byte). */
  output(bytes: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

export type WootingRgbOpener = (hw: DetectedHardware) => Promise<WootingRgbLink>;

export interface WootingRgbIdentity {
  id: string;
  name: string;
  model: string;
  category: 'keyboard';
  features: FeatureRef[];
}

const EFFECTS = ['off', 'static'] as const;
type WootingEffect = (typeof EFFECTS)[number];

const defaultOpener: WootingRgbOpener = async (hw) => {
  const target = pickWootingInterface(hw.interfaces);
  if (!target) throw new Error('the Wooting 0xFF55 command collection was not found');
  const hid = hidModule();
  if (!hid) throw new Error('node-hid is unavailable');
  const dev = await hid.HIDAsync.open(target.path);
  return {
    endpoint: target.path,
    async feature(bytes) {
      const n = await dev.sendFeatureReport(Array.from(bytes));
      if (n !== bytes.length) throw new Error(`feature report id ${bytes[0]} was not accepted (${n} of ${bytes.length} bytes)`);
    },
    async output(bytes) {
      // node-hid/hidapi pads a short buffer to HIDP_CAPS.OutputReportByteLength (2047) on Windows.
      const n = await dev.write(Array.from(bytes));
      if (n !== bytes.length) throw new Error(`output report id ${bytes[0]} was not accepted (${n} of ${bytes.length} bytes)`);
    },
    close: async () => { await dev.close(); }
  };
};

export class WootingRgbDriver implements DeviceDriver {
  readonly id: string;
  readonly driverId: string;
  readonly name: string;
  readonly model: string;
  readonly vendorId: number;
  readonly productId: number;
  readonly mock = false;
  readonly experimental = true;
  readonly protocolSource = 'Wooting RGB SDK (MPL-2.0): 0xFF55 feature commands and the 2047-byte multi-report matrix; not verified on hardware';
  readonly category: 'keyboard' = 'keyboard';
  readonly imageKey = 'keyboard-tkl' as const;

  private link: WootingRgbLink | null = null;
  /** True once color-init switched the board to direct mode, so disconnect restores the profile. */
  private directMode = false;
  private status: DeviceStatus = offlineStatus();
  private settings: Record<string, SettingValue> = {};
  private events = new Emitter<DriverEvent>();
  private queue: Promise<unknown> = Promise.resolve();
  private descriptors: SettingDescriptor[];

  constructor(ident: WootingRgbIdentity, private hw: DetectedHardware, private ctx: DriverContext, private open: WootingRgbOpener = defaultOpener) {
    this.id = hw.key;
    this.driverId = `builtin:wooting-rgb:${ident.id}`;
    this.name = ident.name;
    this.model = ident.model;
    this.vendorId = hw.vendorId;
    this.productId = hw.productId;
    // Live-only: lighting is sent when the user changes it, never re-deployed from a profile.
    this.descriptors = expandFeatures(ident.features, { category: ident.category }).descriptors
      .map((d) => ({ ...d, scope: 'device' as const, experimental: true }));
    for (const d of this.descriptors) this.settings[d.key] = d.default;
  }

  private allowed(): string | null {
    if (!this.ctx.experimental()) return 'turn on Experimental mode to write Wooting lighting';
    return null;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => undefined);
    return p;
  }

  private setStatus(patch: Partial<DeviceStatus>, extra: DeviceStatus['extra'] = {}): void {
    this.status = { ...this.status, ...patch, extra: { ...this.status.extra, ...extra }, updatedAt: Date.now() };
    this.events.emit({ type: 'status', status: this.status });
  }

  private effect(): WootingEffect {
    const value = String(this.settings['lighting.effect'] ?? 'static');
    return (EFFECTS as readonly string[]).includes(value) ? (value as WootingEffect) : 'static';
  }

  /** Matrix frame for the current settings. Off is black; static is the colour scaled by brightness. */
  private frame(): Uint8Array {
    const color = parseHexColor(String(this.settings['lighting.color'] ?? '#ffffff')) ?? ([255, 255, 255] as WootingRgb);
    const brightness = Number(this.settings['lighting.brightness'] ?? 100);
    const rgb: WootingRgb = this.effect() === 'off' ? [0, 0, 0] : scaleRgb(color, brightness);
    return solidRgbBuffer(rgb, WOOTING_60HE_PLUS_COLS);
  }

  private async ensureLink(): Promise<WootingRgbLink | null> {
    if (this.link) return this.link;
    if (this.allowed()) return null;
    let opened: WootingRgbLink | null = null;
    try {
      opened = await this.open(this.hw);
      // The SDK sends the color-init command once per opened device, before the first matrix report.
      await opened.feature(featureCommand(WOOTING_COLOR_INIT_COMMAND));
      this.link = opened;
      this.directMode = true;
      this.setStatus({}, { control: 'on' });
      return opened;
    } catch (e) {
      await opened?.close().catch(() => undefined);
      this.setStatus({}, { control: `unavailable: ${(e as Error).message}` });
      this.ctx.log(`Wooting RGB: ${(e as Error).message}`);
      return null;
    }
  }

  async connect(): Promise<void> {
    const why = this.allowed();
    this.setStatus({ connected: true, connection: 'usb' }, why ? { control: `off: ${why}` } : {});
  }

  async disconnect(): Promise<void> {
    const l = this.link;
    this.link = null;
    // Clean up only a direct-mode session we started: reset all returns the stored profile lighting.
    if (l && this.directMode) await l.feature(featureCommand(WOOTING_RESET_ALL_COMMAND)).catch(() => undefined);
    this.directMode = false;
    await l?.close().catch(() => undefined);
    this.status = offlineStatus();
    this.events.clear();
  }

  async getStatus(): Promise<DeviceStatus> { return this.status; }
  peekStatus(): DeviceStatus { return this.status; }
  describe(): SettingDescriptor[] { return this.descriptors; }
  getSettings(): Record<string, SettingValue> { return structuredClone(this.settings); }
  onEvent(l: (e: DriverEvent) => void): () => void { return this.events.on(l); }

  async setSetting(key: string, value: SettingValue): Promise<SetResult> {
    if (!(key in this.settings)) return { ok: false, error: `unknown setting ${key}` };
    const previous = this.settings[key];
    if (key === 'lighting.effect') {
      const effect = String(value);
      if (!(EFFECTS as readonly string[]).includes(effect)) {
        return { ok: false, error: `this pack sends only ${EFFECTS.join(' and ')}; "${effect}" has no confirmed on-board command` };
      }
      this.settings[key] = effect;
    } else if (key === 'lighting.color') {
      const text = String(value);
      if (!parseHexColor(text)) return { ok: false, error: 'lighting.color must be a colour like #ff8800' };
      this.settings[key] = text;
    } else if (key === 'lighting.brightness') {
      const n = Number(value);
      if (!Number.isFinite(n)) return { ok: false, error: 'lighting.brightness must be a number' };
      this.settings[key] = Math.max(0, Math.min(100, Math.round(n)));
    } else {
      return { ok: false, error: `unknown setting ${key}` };
    }

    const why = this.allowed();
    if (why) return { ok: true, deferred: true, note: why };

    return this.serial(async () => {
      const link = await this.ensureLink();
      if (!link) return { ok: true, deferred: true, note: String(this.status.extra.control ?? 'the keyboard is not reachable') };
      try {
        const frame = this.frame();
        await link.output(frame);
        const preview = Array.from(frame.slice(0, 8), (x) => x.toString(16).padStart(2, '0')).join(' ');
        return { ok: true, written: [`output ${WOOTING_RGB_REPORT_ID} (${WOOTING_RGB_REPORT_LENGTH} B): ${preview} ...`] };
      } catch (e) {
        this.settings[key] = previous;
        return { ok: false, error: (e as Error).message };
      }
    });
  }
}

export function wootingRgbFactories(ident: WootingRgbIdentity, ids: Array<{ vendorId: number; productId: number }>): DriverFactory[] {
  return ids.map((u) => ({
    driverId: `builtin:wooting-rgb:${ident.id}`,
    label: ident.name,
    category: ident.category,
    imageKey: 'keyboard-tkl' as const,
    ids: [u],
    detect: (hw) => pickWootingInterface(hw.interfaces) !== null,
    create: (hw, ctx) => new WootingRgbDriver(ident, hw, ctx)
  }));
}
