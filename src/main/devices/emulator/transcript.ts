// Recording and assertion helpers for the emulator. Everything here is pure: no timers, no I/O.
import type { FrameByte, FrameExpectation, TranscriptEntry } from './types';

/** `5d b9 00` — lower-case hex, space separated. */
export function hexBytes(bytes: ArrayLike<number>): string {
  return Array.from(bytes, (b) => (b & 0xff).toString(16).padStart(2, '0')).join(' ');
}

/** Thrown when the recorded transcript does not match what the scenario or test expected. */
export class EmulatorAssertionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmulatorAssertionError';
  }
}

export function parseFrameBytes(bytes: readonly FrameByte[]): Array<number | null> {
  return bytes.map((b, i) => {
    if (b === null || b === '*') return null;
    if (typeof b === 'number') {
      if (!Number.isInteger(b) || b < 0 || b > 255) throw new Error(`frame byte [${i}]: ${b} is not 0-255`);
      return b;
    }
    const m = /^(?:0x)?([0-9a-f]{1,2})$/i.exec(b.trim());
    if (!m) throw new Error(`frame byte [${i}]: "${b}" is not a hex byte like "0x5d"`);
    return parseInt(m[1], 16);
  });
}

export function matcherMatchesBytes(entry: TranscriptEntry, bytes: readonly FrameByte[] | undefined): boolean {
  if (!bytes) return true;
  const expected = parseFrameBytes(bytes);
  if (expected.length > entry.bytes.length) return false;
  return expected.every((b, i) => b === null || entry.bytes[i] === b);
}

/** True when one recorded frame satisfies an expectation (all given fields must match). */
export function matchesExpectation(entry: TranscriptEntry, exp: FrameExpectation): boolean {
  if (exp.ok !== false && !entry.ok) return false;
  if (exp.ok === false && entry.ok) return false;
  if (exp.kind !== undefined && entry.kind !== exp.kind) return false;
  if (exp.direction !== undefined && entry.direction !== exp.direction) return false;
  if (exp.reportId !== undefined && entry.reportId !== exp.reportId) return false;
  if (exp.length !== undefined && entry.length !== exp.length) return false;
  if (exp.interface !== undefined && entry.interface !== exp.interface) return false;
  return matcherMatchesBytes(entry, exp.bytes);
}

function describeExpectation(exp: FrameExpectation): string {
  const parts = [
    exp.direction ?? '',
    exp.kind ?? 'any-report',
    exp.reportId !== undefined ? `id=0x${exp.reportId.toString(16)}` : '',
    exp.length !== undefined ? `len=${exp.length}` : '',
    exp.interface !== undefined ? `intf=${exp.interface}` : '',
    exp.ok === false ? 'expected-error' : '',
    exp.bytes ? `bytes ${exp.bytes.map((b) => (b === null || b === '*' ? '..' : String(b))).join(' ')}` : ''
  ].filter(Boolean);
  return parts.join(' ');
}

export { describeExpectation };

/** `out output id=0x5d len=17 intf=2  5d b9 ...` */
export function formatEntry(entry: TranscriptEntry): string {
  const status = entry.ok ? '' : ` ERROR: ${entry.error ?? 'failed'}`;
  return `#${entry.seq} ${entry.direction.padEnd(3)} ${entry.kind.padEnd(7)} id=0x${entry.reportId.toString(16)} len=${entry.length} intf=${entry.interface}  ${hexBytes(entry.bytes)}${status}`;
}

export function formatTranscript(entries: readonly TranscriptEntry[]): string {
  return entries.length ? entries.map(formatEntry).join('\n') : '(empty transcript)';
}

/** Assert one recorded frame matches kind/id/length/collection/bytes. Throws EmulatorAssertionError. */
export function assertFrame(entry: TranscriptEntry | undefined, exp: FrameExpectation, where = 'frame'): void {
  if (!entry) {
    throw new EmulatorAssertionError(`emulator: ${where} is missing (expected ${describeExpectation(exp)})`);
  }
  if (!matchesExpectation(entry, exp)) {
    throw new EmulatorAssertionError(
      `emulator: ${where} mismatch\n  expected: ${describeExpectation(exp)}\n  actual:   ${formatEntry(entry)}`
    );
  }
}

/** Assert an ordered frame list with no extra or missing entries. Throws EmulatorAssertionError. */
export function assertFrames(actual: readonly TranscriptEntry[], expected: readonly FrameExpectation[], label = 'transcript'): void {
  for (let i = 0; i < expected.length; i++) {
    if (!actual[i]) {
      throw new EmulatorAssertionError(
        `emulator: expected ${expected.length} frame(s), ${label} has ${actual.length}: missing #${i} (${describeExpectation(expected[i])})\n${formatTranscript(actual)}`
      );
    }
    if (!matchesExpectation(actual[i], expected[i])) {
      throw new EmulatorAssertionError(
        `emulator: ${label} mismatch at #${i}\n  expected: ${describeExpectation(expected[i])}\n  actual:   ${formatEntry(actual[i])}\n${formatTranscript(actual)}`
      );
    }
  }
  if (actual.length !== expected.length) {
    throw new EmulatorAssertionError(
      `emulator: expected ${expected.length} frame(s), ${label} has ${actual.length}: unexpected #${expected.length} ${formatEntry(actual[expected.length])}\n${formatTranscript(actual)}`
    );
  }
}

/** Recording surface shared by the device and its handles. */
export class Transcript {
  private readonly items: TranscriptEntry[] = [];

  push(entry: Omit<TranscriptEntry, 'seq'>): TranscriptEntry {
    const full: TranscriptEntry = { ...entry, seq: this.items.length };
    this.items.push(full);
    return full;
  }

  all(): readonly TranscriptEntry[] {
    return this.items;
  }

  /** Reports the driver sent (output and feature writes), successful or not. */
  writes(): TranscriptEntry[] {
    return this.items.filter((e) => e.direction === 'out');
  }

  /** Everything the driver received: feature reads and device-initiated input reports. */
  reads(): TranscriptEntry[] {
    return this.items.filter((e) => e.direction === 'in');
  }

  inputs(): TranscriptEntry[] {
    return this.items.filter((e) => e.kind === 'input');
  }

  errors(): TranscriptEntry[] {
    return this.items.filter((e) => !e.ok);
  }

  clear(): void {
    this.items.length = 0;
  }

  format(): string {
    return formatTranscript(this.items);
  }

  /** Assert every frame, in order, with no extra or missing entries. Throws EmulatorAssertionError. */
  assertFrames(expected: readonly FrameExpectation[]): void {
    assertFrames(this.items, expected);
  }
}
