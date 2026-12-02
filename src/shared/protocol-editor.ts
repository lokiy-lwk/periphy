// Shared contract for the developer protocol editor (Tools -> Protocol editor).
// Main parses and encodes only: no HID access, no filesystem path input and no code execution.

/** Largest protocol document the editor accepts (UTF-8 bytes). */
export const PROTOCOL_JSON_MAX_BYTES = 1024 * 1024;
/** Largest JSON value the preview accepts for one setting. */
export const PROTOCOL_VALUE_MAX_BYTES = 64 * 1024;
/** Largest report length the preview will encode; protects against absurd protocol lengths. */
export const PROTOCOL_PREVIEW_MAX_REPORT_BYTES = 8192;
/** Longest accepted setting key, so a pasted document cannot bloat IPC payloads. */
export const PROTOCOL_SETTING_KEY_MAX_LENGTH = 200;

export type ProtocolIssueSeverity = 'error' | 'warning';

export interface ProtocolIssue {
  severity: ProtocolIssueSeverity;
  /** Intrinsic location such as "JSON", "document", "settings[2] (sidetone)". */
  where: string;
  message: string;
}

export interface ProtocolDefinitionSummary {
  id: string;
  name: string;
  model: string;
  source: string;
  reportId: number | null;
  reportLength: number | null;
  method: string | null;
  settingCount: number;
  queryCount: number;
  parserCount: number;
}

export interface ProtocolSettingSummary {
  key: string;
  label: string;
  group: string;
  kind: string;
  inferred: boolean;
  stubbed: boolean;
  hasWrite: boolean;
  /** JSON-serialisable default; absent when the protocol omits it (feature templates may supply it). */
  default?: unknown;
}

export interface ProtocolValidateResult {
  /** True when no error-severity issue was found. Warnings do not affect it. */
  ok: boolean;
  issues: ProtocolIssue[];
  definition: ProtocolDefinitionSummary | null;
  settings: ProtocolSettingSummary[];
}

export interface ProtocolPreviewRequest {
  json: string;
  setting: string;
  /** JSON encoding of the value. Empty/blank uses the setting default. */
  value: string;
}

export interface ProtocolFramePreview {
  method: 'output' | 'feature';
  /** Report ID prepended by frame(). */
  reportId: number;
  /** Payload length reported by the engine, excluding the report ID. */
  reportLength: number;
  /** Complete report length including the report ID. */
  totalLength: number;
  /** Complete report bytes including the report ID. */
  bytes: number[];
  hex: string;
  /** True when the setting is marked inferred (experimental writes). */
  inferred: boolean;
}

export interface ProtocolPreviewResult {
  /** True when no error-severity issue was found and the preview was attempted. */
  ok: boolean;
  issues: ProtocolIssue[];
  frames: ProtocolFramePreview[];
  /** True when the blank value field fell back to the setting default. */
  usedDefault: boolean;
}

export interface ProtocolExample {
  name: string;
  json: string;
}

const UTF8 = new TextEncoder();

/** UTF-8 size used by both the main-side limit check and the renderer counter. */
export function utf8ByteLength(text: string): number {
  return UTF8.encode(text).length;
}
