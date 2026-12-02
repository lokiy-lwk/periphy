// Minimal Win32 bindings through koffi (prebuilt FFI, no compiler needed).
// Used for foreground-process detection, read-only HID capability queries and feature reports
// that node-hid's Windows backend mis-sizes (see devices/sinowealth/link.ts).
/* eslint-disable @typescript-eslint/no-explicit-any */

type Fn = (...args: any[]) => any;
export interface Win32 {
  GetForegroundWindow: Fn;
  GetWindowThreadProcessId: Fn;
  GetWindowTextW: Fn;
  OpenProcess: Fn;
  QueryFullProcessImageNameW: Fn;
  CloseHandle: Fn;
  CreateFileW: Fn;
  HidD_GetPreparsedData: Fn;
  HidD_FreePreparsedData: Fn;
  HidP_GetCaps: Fn;
  HidP_GetValueCaps: Fn;
  HidP_GetButtonCaps: Fn;
  HidP_GetLinkCollectionNodes: Fn;
  HidD_GetProductString: Fn;
  HidD_GetFeature: Fn;
  HidD_SetFeature: Fn;
}

let cached: Win32 | null | undefined;
let error: string | null = null;

export function win32(): Win32 | null {
  if (cached !== undefined) return cached;
  if (process.platform !== 'win32') { cached = null; error = 'not Windows'; return null; }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const kernel32 = koffi.load('kernel32.dll');
    const hid = koffi.load('hid.dll');
    cached = {
      GetForegroundWindow: user32.func('intptr __stdcall GetForegroundWindow()'),
      GetWindowThreadProcessId: user32.func('uint32 __stdcall GetWindowThreadProcessId(intptr hWnd, _Out_ uint32 *pid)'),
      GetWindowTextW: user32.func('int __stdcall GetWindowTextW(intptr hWnd, void *buf, int max)'),
      OpenProcess: kernel32.func('intptr __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)'),
      QueryFullProcessImageNameW: kernel32.func('bool __stdcall QueryFullProcessImageNameW(intptr h, uint32 flags, void *buf, _Inout_ uint32 *size)'),
      CloseHandle: kernel32.func('bool __stdcall CloseHandle(intptr h)'),
      CreateFileW: kernel32.func('intptr __stdcall CreateFileW(str16 name, uint32 access, uint32 share, void *sa, uint32 disp, uint32 flags, intptr tmpl)'),
      HidD_GetPreparsedData: hid.func('bool __stdcall HidD_GetPreparsedData(intptr h, _Out_ intptr *pp)'),
      HidD_FreePreparsedData: hid.func('bool __stdcall HidD_FreePreparsedData(intptr pp)'),
      HidP_GetCaps: hid.func('long __stdcall HidP_GetCaps(intptr pp, void *caps)'),
      HidP_GetValueCaps: hid.func('long __stdcall HidP_GetValueCaps(int type, void *caps, _Inout_ uint16 *len, intptr pp)'),
      HidP_GetButtonCaps: hid.func('long __stdcall HidP_GetButtonCaps(int type, void *caps, _Inout_ uint16 *len, intptr pp)'),
      HidP_GetLinkCollectionNodes: hid.func('long __stdcall HidP_GetLinkCollectionNodes(void *nodes, _Inout_ uint32 *len, intptr pp)'),
      HidD_GetProductString: hid.func('bool __stdcall HidD_GetProductString(intptr h, void *buf, uint32 len)'),
      HidD_GetFeature: hid.func('bool __stdcall HidD_GetFeature(intptr h, _Inout_ uint8 *buf, uint32 len)'),
      HidD_SetFeature: hid.func('bool __stdcall HidD_SetFeature(intptr h, uint8 *buf, uint32 len)')
    };
  } catch (e) {
    cached = null;
    error = (e as Error).message;
  }
  return cached;
}

export function win32Error(): string | null {
  win32();
  return error;
}

export function isBadHandle(h: unknown): boolean {
  const n = typeof h === 'bigint' ? Number(h) : Number(h);
  return !n || n === -1;
}

export function utf16(buf: Buffer, chars?: number): string {
  const s = buf.toString('utf16le', 0, chars !== undefined ? chars * 2 : buf.length);
  const z = s.indexOf('\0');
  return z >= 0 ? s.slice(0, z) : s;
}
