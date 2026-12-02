import { join } from 'node:path';
import type { AppSettings } from '../../shared/types';
import { Emitter } from '../devices/driver';
import { JsonFile } from './json-file';

export const DEFAULT_SETTINGS: AppSettings = {
  startAtLogin: false,
  startMinimized: false,
  closeToTray: true,
  mockDevices: true,
  experimental: false,
  allowRazerWrites: false,
  allowUserScripts: false,
  appSwitching: true,
  statusPollMs: 10000,
  lowBatteryWarning: 15
};

export class SettingsStore {
  private file: JsonFile<AppSettings>;
  readonly changes = new Emitter<AppSettings>();

  constructor(dir: string) {
    this.file = new JsonFile(join(dir, 'settings.json'), () => ({ ...DEFAULT_SETTINGS }));
  }

  get(): AppSettings { return { ...this.file.data }; }

  set(patch: Partial<AppSettings>): AppSettings {
    const clean: Partial<AppSettings> = {};
    for (const k of Object.keys(DEFAULT_SETTINGS) as Array<keyof AppSettings>) {
      if (k in patch && typeof patch[k] === typeof DEFAULT_SETTINGS[k]) (clean as Record<string, unknown>)[k] = patch[k];
    }
    if (clean.statusPollMs !== undefined) clean.statusPollMs = Math.max(2000, Math.min(120000, clean.statusPollMs));
    if (clean.lowBatteryWarning !== undefined) clean.lowBatteryWarning = Math.max(0, Math.min(50, clean.lowBatteryWarning));
    this.file.data = { ...this.file.data, ...clean };
    this.file.save();
    this.changes.emit(this.get());
    return this.get();
  }

  flush(): void { this.file.flush(); }
}
