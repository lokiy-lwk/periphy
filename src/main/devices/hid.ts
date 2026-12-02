// Lazy node-hid loader so the app still starts (with mock devices) if the
// native module fails to load.
//
// Every handle obtained through `HIDAsync.open` is instrumented here, at the one place all HID
// transports converge, so the optional session recorder sees out/feature/in reports without any
// driver having to know about it. Recording is a no-op (and allocates nothing) while capture is
// off, and a recording failure can never surface in a device read/write path.
import type * as NodeHid from 'node-hid';
import { hidCapture, recordHidReport, type ReportDirection } from '../system/hid-capture';

let mod: typeof NodeHid | null | undefined;
let loadError: string | null = null;

const INSTRUMENTED = Symbol('periphy.hid.instrumented');
const wrappedClasses = new WeakMap<object, object>();

type Handle = Record<PropertyKey, unknown>;

/** Copy a Buffer / Uint8Array / number[] into plain bytes without keeping a reference to the caller's buffer. */
function bytesOf(value: unknown): number[] | null {
  try {
    if (ArrayBuffer.isView(value)) {
      const view = value as ArrayBufferView;
      return Array.from(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
    }
    if (Array.isArray(value) && value.every((b) => typeof b === 'number')) return value.slice();
  } catch {
    /* detached or hostile buffer: nothing to record */
  }
  return null;
}

function recordBytes(direction: ReportDirection, deviceKey: string, deviceName: string, reportId: number, bytes: number[] | null): void {
  if (!hidCapture.isActive || !bytes || bytes.length === 0) return;
  try {
    recordHidReport(direction, reportId, bytes, deviceKey, deviceName);
  } catch {
    /* capture must never break a device path */
  }
}

function recordFrame(direction: ReportDirection, deviceKey: string, deviceName: string, reportId: number, value: unknown): void {
  if (!hidCapture.isActive) return;
  recordBytes(direction, deviceKey, deviceName, reportId, bytesOf(value));
}

/** Best-effort device identity for a handle path; the recorder redacts serial-like segments. */
export function hidIdentityFromPath(path: string): { key: string; name: string } {
  const win = /vid_([0-9a-f]{4})&pid_([0-9a-f]{4})/i.exec(path);
  if (win) {
    const key = `${win[1].toLowerCase()}:${win[2].toLowerCase()}`;
    return { key, name: `HID ${key}` };
  }
  const vidPid = /(?:^|[^0-9a-f])([0-9a-f]{4}):([0-9a-f]{4})(?:[^0-9a-f]|$)/i.exec(path);
  if (vidPid) {
    const key = `${vidPid[1].toLowerCase()}:${vidPid[2].toLowerCase()}`;
    return { key, name: `HID ${key}` };
  }
  return { key: path || 'unknown', name: 'HID device' };
}

/**
 * Wrap one HID handle so its reports reach the session recorder. `write`/`sendFeatureReport` are
 * recorded as out/feature, `read`/`getFeatureReport` results as in/feature, and `data` listeners as
 * in. Idempotent and safe on frozen/odd objects; always returns the same handle.
 */
export function instrumentHidHandle<T extends object>(handle: T, deviceKey: string, deviceName = deviceKey): T {
  if (!handle || typeof handle !== 'object') return handle;
  const target = handle as unknown as Handle;
  if (target[INSTRUMENTED]) return handle;
  try {
    Object.defineProperty(target, INSTRUMENTED, { value: true, enumerable: false });
  } catch {
    return handle;
  }

  try {
    const outbound = (method: 'write' | 'sendFeatureReport', direction: ReportDirection): void => {
      const original = target[method];
      if (typeof original !== 'function') return;
      target[method] = function (this: unknown, ...args: unknown[]) {
        const bytes = hidCapture.isActive ? bytesOf(args[0]) : null;
        recordBytes(direction, deviceKey, deviceName, bytes?.[0] ?? 0, bytes);
        return (original as (...a: unknown[]) => unknown).apply(this, args);
      };
    };

    const inbound = (method: 'read' | 'getFeatureReport', direction: ReportDirection, requestId: (args: unknown[]) => number): void => {
      const original = target[method];
      if (typeof original !== 'function') return;
      target[method] = function (this: unknown, ...args: unknown[]) {
        const result = (original as (...a: unknown[]) => unknown).apply(this, args);
        return Promise.resolve(result).then((value) => {
          if (value !== undefined && value !== null) recordFrame(direction, deviceKey, deviceName, requestId(args), value);
          return value;
        });
      };
    };

    outbound('write', 'out');
    outbound('sendFeatureReport', 'feature');
    inbound('read', 'in', () => 0);
    inbound('getFeatureReport', 'feature', (args) => (typeof args[0] === 'number' ? args[0] : 0));

    const originalOn = target.on;
    if (typeof originalOn === 'function') {
      target.on = function (this: unknown, event: unknown, listener: unknown) {
        if (event !== 'data' || typeof listener !== 'function') {
          return (originalOn as (...a: unknown[]) => unknown).apply(this, [event, listener]);
        }
        const wrapped = function (this: unknown, ...args: unknown[]) {
          recordFrame('in', deviceKey, deviceName, 0, args[0]);
          return (listener as (...a: unknown[]) => unknown).apply(this, args);
        };
        return (originalOn as (...a: unknown[]) => unknown).apply(this, [event, wrapped]);
      };
    }
  } catch {
    /* a handle that cannot be patched is still usable; capture must never break it */
  }
  return handle;
}

function instrumentModule(loaded: typeof NodeHid): typeof NodeHid {
  const hidAsync = loaded?.HIDAsync;
  if (typeof hidAsync !== 'function') return loaded;
  let classProxy = wrappedClasses.get(hidAsync);
  if (!classProxy) {
    classProxy = new Proxy(hidAsync, {
      get(target, prop, receiver) {
        if (prop === 'open') {
          return async (first: string | number, second?: number) => {
            // node-hid declares `open` as a static method; Reflect keeps both overloads reachable
            // without asserting a fabricated object shape at the call site.
            const open = Reflect.get(target, 'open') as (...args: unknown[]) => Promise<unknown>;
            const handle = second === undefined ? await open.call(target, first) : await open.call(target, first, second);
            if (!handle || typeof handle !== 'object') return handle;
            const path = typeof first === 'string' ? first : `${first}:${second}`;
            const identity = hidIdentityFromPath(path);
            return instrumentHidHandle(handle, identity.key, identity.name);
          };
        }
        return Reflect.get(target, prop, receiver);
      }
    });
    wrappedClasses.set(hidAsync, classProxy);
  }
  return new Proxy(loaded, {
    get(target, prop, receiver) {
      return prop === 'HIDAsync' ? classProxy : Reflect.get(target, prop, receiver);
    }
  }) as typeof NodeHid;
}

export function hidModule(): typeof NodeHid | null {
  if (mod !== undefined) return mod;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = instrumentModule(require('node-hid') as typeof NodeHid);
  } catch (e) {
    mod = null;
    loadError = (e as Error).message;
  }
  return mod;
}

export function hidLoadError(): string | null {
  hidModule();
  return loadError;
}
