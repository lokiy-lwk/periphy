// Executes a protocol's connect-time handshake (ProtocolDefinition.handshake).
//
// The sequence is plain data: write a report, wait for a parser-matched reply,
// delay, or read a feature report. All I/O is injected, so the ordering,
// timeout and abort behaviour is unit-testable without a HID device. Framing
// and validation live in engine.ts (encodeHandshakeStep / validateHandshake).

import type { EncodedWrite } from './engine';
import { encodeHandshakeStep } from './engine';
import type { ProtocolDefinition } from './schema';

export interface HandshakeIO {
  send(write: EncodedWrite): Promise<void>;
  /** Wait for an incoming report that one of `expect` decodes within timeoutMs, optionally
   *  constrained to a raw report ID and payload length. */
  wait(expect: string[], timeoutMs: number, signal: AbortSignal, report?: { reportId?: number; reportLength?: number }): Promise<boolean>;
  /** Read a feature report, feed it through the decode pipeline and report whether one of
   *  `expect` matched (true when expect is empty and the read produced any report). */
  readFeature(reportId: number, reportLength: number, expect: string[], timeoutMs: number, signal: AbortSignal): Promise<boolean>;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

export interface HandshakeResult {
  ok: boolean;
  /** Number of steps that ran, including the failing one. */
  steps: number;
  /** Index of the step that failed, when ok is false and the run was not aborted. */
  failedStep?: number;
  /** Why the handshake stopped. */
  error?: string;
  /** True when an external abort (disconnect) stopped the sequence. */
  aborted?: boolean;
}

/** Run the handshake in order. A failed write, timeout or unmatched read aborts the remaining
 *  steps (later steps depend on the session the earlier ones open) and is reported. */
export async function runHandshake(def: ProtocolDefinition, io: HandshakeIO, signal?: AbortSignal): Promise<HandshakeResult> {
  const steps = def.handshake ?? [];
  if (!steps.length) return { ok: true, steps: 0 };
  if (signal?.aborted) return { ok: false, steps: 0, aborted: true };

  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  let ran = 0;

  const timeoutOf = (stepTimeout: number | undefined) => stepTimeout ?? def.transport.responseTimeoutMs ?? 500;
  const fail = (index: number, error: string): HandshakeResult => ({ ok: false, steps: ran, failedStep: index, error });

  try {
    for (let i = 0; i < steps.length; i++) {
      if (ctl.signal.aborted) return { ok: false, steps: ran, aborted: true };
      const step = steps[i];
      ran = i + 1;

      if (step.kind === 'delay') {
        await io.sleep(step.ms, ctl.signal);
        continue;
      }

      if (step.kind === 'write') {
        const write = encodeHandshakeStep(def, step);
        if (!write) return fail(i, 'write step produced no report');
        const next = steps[i + 1];
        const waitStep = next?.kind === 'wait' ? next : null;
        const wait = waitStep
          ? io.wait(waitStep.expect, timeoutOf(waitStep.timeoutMs), ctl.signal, { reportId: waitStep.reportId, reportLength: waitStep.reportLength })
          : null;
        try {
          await io.send(write);
        } catch (e) {
          ctl.abort();
          return fail(i, `write failed: ${e instanceof Error ? e.message : String(e)}`);
        }
        if (wait && waitStep) {
          const matched = await wait;
          i += 1;
          ran = i + 1;
          if (ctl.signal.aborted) return { ok: false, steps: ran, aborted: true };
          if (!matched) return fail(i, `timed out after ${timeoutOf(waitStep.timeoutMs)} ms waiting for ${waitStep.expect.join(', ')}`);
        }
        continue;
      }

      if (step.kind === 'readFeature') {
        const reportId = step.reportId ?? def.transport.reportId;
        const reportLength = step.reportLength ?? def.transport.reportLength;
        const expect = step.expect ?? [];
        try {
          const write = encodeHandshakeStep(def, step);
          if (write) await io.send(write);
          const matched = await io.readFeature(reportId, reportLength, expect, timeoutOf(step.timeoutMs), ctl.signal);
          if (ctl.signal.aborted) return { ok: false, steps: ran, aborted: true };
          if (!matched) return fail(i, expect.length ? `feature report did not decode as ${expect.join(', ')}` : 'feature report read failed');
        } catch (e) {
          ctl.abort();
          return fail(i, `feature report read failed: ${e instanceof Error ? e.message : String(e)}`);
        }
        continue;
      }

      // Standalone wait steps are rejected by validateHandshake; never execute one in isolation.
      return fail(i, 'wait step must directly follow a write step');
    }
    if (ctl.signal.aborted) return { ok: false, steps: ran, aborted: true };
    return { ok: true, steps: ran };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}
