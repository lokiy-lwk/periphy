// Original procedurally drawn icons (no image assets): a simple headband +
// ear-cups glyph and an optional battery gauge, rendered into a bitmap.
import { nativeImage, type NativeImage } from 'electron';

type RGBA = [number, number, number, number];

const ACCENT: RGBA = [94, 234, 212, 255];   // teal
const DIM: RGBA = [148, 163, 184, 255];     // slate
const GOOD: RGBA = [74, 222, 128, 255];
const WARN: RGBA = [250, 204, 21, 255];
const BAD: RGBA = [248, 113, 113, 255];

class Canvas {
  readonly buf: Buffer;
  constructor(readonly size: number) { this.buf = Buffer.alloc(size * size * 4); }
  /** Coordinates are in a 32x32 design space and scaled. Anti-aliasing by 4x supersampling. */
  fill(shape: (x: number, y: number) => boolean, c: RGBA): void {
    const s = this.size / 32;
    for (let py = 0; py < this.size; py++) {
      for (let px = 0; px < this.size; px++) {
        let hits = 0;
        for (let sy = 0; sy < 2; sy++) for (let sx = 0; sx < 2; sx++) {
          if (shape((px + 0.25 + sx * 0.5) / s, (py + 0.25 + sy * 0.5) / s)) hits++;
        }
        if (!hits) continue;
        const a = (c[3] / 255) * (hits / 4);
        const i = (py * this.size + px) * 4;
        // BGRA (what createFromBitmap expects on Windows / little-endian)
        const blend = (dst: number, src: number) => Math.round(src * a + dst * (1 - a));
        this.buf[i] = blend(this.buf[i], c[2]);
        this.buf[i + 1] = blend(this.buf[i + 1], c[1]);
        this.buf[i + 2] = blend(this.buf[i + 2], c[0]);
        this.buf[i + 3] = Math.min(255, Math.round(this.buf[i + 3] + 255 * a * (1 - this.buf[i + 3] / 255)));
      }
    }
  }
}

const roundRect = (x0: number, y0: number, x1: number, y1: number, r: number) => (x: number, y: number) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.max(x0 + r, Math.min(x1 - r, x));
  const cy = Math.max(y0 + r, Math.min(y1 - r, y));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};

function drawHeadset(c: Canvas, color: RGBA, compact: boolean): void {
  const cy = compact ? 14 : 16;
  // headband: upper half ring
  c.fill((x, y) => {
    const d = Math.hypot(x - 16, y - cy);
    return y <= cy + 1 && d <= 12 && d >= 9.2;
  }, color);
  // ear cups
  const top = cy - 1, bot = compact ? 22 : 26;
  c.fill(roundRect(2.5, top, 9, bot, 2.5), color);
  c.fill(roundRect(23, top, 29.5, bot, 2.5), color);
}

export function renderIcon(size: number, battery: number | null, charging = false, connected = true): NativeImage {
  const c = new Canvas(size);
  const showGauge = battery !== null;
  drawHeadset(c, connected ? ACCENT : DIM, showGauge);
  if (showGauge) {
    const lvl = Math.max(0, Math.min(100, battery!));
    const col = charging ? ACCENT : lvl <= 15 ? BAD : lvl <= 35 ? WARN : GOOD;
    c.fill(roundRect(3, 25, 29, 31.5, 1.5), [30, 41, 59, 255]);
    const w = 3.8 + (24.4 * lvl) / 100;
    c.fill(roundRect(3.8, 25.8, Math.max(4.6, w), 30.7, 1), col);
  }
  return nativeImage.createFromBitmap(c.buf, { width: size, height: size });
}

export function appIcon(): NativeImage {
  const img = renderIcon(256, null);
  return img;
}

export function trayIcon(battery: number | null, charging: boolean, connected: boolean): NativeImage {
  const img = renderIcon(32, battery, charging, connected);
  return img;
}
