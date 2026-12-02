// The feature template registry. Each template expands to standard SettingDescriptors (standard keys,
// labels, groups, kinds, defaults, limits). Packs tune them with params, see docs/FEATURES.md.
// English text lives here; translations are `feat.*` keys in src/renderer/src/i18n/{en,fr}.ts.
import type { DeviceCategory, DpiStage, EqBand, EqState, SettingDescriptor, SettingOption, SettingValue } from '../types';
import { POLLING_RATES } from '../categories';
import type { FeatureTemplate, ParamSpecs, Params } from './types';

/* ---------- param helpers ---------- */
type Pair = [string | number, string];
const num = (p: Params, k: string, d: number): number => (typeof p[k] === 'number' ? (p[k] as number) : d);
const bool = (p: Params, k: string, d: boolean): boolean => (typeof p[k] === 'boolean' ? (p[k] as boolean) : d);
const str = (p: Params, k: string, d: string): string => (typeof p[k] === 'string' ? (p[k] as string) : d);

/** Normalise an `options` / `numberList` param into SettingOptions, with a fallback list. */
export function toOptions(v: unknown, fallback: Pair[], label: (n: number) => string = String): SettingOption[] {
  if (!Array.isArray(v) || !v.length) return fallback.map(([value, l]) => ({ value, label: l }));
  return v.map((e) => {
    if (e && typeof e === 'object') { const o = e as { value: string | number; label?: string }; return { value: o.value, label: o.label ?? String(o.value) }; }
    return { value: e as string | number, label: typeof e === 'number' ? label(e) : String(e) };
  });
}
const optsParam = (doc: string): ParamSpecs[string] => ({ type: 'options', doc });
const numP = (doc: string, min?: number, max?: number, integer = false): ParamSpecs[string] => ({ type: 'number', min, max, integer, doc });
const boolP = (doc: string): ParamSpecs[string] => ({ type: 'boolean', doc });
const strP = (doc: string): ParamSpecs[string] => ({ type: 'string', doc });

/** Group names follow src/shared/CATEGORIES.md. A microphone has no "Microphone" section: its input controls are "Input". */
const micGroup = (c: DeviceCategory): string => (c === 'microphone' ? 'Input' : 'Microphone');
const filterGroup = (c: DeviceCategory): string => (c === 'microphone' ? 'Filters' : 'Microphone');

/** English text of every i18n key a template emitted, filled as descriptors are built (see featureTexts()). */
export const TEXTS: Record<string, string> = {};

/** Build one descriptor and attach the i18n keys. `sub` = '' for the main setting, else a suffix. */
function mk(id: string, sub: string, d: Omit<SettingDescriptor, 'labelKey' | 'descriptionKey' | 'feature'>): SettingDescriptor {
  const base = `feat.${id}${sub ? `.${sub}` : ''}`;
  TEXTS[base] = d.label;
  if (d.description) TEXTS[`${base}.desc`] = d.description;
  return { ...d, feature: id, labelKey: base, ...(d.description ? { descriptionKey: `${base}.desc` } : {}) };
}

const toggle = (id: string, sub: string, key: string, label: string, group: string, order: number, def: boolean, description?: string): SettingDescriptor =>
  mk(id, sub, { key, label, group, kind: 'toggle', default: def, order, ...(description ? { description } : {}) });

const flatEq = (freqs: number[], q: number): EqState => ({
  presetId: 'flat', name: 'Flat',
  bands: freqs.map((frequency): EqBand => ({ enabled: true, type: 'peaking', frequency, gain: 0, q }))
});

const T = (t: FeatureTemplate): FeatureTemplate => t;
const ANY = 'any' as const;

const RGB_EFFECTS: Pair[] = [['off', 'Off'], ['static', 'Static'], ['breathing', 'Breathing'], ['spectrum', 'Spectrum cycling']];
const SLEEP_SECONDS: Pair[] = [[60, '1 min'], [120, '2 min'], [300, '5 min'], [600, '10 min'], [900, '15 min']];
const DEFAULT_STAGES: DpiStage[] = [{ dpi: 400, color: '#ff3b30' }, { dpi: 800, color: '#ffcc00' }, { dpi: 1600, color: '#34c759' }, { dpi: 3200, color: '#0a84ff' }];
const MOUSE_INPUTS: Pair[] = [['left', 'Left button'], ['right', 'Right button'], ['middle', 'Wheel click'], ['back', 'Side back'], ['forward', 'Side forward'], ['dpiUp', 'DPI up'], ['dpiDown', 'DPI down']];
const MOUSE_ACTIONS: Pair[] = [
  ['default', 'Default'], ['disabled', 'Disabled'], ['left', 'Left click'], ['right', 'Right click'], ['middle', 'Middle click'],
  ['back', 'Back'], ['forward', 'Forward'], ['dpiUp', 'DPI up'], ['dpiDown', 'DPI down'], ['dpiCycle', 'DPI cycle'],
  ['sniper', 'Precision (hold)'], ['scrollUp', 'Scroll up'], ['scrollDown', 'Scroll down'], ['playPause', 'Play / pause'], ['mute', 'Mute']
];
const KEY_INPUTS: Pair[] = [['caps', 'Caps Lock'], ['lwin', 'Left Windows'], ['rwin', 'Right Windows'], ['menu', 'Menu'], ['ins', 'Insert'], ['scroll', 'Scroll Lock'], ['pause', 'Pause']];
const KEY_ACTIONS: Pair[] = [
  ['default', 'Default'], ['disabled', 'Disabled'], ['esc', 'Escape'], ['ctrl', 'Ctrl'], ['mute', 'Mute'], ['playPause', 'Play / pause'],
  ['next', 'Next track'], ['prev', 'Previous track'], ['volUp', 'Volume up'], ['volDown', 'Volume down'], ['calc', 'Calculator']
];
const MACRO_SLOTS: Pair[] = [['m1', 'M1'], ['m2', 'M2'], ['m3', 'M3'], ['m4', 'M4'], ['m5', 'M5']];
const MACRO_ACTIONS: Pair[] = [['default', 'None'], ['macro:1', 'Macro 1'], ['macro:2', 'Macro 2'], ['macro:3', 'Macro 3']];

type ZoneParam = Array<{ id: string; label: string }>;
const zonesOf = (v: unknown, fb: ZoneParam): ZoneParam => (Array.isArray(v) && v.length ? (v as ZoneParam) : fb);
const zoneDefault = (zones: ZoneParam, color: string): SettingValue => ({ zones: Object.fromEntries(zones.map((z) => [z.id, color])) });

const list: FeatureTemplate[] = [];
const add = (t: FeatureTemplate) => { list.push(t); };

/* ===== Headset ===== */
add(T({
  id: 'headset.eq', area: 'headset', categories: ['headset'], title: 'Equalizer', keys: ['eq'],
  params: {
    bandCount: numP('Number of bands.', 1, 31, true), minGain: numP('Lowest gain in dB.', -40, 0), maxGain: numP('Highest gain in dB.', 0, 40),
    gainStep: numP('Gain step in dB.', 0.01, 6), minFreq: numP('Lowest band frequency in Hz.', 10, 24000), maxFreq: numP('Highest band frequency in Hz.', 10, 24000),
    minQ: numP('Lowest Q.', 0.05, 50), maxQ: numP('Highest Q.', 0.05, 50), parametric: boolP('False = graphic EQ (gains only).'),
    defaultFrequencies: { type: 'numberList', min: 10, max: 24000, doc: 'Centre frequencies, one per band.' }, defaultQ: numP('Default Q.', 0.05, 50)
  },
  build(p) {
    const bandCount = num(p, 'bandCount', 10);
    const dflt = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
    const freqs = Array.isArray(p.defaultFrequencies) && p.defaultFrequencies.length === bandCount ? [...(p.defaultFrequencies as number[])] : dflt.slice(0, bandCount);
    while (freqs.length < bandCount) freqs.push(freqs[freqs.length - 1] ?? 1000);
    const q = num(p, 'defaultQ', 1.414);
    const parametric = bool(p, 'parametric', true);
    return [mk('headset.eq', '', {
      key: 'eq', label: 'Equalizer', group: 'Equalizer', kind: 'eq', order: 10, default: flatEq(freqs, q),
      eq: {
        bandCount, minGain: num(p, 'minGain', -12), maxGain: num(p, 'maxGain', 12), gainStep: num(p, 'gainStep', 0.1),
        minFreq: num(p, 'minFreq', 20), maxFreq: num(p, 'maxFreq', 20000), minQ: num(p, 'minQ', 0.2), maxQ: num(p, 'maxQ', 10),
        parametric, filterTypes: parametric ? ['peaking', 'lowPass', 'highPass', 'lowShelf', 'highShelf', 'notch'] : ['peaking'],
        defaultFrequencies: freqs, defaultQ: q
      }
    })];
  }
}));

add(T({
  id: 'headset.sidetone', area: 'headset', categories: ['headset'], title: 'Sidetone', keys: ['sidetone'],
  params: { min: numP('Lowest level.'), max: numP('Highest level.'), step: numP('Step.', 0.01), default: numP('Default level.'), unit: strP('Unit shown next to the value, e.g. "%".') },
  build: (p, c) => [mk('headset.sidetone', '', {
    key: 'sidetone', label: 'Sidetone', group: micGroup(c.category), kind: 'slider', min: num(p, 'min', 0), max: num(p, 'max', 10), step: num(p, 'step', 1),
    ...(p.unit ? { unit: String(p.unit) } : {}), default: num(p, 'default', 0), order: 20, description: 'How much of your own voice is played back in the ear cups.'
  })]
}));

add(T({
  id: 'headset.micGain', area: 'headset', categories: ['headset'], title: 'Microphone volume', keys: ['micVolume'],
  params: { min: numP('Lowest level.'), max: numP('Highest level.'), step: numP('Step.', 0.01), default: numP('Default level.'), unit: strP('Unit, e.g. "dB".') },
  build: (p, c) => [mk('headset.micGain', '', {
    key: 'micVolume', label: 'Mic volume', group: micGroup(c.category), kind: 'slider', min: num(p, 'min', 0), max: num(p, 'max', 100), step: num(p, 'step', 1),
    ...(p.unit ? { unit: String(p.unit) } : {}), default: num(p, 'default', 50), order: 10, description: 'Input level of the boom microphone.'
  })]
}));

add(T({
  id: 'headset.anc', area: 'headset', categories: ['headset'], title: 'ANC / transparency', keys: ['anc', 'ancLevel'],
  params: { options: optsParam('Modes, e.g. off / anc / transparency.'), default: strP('Default mode value.'), level: boolP('Also show a strength slider.'), levelMax: numP('Strength slider maximum.', 1, 100, true) },
  build(p) {
    const options = toOptions(p.options, [['off', 'Off'], ['anc', 'Noise cancelling'], ['transparency', 'Transparency']]);
    const out = [mk('headset.anc', '', { key: 'anc', label: 'Noise cancelling', group: 'Audio', kind: 'select', options, default: str(p, 'default', String(options[0].value)), order: 40, description: 'Cancel outside noise or let it through.' })];
    if (bool(p, 'level', false)) out.push(mk('headset.anc', 'level', { key: 'ancLevel', label: 'Noise cancelling strength', group: 'Audio', kind: 'slider', min: 0, max: num(p, 'levelMax', 10), step: 1, default: num(p, 'levelMax', 10), order: 41 }));
    return out;
  }
}));

add(T({
  id: 'headset.chatMix', area: 'headset', categories: ['headset'], title: 'ChatMix', keys: ['chatMix'],
  params: { min: numP('Lowest value (all game).'), max: numP('Highest value (all chat).'), default: numP('Default (balanced).') },
  build: (p) => [mk('headset.chatMix', '', { key: 'chatMix', label: 'Game / chat balance', group: 'Audio', kind: 'slider', min: num(p, 'min', 0), max: num(p, 'max', 100), step: 1, default: num(p, 'default', 50), order: 30, description: 'Balance between game and voice-chat volume.' })]
}));

add(T({
  id: 'headset.spatialAudio', area: 'headset', categories: ['headset'], title: 'Spatial audio', keys: ['spatialAudio'],
  params: { options: optsParam('Optional modes; without it the control is a toggle.'), default: strP('Default mode (with options).') },
  build(p) {
    if (Array.isArray(p.options) && p.options.length) {
      const options = toOptions(p.options, []);
      return [mk('headset.spatialAudio', '', { key: 'spatialAudio', label: 'Spatial audio', group: 'Audio', kind: 'select', options, default: str(p, 'default', String(options[0].value)), order: 50, description: 'Virtual surround sound. Usually needs a virtual audio driver.' })];
    }
    return [toggle('headset.spatialAudio', '', 'spatialAudio', 'Spatial audio', 'Audio', 50, false, 'Virtual surround sound. Usually needs a virtual audio driver.')];
  }
}));

add(T({
  id: 'headset.volumeLimiter', area: 'headset', categories: ['headset'], title: 'Volume limiter', keys: ['volumeLimiter'],
  params: { default: boolP('Default state (true = limited).') },
  build: (p) => [toggle('headset.volumeLimiter', '', 'volumeLimiter', 'Volume limiter', 'Audio', 10, bool(p, 'default', true), 'Keeps the maximum output level down. Turning it off lets the headset play much louder.')]
}));

add(T({
  id: 'headset.wirelessMode', area: 'headset', categories: ['headset'], title: 'Wireless mode', keys: ['wirelessMode'],
  params: { options: optsParam('Modes, e.g. low latency / long range / Bluetooth.'), default: strP('Default mode value.') },
  build(p) {
    const options = toOptions(p.options, [['lowLatency', 'Low latency'], ['longRange', 'Long range']]);
    return [mk('headset.wirelessMode', '', { key: 'wirelessMode', label: 'Wireless mode', group: 'Wireless', kind: 'select', options, default: str(p, 'default', String(options[0].value)), order: 10, description: 'Trade latency against range and interference resistance.' })];
  }
}));

add(T({
  id: 'headset.extendedRange', area: 'headset', categories: ['headset'], title: 'Extended range', keys: ['extendedRange'],
  params: { default: boolP('Default state.') },
  build: (p) => [toggle('headset.extendedRange', '', 'extendedRange', 'Extended range', 'Wireless', 10, bool(p, 'default', false), 'Trades microphone quality for less interference and a longer wireless range.')]
}));

add(T({
  id: 'headset.haptics', area: 'headset', categories: ['headset'], title: 'Haptics', keys: ['haptics', 'hapticIntensity'],
  params: { intensity: boolP('Also show an intensity select (default true).'), intensityOptions: optsParam('Intensity levels.') },
  build(p) {
    const out = [toggle('headset.haptics', '', 'haptics', 'Haptics', 'Haptics', 10, true)];
    if (bool(p, 'intensity', true)) out.push(mk('headset.haptics', 'intensity', { key: 'hapticIntensity', label: 'Haptic intensity', group: 'Haptics', kind: 'select', options: toOptions(p.intensityOptions, [[1, 'Low'], [2, 'Medium'], [3, 'High']]), default: 1, order: 20 }));
    return out;
  }
}));

/* ===== Microphone (also usable on headsets) ===== */
add(T({
  id: 'mic.gain', area: 'microphone', categories: ['microphone', 'headset'], title: 'Gain', keys: ['input.gain'],
  params: { min: numP('Lowest gain.'), max: numP('Highest gain.'), step: numP('Step.', 0.01), default: numP('Default.'), unit: strP('Unit (default dB).') },
  build: (p, c) => [mk('mic.gain', '', { key: 'input.gain', label: 'Gain', group: micGroup(c.category), kind: 'slider', min: num(p, 'min', 0), max: num(p, 'max', 36), step: num(p, 'step', 1), unit: str(p, 'unit', 'dB'), default: num(p, 'default', 18), order: 10 })]
}));

add(T({
  id: 'mic.mute', area: 'microphone', categories: ['microphone', 'headset'], title: 'Mute', keys: ['input.mute'], params: {},
  build: (_p, c) => [toggle('mic.mute', '', 'input.mute', 'Mute', micGroup(c.category), 20, false)]
}));

add(T({
  id: 'mic.pattern', area: 'microphone', categories: ['microphone'], title: 'Pickup pattern', keys: ['input.pattern'],
  params: { options: optsParam('Patterns the microphone offers.'), default: strP('Default pattern value.') },
  build(p) {
    const options = toOptions(p.options, [['cardioid', 'Cardioid'], ['omni', 'Omnidirectional'], ['figure8', 'Bidirectional'], ['stereo', 'Stereo']]);
    return [mk('mic.pattern', '', { key: 'input.pattern', label: 'Pickup pattern', group: 'Input', kind: 'select', options, default: str(p, 'default', String(options[0].value)), order: 30 })];
  }
}));

add(T({
  id: 'mic.monitor', area: 'microphone', categories: ['microphone', 'headset'], title: 'Monitoring', keys: ['monitor.enabled', 'monitor.level', 'monitor.mix'],
  params: { mix: boolP('Also show the mic / PC mix slider.'), default: boolP('Default monitoring state.'), level: numP('Default level in %.', 0, 100) },
  build(p, c) {
    const g = micGroup(c.category);
    const out = [
      toggle('mic.monitor', '', 'monitor.enabled', 'Headphone monitoring', g, 40, bool(p, 'default', true)),
      mk('mic.monitor', 'level', { key: 'monitor.level', label: 'Monitoring level', group: g, kind: 'slider', min: 0, max: 100, step: 1, unit: '%', default: num(p, 'level', 40), order: 50, description: 'How loud you hear yourself (sidetone).' })
    ];
    if (bool(p, 'mix', false)) out.push(mk('mic.monitor', 'mix', { key: 'monitor.mix', label: 'Mic / PC mix', group: g, kind: 'slider', min: 0, max: 100, step: 1, unit: '%', default: 50, order: 60, description: '0 = only the microphone, 100 = only PC playback.' }));
    return out;
  }
}));

add(T({
  id: 'mic.highPass', area: 'microphone', categories: ['microphone', 'headset'], title: 'High-pass filter', keys: ['filter.highPass'],
  params: { options: optsParam('Cut-off choices in Hz (0 = off).') },
  build: (p, c) => [mk('mic.highPass', '', { key: 'filter.highPass', label: 'High-pass filter', group: filterGroup(c.category), kind: 'select', unit: 'Hz', options: toOptions(p.options, [[0, 'Off'], [80, '80 Hz'], [120, '120 Hz']], (n) => (n === 0 ? 'Off' : `${n} Hz`)), default: 0, order: 10, description: 'Cuts low rumble (desk bumps, fans).' })]
}));

add(T({
  id: 'mic.noiseGate', area: 'microphone', categories: ['microphone', 'headset'], title: 'Noise gate', keys: ['filter.noiseGate', 'filter.gateThreshold'],
  params: { min: numP('Lowest threshold in dB.', -120, 0), max: numP('Highest threshold in dB.', -120, 0), default: numP('Default threshold in dB.', -120, 0) },
  build: (p, c) => [
    toggle('mic.noiseGate', '', 'filter.noiseGate', 'Noise gate', filterGroup(c.category), 20, false, 'Silences the microphone when you are not speaking.'),
    mk('mic.noiseGate', 'threshold', { key: 'filter.gateThreshold', label: 'Gate threshold', group: filterGroup(c.category), kind: 'slider', min: num(p, 'min', -80), max: num(p, 'max', -20), step: 1, unit: 'dB', default: num(p, 'default', -50), order: 30 })
  ]
}));

add(T({
  id: 'mic.noiseSuppression', area: 'microphone', categories: ['microphone', 'headset'], title: 'Noise suppression', keys: ['filter.noiseSuppression'], params: {},
  build: (_p, c) => [toggle('mic.noiseSuppression', '', 'filter.noiseSuppression', 'Noise suppression', filterGroup(c.category), 15, false, 'Removes steady background noise such as fans and keyboard clicks.')]
}));

add(T({
  id: 'mic.compressor', area: 'microphone', categories: ['microphone', 'headset'], title: 'Compressor', keys: ['filter.compressor', 'filter.compThreshold', 'filter.compRatio'],
  params: { maxRatio: numP('Highest ratio (x:1).', 1.5, 20) },
  build: (p, c) => [
    toggle('mic.compressor', '', 'filter.compressor', 'Compressor', filterGroup(c.category), 40, false, 'Evens out loud and quiet speech.'),
    mk('mic.compressor', 'threshold', { key: 'filter.compThreshold', label: 'Compressor threshold', group: filterGroup(c.category), kind: 'slider', min: -60, max: 0, step: 1, unit: 'dB', default: -24, order: 41 }),
    mk('mic.compressor', 'ratio', { key: 'filter.compRatio', label: 'Compressor ratio', group: filterGroup(c.category), kind: 'slider', min: 1, max: num(p, 'maxRatio', 10), step: 0.5, unit: ':1', default: 3, order: 42 })
  ]
}));

add(T({
  id: 'mic.limiter', area: 'microphone', categories: ['microphone', 'headset'], title: 'Limiter', keys: ['filter.limiter'], params: {},
  build: (_p, c) => [toggle('mic.limiter', '', 'filter.limiter', 'Limiter', filterGroup(c.category), 50, false, 'Stops sudden loud peaks from clipping.')]
}));

add(T({
  id: 'mic.led', area: 'microphone', categories: ['microphone', 'headset', 'controller'], title: 'Mute LED', keys: ['micLed'],
  params: { options: optsParam('LED behaviours.'), default: strP('Default behaviour.') },
  build(p, c) {
    const options = toOptions(p.options, [['off', 'Off'], ['muted', 'Lit when muted'], ['live', 'Lit when live']]);
    return [mk('mic.led', '', { key: 'micLed', label: 'Mute LED', group: micGroup(c.category), kind: 'select', options, default: str(p, 'default', 'muted'), order: 70, description: 'When the mute indicator lights up.' })];
  }
}));

/* ===== Mouse ===== */
add(T({
  id: 'mouse.dpi', area: 'mouse', categories: ['mouse'], title: 'DPI stages', keys: ['dpi'],
  params: {
    min: numP('Lowest DPI.', 50, 100000, true), max: numP('Highest DPI (the sensor cap).', 100, 100000, true), step: numP('DPI step.', 1, 1000, true),
    minStages: numP('Fewest stages.', 1, 10, true), maxStages: numP('Most stages.', 1, 10, true), colors: boolP('Per-stage colour.'),
    stages: { type: 'stages', doc: 'Default stages [{dpi,color}].' }, active: numP('Default active stage index.', 0, 9, true)
  },
  build(p) {
    const min = num(p, 'min', 100), max = num(p, 'max', 26000), step = num(p, 'step', 50);
    const stages = (Array.isArray(p.stages) && p.stages.length ? (p.stages as DpiStage[]) : DEFAULT_STAGES).map((s) => ({ dpi: Math.min(max, Math.max(min, s.dpi)), color: s.color }));
    return [mk('mouse.dpi', '', {
      key: 'dpi', label: 'DPI stages', group: 'Performance', kind: 'dpiStages', order: 10, description: 'The DPI button cycles through these stages in order.',
      dpi: { min, max, step, minStages: num(p, 'minStages', 1), maxStages: num(p, 'maxStages', 5), colors: bool(p, 'colors', true) },
      default: { stages, active: Math.min(num(p, 'active', 1), stages.length - 1) }
    })];
  }
}));

const pollingTemplate = (id: string, cat: 'mouse' | 'keyboard'): FeatureTemplate => T({
  id, area: cat, categories: [cat], title: 'Polling rate', keys: ['pollingRate'],
  params: { rates: { type: 'numberList', min: 62, max: 32000, doc: 'Supported rates in Hz.' }, default: numP('Default rate in Hz.', 62, 32000, true) },
  build(p) {
    const rates = Array.isArray(p.rates) && p.rates.length ? (p.rates as number[]) : [...POLLING_RATES];
    const def = typeof p.default === 'number' && rates.includes(p.default) ? p.default : rates.includes(1000) ? 1000 : rates[0];
    return [mk(id, '', { key: 'pollingRate', label: 'Polling rate', group: 'Performance', kind: 'select', unit: 'Hz', options: toOptions(rates, [], (n) => `${n} Hz`), default: def, order: 20, description: 'How often the device reports to the PC. Higher is smoother and uses more CPU.' })];
  }
});
add(pollingTemplate('mouse.pollingRate', 'mouse'));
add(pollingTemplate('keyboard.pollingRate', 'keyboard'));

add(T({
  id: 'mouse.liftOff', area: 'mouse', categories: ['mouse'], title: 'Lift-off distance', keys: ['liftOff'],
  params: { options: optsParam('Distances in mm.'), default: numP('Default distance.') },
  build: (p) => [mk('mouse.liftOff', '', { key: 'liftOff', label: 'Lift-off distance', group: 'Performance', kind: 'select', unit: 'mm', options: toOptions(p.options, [[1, '1 mm'], [2, '2 mm'], [3, '3 mm']], (n) => `${n} mm`), default: num(p, 'default', 2), order: 30, description: 'Height at which the sensor stops tracking when you lift the mouse.' })]
}));

add(T({
  id: 'mouse.angleSnapping', area: 'mouse', categories: ['mouse'], title: 'Angle snapping', keys: ['angleSnapping'], params: {},
  build: () => [toggle('mouse.angleSnapping', '', 'angleSnapping', 'Angle snapping', 'Performance', 40, false, 'Straightens small deviations in lines. Most players keep it off.')]
}));

add(T({
  id: 'mouse.debounce', area: 'mouse', categories: ['mouse'], title: 'Button debounce', keys: ['debounce'],
  params: { max: numP('Highest delay in ms.', 1, 100), default: numP('Default delay in ms.', 0, 100) },
  build: (p) => [mk('mouse.debounce', '', { key: 'debounce', label: 'Button debounce', group: 'Performance', kind: 'slider', min: 0, max: num(p, 'max', 16), step: 1, unit: 'ms', default: num(p, 'default', 2), order: 50, description: 'Ignores very fast repeated clicks. Lower is quicker but can double-click on worn switches.' })]
}));

add(T({
  id: 'mouse.motionSync', area: 'mouse', categories: ['mouse'], title: 'Motion sync', keys: ['motionSync'], params: { default: boolP('Default state.') },
  build: (p) => [toggle('mouse.motionSync', '', 'motionSync', 'Motion sync', 'Performance', 45, bool(p, 'default', true), 'Aligns sensor reports with the PC polling for steadier tracking.')]
}));

add(T({
  id: 'mouse.surfaceCalibration', area: 'mouse', categories: ['mouse'], title: 'Surface calibration', keys: ['action:calibrateSurface'], params: {},
  build: () => [mk('mouse.surfaceCalibration', '', { key: 'action:calibrateSurface', label: 'Calibrate surface', group: 'Performance', kind: 'action', default: '', order: 60, description: 'Tunes tracking to your mouse pad. Move the mouse over the pad when asked.' })]
}));

const keymapTemplate = (id: string, area: 'mouse' | 'keyboard', key: string, group: string, title: string, inputs: Pair[], actions: Pair[], macros: boolean, order: number, description: string): FeatureTemplate => T({
  id, area, categories: [area], title, keys: [key],
  params: { inputs: optsParam('Physical buttons / keys that can be remapped.'), actions: optsParam('What they can do ("default" = factory behaviour).') },
  build: (p) => [mk(id, '', {
    key, label: title, group, kind: 'keymap', stubbed: true, order, default: { bindings: [] }, description,
    keymap: { inputs: toOptions(p.inputs, inputs), actions: toOptions(p.actions, actions), ...(macros ? { macros: true } : {}) }
  })]
});
add(keymapTemplate('mouse.buttons', 'mouse', 'buttons', 'Buttons', 'Button assignments', MOUSE_INPUTS, MOUSE_ACTIONS, false, 10, 'Remapping is not sent to the mouse yet; assignments are saved in the profile.'));
add(keymapTemplate('mouse.macros', 'mouse', 'macros', 'Buttons', 'Macros', MACRO_SLOTS, MACRO_ACTIONS, true, 20, 'Macro recording is coming later.'));
add(keymapTemplate('keyboard.keyRemap', 'keyboard', 'keys.remap', 'Keys', 'Key remapping', KEY_INPUTS, KEY_ACTIONS, false, 10, 'Remapping is not sent to the keyboard yet; assignments are saved in the profile.'));
add(keymapTemplate('keyboard.macros', 'keyboard', 'keys.macros', 'Keys', 'Macros', MACRO_SLOTS, MACRO_ACTIONS, true, 20, 'Macro recording is coming later.'));

/* ===== Keyboard ===== */
add(T({
  id: 'keyboard.gameMode', area: 'keyboard', categories: ['keyboard'], title: 'Game mode', keys: ['keys.gameMode'], params: {},
  build: () => [toggle('keyboard.gameMode', '', 'keys.gameMode', 'Game mode', 'Keys', 30, false, 'Disables the Windows keys.')]
}));

add(T({
  id: 'keyboard.actuation', area: 'keyboard', categories: ['keyboard'], title: 'Actuation point', keys: ['actuation'],
  params: { min: numP('Shallowest point in mm.', 0, 10), max: numP('Deepest point in mm.', 0.1, 10), step: numP('Step in mm.', 0.01, 1), default: numP('Default in mm.', 0, 10) },
  build: (p) => [mk('keyboard.actuation', '', { key: 'actuation', label: 'Actuation point', group: 'Performance', kind: 'slider', min: num(p, 'min', 0.1), max: num(p, 'max', 4), step: num(p, 'step', 0.1), unit: 'mm', default: num(p, 'default', 2), order: 20, description: 'Magnetic switches: how far a key travels before it registers.' })]
}));

add(T({
  id: 'keyboard.rapidTrigger', area: 'keyboard', categories: ['keyboard'], title: 'Rapid trigger', keys: ['rapidTrigger', 'rapidTrigger.sensitivity'],
  params: { sensitivity: boolP('Also show the sensitivity slider.'), maxSensitivity: numP('Highest sensitivity in mm.', 0.1, 4) },
  build(p) {
    const out = [toggle('keyboard.rapidTrigger', '', 'rapidTrigger', 'Rapid trigger', 'Performance', 30, false, 'Keys reset the moment you release them, no matter how far they travelled.')];
    if (bool(p, 'sensitivity', false)) out.push(mk('keyboard.rapidTrigger', 'sensitivity', { key: 'rapidTrigger.sensitivity', label: 'Rapid trigger sensitivity', group: 'Performance', kind: 'slider', min: 0.1, max: num(p, 'maxSensitivity', 1.5), step: 0.05, unit: 'mm', default: 0.3, order: 31 }));
    return out;
  }
}));

add(T({
  id: 'keyboard.socd', area: 'keyboard', categories: ['keyboard'], title: 'SOCD handling', keys: ['socd'],
  params: { options: optsParam('Resolution modes.'), default: strP('Default mode.') },
  build: (p) => [mk('keyboard.socd', '', { key: 'socd', label: 'Opposing keys (SOCD)', group: 'Performance', kind: 'select', options: toOptions(p.options, [['off', 'Off'], ['lastWins', 'Last key wins'], ['firstWins', 'First key wins'], ['neutral', 'Neutral']]), default: str(p, 'default', 'off'), order: 40, description: 'What happens when two opposite keys, such as A and D, are held together.' })]
}));

add(T({
  id: 'keyboard.display', area: 'keyboard', categories: ['keyboard'], title: 'OLED / media display', keys: ['display.mode', 'display.brightness'],
  params: { options: optsParam('What the screen can show.'), brightness: boolP('Also show a screen brightness slider.') },
  build(p) {
    const out = [mk('keyboard.display', '', { key: 'display.mode', label: 'Display content', group: 'Keys', kind: 'select', options: toOptions(p.options, [['off', 'Off'], ['clock', 'Clock'], ['media', 'Now playing'], ['stats', 'System stats']]), default: 'media', order: 50, description: 'What the keyboard screen or media display shows.' })];
    if (bool(p, 'brightness', false)) out.push(mk('keyboard.display', 'brightness', { key: 'display.brightness', label: 'Display brightness', group: 'Keys', kind: 'slider', min: 0, max: 100, step: 5, unit: '%', default: 80, order: 51 }));
    return out;
  }
}));

/* ===== Lighting ===== */
add(T({
  id: 'lighting.rgb', area: 'lighting', categories: ANY, title: 'RGB effect', keys: ['lighting.effect', 'lighting.color', 'lighting.color1', 'lighting.color2', 'lighting.brightness', 'lighting.speed'],
  params: {
    effects: optsParam('Effects the device offers (first = off).'), default: strP('Default effect value.'),
    colors: numP('How many effect colours: 0, 1 (lighting.color) or 2 (lighting.color1/2).', 0, 2, true),
    brightness: boolP('Show the brightness slider (default true).'), speed: boolP('Show the speed slider.'),
    defaultColor: { type: 'color', doc: 'Default colour 1.' }, defaultColor2: { type: 'color', doc: 'Default colour 2.' }
  },
  build(p) {
    const options = toOptions(p.effects, RGB_EFFECTS);
    const colors = num(p, 'colors', 1);
    const out = [mk('lighting.rgb', 'effect', { key: 'lighting.effect', label: 'Effect', group: 'Lighting', kind: 'select', options, default: str(p, 'default', options.some((o) => o.value === 'static') ? 'static' : String(options[0].value)), order: 10 })];
    if (colors === 1) out.push(mk('lighting.rgb', 'color', { key: 'lighting.color', label: 'Colour', group: 'Lighting', kind: 'color', default: str(p, 'defaultColor', '#0a84ff'), order: 20, description: 'Used by Static and Breathing.' }));
    if (colors === 2) {
      out.push(mk('lighting.rgb', 'color1', { key: 'lighting.color1', label: 'Colour 1', group: 'Lighting', kind: 'color', default: str(p, 'defaultColor', '#5e5ce6'), order: 20, description: 'Used by Static and Breathing.' }));
      out.push(mk('lighting.rgb', 'color2', { key: 'lighting.color2', label: 'Colour 2', group: 'Lighting', kind: 'color', default: str(p, 'defaultColor2', '#64d2ff'), order: 30, description: 'Used by Breathing.' }));
    }
    if (bool(p, 'brightness', true)) out.push(mk('lighting.rgb', 'brightness', { key: 'lighting.brightness', label: 'Brightness', group: 'Lighting', kind: 'slider', min: 0, max: 100, step: 5, unit: '%', default: 80, order: 40 }));
    if (bool(p, 'speed', false)) out.push(mk('lighting.rgb', 'speed', { key: 'lighting.speed', label: 'Speed', group: 'Lighting', kind: 'slider', min: 1, max: 10, step: 1, default: 5, order: 50 }));
    return out;
  }
}));

add(T({
  id: 'lighting.perKey', area: 'lighting', categories: ['keyboard'], title: 'Per-key lighting', keys: ['lighting.keys'],
  params: { board: { type: 'enum', values: ['tkl', 'full'], doc: 'Key layout shown in the editor.' }, defaultColor: { type: 'color', doc: 'Colour of every key at first.' } },
  build(p) {
    const fill = str(p, 'defaultColor', '#5e5ce6');
    return [mk('lighting.perKey', '', {
      key: 'lighting.keys', label: 'Per-key colours', group: 'Lighting', kind: 'colorZones', order: 70,
      description: 'Paint each key. Used when the effect is "Per key".',
      zones: { zones: [], layout: 'keys', board: p.board === 'full' ? 'full' : 'tkl', fill }, default: { zones: {} }
    })];
  }
}));

add(T({
  id: 'lighting.zones', area: 'lighting', categories: ANY, title: 'Lighting zones', keys: ['lighting.zones'],
  params: { zones: { type: 'zones', doc: 'Zones [{id,label}] (e.g. logo, wheel, side).' }, layout: { type: 'enum', values: ['row', 'keyboard'], doc: 'Zone layout hint.' }, defaultColor: { type: 'color', doc: 'Default colour of every zone.' } },
  build(p) {
    const zones = zonesOf(p.zones, [{ id: 'main', label: 'Main' }, { id: 'logo', label: 'Logo' }]);
    return [mk('lighting.zones', '', { key: 'lighting.zones', label: 'Zone colours', group: 'Lighting', kind: 'colorZones', order: 60, description: 'Used when the effect is "Per zone".', zones: { zones, layout: p.layout === 'keyboard' ? 'keyboard' : 'row' }, default: zoneDefault(zones, str(p, 'defaultColor', '#ffffff')) })];
  }
}));

add(T({
  id: 'lighting.wristRest', area: 'lighting', categories: ['keyboard'], title: 'Wrist-rest lighting', keys: ['lighting.wristRest'], params: { defaultColor: { type: 'color', doc: 'Default colour.' } },
  build: (p) => [mk('lighting.wristRest', '', { key: 'lighting.wristRest', label: 'Wrist-rest colour', group: 'Lighting', kind: 'color', default: str(p, 'defaultColor', '#5e5ce6'), order: 70, description: 'Colour of the wrist-rest light bar.' })]
}));

/* ===== Power ===== */
add(T({
  id: 'power.autoOff', area: 'power', categories: ANY, title: 'Auto power-off', keys: ['power.autoOff'],
  params: { options: optsParam('Choices; value = what the protocol expects, label = text.'), default: numP('Default value.') },
  build: (p) => {
    const options = toOptions(p.options, [[0, 'Never'], [5, '5 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '60 minutes']]);
    return [mk('power.autoOff', '', { key: 'power.autoOff', label: 'Power off after inactivity', group: 'Power', kind: 'select', options, default: typeof p.default === 'number' ? p.default : options[Math.min(2, options.length - 1)].value, order: 10, description: 'The device switches itself off after this long without activity.' })];
  }
}));

add(T({
  id: 'power.sleep', area: 'power', categories: ['mouse', 'keyboard'], title: 'Sleep timer', keys: ['power.sleep'],
  params: { options: optsParam('Delays in seconds.'), default: numP('Default delay in seconds.') },
  build: (p) => [mk('power.sleep', '', { key: 'power.sleep', label: 'Sleep after', group: 'Power', kind: 'select', options: toOptions(p.options, SLEEP_SECONDS, (n) => (n === 0 ? 'Never' : n % 60 === 0 ? `${n / 60} min` : `${n} s`)), default: num(p, 'default', 300), order: 10 })]
}));

add(T({
  id: 'power.lightingSleep', area: 'power', categories: ANY, title: 'Lighting off after', keys: ['power.lightingSleep'],
  params: { options: optsParam('Delays in seconds (0 = never).'), default: numP('Default delay in seconds.') },
  build: (p) => [mk('power.lightingSleep', '', { key: 'power.lightingSleep', label: 'Turn lighting off after', group: 'Power', kind: 'select', options: toOptions(p.options, [[0, 'Never'], [60, '1 min'], [300, '5 min'], [600, '10 min'], [900, '15 min']], (n) => (n === 0 ? 'Never' : `${n / 60} min`)), default: num(p, 'default', 600), order: 10 })]
}));

add(T({
  id: 'power.lowBattery', area: 'power', categories: ['mouse', 'keyboard', 'headset'], title: 'Low-battery threshold', keys: ['power.lowBattery'],
  params: { min: numP('Lowest %.', 0, 100), max: numP('Highest %.', 0, 100), default: numP('Default %.', 0, 100) },
  build: (p) => [mk('power.lowBattery', '', { key: 'power.lowBattery', label: 'Dim lighting below', group: 'Power', kind: 'slider', min: num(p, 'min', 5), max: num(p, 'max', 30), step: 5, unit: '%', default: num(p, 'default', 15), order: 20, description: 'Lighting dims to save battery under this charge level.' })]
}));

/* ===== Status / device ===== */
add(T({
  id: 'status.battery', area: 'status', categories: ANY, title: 'Battery level', keys: ['status.battery'], params: {},
  build: () => [mk('status.battery', '', { key: 'status.battery', label: 'Battery', group: 'Power', kind: 'readonly', unit: '%', default: '', scope: 'device', hidden: true, order: 90, description: 'Shown by the battery gauge. Declared so a pack states that it can report the charge.' })]
}));

add(T({
  id: 'status.firmware', area: 'status', categories: ANY, title: 'Firmware version', keys: ['status.firmware'], params: {},
  build: () => [mk('status.firmware', '', { key: 'status.firmware', label: 'Firmware version', group: 'Device', kind: 'readonly', default: '', scope: 'device', order: 10, description: 'Read-only. Periphy never updates firmware.' })]
}));

add(T({
  id: 'device.name', area: 'device', categories: ANY, title: 'Device name', keys: ['status.deviceName'], params: {},
  build: () => [mk('device.name', '', { key: 'status.deviceName', label: 'Device name', group: 'Device', kind: 'readonly', default: '', scope: 'device', order: 20, description: 'Name reported by the device. Renaming is not supported yet.' })]
}));

add(T({
  id: 'device.onboardMemory', area: 'device', categories: ['mouse', 'keyboard', 'headset'], title: 'Onboard memory', keys: ['onboard.enabled'], params: { default: boolP('Default state.') },
  build: (p) => [toggle('device.onboardMemory', '', 'onboard.enabled', 'Use onboard memory', 'Device', 30, bool(p, 'default', false), 'Keep the settings in the device so they apply on any computer, without Periphy running.')]
}));

add(T({
  id: 'device.onboardProfiles', area: 'device', categories: ['mouse', 'keyboard'], title: 'Onboard profiles', keys: ['onboard.profile'], params: { slots: numP('Number of onboard slots.', 1, 16, true) },
  build: (p) => [mk('device.onboardProfiles', '', { key: 'onboard.profile', label: 'Active onboard profile', group: 'Device', kind: 'select', options: Array.from({ length: num(p, 'slots', 5) }, (_, i) => ({ value: i + 1, label: `Slot ${i + 1}` })), default: 1, order: 31, description: 'Which hardware profile slot the device uses.' })]
}));

export const FEATURE_TEMPLATES: readonly FeatureTemplate[] = list;
