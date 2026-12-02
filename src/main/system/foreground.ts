// Foreground application watcher (Windows). Polls the foreground window,
// resolves its process image name, and emits when it changes.
import { basename } from 'node:path';
import type { ForegroundInfo } from '../../shared/types';
import { Emitter } from '../devices/driver';
import { isBadHandle, utf16, win32 } from './win32';

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

export function readForeground(): ForegroundInfo {
  const w = win32();
  if (!w) return { exe: null, pid: null, title: null, method: 'unsupported' };
  try {
    const hwnd = w.GetForegroundWindow();
    if (isBadHandle(hwnd)) return { exe: null, pid: null, title: null, method: 'win32' };
    const pidOut = [0];
    w.GetWindowThreadProcessId(hwnd, pidOut);
    const pid = pidOut[0] as number;
    const tbuf = Buffer.alloc(512);
    const tlen = w.GetWindowTextW(hwnd, tbuf, 256) as number;
    const title = utf16(tbuf, tlen);
    let exe: string | null = null;
    const h = w.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (!isBadHandle(h)) {
      try {
        const buf = Buffer.alloc(2048);
        const size = [1024];
        if (w.QueryFullProcessImageNameW(h, 0, buf, size)) exe = basename(utf16(buf, size[0] as number)).toLowerCase();
      } finally {
        w.CloseHandle(h);
      }
    }
    return { exe, pid, title, method: 'win32' };
  } catch {
    return { exe: null, pid: null, title: null, method: 'error' };
  }
}

export class ForegroundWatcher {
  readonly changes = new Emitter<ForegroundInfo>();
  private timer: NodeJS.Timeout | null = null;
  private last: ForegroundInfo = { exe: null, pid: null, title: null, method: 'unsupported' };

  constructor(private intervalMs = 1000) {}

  current(): ForegroundInfo { return this.last; }

  start(): void {
    if (this.timer || process.platform !== 'win32') return;
    this.timer = setInterval(() => this.poll(), this.intervalMs);
    this.poll();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private poll(): void {
    const fg = readForeground();
    if (fg.exe !== this.last.exe || fg.pid !== this.last.pid) {
      this.last = fg;
      this.changes.emit(fg);
    } else {
      this.last = fg;
    }
  }
}
