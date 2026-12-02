// System tray: battery % of the primary headset in icon + tooltip, quick actions (profile, mute,
// lighting), window/settings shortcuts and low-battery notifications. The menu contents come from
// the pure model in tray-menu.ts.
import { app, Menu, Notification, Tray } from 'electron';
import type { AppSettings, DeviceSummary, ProfileStoreData } from '../shared/types';
import { trayIcon } from './icons';
import { buildTrayMenu, trayDeviceLine, trayStrings, type TrayCommand, type TrayLang, type TrayNode } from './tray-menu';

export interface TrayDeps {
  appName: string;
  show: () => void;
  openSettings: () => void;
  quit: () => void;
  getSettings: () => AppSettings;
  setSettings: (p: Partial<AppSettings>) => void;
  getProfiles: () => ProfileStoreData;
  activateProfile: (model: string, profileId: string) => void;
  toggleMute: (deviceId: string) => void;
  toggleLighting: (deviceId: string) => void;
  getLang: () => TrayLang;
}

export class AppTray {
  private tray: Tray;
  private devices: DeviceSummary[] = [];
  private warned = new Set<string>();
  private lastKey = '';

  constructor(private deps: TrayDeps) {
    this.tray = new Tray(trayIcon(null, false, false));
    this.tray.setToolTip(deps.appName);
    this.tray.on('click', () => deps.show());
    this.rebuild();
  }

  update(devices: DeviceSummary[]): void {
    this.devices = devices;
    const p = this.primary();
    const key = p ? `${p.id}:${p.status.battery}:${p.status.charging}:${p.status.connected}` : 'none';
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.tray.setImage(trayIcon(p?.status.battery ?? null, !!p?.status.charging, !!p?.status.connected));
      this.tray.setToolTip(this.tooltip());
    }
    this.checkLowBattery();
    this.rebuild();
  }

  private primary(): DeviceSummary | undefined {
    return this.devices.find((d) => !d.mock && d.status.battery !== null)
      ?? this.devices.find((d) => !d.mock)
      ?? this.devices[0];
  }

  private strings() {
    return trayStrings(this.deps.getLang(), this.deps.appName);
  }

  private tooltip(): string {
    if (!this.devices.length) return `${this.deps.appName}: ${this.strings().noDevice}`;
    const s = this.strings();
    return [this.deps.appName, ...this.devices.map((d) => trayDeviceLine(d, s))].join('\n').slice(0, 127);
  }

  private checkLowBattery(): void {
    const threshold = this.deps.getSettings().lowBatteryWarning;
    const s = this.strings();
    for (const d of this.devices) {
      const b = d.status.battery;
      if (b === null || d.status.charging) { if (d.status.charging) this.warned.delete(d.id); continue; }
      if (b > threshold + 5) this.warned.delete(d.id);
      if (threshold > 0 && b <= threshold && !this.warned.has(d.id)) {
        this.warned.add(d.id);
        if (Notification.isSupported()) {
          new Notification({ title: `${d.name}: ${s.lowBatteryTitle}`, body: s.lowBatteryBody, silent: false }).show();
        }
      }
    }
  }

  private run(command: TrayCommand): void {
    switch (command.type) {
      case 'show': this.deps.show(); break;
      case 'settings': this.deps.openSettings(); break;
      case 'quit': this.deps.quit(); break;
      case 'startAtLogin': this.deps.setSettings({ startAtLogin: command.value }); break;
      case 'appSwitching': this.deps.setSettings({ appSwitching: command.value }); break;
      case 'activateProfile': this.deps.activateProfile(command.model, command.profileId); break;
      case 'mute': this.deps.toggleMute(command.deviceId); break;
      case 'lighting': this.deps.toggleLighting(command.deviceId); break;
    }
  }

  private template(nodes: TrayNode[]): Electron.MenuItemConstructorOptions[] {
    return nodes.map((node): Electron.MenuItemConstructorOptions => {
      switch (node.type) {
        case 'separator': return { type: 'separator' };
        case 'info': return { label: node.label, enabled: false };
        case 'submenu': return { label: node.label, submenu: this.template(node.items) };
        case 'item': return { label: node.label, enabled: node.enabled !== false, click: () => this.run(node.command) };
        case 'check': return { label: node.label, type: 'checkbox', checked: node.checked, click: () => this.run(node.command) };
        case 'radio': return { label: node.label, type: 'radio', checked: node.checked, click: () => this.run(node.command) };
      }
    });
  }

  private rebuild(): void {
    const s = this.deps.getSettings();
    const nodes = buildTrayMenu({
      appName: this.deps.appName,
      lang: this.deps.getLang(),
      devices: this.devices,
      profiles: this.deps.getProfiles(),
      startAtLogin: s.startAtLogin,
      appSwitching: s.appSwitching
    });
    this.tray.setContextMenu(Menu.buildFromTemplate(this.template(nodes)));
  }

  /** Rebuild the menu after profile/settings changes the tray itself did not trigger. */
  refresh(): void { this.rebuild(); }

  destroy(): void { this.tray.destroy(); }
}

export function applyLoginItem(enabled: boolean): void {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  if (app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: enabled, args: ['--hidden'] });
  } else {
    // Unpackaged (npm start): launch electron.exe with this project folder.
    app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath, args: [app.getAppPath(), '--hidden'] });
  }
}
