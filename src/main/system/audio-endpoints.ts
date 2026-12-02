// Windows audio endpoint volume/mute through a long-running PowerShell helper
// (resources/audio-endpoints.ps1, Core Audio COM interop). Vendor-neutral:
// drivers find "their" endpoints by matching USB VID/PID in the endpoint's
// device path, falling back to the friendly name.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { AudioEndpoint } from '../../shared/types';
import { resourcePath } from '../paths';

type Pending = { resolve: (v: { ok: boolean; endpoints?: AudioEndpoint[]; error?: string }) => void };

class AudioEndpointService {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private queue: Pending[] = [];
  private ready: Promise<boolean> | null = null;
  private cache: { at: number; list: AudioEndpoint[] } | null = null;
  lastError: string | null = null;

  available(): boolean {
    return process.platform === 'win32' && existsSync(this.script());
  }

  private script(): string {
    return join(resourcePath(), 'audio-endpoints.ps1');
  }

  private start(): Promise<boolean> {
    if (this.ready) return this.ready;
    this.ready = new Promise<boolean>((resolveReady) => {
      if (!this.available()) { this.lastError = 'audio endpoint helper unavailable on this platform'; resolveReady(false); return; }
      const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.script()], { windowsHide: true });
      this.proc = p;
      let isReady = false;
      const rl = createInterface({ input: p.stdout });
      rl.on('line', (line) => {
        let msg: { ready?: boolean; ok?: boolean; endpoints?: AudioEndpoint[]; error?: string };
        try { msg = JSON.parse(line.replace(/^﻿/, '')); } catch { return; }
        if (msg.ready) { isReady = true; resolveReady(true); return; }
        this.queue.shift()?.resolve({ ok: !!msg.ok, endpoints: msg.endpoints, error: msg.error });
      });
      p.stderr.on('data', (d: Buffer) => { this.lastError = d.toString().slice(0, 400); });
      p.on('exit', () => {
        this.proc = null;
        this.ready = null;
        for (const q of this.queue.splice(0)) q.resolve({ ok: false, error: 'helper exited' });
        if (!isReady) resolveReady(false);
      });
      setTimeout(() => { if (!isReady) { this.lastError = 'helper start timeout'; resolveReady(false); } }, 20000);
    });
    return this.ready;
  }

  private async send(cmd: string): Promise<{ ok: boolean; endpoints?: AudioEndpoint[]; error?: string }> {
    if (!(await this.start()) || !this.proc) return { ok: false, error: this.lastError ?? 'helper not running' };
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), 8000);
      this.queue.push({ resolve: (v) => { clearTimeout(timer); resolve(v); } });
      this.proc!.stdin.write(`${cmd}\n`);
    });
  }

  async list(maxAgeMs = 2000): Promise<AudioEndpoint[]> {
    if (this.cache && Date.now() - this.cache.at < maxAgeMs) return this.cache.list;
    const r = await this.send('list');
    if (!r.ok) { this.lastError = r.error ?? 'list failed'; return this.cache?.list ?? []; }
    this.cache = { at: Date.now(), list: r.endpoints ?? [] };
    return this.cache.list;
  }

  async forUsbDevice(vendorId: number, productId: number, nameHint?: RegExp): Promise<AudioEndpoint[]> {
    const tag = `VID_${vendorId.toString(16).padStart(4, '0')}&PID_${productId.toString(16).padStart(4, '0')}`.toUpperCase();
    const all = await this.list();
    const byPath = all.filter((e) => e.devicePath.toUpperCase().includes(tag));
    if (byPath.length) return byPath;
    return nameHint ? all.filter((e) => nameHint.test(e.name) || nameHint.test(e.interfaceName)) : [];
  }

  async setVolume(id: string, volume: number): Promise<boolean> {
    this.cache = null;
    if (/\s/.test(id)) return false;
    return (await this.send(`volume ${id} ${Math.max(0, Math.min(100, volume)).toFixed(0)}`)).ok;
  }

  async setMute(id: string, muted: boolean): Promise<boolean> {
    this.cache = null;
    if (/\s/.test(id)) return false;
    return (await this.send(`mute ${id} ${muted ? 1 : 0}`)).ok;
  }

  dispose(): void {
    this.proc?.kill();
    this.proc = null;
  }
}

export const audioEndpoints = new AudioEndpointService();
