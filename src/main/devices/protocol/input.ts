// Input-report matching for protocol queries with `input: true`.
//
// Such a query does not write a request: it waits for a report the device pushes
// (or that was already buffered) and identifies it by HID report ID and wire length.
// Keeping this pure lets the engine and the HID driver share one rule and the tests
// exercise matching and timeouts without hardware.

import type { ProtocolDefinition, ProtocolQuery } from './schema';

/** True when `report` is the input report the query waits for.
 *  The wire length is reportLength + the report-ID byte (node-hid strips a zero report ID). */
export function matchesInputReport(def: ProtocolDefinition, query: ProtocolQuery, report: ArrayLike<number>): boolean {
  if (!query.input) return false;
  const reportId = query.reportId ?? def.transport.reportId;
  const payloadLength = query.reportLength ?? def.transport.reportLength;
  if (reportId === 0) return report.length === payloadLength;
  return report.length === payloadLength + 1 && report[0] === reportId;
}

interface InputWaiter {
  def: ProtocolDefinition;
  query: ProtocolQuery;
  resolve: (report: number[] | null) => void;
}

/** Buffers recently received reports and hands the matching one to an input query.
 *  Reports that arrive while a query waits resolve it immediately; older ones stay
 *  buffered so a query that starts just after a status report still sees it. */
export class InputReportQueue {
  private recent: number[][] = [];
  private waiters: InputWaiter[] = [];

  constructor(private readonly capacity = 8) {}

  /** Offer one received report. Returns true when a waiting input query consumed it. */
  push(report: ArrayLike<number>, def: ProtocolDefinition): boolean {
    const index = this.waiters.findIndex((w) => matchesInputReport(w.def, w.query, report));
    if (index >= 0) {
      const [waiter] = this.waiters.splice(index, 1);
      waiter.resolve(Array.from(report));
      return true;
    }
    this.recent.push(Array.from(report));
    if (this.recent.length > this.capacity) this.recent.shift();
    return false;
  }

  /** Take a buffered match, or wait up to `timeoutMs` for one. Resolves null on timeout. */
  takeOrWait(def: ProtocolDefinition, query: ProtocolQuery, timeoutMs: number): Promise<number[] | null> {
    if (!query.input) return Promise.resolve(null);
    for (let i = this.recent.length - 1; i >= 0; i--) {
      if (matchesInputReport(def, query, this.recent[i])) {
        const [report] = this.recent.splice(i, 1);
        return Promise.resolve(report);
      }
    }
    return new Promise((resolve) => {
      let timer: NodeJS.Timeout | undefined;
      const waiter: InputWaiter = {
        def,
        query,
        resolve: (report) => {
          clearTimeout(timer);
          resolve(report);
        }
      };
      timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        resolve(null);
      }, Math.max(0, timeoutMs));
      this.waiters.push(waiter);
    });
  }

  /** Drop buffered reports and fail pending waits (disconnect). */
  clear(): void {
    this.recent = [];
    for (const waiter of this.waiters.splice(0)) waiter.resolve(null);
  }
}
