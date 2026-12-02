// Simulated non-headset devices (mouse, keyboard, USB microphone) shown with the
// "Simulated devices" setting, so every category can be designed and tested without
// hardware. They never touch HID: values are validated and clamped (see ../values.ts),
// stored in memory and reported back. Names are original (not real products).
import type {
  DeviceCategory, DeviceImageKey, DeviceStatus, DpiStagesValue, SetResult, SettingDescriptor, SettingValue
} from '../../../shared/types';
import { expandFeatures, type FeatureRef } from '../../../shared/features';
import { Emitter, type DeviceDriver, type DriverContext, type DriverEvent } from '../driver';
import { sanitizeValue } from '../values';
import { MOCK_DEVICE_PREFIX } from './mock-driver';

export interface SimulatedSpec {
  /** Stable short id, e.g. "vector_m1". */
  key: string;
  name: string;
  model: string;
  category: DeviceCategory;
  imageKey: DeviceImageKey;
  vendorId: number;
  productId: number;
  status: Omit<DeviceStatus, 'updatedAt'>;
  descriptors: SettingDescriptor[];
  /** Called every few seconds to make the status feel alive. */
  tick?: (status: DeviceStatus, settings: Record<string, SettingValue>, n: number) => DeviceStatus;
  /** Status side-effects of a setting change. */
  onSet?: (key: string, value: SettingValue, status: DeviceStatus) => DeviceStatus;
}

/** Simulated devices use VID 0x0000 so they can never be confused with real hardware. */
export const SIMULATED_VENDOR_ID = 0x0000;

export class SimulatedDriver implements DeviceDriver {
  readonly id: string;
  readonly driverId: string;
  readonly name: string;
  readonly model: string;
  readonly vendorId: number;
  readonly productId: number;
  readonly mock = true;
  readonly experimental: boolean;
  readonly protocolSource = 'simulated (no hardware)';
  readonly category: DeviceCategory;
  readonly imageKey: DeviceImageKey;

  private status: DeviceStatus;
  private settings: Record<string, SettingValue> = {};
  private events = new Emitter<DriverEvent>();
  private timer: NodeJS.Timeout | null = null;
  private n = 0;

  constructor(private spec: SimulatedSpec, private ctx: DriverContext, private tickMs = 4000) {
    this.id = `${MOCK_DEVICE_PREFIX}sim_${spec.key}`;
    this.driverId = `sim:${spec.key}`;
    this.name = `${spec.name} (simulated)`;
    this.model = spec.model;
    this.vendorId = spec.vendorId;
    this.productId = spec.productId;
    this.category = spec.category;
    this.imageKey = spec.imageKey;
    this.experimental = spec.descriptors.some((d) => d.experimental);
    for (const d of spec.descriptors) if (d.kind !== 'action' && d.kind !== 'readonly') this.settings[d.key] = structuredClone(d.default);
    this.status = { ...structuredClone(spec.status), updatedAt: Date.now() };
  }

  async connect(): Promise<void> {
    if (this.spec.tick && !this.timer) this.timer = setInterval(() => this.simulate(), this.tickMs);
  }

  async disconnect(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.events.clear();
  }

  private simulate(): void {
    if (!this.spec.tick) return;
    this.n++;
    this.status = { ...this.spec.tick(structuredClone(this.status), this.getSettings(), this.n), updatedAt: Date.now() };
    this.events.emit({ type: 'status', status: this.status });
  }

  async getStatus(): Promise<DeviceStatus> { return this.status; }
  peekStatus(): DeviceStatus { return this.status; }
  describe(): SettingDescriptor[] { return structuredClone(this.spec.descriptors); }
  getSettings(): Record<string, SettingValue> { return structuredClone(this.settings); }
  onEvent(l: (e: DriverEvent) => void): () => void { return this.events.on(l); }

  async setSetting(key: string, value: SettingValue): Promise<SetResult> {
    const d = this.spec.descriptors.find((x) => x.key === key);
    if (!d) return { ok: false, error: `unknown setting ${key}` };
    if (d.kind === 'action' || d.kind === 'readonly') return { ok: false, error: `${key} is not writable` };
    const r = sanitizeValue(d, value);
    if ('error' in r) return { ok: false, error: r.error };
    this.settings[key] = r.value;
    if (this.spec.onSet) {
      this.status = { ...this.spec.onSet(key, r.value, structuredClone(this.status)), updatedAt: Date.now() };
      this.events.emit({ type: 'status', status: this.status });
    }
    this.events.emit({ type: 'log', message: `[sim] ${this.spec.key} ${key} = ${JSON.stringify(r.value).slice(0, 120)}` });
    if (d.stubbed) return { ok: true, deferred: true, note: 'stubbed: placeholder, saved in the profile only' };
    if (d.experimental && !this.ctx.experimental()) return { ok: true, written: [], note: 'experimental (would be held back on real hardware)' };
    return { ok: true, written: [], note: 'simulated' };
  }

  async runAction(action: string): Promise<SetResult> {
    const d = this.spec.descriptors.find((x) => x.kind === 'action' && x.key === `action:${action}`);
    return d ? { ok: true, written: [], note: 'simulated' } : { ok: false, error: `unknown action ${action}` };
  }
}

/* ------------------------------------------------------------------------------------------ */

/** Descriptors of a simulated device come from the same feature templates real packs use. */
const features = (category: DeviceCategory, refs: FeatureRef[]): SettingDescriptor[] => {
  const r = expandFeatures(refs, { category });
  if (r.problems.length) throw new Error(`simulated device features: ${r.problems.map((p) => `${p.id}: ${p.message}`).join('; ')}`);
  return r.descriptors;
};


export const VECTOR_M1: SimulatedSpec = {
  key: 'vector_m1', name: 'Vector M1', model: 'periphy_sim_vector_m1', category: 'mouse', imageKey: 'mouse',
  vendorId: SIMULATED_VENDOR_ID, productId: 0x0001,
  status: { connected: true, connection: 'wireless', battery: 64, charging: false, extra: { firmware: 'sim-2.3', dongle: 'linked', activeDpi: 800 } },
  descriptors: features('mouse', [
    { id: 'mouse.dpi' },
    { id: 'mouse.pollingRate', params: { overrides: { pollingRate: { description: '2000 Hz and above need the high-speed dongle and use more CPU.' } } } },
    { id: 'mouse.liftOff' },
    { id: 'mouse.angleSnapping' },
    { id: 'mouse.buttons' },
    { id: 'lighting.rgb', params: {
      effects: [{ value: 'off', label: 'Off' }, { value: 'static', label: 'Static' }, { value: 'breathing', label: 'Breathing' }, { value: 'spectrum', label: 'Spectrum' }, { value: 'dpi', label: 'Follow DPI stage' }],
      default: 'dpi', colors: 1, overrides: { 'lighting.brightness': { order: 30 } } } },
    { id: 'power.sleep' },
    { id: 'power.lowBattery' }
  ]),
  tick: (s, _settings, n) => {
    if (s.charging) {
      s.battery = Math.min(100, (s.battery ?? 0) + 3);
      if (s.battery >= 100) s.charging = false;
    } else if (n % 2 === 0) {
      s.battery = Math.max(0, (s.battery ?? 100) - 1);
      if (s.battery <= 10) s.charging = true;
    }
    return s;
  },
  onSet: (key, value, s) => {
    if (key === 'dpi') {
      const v = value as DpiStagesValue;
      s.extra = { ...s.extra, activeDpi: v.stages[v.active]?.dpi ?? null };
    }
    return s;
  }
};

export const SLATE_K1: SimulatedSpec = {
  key: 'slate_k1', name: 'Slate K1', model: 'periphy_sim_slate_k1', category: 'keyboard', imageKey: 'keyboard-tkl',
  vendorId: SIMULATED_VENDOR_ID, productId: 0x0002,
  status: { connected: true, connection: 'usb', battery: null, charging: null, extra: { firmware: 'sim-1.8', layout: 'ANSI TKL', capsLock: false } },
  descriptors: features('keyboard', [
    { id: 'lighting.rgb', params: {
      effects: [{ value: 'off', label: 'Off' }, { value: 'static', label: 'Static' }, { value: 'breathing', label: 'Breathing' }, { value: 'wave', label: 'Wave' }, { value: 'reactive', label: 'Reactive' }, { value: 'zones', label: 'Per zone' }, { value: 'perKey', label: 'Per key' }],
      default: 'wave', colors: 2, speed: true, overrides: { 'lighting.brightness': { order: 40 } } } },
    { id: 'lighting.zones', params: {
      layout: 'keyboard',
      zones: [{ id: 'left', label: 'Esc / modifiers' }, { id: 'alphaLeft', label: 'Left alphas' }, { id: 'alphaRight', label: 'Right alphas' }, { id: 'nav', label: 'Navigation' }, { id: 'arrows', label: 'Arrows' }],
      overrides: { 'lighting.zones': { default: { zones: { left: '#ff375f', alphaLeft: '#bf5af2', alphaRight: '#5e5ce6', nav: '#64d2ff', arrows: '#30d158' } } } } } },
    { id: 'lighting.perKey', params: { board: 'tkl', defaultColor: '#5e5ce6', overrides: { 'lighting.keys': { default: { zones: {
      w: '#ff375f', a: '#ff375f', s: '#ff375f', d: '#ff375f', esc: '#ffd60a', space: '#64d2ff',
      f1: '#30d158', f2: '#30d158', f3: '#30d158', f4: '#30d158', up: '#ff9f0a', left: '#ff9f0a', down: '#ff9f0a', right: '#ff9f0a'
    } } } } } },
    { id: 'keyboard.keyRemap', params: { overrides: { 'keys.remap': { default: { bindings: [{ input: 'caps', action: 'ctrl' }] } } } } },
    { id: 'keyboard.macros' },
    { id: 'keyboard.gameMode' },
    { id: 'keyboard.pollingRate', params: { overrides: { pollingRate: { order: 10 } } } },
    { id: 'keyboard.actuation', params: { experimental: true } },
    { id: 'keyboard.rapidTrigger', params: { experimental: true } },
    { id: 'power.lightingSleep' }
  ]),
  onSet: (key, value, s) => {
    if (key === 'keys.gameMode') s.extra = { ...s.extra, gameMode: Boolean(value) };
    return s;
  }
};

export const PILLAR_MIC: SimulatedSpec = {
  key: 'pillar_mic', name: 'Pillar Mic', model: 'periphy_sim_pillar_mic', category: 'microphone', imageKey: 'mic-usb',
  vendorId: SIMULATED_VENDOR_ID, productId: 0x0003,
  status: { connected: true, connection: 'usb', battery: null, charging: null, extra: { firmware: 'sim-1.2', sampleRate: '48 kHz', bitDepth: '24-bit', micMuted: false, inputLevel: 35 } },
  descriptors: features('microphone', [
    { id: 'mic.gain' },
    { id: 'mic.mute' },
    { id: 'mic.pattern' },
    { id: 'mic.monitor', params: { mix: true } },
    { id: 'mic.highPass', params: { stubbed: true, overrides: { 'filter.highPass': { order: 10, description: 'Needs a virtual audio driver; saved in the profile only.' } } } },
    { id: 'mic.noiseGate', params: { stubbed: true, overrides: { 'filter.noiseGate': { description: 'Needs a virtual audio driver; saved in the profile only.' } } } },
    { id: 'lighting.rgb', params: {
      effects: [{ value: 'off', label: 'Off' }, { value: 'static', label: 'Static' }, { value: 'breathing', label: 'Breathing' }, { value: 'meter', label: 'Level meter' }, { value: 'muteOnly', label: 'Only when muted' }],
      default: 'meter', colors: 1, defaultColor: '#30d158', overrides: { 'lighting.brightness': { order: 30 } } } }
  ]),
  tick: (s, settings, n) => {
    const muted = Boolean(settings['input.mute']);
    const level = muted ? 0 : Math.round(25 + 20 * Math.abs(Math.sin(n * 1.7)) + (n % 3) * 5);
    s.extra = { ...s.extra, inputLevel: level };
    return s;
  },
  onSet: (key, value, s) => {
    if (key === 'input.mute') s.extra = { ...s.extra, micMuted: Boolean(value), ...(value ? { inputLevel: 0 } : {}) };
    return s;
  }
};

export const SIMULATED_DEVICES: readonly SimulatedSpec[] = [VECTOR_M1, SLATE_K1, PILLAR_MIC];
