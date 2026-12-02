// Simulated headset. It takes the same ProtocolDefinition as the real driver,
// so the UI, profiles and EQ can be exercised without hardware, and every
// setting change is encoded through the protocol engine and logged as the
// bytes that *would* have been written.
import type { DeviceCategory, DeviceImageKey, DeviceStatus, SetResult, SettingDescriptor, SettingValue } from '../../../shared/types';
import { Emitter, type DeviceDriver, type DriverContext, type DriverEvent } from '../driver';
import { encodeSetting, encodeWrites, toHex } from '../protocol/engine';
import type { ProtocolDefinition } from '../protocol/schema';
import { descriptorsFromProtocol, protocolCategory, protocolIsExperimental } from './json-hid-driver';

export const MOCK_DEVICE_PREFIX = 'mock:';

export class MockProtocolDriver implements DeviceDriver {
  readonly id: string;
  readonly driverId: string;
  readonly name: string;
  readonly model: string;
  readonly vendorId: number;
  readonly productId: number;
  readonly mock = true;
  readonly experimental: boolean;
  readonly protocolSource: string;
  readonly category: DeviceCategory;
  readonly imageKey: DeviceImageKey;

  private status: DeviceStatus;
  private settings: Record<string, SettingValue> = {};
  private events = new Emitter<DriverEvent>();
  private timer: NodeJS.Timeout | null = null;
  private tick = 0;

  constructor(private def: ProtocolDefinition, private ctx: DriverContext) {
    this.id = `${MOCK_DEVICE_PREFIX}${def.id}`;
    this.driverId = `mock:${def.id}`;
    this.name = `${def.name} (simulated)`;
    this.model = def.model;
    this.vendorId = def.vendorId;
    this.productId = def.productIds[0];
    this.experimental = protocolIsExperimental(def);
    this.protocolSource = `${def.source} [mock]`;
    ({ category: this.category, imageKey: this.imageKey } = protocolCategory(def));
    for (const s of def.settings) this.settings[s.key] = s.default;
    this.status = { connected: true, connection: 'wireless', battery: 78, charging: false, extra: { firmware: 'sim-1.0', micAttached: true, micMuted: false }, updatedAt: Date.now() };
  }

  async connect(): Promise<void> {
    this.timer = setInterval(() => this.simulate(), 5000);
  }

  async disconnect(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.events.clear();
  }

  private simulate(): void {
    this.tick++;
    const s = { ...this.status, extra: { ...this.status.extra } };
    if (s.charging) {
      s.battery = Math.min(100, (s.battery ?? 0) + 2);
      if (s.battery >= 100) s.charging = false;
    } else if (this.tick % 3 === 0) {
      s.battery = Math.max(0, (s.battery ?? 100) - 1);
      if (s.battery <= 15) s.charging = true;
    }
    s.updatedAt = Date.now();
    this.status = s;
    this.events.emit({ type: 'status', status: s });
  }

  async getStatus(): Promise<DeviceStatus> { return this.status; }
  peekStatus(): DeviceStatus { return this.status; }
  describe(): SettingDescriptor[] { return descriptorsFromProtocol(this.def); }
  getSettings(): Record<string, SettingValue> { return { ...this.settings }; }
  onEvent(l: (e: DriverEvent) => void): () => void { return this.events.on(l); }

  async setSetting(key: string, value: SettingValue): Promise<SetResult> {
    const s = this.def.settings.find((x) => x.key === key);
    if (!s) return { ok: false, error: `unknown setting ${key}` };
    this.settings[key] = value;
    try {
      const writes = encodeSetting(this.def, s, value);
      const commit = this.def.commit ? encodeWrites(this.def, this.def.commit) : [];
      const hex = [...writes, ...commit].map((w) => toHex(w.report));
      for (const h of hex) this.events.emit({ type: 'log', message: `[mock] would send ${h.slice(0, 72)}` });
      const note = s.stubbed ? 'stubbed: requires virtual audio driver'
        : !s.write?.length ? 'no known device command'
        : s.inferred && !this.ctx.experimental() ? 'inferred command (would be held back on real hardware)' : undefined;
      return { ok: true, written: hex, note };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  async runAction(actionId: string): Promise<SetResult> {
    const a = this.def.actions?.find((x) => x.id === actionId);
    if (!a) return { ok: false, error: `unknown action ${actionId}` };
    const hex = encodeWrites(this.def, a.write).map((w) => toHex(w.report));
    return { ok: true, written: hex, note: 'simulated' };
  }

  /** Test hook: toggle charging from the diagnostics panel. */
  toggleCharging(): void {
    this.status = { ...this.status, charging: !this.status.charging, updatedAt: Date.now() };
    this.events.emit({ type: 'status', status: this.status });
  }
}
