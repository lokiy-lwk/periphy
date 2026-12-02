// On-screen display: one frameless, transparent, always-on-top, click-through window that is shown
// for a moment and then hidden. The renderer view is src/renderer/src/features/osd/OsdView.tsx
// (same bundle, loaded with the `#osd` hash).
import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import type { OsdConfig, OsdKind, OsdMessage } from '../../../shared/app-features';

const W = 360;
const H = 96;
const MARGIN = 28;

export function osdBounds(pos: OsdConfig['position'], area: { x: number; y: number; width: number; height: number }): { x: number; y: number; width: number; height: number } {
  const x = pos.endsWith('left') ? area.x + MARGIN : pos.endsWith('right') ? area.x + area.width - W - MARGIN : Math.round(area.x + (area.width - W) / 2);
  const y = pos.startsWith('top') ? area.y + MARGIN : area.y + area.height - H - MARGIN;
  return { x, y, width: W, height: H };
}

export class OsdWindow {
  private win: BrowserWindow | null = null;
  private seq = 0;
  private hideTimer: NodeJS.Timeout | null = null;
  private ready: Promise<void> = Promise.resolve();

  constructor(private getConfig: () => OsdConfig) {}

  private ensure(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) return this.win;
    const w = new BrowserWindow({
      width: W, height: H, show: false, frame: false, transparent: true, resizable: false, movable: false, focusable: false,
      skipTaskbar: true, alwaysOnTop: true, hasShadow: false, fullscreenable: false, backgroundColor: '#00000000',
      webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
    });
    w.setIgnoreMouseEvents(true, { forward: false });
    w.setAlwaysOnTop(true, 'screen-saver');
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    this.ready = new Promise<void>((r) => w.webContents.once('did-finish-load', () => r()));
    if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}#osd`);
    else void w.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'osd' });
    w.on('closed', () => { this.win = null; });
    this.win = w;
    return w;
  }

  /** Show a message if the OSD is enabled (and the kind is not muted in the settings). */
  show(kind: OsdKind, title: string, detail?: string, force = false): void {
    const cfg = this.getConfig();
    if (!force && (!cfg.enabled || (kind !== 'custom' && !cfg.events[kind]))) return;
    if (!cfg.enabled) return;
    const w = this.ensure();
    const msg: OsdMessage = { id: ++this.seq, kind, title, detail, durationMs: cfg.durationMs, opacity: cfg.opacity, position: cfg.position };
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    w.setBounds(osdBounds(cfg.position, area));
    void this.ready.then(() => {
      if (w.isDestroyed()) return;
      w.webContents.send('osd:show', msg);
      w.showInactive();
      if (this.hideTimer) clearTimeout(this.hideTimer);
      this.hideTimer = setTimeout(() => { if (!w.isDestroyed()) w.hide(); }, cfg.durationMs + 400);
    });
  }

  dispose(): void {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
  }
}
