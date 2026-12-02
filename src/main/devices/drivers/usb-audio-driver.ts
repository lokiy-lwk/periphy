// Vendor-command-free driver for USB audio devices whose HID protocol is unknown.
//
// It only (a) detects the device through HID enumeration, (b) exposes the
// Windows audio endpoint volume/mute of the device's own endpoints and (c)
// offers a software-EQ placeholder backed by the virtual-audio stub.
// It NEVER opens the device's HID interfaces and never sends output or
// feature reports. Use the read-only HID diagnostics to study the device.
import type { DeviceCategory, DeviceImageKey, DeviceStatus, EqState, SetResult, SettingDescriptor, SettingValue } from '../../../shared/types';
import { audioEndpoints } from '../../system/audio-endpoints';
import { setSoftwareEq } from '../../system/virtual-audio';
import { defaultEqBands } from '../protocol/engine';
import { Emitter, type DetectedHardware, type DeviceDriver, type DriverEvent, type DriverFactory } from '../driver';

export interface UsbAudioModel {
  driverId: string;
  name: string;
  model: string;
  vendorId: number;
  productId: number;
  category: DeviceCategory;
  imageKey: DeviceImageKey;
  /** Fallback endpoint name match. */
  endpointName: RegExp;
}

const EQ_FREQS = [31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export class UsbAudioDriver implements DeviceDriver {
  readonly id: string;
  readonly driverId: string;
  readonly name: string;
  readonly model: string;
  readonly vendorId: number;
  readonly productId: number;
  readonly mock = false;
  readonly experimental: boolean = true;
  readonly protocolSource: string = 'none (no vendor protocol; Windows audio endpoints only)';
  readonly category: DeviceCategory;
  readonly imageKey: DeviceImageKey;

  protected events = new Emitter<DriverEvent>();
  protected status: DeviceStatus;
  protected settings: Record<string, SettingValue> = {};
  protected endpoints = { render: null as string | null, capture: null as string | null };

  constructor(protected m: UsbAudioModel, hw: DetectedHardware) {
    this.id = hw.key;
    this.driverId = m.driverId;
    this.name = m.name;
    this.model = m.model;
    this.category = m.category;
    this.imageKey = m.imageKey;
    this.vendorId = hw.vendorId;
    this.productId = hw.productId;
    this.status = {
      connected: true, connection: 'usb', battery: null, charging: null,
      extra: { receiver: 'present', battery: 'unknown (vendor protocol not available)' }, updatedAt: Date.now()
    };
    this.settings.softwareEq = { presetId: 'flat', name: 'Flat', bands: defaultEqBands(EQ_FREQS, 1.414) } satisfies EqState;
  }

  async connect(): Promise<void> { await this.refreshEndpoints(); }
  async disconnect(): Promise<void> { this.events.clear(); }
  peekStatus(): DeviceStatus { return this.status; }
  getSettings(): Record<string, SettingValue> { return { ...this.settings }; }
  onEvent(l: (e: DriverEvent) => void): () => void { return this.events.on(l); }

  protected async refreshEndpoints(): Promise<void> {
    const eps = await audioEndpoints.forUsbDevice(this.vendorId, this.productId, this.m.endpointName);
    const render = eps.find((e) => e.flow === 'render');
    const capture = eps.find((e) => e.flow === 'capture');
    this.endpoints = { render: render?.id ?? null, capture: capture?.id ?? null };
    if (render) { this.settings['output.volume'] = render.volume; this.settings['output.mute'] = render.muted; }
    if (capture) { this.settings['mic.volume'] = capture.volume; this.settings['mic.mute'] = capture.muted; }
    this.status = {
      ...this.status,
      extra: {
        ...this.status.extra,
        output: render ? `${render.name}${render.isDefault ? ' (default)' : ''}` : 'not found',
        microphone: capture ? `${capture.name}${capture.isDefault ? ' (default)' : ''}` : 'not found',
        // Windows capture-endpoint mute (the headset's own mute state is not readable without its protocol)
        micMuted: capture ? capture.muted : null,
        endpoints: audioEndpoints.available() ? 'ok' : (audioEndpoints.lastError ?? 'unavailable')
      },
      updatedAt: Date.now()
    };
  }

  async getStatus(): Promise<DeviceStatus> {
    await this.refreshEndpoints();
    return this.status;
  }

  describe(): SettingDescriptor[] {
    const d: SettingDescriptor[] = [];
    if (this.endpoints.render) {
      d.push({ key: 'output.volume', scope: 'device', label: 'Output volume (Windows)', group: 'Audio', kind: 'slider', min: 0, max: 100, step: 1, unit: '%', default: 100, order: 1 });
      d.push({ key: 'output.mute', scope: 'device', label: 'Mute output', group: 'Audio', kind: 'toggle', default: false, order: 2 });
    }
    if (this.endpoints.capture) {
      d.push({ key: 'mic.volume', scope: 'device', label: 'Microphone level (Windows)', group: 'Microphone', kind: 'slider', min: 0, max: 100, step: 1, unit: '%', default: 100, order: 1 });
      d.push({ key: 'mic.mute', scope: 'device', label: 'Mute microphone', group: 'Microphone', kind: 'toggle', default: false, order: 2 });
    }
    if (this.category === 'headset') {
      for (const [key, label, group] of [['sidetone', 'Sidetone', 'Microphone'], ['autoOff', 'Auto power-off', 'Power']] as const) {
        d.push({ key: `unavailable.${key}`, label, group, kind: 'readonly', default: '', stubbed: true, experimental: true,
          description: 'Needs the vendor HID protocol (pending razer-analysis/kraken-v3-pro-protocol.json).', order: 50 });
      }
    }
    d.push({
      key: 'softwareEq', label: 'Software EQ', group: 'Equalizer', kind: 'eq', default: this.settings.softwareEq, stubbed: true,
      description: 'PC-side EQ placeholder. Needs a virtual audio driver; the curve is saved in the profile only.',
      eq: { bandCount: 10, minGain: -12, maxGain: 12, gainStep: 0.5, minFreq: 20, maxFreq: 20000, minQ: 0.2, maxQ: 10,
        parametric: true, filterTypes: ['peaking', 'lowShelf', 'highShelf', 'lowPass', 'highPass', 'notch'], defaultFrequencies: EQ_FREQS, defaultQ: 1.414 }
    });
    return d;
  }

  async setSetting(key: string, value: SettingValue): Promise<SetResult> {
    this.settings[key] = value;
    if (key === 'softwareEq') return setSoftwareEq(this.id, value as EqState);
    const target = key.startsWith('output.') ? this.endpoints.render : key.startsWith('mic.') ? this.endpoints.capture : null;
    if (!target) return { ok: true, deferred: true, note: 'not available for this device' };
    if (key === 'mic.mute') this.status = { ...this.status, extra: { ...this.status.extra, micMuted: Boolean(value) }, updatedAt: Date.now() };
    const ok = key.endsWith('.volume') ? await audioEndpoints.setVolume(target, Number(value)) : await audioEndpoints.setMute(target, Boolean(value));
    return ok ? { ok: true, note: 'Windows endpoint updated' } : { ok: false, error: audioEndpoints.lastError ?? 'endpoint update failed' };
  }
}

export function usbAudioFactory(m: UsbAudioModel): DriverFactory {
  return {
    driverId: m.driverId,
    label: m.name,
    category: m.category,
    imageKey: m.imageKey,
    ids: [{ vendorId: m.vendorId, productId: m.productId }],
    detect: () => true,
    create: (hw) => new UsbAudioDriver(m, hw)
  };
}

/** Built-in models that have no vendor protocol yet. */
export const USB_AUDIO_MODELS: UsbAudioModel[] = [
  { driverId: 'usbaudio:razer_kraken_v3_pro', name: 'Kraken V3 Pro', model: 'razer_kraken_v3_pro', vendorId: 0x1532, productId: 0x052c, category: 'headset', imageKey: 'headset-over-ear', endpointName: /kraken v3 pro/i },
  // 0x1532:0x0531 Razer Seiren Mini: USB Audio Class 01-01-00, input-only (no headphone jack). Mute/volume are
  // the Windows capture endpoint's UAC controls; no vendor HID command is known or sent.
  { driverId: 'usbaudio:razer_seiren_mini', name: 'Seiren Mini', model: 'razer_seiren_mini', vendorId: 0x1532, productId: 0x0531, category: 'microphone', imageKey: 'mic-usb', endpointName: /seiren mini/i }
];
