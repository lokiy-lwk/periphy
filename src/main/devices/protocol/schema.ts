// Periphy protocol definition format ("tonedeck.protocol/1").
//
// A protocol file describes, purely as data, how to talk to one HID device:
// which interface to open, how each setting is encoded into an output/feature
// report, how status replies and unsolicited input reports are decoded.
// The generic JsonHidDriver executes these definitions; no device-specific
// code is needed for devices whose protocol fits this model.
//
// Spec files produced by the analysis (e.g. gg-analysis/nova3x-protocol.json)
// are converted into this format by src/main/devices/protocol/import.ts.

import type {
  ColorZonesCapabilities, ControlKind, DeviceCategory, DeviceImageKey, DpiCapabilities, EqCapabilities, KeymapCapabilities, SettingOption, SettingValue
} from '../../../shared/types';

export const PROTOCOL_SCHEMA = 'tonedeck.protocol/1';

/** A byte template token:
 *  - number (0..255) or hex string ("0x06")
 *  - "{value}" scalar value after transform, 1 byte
 *  - "{value:u16le}" / "{value:u16be}" / "{value:s8}" / "{value:u8}"
 *  - "{rgb}" a "#rrggbb" colour as three bytes (R, G, B)
 *  - "{eq}" expands to the encoded EQ band list (see EqEncoding)
 *  - "{param:NAME}" a value from WriteSpec.params */
export type ByteToken = number | string;

/** Every transform may clamp its input (semantic value) to [min, max] before converting. */
export type Transform = TransformBase & { clamp?: [number, number] };
type TransformBase =
  | { type: 'identity' }
  | { type: 'linear'; inMin: number; inMax: number; outMin: number; outMax: number; round?: 'round' | 'floor' | 'ceil' }
  | { type: 'scale'; multiply?: number; add?: number; round?: 'round' | 'floor' | 'ceil' }
  | { type: 'map'; map: Record<string, number> }
  | { type: 'bool'; true?: number; false?: number }
  | { type: 'invert'; max: number };

export interface WriteSpec {
  bytes: ByteToken[];
  transform?: Transform;
  params?: Record<string, number>;
  /** Only send when the value equals one of these (lets one setting pick between commands). */
  when?: Array<string | number | boolean>;
  /** Report type override for this write. */
  method?: 'output' | 'feature';
  /** HID report ID for this write (0-255). Defaults to transport.reportId. */
  reportId?: number;
  /** Payload length for this write, excluding the report ID. Defaults to transport.reportLength. */
  reportLength?: number;
}

export interface EqFieldEncoding {
  field: 'gain' | 'frequency' | 'q' | 'type' | 'enabled';
  format: 'u8' | 's8' | 'u16le' | 'u16be' | 's16le' | 's16be';
  transform?: Transform;
}

export interface EqEncoding {
  /** Per-band layout repeated bandCount times. */
  band: EqFieldEncoding[];
  /** Map filter type names to raw codes. */
  filterTypeCodes?: Record<string, number>;
  /** Field overrides used when a band is disabled (e.g. frequency 20001, gain 0). */
  disabledBand?: Partial<Pick<import('../../../shared/types').EqBand, 'frequency' | 'gain' | 'q' | 'type'>>;
  /** Required band count; shorter lists are padded with disabled bands. */
  bandCount?: number;
}

export interface ProtocolSetting {
  key: string;
  label: string;
  group: string;
  kind: ControlKind;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: SettingOption[];
  default: SettingValue;
  description?: string;
  order?: number;
  eq?: EqCapabilities;
  eqEncoding?: EqEncoding;
  /** One or more report writes. Empty/missing = no known command (setting is stubbed). */
  write?: WriteSpec[];
  /** Mark the encoding as inferred (not confirmed by evidence). */
  inferred?: boolean;
  /** Needs a virtual audio driver; never sent to hardware. */
  stubbed?: boolean;
  /** Where the spec documented this setting (for traceability). */
  evidence?: string;
  scope?: 'profile' | 'global' | 'device';
  noLiveDeploy?: boolean;
  hidden?: boolean;
  confirmOnSave?: string;
  /** Set by feature templates (never in protocol.json): i18n keys, template id and structured-control capabilities. */
  labelKey?: string;
  descriptionKey?: string;
  feature?: string;
  dpi?: DpiCapabilities;
  zones?: ColorZonesCapabilities;
  keymap?: KeymapCapabilities;
}

export type FieldTarget =
  | 'battery' | 'charging' | 'connected' | 'connection'
  | `extra:${string}` | `setting:${string}`;

export interface FieldSpec {
  target: FieldTarget;
  offset: number;
  format?: 'u8' | 's8' | 'u16le' | 'u16be';
  mask?: number;
  shift?: number;
  transform?: Transform;
  /** Raw value -> semantic value (string/number/bool). Key "*" is the fallback. */
  map?: Record<string, string | number | boolean>;
}

export interface ReportParser {
  id: string;
  /** All must match for the parser to apply. Offsets are into the report payload (report ID stripped). */
  match: Array<{ offset: number; value: number; mask?: number }>;
  fields: FieldSpec[];
  inferred?: boolean;
}

export interface ProtocolQuery {
  id: string;
  request: ByteToken[];
  method?: 'output' | 'feature';
  /** HID report ID for the request, or the input report ID to match when input is true.
   *  Defaults to transport.reportId; input queries must set it explicitly. */
  reportId?: number;
  /** Payload length for this query, excluding the report ID. Defaults to transport.reportLength.
   *  For input queries this is the expected payload length of the matched input report. */
  reportLength?: number;
  /** Parser id(s) expected to decode the response. */
  expect: string[];
  /** Poll this query periodically (with the app's status poll, every few seconds). */
  poll?: boolean;
  /** Poll this query every second: for state the user changes on the device itself (DPI button). */
  watch?: boolean;
  /** Wait for an incoming input report instead of writing a request. The report must start
   *  with reportId and be reportLength + 1 bytes long (or reportLength bytes when reportId is 0);
   *  request must be empty. Parser offsets index the payload with the input report ID stripped. */
  input?: boolean;
  /** Read a feature report instead of waiting for an input report. */
  readFeature?: boolean;
  /** If the first report after the request does not satisfy the parser's match rules,
   *  decode it with the first expected parser anyway (used when the echo byte is only inferred). */
  lenient?: boolean;
  inferred?: boolean;
  /** Where the request is documented (for traceability). */
  evidence?: string;
}

export interface ProtocolAction {
  id: string;
  label: string;
  group?: string;
  write: WriteSpec[];
  inferred?: boolean;
  description?: string;
}

/** Checksum written into every framed payload. Offsets index the payload (report ID excluded).
 *  `to: -1` and `at: -1` are variable positions resolved against the bytes the write/query
 *  template actually produces, before padding:
 *    - to: -1  -> the last template byte (payload.length - 1)
 *    - at: -1  -> the byte after the last template byte (payload.length)
 *  CRC fields are only valid for crc8/crc16; xor/sum8 must not set them.
 *  crc16 is stored at `at` in `endian` byte order (default little-endian). */
export interface ChecksumSpec {
  type: 'xor' | 'sum8' | 'crc8' | 'crc16';
  from: number;
  to: number;
  at: number;
  /** CRC polynomial in canonical (MSB-first) form: 0x07 for CRC-8, 0x1021 for CRC-16/CCITT. */
  poly?: number;
  /** Initial register value: 0xFF for the EPOS CRC-8, 0xFFFF for CRC-16/CCITT-FALSE. */
  init?: number;
  /** Reflect input bytes (low bit first) before the MSB-first CRC loop. */
  refin?: boolean;
  /** Reflect the final CRC value. */
  refout?: boolean;
  /** XORed into the final CRC value. */
  xorOut?: number;
  /** Byte order of a crc16 value. Default 'le'. */
  endian?: 'le' | 'be';
}

export interface TransportSpec {
  /** USB interface number (MI_xx) to open. */
  interface?: number;
  usagePage?: number;
  usage?: number;
  /** Payload length excluding report ID. */
  reportLength: number;
  reportId: number;
  padByte?: number;
  method: 'output' | 'feature';
  responseTimeoutMs?: number;
  /** Minimum gap between writes (ms). */
  writeGapMs?: number;
  /** Usage pages the driver must never open (safety rail). */
  denyUsagePages?: number[];
  /** Optional checksum written into every framed payload (offsets index the payload, report ID excluded).
   *  e.g. Razer-style: { type: 'xor', from: 2, to: 87, at: 88 } */
  checksum?: ChecksumSpec;
}

/** One step of the connect-time handshake (see ProtocolDefinition.handshake). */
export interface HandshakeWriteStep {
  kind: 'write';
  bytes: ByteToken[];
  method?: 'output' | 'feature';
  reportId?: number;
  reportLength?: number;
  description?: string;
}

/** Wait for an incoming report whose parser matches one of `expect`.
 *  Must directly follow a `write` step; the wait is registered before that write is sent.
 *  `reportId`/`reportLength` optionally constrain the raw reply report as well. */
export interface HandshakeWaitStep {
  kind: 'wait';
  expect: string[];
  /** HID report ID the reply must carry. Defaults to transport.reportId when reportLength is set. */
  reportId?: number;
  /** Payload length of the reply, excluding the report ID. Defaults to transport.reportLength. */
  reportLength?: number;
  timeoutMs?: number;
  description?: string;
}

/** Pause between steps. */
export interface HandshakeDelayStep {
  kind: 'delay';
  ms: number;
  description?: string;
}

/** Send an optional feature request, then read a feature report and decode it. */
export interface HandshakeReadFeatureStep {
  kind: 'readFeature';
  bytes?: ByteToken[];
  reportId?: number;
  reportLength?: number;
  /** Parser id(s) the read report must decode with. Omit to accept any report. */
  expect?: string[];
  timeoutMs?: number;
  description?: string;
}

export type HandshakeStep = HandshakeWriteStep | HandshakeWaitStep | HandshakeDelayStep | HandshakeReadFeatureStep;

export interface ProtocolDefinition {
  schema: typeof PROTOCOL_SCHEMA;
  id: string;
  name: string;
  /** Profile/model key. */
  model: string;
  /** Device category (default 'headset'). */
  category?: DeviceCategory;
  /** Illustration key (default: the category's default). */
  imageKey?: DeviceImageKey;
  vendorId: number;
  productIds: number[];
  source: string;
  transport: TransportSpec;
  settings: ProtocolSetting[];
  queries: ProtocolQuery[];
  parsers: ReportParser[];
  actions?: ProtocolAction[];
  /** Ordered steps run once on connect before any query (e.g. a Poly HELLO session). */
  handshake?: HandshakeStep[];
  /** Write after each setting change (e.g. "save to flash"). */
  commit?: WriteSpec[];
  commitInferred?: boolean;
  notes?: string[];
}
