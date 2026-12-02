// Audio-reactive lighting: log FFT bands, attack/release envelopes, silence floor, palettes,
// config clamping and the main-process apply mapping (fake devices, no browser APIs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AudioReactiveEngine, AUDIO_GRADIENTS, gradientColor, logBandRanges, resolveAudioOptions
} from '../src/shared/audio-reactive';
import { defaultConfig, sanitizeConfig } from '../src/main/features/config';
import { AmbientService } from '../src/main/features/ambient-service';
import type { AmbientConfig } from '../src/shared/app-features';
import type { DeviceSummary, SetResult, SettingDescriptor, SettingValue } from '../src/shared/types';

const BINS = 1024;

function spectrumWith(ranges: Array<{ lo: number; hi: number }>, values: number[]): Float32Array {
  const spectrum = new Float32Array(BINS);
  ranges.forEach((range, i) => {
    const value = values[i] ?? 0;
    for (let bin = range.lo; bin <= range.hi; bin++) spectrum[bin] = value;
  });
  return spectrum;
}

test('log band grouping is monotonic, contiguous and covers the FFT', () => {
  const ranges = logBandRanges(BINS, 10, 48000, 40, 16000);
  assert.equal(ranges.length, 10);
  assert.equal(ranges[0].lo, 1, 'the first bin below 40 Hz is skipped');
  assert.equal(ranges.at(-1)?.hi, BINS - 1);
  for (let i = 0; i < ranges.length; i++) {
    assert.ok(ranges[i].hi >= ranges[i].lo, `band ${i} is empty`);
    if (i > 0) assert.equal(ranges[i].lo, ranges[i - 1].hi + 1, `gap between bands ${i - 1} and ${i}`);
  }
  const wider = logBandRanges(BINS, 4, 48000, 40, 16000);
  const wideLast = wider.at(-1)!;
  const narrowLast = ranges.at(-1)!;
  assert.ok(wideLast.hi - wideLast.lo > narrowLast.hi - narrowLast.lo, 'fewer bands mean wider high-frequency groups');
});

test('log bands stay non-empty and contiguous when the band count approaches the FFT size', () => {
  for (const [bins, bands] of [[1, 2], [2, 2], [3, 4], [4, 4], [8, 8], [16, 16], [64, 64], [64, 32], [1024, 64]]) {
    const ranges = logBandRanges(bins, bands, 48000, 40, 16000);
    assert.equal(ranges.length, Math.min(bands, bins), `${bins}/${bands}: band count`);
    ranges.forEach((range, i) => {
      assert.ok(range.hi >= range.lo, `${bins}/${bands}: band ${i} is empty`);
      if (i > 0) assert.equal(range.lo, ranges[i - 1].hi + 1, `${bins}/${bands}: gap before band ${i}`);
    });
    assert.equal(ranges.at(-1)?.hi, bins - 1, `${bins}/${bands}: last bin covered`);
  }
});

test('engine options can be retuned without recreating the engine', () => {
  const engine = new AudioReactiveEngine({ bands: 4, smoothing: 0, sensitivity: 1, silenceFloor: 0, gradient: 'mono' });
  const ranges = logBandRanges(BINS, 4, 48000, 40, 16000);
  engine.compute(spectrumWith(ranges, [0.2, 0.4, 0.6, 0.8]), 4);
  assert.equal(engine.envelope.length, 4);
  engine.setOptions({ bands: 2, smoothing: 0, sensitivity: 0.5, silenceFloor: 0 });
  assert.equal(engine.envelope.length, 2, 'bands resize the envelope in place');
  const out = engine.compute(spectrumWith(ranges, [1, 1, 0, 0]), 2);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { r: 128, g: 128, b: 128 }, 'new sensitivity applies to the next frame');
  assert.deepEqual(out[1], { r: 0, g: 0, b: 0 });
});

test('FFT bins map into the expected log bands', () => {
  const ranges = logBandRanges(BINS, 4, 48000, 40, 16000);
  const engine = new AudioReactiveEngine({
    bands: 4, smoothing: 0, sensitivity: 1, silenceFloor: 0, gradient: 'mono', sampleRate: 48000
  });
  const spectrum = spectrumWith(ranges, [0.1, 0.4, 0.7, 1]);
  engine.compute(spectrum, 4);
  const levels = Array.from(engine.envelope);
  assert.equal(levels.length, 4);
  levels.forEach((level, i) => assert.ok(Math.abs(level - [0.1, 0.4, 0.7, 1][i]) < 1e-6, `band ${i} was ${level}`));
});

test('attack reacts faster than release and smoothing clamps', () => {
  const options = resolveAudioOptions({ smoothing: 0.8, bands: 2 });
  assert.equal(options.attack, 0.6);
  assert.ok(Math.abs(options.release - 0.2) < 1e-9);
  const ranges = logBandRanges(BINS, 2, 48000, 40, 16000);
  const loud = spectrumWith(ranges, [1, 1]);
  const silent = new Float32Array(BINS);
  const engine = new AudioReactiveEngine({ ...options, silenceFloor: 0, sensitivity: 1, bands: 2 });
  engine.compute(loud, 2);
  const first = engine.envelope[0];
  engine.compute(loud, 2);
  const second = engine.envelope[0];
  engine.compute(silent, 2);
  const fallen = engine.envelope[0];
  assert.ok(Math.abs(first - 0.6) < 1e-6, `first step ${first}`);
  const rise = second - first;
  const fall = second - fallen;
  assert.ok(rise > fall, `attack ${rise} should exceed release ${fall}`);
  assert.ok(Math.abs(fallen - second * 0.8) < 1e-6);
  assert.equal(resolveAudioOptions({ smoothing: 9 }).smoothing, 0.95);
});

test('silence floor outputs black and real signal outputs palette colours', () => {
  const ranges = logBandRanges(BINS, 2, 48000, 40, 16000);
  const quiet = new AudioReactiveEngine({ bands: 2, smoothing: 0, sensitivity: 1, silenceFloor: 0.2, gradient: 'ocean' });
  assert.deepEqual(quiet.compute(spectrumWith(ranges, [0.1, 0.1]), 2), [
    { r: 0, g: 0, b: 0 }, { r: 0, g: 0, b: 0 }
  ]);
  const loud = new AudioReactiveEngine({ bands: 2, smoothing: 0, sensitivity: 1, silenceFloor: 0.2, gradient: 'ocean' });
  const out = loud.compute(spectrumWith(ranges, [0.9, 0.5]), 2);
  assert.equal(out.length, 2);
  assert.ok(out[0].b > 0 && out[0].g > 0, 'first zone inherits the low-frequency palette colour');
  assert.ok(out[0].r !== out[1].r || out[0].g !== out[1].g || out[0].b !== out[1].b);
});

test('requested zone count is always respected', () => {
  const ranges = logBandRanges(BINS, 8, 48000, 40, 16000);
  const engine = new AudioReactiveEngine({ bands: 8, smoothing: 0, sensitivity: 1, silenceFloor: 0, gradient: 'spectrum' });
  for (const zones of [1, 3, 8, 20]) {
    const out = engine.compute(spectrumWith(ranges, Array(8).fill(0.8)), zones);
    assert.equal(out.length, zones);
    for (const color of out) {
      assert.ok([color.r, color.g, color.b].every((c) => Number.isInteger(c) && c >= 0 && c <= 255));
    }
  }
});

test('every palette has stable endpoints', () => {
  for (const gradient of AUDIO_GRADIENTS) {
    const low = gradientColor(gradient, 0);
    const high = gradientColor(gradient, 1);
    assert.ok([low.r, low.g, low.b, high.r, high.g, high.b].every((c) => c >= 0 && c <= 255), gradient);
    assert.deepEqual(gradientColor(gradient, -1), low);
    assert.deepEqual(gradientColor(gradient, 2), high);
  }
  assert.deepEqual(gradientColor('spectrum', 0), { r: 255, g: 34, b: 51 });
  assert.equal(gradientColor('mono', 0.5).r, gradientColor('mono', 0.5).g);
});

test('audio config is clamped and defaults stay valid', () => {
  const base = defaultConfig().ambient.audio;
  assert.equal(base.source, 'system');
  assert.equal(base.enabled, false);
  const clamped = sanitizeConfig({
    ambient: { audio: { enabled: true, source: 'tab', bands: 999, sensitivity: 0, smoothing: 999, gradient: 'neon' } }
  }).ambient.audio;
  assert.equal(clamped.enabled, true);
  assert.equal(clamped.source, 'system');
  assert.equal(clamped.bands, 64);
  assert.equal(clamped.sensitivity, 10);
  assert.equal(clamped.smoothing, 95);
  assert.equal(clamped.gradient, 'spectrum');
  const custom = sanitizeConfig({
    ambient: { audio: { source: 'mic', bands: 1, sensitivity: 999, smoothing: -5, gradient: 'ocean' } }
  }).ambient.audio;
  assert.equal(custom.source, 'mic');
  assert.equal(custom.bands, 2);
  assert.equal(custom.sensitivity, 300);
  assert.equal(custom.smoothing, 0);
  assert.equal(custom.gradient, 'ocean');
});

// ---- main-process apply mapping -------------------------------------------------------------
type ManagerFake = { list(): DeviceSummary[]; set(id: string, key: string, value: SettingValue): Promise<SetResult> };

function device(id: string, descriptors: SettingDescriptor[]): DeviceSummary {
  return {
    id, driverId: 'test', name: `Device ${id}`, model: 'm', vendorId: 0, productId: 0, mock: true, experimental: false,
    protocolSource: '', category: 'headset', imageKey: 'headset',
    status: { connected: true, connection: 'usb', battery: 80, charging: false, extra: {}, updatedAt: 0 },
    descriptors, settings: {}, activeProfileId: null
  } as unknown as DeviceSummary;
}

function zoneDevice(id: string, zones: string[]): DeviceSummary {
  return device(id, [{
    key: 'lighting.zones', label: 'Zones', group: 'Lighting', kind: 'colorZones', default: { zones: {} },
    zones: { zones: zones.map((zoneId) => ({ id: zoneId, label: zoneId })) }
  } as SettingDescriptor]);
}

function colorDevice(id: string): DeviceSummary {
  return device(id, [{
    key: 'lighting.color', label: 'Colour', group: 'Lighting', kind: 'color', default: '#ffffff'
  } as SettingDescriptor]);
}

function managerFake(devices: DeviceSummary[]): ManagerFake & { calls: Array<{ id: string; key: string; value: SettingValue }> } {
  const calls: Array<{ id: string; key: string; value: SettingValue }> = [];
  return {
    calls,
    list: () => devices,
    set: async (id, key, value) => { calls.push({ id, key, value }); return { ok: true }; }
  };
}

function audioConfig(patch: Partial<AmbientConfig['audio']> = {}): AmbientConfig {
  return {
    ...defaultConfig().ambient,
    enabled: false,
    brightness: 100,
    audio: { ...defaultConfig().ambient.audio, enabled: true, ...patch }
  };
}

function audioService(
  manager: ManagerFake,
  config: AmbientConfig,
  frameSource: { capture(): Promise<{ data: Uint8ClampedArray; width: number; height: number } | null> } | null = null
): AmbientService {
  return new AmbientService({
    manager,
    getConfig: () => config,
    frameSource,
    now: () => 0,
    scheduler: { schedule: () => 0, cancel: () => undefined },
    log: () => undefined
  });
}

test('audio mode starts without a display source and maps frames through manager.set', async () => {
  const manager = managerFake([zoneDevice('mouse', ['left', 'right']), colorDevice('pad')]);
  const service = audioService(manager, audioConfig());
  service.start();
  assert.equal(service.state().running, true);
  assert.equal(service.state().mode, 'audio');

  assert.equal(service.setAudioFrame([{ r: 255, g: 0, b: 0 }, { r: 0, g: 0, b: 255 }]), true);
  await service.tick();
  assert.deepEqual(manager.calls, [
    { id: 'mouse', key: 'lighting.zones', value: { zones: { left: '#ff0000', right: '#0000ff' } } },
    { id: 'pad', key: 'lighting.color', value: '#800080' }
  ]);

  await service.tick();
  assert.equal(manager.calls.length, 2, 'an unchanged frame is not re-sent');

  assert.equal(service.setAudioFrame([{ r: 0, g: 255, b: 0 }, { r: 0, g: 255, b: 0 }]), true);
  await service.tick();
  assert.deepEqual(manager.calls.at(-2)?.value, { zones: { left: '#00ff00', right: '#00ff00' } });
  assert.equal(manager.calls.at(-1)?.value, '#00ff00');
  service.dispose();
});

test('audio mode clamps brightness and resamples colours to the device zone count', async () => {
  const manager = managerFake([zoneDevice('kb', ['a', 'b', 'c'])]);
  const config = audioConfig();
  config.brightness = 50;
  const service = audioService(manager, config);
  service.start();
  service.setAudioFrame([{ r: 200, g: 100, b: 0 }, { r: 0, g: 0, b: 200 }]);
  await service.tick();
  assert.deepEqual(manager.calls[0].value, { zones: { a: '#643200', b: '#000064', c: '#000064' } });
  service.dispose();
});

test('audio frames are rejected when audio mode is off or malformed', async () => {
  const manager = managerFake([zoneDevice('mouse', ['left'])]);
  const config = audioConfig();
  config.audio.enabled = false;
  const service = audioService(manager, config);
  service.start();
  assert.equal(service.state().running, false);
  assert.equal(service.setAudioFrame([{ r: 1, g: 2, b: 3 }]), false);
  service.dispose();

  const bad = audioService(manager, audioConfig());
  bad.start();
  assert.equal(bad.setAudioFrame([{ r: Number.NaN, g: 0, b: 0 }]), false);
  assert.equal(bad.state().error, 'invalid audio frame');
  bad.dispose();
});

test('audio frames are bounded, clamped and refused after stop', async () => {
  const manager = managerFake([colorDevice('pad')]);
  const service = audioService(manager, audioConfig());
  service.start();
  const colors = Array.from({ length: 70 }, () => ({ r: 300, g: -5, b: 12.6 }));
  assert.equal(service.setAudioFrame(colors), true);
  await service.tick();
  assert.deepEqual(manager.calls[0].value, '#ff000d', 'only the first 64 entries survive and channels clamp');
  service.dispose();
  assert.equal(service.setAudioFrame([{ r: 1, g: 2, b: 3 }]), false, 'a stopped service refuses frames');
});

test('audio mode does not start without a lighting device', () => {
  const service = audioService(managerFake([]), audioConfig());
  service.sync();
  assert.equal(service.state().running, false);
  assert.equal(service.state().mode, 'off');
  service.dispose();
});

test('audio mode takes priority over screen mode and falls back when disabled', async () => {
  const manager = managerFake([colorDevice('pad')]);
  const config = audioConfig();
  config.enabled = true;
  const source = {
    capture: async () => ({ data: new Uint8ClampedArray([0, 0, 255, 255]), width: 1, height: 1 })
  };
  const service = audioService(manager, config, source);
  service.sync();
  assert.equal(service.state().mode, 'audio');

  service.setAudioFrame([{ r: 255, g: 0, b: 0 }]);
  await service.tick();
  assert.equal(manager.calls.at(-1)?.value, '#ff0000');

  config.audio.enabled = false;
  service.sync();
  assert.equal(service.state().mode, 'screen', 'screen ambient resumes when audio mode is turned off');
  await service.tick();
  assert.equal(manager.calls.at(-1)?.value, '#0000ff');
  service.dispose();
});
