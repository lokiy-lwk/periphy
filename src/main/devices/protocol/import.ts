// Loads protocol files in any supported format and converts them to
// tonedeck.protocol/1. Supported inputs:
//   - tonedeck.protocol/1 (native)
//   - "<name>-protocol/1" analysis spec format, e.g. gg-analysis/nova3x-protocol.json or
//     razer-analysis/kraken-v3-pro-protocol.json (same layout: device + commands[])
//
// Confidence handling for nova3x-protocol/1:
//   * "bytes": null                      -> setting/action is shown but stubbed (no known command)
//   * confidence contains "inferred"     -> marked inferred: only sent in Experimental mode
//   * confidence "external..."           -> opcodes from a public third-party project (HeadsetControl),
//                                           not observed in GG: also treated as inferred (experimental).
import type { EqCapabilities, FilterType, SettingOption } from '../../../shared/types';
import { defaultEqBands, validateReportOverrides } from './engine';
import {
  PROTOCOL_SCHEMA, type ByteToken, type EqFieldEncoding, type ProtocolAction, type ProtocolDefinition,
  type ProtocolSetting, type ReportParser, type WriteSpec
} from './schema';

/* ---------- nova3x-protocol/1 shapes (only the parts we consume) ---------- */
interface N3Param {
  name: string;
  type: string;
  min?: number;
  max?: number;
  default?: number;
  enum?: number[] | Record<string, string>;
  length?: number;
  item?: Array<{ name: string; type: string; enum?: Record<string, string>; min?: number; max?: number; minDb?: number; maxDb?: number; stepDb?: number; disabledValue?: number; default?: number; encoding?: string }>;
  notes?: string;
}
interface N3Field { name: string; offset: number; type: string; expect?: number; map?: Record<string, string>; range?: number[] }
interface N3Command {
  name: string;
  kind: 'query' | 'set' | 'commit' | 'action';
  reportId?: number;
  bytes: Array<number | string> | null;
  params?: N3Param[];
  response?: { minLength?: number; fields: N3Field[] };
  followWith?: string;
  ggSetting?: string;
  defaults?: { frequencies?: number[]; filterType?: number; gain?: number; qFactor?: number };
  confidence?: string;
  notes?: string;
  evidence?: string[] | string;
}
interface N3Spec {
  schema: string;
  device: {
    name: string;
    vendorId: number;
    endpoints: Array<{ role: string; gg_name?: string; productId: number }>;
    hidInterface: {
      openOn?: string; usagePage?: number; usage?: number; interfaceNumber?: number; reportId?: number;
      outputReportLength?: number; inputReportLength?: number; featureReportLength?: number;
      /** Optional: "output" (default) or "feature" reports for commands. */
      method?: 'output' | 'feature';
    };
    otherHidInterfaces?: Array<{ usagePageHex?: string; usagePage?: number; purpose?: string; doNotWrite?: boolean }>;
    transport?: { write?: string; read?: string; checksum?: { type: 'xor' | 'sum8'; from: number; to: number; at: number } };
  };
  commands: N3Command[];
  events?: unknown[];
}

/** UI metadata for known settings (labels are ours; groups follow ui-spec "Audio"/"Settings" tabs). */
interface KnownMeta {
  key: string; label: string; group: string; order: number; unit?: string; description?: string;
  /** Overrides for settings whose UI semantics differ from the raw parameter. */
  kind?: 'toggle'; default?: boolean; transform?: import('./schema').Transform;
  scope?: 'global'; noLiveDeploy?: boolean; hidden?: boolean; confirmOnSave?: string;
}
// Labels and descriptions are our own wording; behaviour follows ui-spec.md section 3.
const KNOWN: Record<string, KnownMeta> = {
  setMicVolume: { key: 'micVolume', label: 'Mic volume', group: 'Microphone', order: 10, description: 'Input level of the boom microphone.' },
  setSidetone: { key: 'sidetone', label: 'Sidetone', group: 'Microphone', order: 20, description: 'How much of your own voice is played back in the ear cups.' },
  setInactivityTimer: { key: 'inactivityTimer', label: 'Power off after inactivity', group: 'Power', order: 10, description: 'The headset switches itself off after this long without audio.' },
  setParametricEq: { key: 'eq', label: '2.4 GHz', group: 'Equalizer', order: 10 },
  setVolumeLimiter: { key: 'volumeLimiter', label: 'Volume limiter', group: 'Audio', order: 10, description: 'Keeps the maximum output level down. Turning it off lets the headset play much louder.' },
  setAudioMode: { key: 'audioMode', label: 'Active EQ slot', group: 'Equalizer', order: 5, hidden: true },
  setRangeExtend: {
    key: 'extendedRange', label: 'Extended range', group: 'Wireless', order: 10, kind: 'toggle', default: false,
    // device value is sample_rate: 0 = extended range on, 1 = off (ui-spec 3.9)
    transform: { type: 'bool', true: 0, false: 1 }, scope: 'global', noLiveDeploy: true,
    description: 'Trades microphone quality for less interference and a longer wireless range. Shared by all profiles.',
    confirmOnSave: 'Changing extended range restarts the headset. It will power-cycle after the settings are saved.'
  }
};

const FILTER_NAMES: Record<string, FilterType> = {
  peaking: 'peaking', peakingeq: 'peaking', lowpass: 'lowPass', highpass: 'highPass',
  lowshelf: 'lowShelf', lowshelving: 'lowShelf', highshelf: 'highShelf', highshelving: 'highShelf', notch: 'notch', notchfilter: 'notch'
};

// Per coordinator guidance: opcodes sourced externally (HeadsetControl) were not observed in GG,
// so they are treated like inferred ones and every HID write stays behind Experimental mode.
const isInferred = (c?: string) => !c || /inferred|external|unknown/i.test(c);
const evidenceText = (e?: string[] | string) => (Array.isArray(e) ? e.join('; ') : e);

/** Replace "{param}" placeholders by our "{value}" token and drop the leading report-ID byte. */
function convertBytes(bytes: Array<number | string>, reportId: number): ByteToken[] {
  const toks = bytes.map((b) => (typeof b === 'string' && /^\{[^}]*\}$/.test(b) ? (/bands/.test(b) ? '{eq}' : '{value}') : b));
  if (toks.length && Number(toks[0]) === reportId) toks.shift();
  return toks;
}

function eqEncodingFrom(p: N3Param): { enc: ProtocolSetting['eqEncoding']; caps: Partial<EqCapabilities> } {
  const band: EqFieldEncoding[] = [];
  const codes: Record<string, number> = {};
  const caps: Partial<EqCapabilities> = {};
  let disabledFrequency: number | undefined;
  for (const it of p.item ?? []) {
    const fmt = it.type === 'i8' ? 's8' : it.type === 'i16le' ? 's16le' : (it.type as EqFieldEncoding['format']);
    if (it.name === 'frequency') {
      band.push({ field: 'frequency', format: fmt, transform: { type: 'identity', clamp: [it.min ?? 20, it.max ?? 20000] } });
      caps.minFreq = it.min; caps.maxFreq = it.max;
      disabledFrequency = it.disabledValue;
    } else if (it.name === 'filterType') {
      band.push({ field: 'type', format: fmt });
      for (const [code, name] of Object.entries(it.enum ?? {})) {
        const t = FILTER_NAMES[name.toLowerCase().replace(/[^a-z]/g, '')];
        if (t) codes[t] = Number(code);
      }
      caps.filterTypes = Object.keys(codes) as FilterType[];
    } else if (it.name === 'gain') {
      const mult = /\*\s*10\b/.test(it.encoding ?? '') ? 10 : 1;
      band.push({ field: 'gain', format: fmt, transform: { type: 'scale', multiply: mult, clamp: [it.minDb ?? it.min ?? -12, it.maxDb ?? it.max ?? 12] } });
      caps.minGain = it.minDb ?? it.min; caps.maxGain = it.maxDb ?? it.max; caps.gainStep = it.stepDb ?? 0.1;
    } else if (it.name === 'qFactor' || it.name === 'q') {
      const mult = /\*\s*1000/.test(it.encoding ?? '') ? 1000 : /\*\s*100\b/.test(it.encoding ?? '') ? 100 : 1;
      band.push({ field: 'q', format: fmt, transform: { type: 'scale', multiply: mult, clamp: [it.min ?? 0.2, it.max ?? 10] } });
      caps.minQ = it.min; caps.maxQ = it.max; caps.defaultQ = it.default;
    }
  }
  return {
    enc: { band, filterTypeCodes: codes, bandCount: p.length, disabledBand: disabledFrequency !== undefined ? { frequency: disabledFrequency, gain: 0 } : undefined },
    caps
  };
}

export function convertVendorSpec(spec: N3Spec, sourceLabel: string): ProtocolDefinition {
  const hi = spec.device.hidInterface;
  const reportId = hi.reportId ?? 0;
  const tx = spec.device.endpoints.find((e) => e.role === hi.openOn) ?? spec.device.endpoints[0];
  const method: 'output' | 'feature' = hi.method ?? (/feature/i.test(spec.device.transport?.write ?? '') ? 'feature' : 'output');
  const reportLen = (method === 'feature' ? hi.featureReportLength : hi.outputReportLength) ?? hi.outputReportLength ?? 64;
  // Never open other vendor-defined collections (firmware update / debug channels).
  const deny = (spec.device.otherHidInterfaces ?? [])
    .map((o) => o.usagePage ?? (o.usagePageHex ? parseInt(o.usagePageHex, 16) : NaN))
    .filter((u) => Number.isFinite(u) && u >= 0xff00);
  const displayName = spec.device.name.replace(/^(SteelSeries|Razer)\s+/i, '');
  const model = displayName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const settings: ProtocolSetting[] = [];
  const parsers: ReportParser[] = [];
  const queries: ProtocolDefinition['queries'] = [];
  const actions: ProtocolAction[] = [];
  let commit: WriteSpec[] | undefined;
  let commitInferred = false;
  const notes: string[] = [];

  for (const c of spec.commands) {
    const inferred = isInferred(c.confidence);
    const writes: WriteSpec[] | undefined = c.bytes ? [{ bytes: convertBytes(c.bytes, reportId) }] : undefined;
    const evidence = [c.confidence, evidenceText(c.evidence)].filter(Boolean).join(' | ');

    if (c.kind === 'commit') {
      if (writes) { commit = writes; commitInferred = inferred; }
      continue;
    }
    if (c.kind === 'query') {
      if (!c.bytes || !c.response) { notes.push(`query ${c.name}: bytes unknown, not polled`); continue; }
      const echo = c.response.fields.find((f) => f.expect !== undefined);
      const parser: ReportParser = {
        id: c.name,
        inferred,
        match: echo ? [{ offset: echo.offset, value: echo.expect! }] : [],
        fields: []
      };
      for (const f of c.response.fields) {
        if (f.name === 'connection') {
          const offline = Object.entries(f.map ?? {}).find(([, v]) => /offline|not_connected/i.test(v))?.[0];
          parser.fields.push({ target: 'connected', offset: f.offset, map: offline ? { [offline]: false, '*': true } : undefined });
          parser.fields.push({ target: 'connection', offset: f.offset, map: offline ? { [offline]: 'offline', '*': 'wireless' } : undefined });
          parser.fields.push({ target: 'extra:connectionRaw', offset: f.offset });
        } else if (/battery/i.test(f.name)) {
          parser.fields.push({ target: 'battery', offset: f.offset });
        } else if (/charging/i.test(f.name)) {
          const on = Object.entries(f.map ?? {}).find(([, v]) => /^charging$/i.test(v))?.[0];
          parser.fields.push({ target: 'charging', offset: f.offset, map: on ? { [on]: true, '*': false } : undefined });
        } else if (f.expect === undefined) {
          parser.fields.push({ target: `extra:${f.name}`, offset: f.offset });
        }
      }
      parsers.push(parser);
      queries.push({ id: c.name, request: convertBytes(c.bytes, reportId), expect: [c.name], poll: true, inferred, lenient: true });
      continue;
    }
    if (c.kind === 'action') {
      actions.push({
        id: c.name, label: c.name === 'restoreFactorySettings' ? 'Factory reset' : c.name.replace(/([A-Z])/g, ' $1').replace(/^./, (x) => x.toUpperCase()).trim(),
        group: 'Device', write: writes ?? [], inferred: inferred || !writes,
        description: writes ? evidence : `Command bytes unknown (${c.confidence ?? 'unknown'}); not available yet.`
      });
      continue;
    }
    // kind === 'set'
    const meta = KNOWN[c.name] ?? { key: c.name.replace(/^set/, '').replace(/^./, (x) => x.toLowerCase()), label: c.name.replace(/^set/, ''), group: 'Advanced', order: 90 };
    const p = c.params?.[0];
    const base = {
      key: meta.key, label: meta.label, group: meta.group, order: meta.order, description: meta.description,
      write: writes, inferred: inferred || !writes, evidence,
      scope: meta.scope, noLiveDeploy: meta.noLiveDeploy, hidden: meta.hidden, confirmOnSave: meta.confirmOnSave
    };
    if (meta.kind === 'toggle') {
      settings.push({ ...base, kind: 'toggle', default: meta.default ?? false, write: writes?.map((w) => ({ ...w, transform: meta.transform ?? { type: 'bool' } })) });
      continue;
    }
    if (p?.type === 'array') {
      const { enc, caps } = eqEncodingFrom(p);
      const freqs = c.defaults?.frequencies ?? [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
      const q = c.defaults?.qFactor ?? caps.defaultQ ?? 1.414;
      const eq: EqCapabilities = {
        bandCount: p.length ?? freqs.length, minGain: caps.minGain ?? -12, maxGain: caps.maxGain ?? 12, gainStep: caps.gainStep ?? 0.1,
        minFreq: caps.minFreq ?? 20, maxFreq: caps.maxFreq ?? 20000, minQ: caps.minQ ?? 0.2, maxQ: caps.maxQ ?? 10,
        parametric: true, filterTypes: caps.filterTypes?.length ? caps.filterTypes : ['peaking'], defaultFrequencies: freqs, defaultQ: q
      };
      settings.push({ ...base, kind: 'eq', eq, eqEncoding: enc, default: { presetId: 'flat', name: 'Flat', bands: defaultEqBands(freqs, q) } });
      continue;
    }
    if (!p || p.type === 'bool') {
      settings.push({ ...base, kind: 'toggle', default: Boolean(p?.default ?? 0), write: writes?.map((w) => ({ ...w, transform: { type: 'bool' } })) });
      continue;
    }
    if (Array.isArray(p.enum)) {
      const options: SettingOption[] = p.enum.map((v) => ({
        value: v,
        label: meta.key === 'inactivityTimer'
          ? `${v === 0 ? 'Never' : v === 1 ? '1 minute' : `${v} minutes`}${v === p.default ? ' (default)' : ''}`
          : String(v)
      }));
      settings.push({ ...base, kind: 'select', options, default: p.default ?? p.enum[0] });
      continue;
    }
    if (p.enum && typeof p.enum === 'object') {
      const options: SettingOption[] = Object.entries(p.enum).map(([v, label]) => ({ value: Number(v), label }));
      settings.push({ ...base, kind: 'select', options, default: p.default ?? Number(options[0]?.value ?? 0) });
      continue;
    }
    const lo = p.min ?? 0, hi = p.max ?? 100;
    settings.push({
      ...base, kind: 'slider', min: lo, max: hi, step: 1, default: p.default ?? lo,
      write: writes?.map((w) => ({ ...w, transform: { type: 'identity', clamp: [lo, hi] } }))
    });
  }

  // The spec documents a separate Bluetooth EQ slot whose addressing is unknown.
  const eqSetting = settings.find((s) => s.kind === 'eq');
  if (eqSetting) {
    settings.push({
      ...eqSetting, key: 'eqBluetooth', label: 'Bluetooth', order: 20, write: undefined, inferred: true,
      description: 'Bluetooth EQ slot (parametric_eq_bt). How it is addressed over HID is unknown, so it is saved in the profile only.'
    });
  }

  return {
    schema: PROTOCOL_SCHEMA,
    id: tx.gg_name ?? model,
    name: displayName,
    model,
    category: 'headset',
    imageKey: 'headset-over-ear',
    vendorId: spec.device.vendorId,
    productIds: [tx.productId],
    source: sourceLabel,
    transport: {
      interface: hi.interfaceNumber, usagePage: hi.usagePage, usage: hi.usage,
      reportId, reportLength: reportLen - 1, method, responseTimeoutMs: 600, writeGapMs: 15,
      denyUsagePages: deny.filter((u) => u !== hi.usagePage),
      checksum: spec.device.transport?.checksum
    },
    settings, queries, parsers, actions, commit, commitInferred, notes
  };
}

export function loadProtocolJson(json: unknown, sourceLabel: string): ProtocolDefinition {
  const o = json as { schema?: string };
  if (o?.schema === PROTOCOL_SCHEMA) {
    const def = { ...(json as ProtocolDefinition), source: (json as ProtocolDefinition).source ?? sourceLabel };
    const problems = validateReportOverrides(def);
    if (problems.length) throw new Error(`invalid report overrides: ${problems.join('; ')}`);
    return def;
  }
  const ci = (json as { device?: { controlInterface?: { kind?: string } } })?.device?.controlInterface;
  if (ci?.kind && /serial/i.test(ci.kind)) throw new Error('serial protocol: handled by its dedicated serial driver, not the HID engine');
  if (typeof o?.schema === 'string' && /-protocol\/1$/.test(o.schema)) return convertVendorSpec(json as N3Spec, sourceLabel);
  throw new Error(`unsupported protocol schema "${String(o?.schema)}"`);
}
