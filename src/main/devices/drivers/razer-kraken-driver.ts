// Razer Kraken V3 Pro (1532:052C) driver.
//
// Combines the HID-free USB audio driver (Windows endpoint volume/mute, software-EQ stub)
// with the vendor control channel recovered from Synapse: a USB CDC serial port (MI_04,
// 115200 8N1) carrying 28-byte frames (see ../serial/razer-nxp.ts and
// razer-analysis/kraken-v3-pro-protocol.json). Nothing is verified on hardware yet, so:
//   * opening the port and every GET/poll requires Experimental mode;
//   * every SET requires Experimental AND "Allow Razer device writes".
// The HID interface (MI_03, consumer control) is never opened.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DeviceStatus, SetResult, SettingDescriptor, SettingValue } from '../../../shared/types';
import { expandFeatures, type FeatureRef } from '../../../shared/features';
import { gateMessage, vendorAllowed, type DetectedHardware, type DriverContext, type DriverFactory } from '../driver';
import { toHex } from '../protocol/engine';
import * as nxp from '../serial/razer-nxp';
import { SerialLink, findPort, serialLoadError } from '../serial/serial-link';
import { UsbAudioDriver, type UsbAudioModel } from './usb-audio-driver';
import { bundledProtocolsDir } from '../../paths';

export const KRAKEN_SPEC_FILE = join('serial', 'razer-kraken-v3-pro.spec.json');
const CONTROL_INTERFACE = 4;
const AUTO_OFF_SECONDS = [0, 300, 600, 900, 1800, 3600];

/**
 * Settings of the serial control channel, declared as feature templates. Mirrors the "features" list of
 * devices/razer/kraken-v3-pro/device.json (a test keeps both in step). All are experimental: the bytes
 * come from Synapse analysis and are unverified. Standard keys are renamed to the keys profiles already use.
 */
export const KRAKEN_FEATURES: FeatureRef[] = [
  { id: 'headset.sidetone', params: { max: 5, default: 0, experimental: true, overrides: { sidetone: { label: 'Sidetone (hardware)', description: '0 = off, 1–5 = 20–100 %. Synapse may route sidetone through its THX driver instead; whether this hardware setting is audible is unverified.' } } } },
  { id: 'power.autoOff', params: { experimental: true, default: 900, options: AUTO_OFF_SECONDS.map((v) => ({ value: v, label: v === 0 ? 'Never' : `${v / 60} minutes` })), overrides: { 'power.autoOff': { key: 'autoOff', label: 'Power off after silence', description: 'Needs testing: the period unit (seconds) is inferred from Synapse.' } } } },
  { id: 'headset.haptics', params: { experimental: true } },
  { id: 'lighting.rgb', params: {
    experimental: true, colors: 2, default: 'spectrum', defaultColor: '#00ff66', defaultColor2: '#0066ff',
    effects: [{ value: 'off', label: 'Off' }, { value: 'static', label: 'Static' }, { value: 'breathing', label: 'Breathing' }, { value: 'spectrum', label: 'Spectrum cycling' }, { value: 'audioMeter', label: 'Audio meter' }],
    overrides: { 'lighting.effect': { key: 'chromaEffect', label: 'Lighting effect' }, 'lighting.color1': { key: 'chromaColor1' }, 'lighting.color2': { key: 'chromaColor2' }, 'lighting.brightness': { key: 'chromaBrightness', default: 100 } } } },
  { id: 'headset.spatialAudio', params: { stubbed: true, overrides: { spatialAudio: { key: 'thxSpatial', group: 'Equalizer', order: 30, description: 'Software virtual surround. Needs a virtual audio driver / APO; saved in the profile only.' } } } }
];

interface SpecInfo { present: boolean; baudRate: number; source: string }

function loadSpec(dir: string): SpecInfo {
  const file = join(dir, KRAKEN_SPEC_FILE);
  if (!existsSync(file)) return { present: false, baudRate: 115200, source: 'none' };
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'));
    return { present: /kraken-v3-pro-protocol\/1/.test(j.schema), baudRate: j.device?.controlInterface?.baudRate ?? 115200, source: KRAKEN_SPEC_FILE };
  } catch {
    return { present: false, baudRate: 115200, source: 'invalid spec' };
  }
}

const SERIAL_KEYS = new Set(['sidetone', 'autoOff', 'haptics', 'hapticIntensity', 'chromaEffect', 'chromaColor1', 'chromaColor2', 'chromaBrightness']);

export class RazerKrakenDriver extends UsbAudioDriver {
  override readonly driverId: string;
  override readonly protocolSource: string;
  private link: SerialLink | null = null;
  private linkError: string | null = null;
  private lastAttempt = 0;
  private spec: SpecInfo;

  constructor(m: UsbAudioModel, hw: DetectedHardware, private ctx: DriverContext, protocolsDir = bundledProtocolsDir()) {
    super(m, hw);
    this.spec = loadSpec(protocolsDir);
    this.driverId = this.spec.present ? 'serial:razer_kraken_v3_pro' : m.driverId;
    this.protocolSource = this.spec.present
      ? `${this.spec.source} (serial COM, observed from Synapse, unverified)`
      : 'none (no vendor protocol; Windows audio endpoints only)';
    Object.assign(this.settings, {
      sidetone: 0, autoOff: 900, haptics: true, hapticIntensity: 1,
      chromaEffect: 'spectrum', chromaColor1: '#00ff66', chromaColor2: '#0066ff', chromaBrightness: 100, thxSpatial: false
    });
  }

  private canRead(): boolean { return this.spec.present && this.ctx.experimental(); }
  private canWrite(): boolean { return this.canRead() && vendorAllowed(this.vendorId, this.ctx.vendorWritesAllowed); }

  override async connect(): Promise<void> {
    await super.connect();
    await this.ensureLink();
  }

  override async disconnect(): Promise<void> {
    await this.link?.close();
    this.link = null;
    await super.disconnect();
  }

  private async ensureLink(): Promise<void> {
    if (!this.canRead()) {
      if (this.link) { await this.link.close(); this.link = null; }
      return;
    }
    if (this.link?.isOpen || Date.now() - this.lastAttempt < 10000) return;
    this.lastAttempt = Date.now();
    try {
      const port = await findPort(this.vendorId, this.productId, CONTROL_INTERFACE);
      if (!port) throw new Error(serialLoadError() ?? 'control COM port (MI_04) not found');
      const link = new SerialLink(port.path, this.spec.baudRate);
      await link.open();
      link.frames.on((r) => this.onFrame(r));
      link.errors.on((e) => this.events.emit({ type: 'error', message: e }));
      this.link = link;
      this.linkError = null;
      this.setExtra({ controlPort: port.path });
      this.events.emit({ type: 'log', message: `serial control channel open on ${port.path}` });
      await this.readAll();
    } catch (e) {
      this.linkError = (e as Error).message;
      this.setExtra({ controlPort: `unavailable: ${this.linkError}` });
    }
  }

  private setExtra(extra: DeviceStatus['extra'], patch: Partial<DeviceStatus> = {}): void {
    this.status = { ...this.status, ...patch, extra: { ...this.status.extra, ...extra }, updatedAt: Date.now() };
    this.events.emit({ type: 'status', status: this.status });
  }

  private setFromDevice(key: string, value: SettingValue): void {
    this.settings[key] = value;
    this.events.emit({ type: 'setting', key, value, source: 'device' });
  }

  private onFrame(r: nxp.Reply): void {
    if (r.kind === 'link') {
      const connected = r.state === 1 || r.state === 2;
      this.setExtra({ link: nxp.LINK_STATES[r.state] ?? `unknown(${r.state})` }, { connected, connection: connected ? 'wireless' : 'offline' });
      return;
    }
    const f = r.frame;
    switch (r.cmd) {
      case nxp.CMD.battery: {
        const b = nxp.decodeBattery(f);
        const { battery: _b, ...rest } = this.status.extra;
        void _b;
        this.status = { ...this.status, extra: rest };
        this.setExtra({ batteryState: b.state, batteryVoltage: b.voltage }, { battery: b.percent, charging: b.charging || b.complete });
        break;
      }
      case nxp.CMD.sidetone: if (r.dir === nxp.DIR.get) this.setFromDevice('sidetone', nxp.decodeSidetone(f)); break;
      case nxp.CMD.silence: if (r.dir === nxp.DIR.get) this.setFromDevice('autoOff', nxp.decodeAutoOff(f)); break;
      case nxp.CMD.firmware: this.setExtra({ [r.target === nxp.TARGET.dock ? 'dockFirmware' : 'firmware']: nxp.decodeVersion3(f) }); break;
      case nxp.CMD.mcu:
        if (r.sub === nxp.SUB.hapticsGet || r.sub === nxp.SUB.hapticEvent) {
          const h = nxp.decodeHaptics(f);
          this.setFromDevice('haptics', h.enabled);
          this.setFromDevice('hapticIntensity', h.intensity);
        } else if (r.sub === nxp.SUB.chromaGet || r.sub === nxp.SUB.chromaEvent) {
          const c = nxp.decodeChroma(f);
          this.setFromDevice('chromaEffect', c.effect);
          if (c.effect === 'static' || c.effect === 'breathing') { this.setFromDevice('chromaColor1', c.color1); this.setFromDevice('chromaColor2', c.color2); }
        } else if (r.sub === nxp.SUB.brightnessGet) {
          this.setFromDevice('chromaBrightness', nxp.decodeBrightness(f));
        } else if (r.sub === nxp.SUB.mcuFirmware) {
          this.setExtra({ mcuFirmware: nxp.decodeMcuVersion(f) });
        }
        break;
    }
  }

  private async readAll(): Promise<void> {
    const l = this.link;
    if (!l) return;
    const reqs = [
      nxp.LINK_STATUS_REQUEST, nxp.get(nxp.CMD.battery), nxp.get(nxp.CMD.firmware), nxp.get(nxp.CMD.firmware, nxp.TARGET.dock),
      nxp.mcuGet(nxp.SUB.mcuFirmware), nxp.get(nxp.CMD.sidetone), nxp.get(nxp.CMD.silence),
      nxp.mcuGet(nxp.SUB.hapticsGet), nxp.mcuGet(nxp.SUB.chromaGet), nxp.mcuGet(nxp.SUB.brightnessGet)
    ];
    for (const r of reqs) {
      try { await l.request(r); } catch (e) { this.events.emit({ type: 'error', message: (e as Error).message }); break; }
    }
  }

  override async getStatus(): Promise<DeviceStatus> {
    await super.getStatus();
    await this.ensureLink();
    if (this.link?.isOpen) {
      try {
        await this.link.request(nxp.LINK_STATUS_REQUEST);
        await this.link.request(nxp.get(nxp.CMD.battery));
      } catch (e) { this.events.emit({ type: 'error', message: (e as Error).message }); }
    } else if (!this.spec.present) {
      this.setExtra({ controlPort: 'no vendor protocol bundled' });
    } else if (!this.ctx.experimental()) {
      this.setExtra({ controlPort: 'off (turn on Experimental mode to read battery and settings)' });
    }
    return this.status;
  }

  override describe(): SettingDescriptor[] {
    const base = super.describe().filter((d) => !d.key.startsWith('unavailable.') || !this.spec.present);
    if (!this.spec.present) return base;
    const extra = expandFeatures(KRAKEN_FEATURES, { category: 'headset' }).descriptors;
    return [...base, ...extra];
  }

  private frameFor(key: string): { frame: number[]; reply: boolean } | null {
    const s = this.settings;
    switch (key) {
      case 'sidetone': return { frame: nxp.setSidetone(Number(s.sidetone)), reply: true };
      case 'autoOff': return { frame: nxp.setAutoOff(Number(s.autoOff)), reply: true };
      case 'haptics': case 'hapticIntensity': return { frame: nxp.setHaptics(Boolean(s.haptics), Number(s.hapticIntensity)), reply: true };
      case 'chromaBrightness': return { frame: nxp.setBrightness(Number(s.chromaBrightness)), reply: true };
      case 'chromaEffect': case 'chromaColor1': case 'chromaColor2':
        return { frame: nxp.setChroma(String(s.chromaEffect), [String(s.chromaColor1), String(s.chromaColor2)]), reply: false };
      default: return null;
    }
  }

  override async setSetting(key: string, value: SettingValue): Promise<SetResult> {
    if (key === 'thxSpatial') { this.settings[key] = value; return { ok: true, deferred: true, note: 'stubbed: needs a virtual audio driver' }; }
    if (!SERIAL_KEYS.has(key) || !this.spec.present) return super.setSetting(key, value);
    this.settings[key] = value;
    const enc = this.frameFor(key);
    if (!enc) return { ok: false, error: `unknown setting ${key}` };
    if (!this.canWrite()) return { ok: true, deferred: true, note: gateMessage(this.vendorId) };
    await this.ensureLink();
    if (!this.link?.isOpen) return { ok: true, deferred: true, note: `control port unavailable${this.linkError ? `: ${this.linkError}` : ''}` };
    try {
      const reply = await this.link.request(enc.frame, enc.reply);
      const hex = toHex(enc.frame);
      this.events.emit({ type: 'log', message: `serial tx ${hex}` });
      return { ok: true, written: [hex], note: enc.reply && !reply ? 'no reply from headset (it may be off)' : undefined };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
}

/** USB ids the Kraken V3 Pro driver answers: the 2.4 GHz dongle (serial control channel) and the wired headset. */
export const KRAKEN_V3_PRO_IDS = [
  { vendorId: 0x1532, productId: 0x052c },
  { vendorId: 0x1532, productId: 0x052d }
];

export function razerKrakenFactory(m: UsbAudioModel): DriverFactory {
  return {
    driverId: 'razer:kraken_v3_pro',
    label: m.name,
    category: m.category,
    imageKey: m.imageKey,
    ids: KRAKEN_V3_PRO_IDS,
    detect: () => true,
    create: (hw, ctx) => new RazerKrakenDriver(m, hw, ctx)
  };
}
