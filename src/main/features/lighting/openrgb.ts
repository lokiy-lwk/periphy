// Minimal OpenRGB SDK client (TCP, default port 6742), written from the public protocol documentation
// (OpenRGB "SDK Documentation"). It only lists controllers and sets colours. No OpenRGB code is used;
// OpenRGB runs as a separate user-installed process (see docs/SOURCES.md). Disabled by default.
//
// Wire format (little-endian): 16-byte header = "ORGB", device index u32, packet type u32, payload size u32.
// Strings are u16 length (including the trailing NUL) followed by the bytes.
// We negotiate protocol version 3 (modes with brightness, no zone segments), which every server >= 0.7 speaks.
import net from 'node:net';
import type { OpenRgbController, OpenRgbListResult } from '../../../shared/app-features';

export const PKT = {
  REQUEST_CONTROLLER_COUNT: 0,
  REQUEST_CONTROLLER_DATA: 1,
  REQUEST_PROTOCOL_VERSION: 40,
  SET_CLIENT_NAME: 50,
  RGBCONTROLLER_UPDATELEDS: 1050,
  RGBCONTROLLER_SETCUSTOMMODE: 1100
} as const;
export const CLIENT_PROTOCOL = 3;
const MAGIC = Buffer.from('ORGB', 'ascii');

export function encodePacket(devIdx: number, type: number, payload: Buffer = Buffer.alloc(0)): Buffer {
  const h = Buffer.alloc(16);
  MAGIC.copy(h, 0);
  h.writeUInt32LE(devIdx, 4);
  h.writeUInt32LE(type, 8);
  h.writeUInt32LE(payload.length, 12);
  return Buffer.concat([h, payload]);
}

/** UPDATELEDS payload: u32 total size (including itself), u16 colour count, then 4 bytes (r,g,b,0) per LED. */
export function encodeLedColors(rgb: Array<[number, number, number]>): Buffer {
  const b = Buffer.alloc(6 + rgb.length * 4);
  b.writeUInt32LE(b.length, 0);
  b.writeUInt16LE(rgb.length, 4);
  rgb.forEach(([r, g, bl], i) => { b[6 + i * 4] = r; b[7 + i * 4] = g; b[8 + i * 4] = bl; b[9 + i * 4] = 0; });
  return b;
}

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  const n = m ? parseInt(m[1], 16) : 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

class Reader {
  o = 0;
  constructor(private b: Buffer) {}
  u16() { const v = this.b.readUInt16LE(this.o); this.o += 2; return v; }
  u32() { const v = this.b.readUInt32LE(this.o); this.o += 4; return v; }
  skip(n: number) { if (this.o + n > this.b.length) throw new Error('truncated controller data'); this.o += n; }
  str() { const n = this.u16(); const s = this.b.toString('utf8', this.o, this.o + Math.max(0, n - 1)); this.skip(n); return s; }
}

/** Decode a REQUEST_CONTROLLER_DATA reply (protocol 3) into the few fields we show. */
export function decodeController(index: number, data: Buffer): OpenRgbController {
  const r = new Reader(data);
  r.u32();                      // data size
  r.u32();                      // device type
  const name = r.str();
  const vendor = r.str();
  r.str(); r.str(); r.str(); r.str(); // description, version, serial, location
  const modes = r.u16();
  r.u32();                      // active mode
  for (let i = 0; i < modes; i++) {
    r.str();
    r.skip(4 * 9);              // value, flags, speed min/max, brightness min/max, colours min/max, speed
    r.skip(4 * 3);              // brightness, direction, colour mode
    const nc = r.u16();
    r.skip(nc * 4);
  }
  const zones = r.u16();
  for (let i = 0; i < zones; i++) {
    r.str();
    r.skip(4 * 4);              // type, leds min, max, count
    const mlen = r.u16();
    if (mlen > 0) { const h = r.u32(); const w = r.u32(); r.skip(h * w * 4); }
  }
  const leds = r.u16();
  return { index, name, vendor, ledCount: leds, zones };
}

export class OpenRgbClient {
  private sock: net.Socket | null = null;
  private buf = Buffer.alloc(0);
  private waiting: Array<{ type: number; resolve: (b: Buffer) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }> = [];
  private version = 0;

  constructor(private host = '127.0.0.1', private port = 6742, private timeoutMs = 3000) {}

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const s = net.connect({ host: this.host, port: this.port });
      const timer = setTimeout(() => { s.destroy(); reject(new Error('connection timed out')); }, this.timeoutMs);
      s.once('error', (e) => { clearTimeout(timer); reject(e); });
      s.on('data', (d) => this.onData(d));
      s.on('close', () => this.failAll(new Error('connection closed')));
      s.once('connect', () => {
        clearTimeout(timer);
        this.sock = s;
        s.on('error', (e) => this.failAll(e));
        void this.handshake().then(resolve, (e) => { this.close(); reject(e); });
      });
    });
  }

  private async handshake(): Promise<void> {
    const v = Buffer.alloc(4);
    v.writeUInt32LE(CLIENT_PROTOCOL, 0);
    const reply = await this.request(0, PKT.REQUEST_PROTOCOL_VERSION, v, PKT.REQUEST_PROTOCOL_VERSION);
    this.version = Math.min(CLIENT_PROTOCOL, reply.length >= 4 ? reply.readUInt32LE(0) : 0);
    if (this.version < CLIENT_PROTOCOL) throw new Error(`OpenRGB server protocol ${this.version} is too old (need ${CLIENT_PROTOCOL})`);
    this.send(0, PKT.SET_CLIENT_NAME, Buffer.from('Periphy\0', 'utf8'));
  }

  private send(dev: number, type: number, payload?: Buffer): void {
    if (!this.sock) throw new Error('not connected');
    this.sock.write(encodePacket(dev, type, payload));
  }

  private request(dev: number, type: number, payload: Buffer, replyType: number): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('OpenRGB did not answer')), this.timeoutMs);
      this.waiting.push({ type: replyType, resolve, reject, timer });
      try { this.send(dev, type, payload); } catch (e) { clearTimeout(timer); reject(e as Error); }
    });
  }

  private onData(d: Buffer): void {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 16) {
      if (!this.buf.subarray(0, 4).equals(MAGIC)) { this.failAll(new Error('bad magic from server')); this.close(); return; }
      const size = this.buf.readUInt32LE(12);
      if (size > 4 * 1024 * 1024) { this.failAll(new Error('packet too large')); this.close(); return; }
      if (this.buf.length < 16 + size) return;
      const type = this.buf.readUInt32LE(8);
      const payload = this.buf.subarray(16, 16 + size);
      this.buf = this.buf.subarray(16 + size);
      const i = this.waiting.findIndex((w) => w.type === type);
      if (i >= 0) { const [w] = this.waiting.splice(i, 1); clearTimeout(w.timer); w.resolve(Buffer.from(payload)); }
    }
  }

  private failAll(e: Error): void {
    for (const w of this.waiting.splice(0)) { clearTimeout(w.timer); w.reject(e); }
  }

  async listControllers(): Promise<OpenRgbController[]> {
    const c = await this.request(0, PKT.REQUEST_CONTROLLER_COUNT, Buffer.alloc(0), PKT.REQUEST_CONTROLLER_COUNT);
    const count = c.readUInt32LE(0);
    const out: OpenRgbController[] = [];
    for (let i = 0; i < Math.min(count, 128); i++) {
      const v = Buffer.alloc(4);
      v.writeUInt32LE(CLIENT_PROTOCOL, 0);
      out.push(decodeController(i, await this.request(i, PKT.REQUEST_CONTROLLER_DATA, v, PKT.REQUEST_CONTROLLER_DATA)));
    }
    return out;
  }

  /** Set every LED of a controller to one colour. */
  setColor(c: OpenRgbController, hex: string): void {
    this.send(c.index, PKT.RGBCONTROLLER_SETCUSTOMMODE);
    const rgb = hexToRgb(hex);
    this.send(c.index, PKT.RGBCONTROLLER_UPDATELEDS, encodeLedColors(Array.from({ length: c.ledCount }, () => rgb)));
  }

  close(): void { this.sock?.destroy(); this.sock = null; }
}

/** Connect, list controllers, optionally paint them all one colour, disconnect. */
export async function openRgbSession(host: string, port: number, colorHex?: string): Promise<OpenRgbListResult> {
  const c = new OpenRgbClient(host, port);
  try {
    await c.connect();
    const controllers = await c.listControllers();
    if (colorHex) { for (const ctl of controllers) c.setColor(ctl, colorHex); await new Promise((r) => setTimeout(r, 80)); }
    return { ok: true, controllers };
  } catch (e) {
    return { ok: false, controllers: [], error: (e as Error).message };
  } finally { c.close(); }
}
