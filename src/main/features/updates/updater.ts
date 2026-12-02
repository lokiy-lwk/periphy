// Auto-update from GitHub Releases (electron-updater). Works for the Windows installer and the Linux AppImage.
// The portable exe, other Linux packages and dev runs cannot replace themselves: there we only ask the GitHub
// releases API whether a newer version exists and link to it.
// Contacts github.com only, sends nothing about the user or their devices, and can be switched off in Settings.
import { app } from 'electron';
import type { UpdateState } from '../../../shared/app-features';
import { checkForUpdates } from './check';

export const RELEASES_REPO = 'https://github.com/lokiy-lwk/periphy';
const FIRST_CHECK_MS = 20_000;
const EVERY_MS = 6 * 60 * 60 * 1000;

/** Can this copy of the app install updates itself? */
export function canSelfUpdate(env: NodeJS.ProcessEnv = process.env, platform = process.platform, packaged = app.isPackaged): boolean {
  if (!packaged) return false;
  if (platform === 'win32') return !env.PORTABLE_EXECUTABLE_DIR;
  if (platform === 'linux') return !!env.APPIMAGE;
  return false;
}

export interface Updater { state(): UpdateState; check(): Promise<UpdateState>; install(): void; setAuto(on: boolean): void; stop(): void }

export function createUpdater(opts: { auto: boolean; log: (m: string) => void; onState: (s: UpdateState) => void }): Updater {
  const current = app.getVersion();
  const selfUpdate = canSelfUpdate();
  let st: UpdateState = { phase: 'idle', current, selfUpdate };
  const set = (patch: Partial<UpdateState>) => { st = { ...st, ...patch, current, selfUpdate }; opts.onState(st); };
  let timer: NodeJS.Timeout | undefined;
  let first: NodeJS.Timeout | undefined;
  let auto = opts.auto;

  // Loaded lazily: electron-updater reads app-update.yml, which only exists in packaged builds.
  let updater: import('electron-updater').AppUpdater | null = null;
  const getUpdater = async () => {
    if (updater) return updater;
    const { autoUpdater } = await import('electron-updater');
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = auto;
    autoUpdater.allowPrerelease = false;
    autoUpdater.logger = { info: (m: unknown) => opts.log(`update: ${String(m)}`), warn: (m: unknown) => opts.log(`update: ${String(m)}`), error: (m: unknown) => opts.log(`update error: ${String(m)}`), debug: () => undefined };
    autoUpdater.on('checking-for-update', () => set({ phase: 'checking', message: undefined }));
    autoUpdater.on('update-available', (i) => set({ phase: 'downloading', latest: i.version, percent: 0 }));
    autoUpdater.on('update-not-available', () => set({ phase: 'none', latest: current }));
    autoUpdater.on('download-progress', (p) => set({ phase: 'downloading', percent: Math.round(p.percent) }));
    autoUpdater.on('update-downloaded', (i) => set({ phase: 'ready', latest: i.version, percent: 100 }));
    autoUpdater.on('error', (e) => set({ phase: 'error', message: e?.message ?? String(e) }));
    updater = autoUpdater;
    return autoUpdater;
  };

  const check = async (): Promise<UpdateState> => {
    if (st.phase === 'downloading' || st.phase === 'ready') return st;
    if (selfUpdate) {
      try { const u = await getUpdater(); await u.checkForUpdates(); } catch (e) { set({ phase: 'error', message: (e as Error).message }); }
      return st;
    }
    set({ phase: 'checking', message: undefined });
    const r = await checkForUpdates(RELEASES_REPO, current);
    if (!r.checked) set({ phase: 'error', message: r.message });
    else set({ phase: r.latest && r.message.startsWith('A newer') ? 'available' : 'none', latest: r.latest, url: r.url });
    return st;
  };

  const schedule = () => {
    clearTimeout(first); clearInterval(timer);
    if (!auto || !app.isPackaged) return;
    first = setTimeout(() => void check(), FIRST_CHECK_MS);
    timer = setInterval(() => void check(), EVERY_MS);
  };
  schedule();

  return {
    state: () => st,
    check,
    install: () => { if (st.phase === 'ready' && updater) updater.quitAndInstall(false, true); },
    setAuto: (on) => {
      if (on === auto) return;
      auto = on;
      // Unchecking "Update automatically" must also stop a downloaded update from installing on quit.
      // The explicit "Restart" button (quitAndInstall) still works.
      if (updater) updater.autoInstallOnAppQuit = auto;
      schedule();
    },
    stop: () => { clearTimeout(first); clearInterval(timer); }
  };
}
