// Pure tray-menu model: device summary, quick actions (profile, mute, lighting), window/settings
// and quit. Building the model needs no Electron, so it is unit-tested; tray.ts only maps it to a
// native menu.
import type { DeviceSummary, ProfileStoreData } from '../shared/types';
import { lightingState, muteState, primaryDevice } from './features/device-actions';

export type TrayLang = 'fr' | 'en';

export interface TrayStrings {
  open: string;
  settings: string;
  quit: string;
  startAtLogin: string;
  appSwitching: string;
  profiles: string;
  mute: string;
  lighting: string;
  noDevice: string;
  notConnected: string;
  batteryUnknown: string;
  charging: string;
  lowBatteryTitle: string;
  lowBatteryBody: string;
}

export function trayStrings(lang: TrayLang, appName: string): TrayStrings {
  if (lang === 'fr') {
    return {
      open: `Ouvrir ${appName}`,
      settings: 'Paramètres',
      quit: `Quitter ${appName}`,
      startAtLogin: 'Lancer au démarrage',
      appSwitching: 'Changer de profil selon l’application',
      profiles: 'Profils',
      mute: 'Couper le micro',
      lighting: 'Éclairage',
      noDevice: 'Aucun appareil connecté',
      notConnected: 'non connecté',
      batteryUnknown: 'niveau inconnu',
      charging: 'en charge',
      lowBatteryTitle: 'Batterie faible',
      lowBatteryBody: 'Branchez le casque pour le recharger.'
    };
  }
  return {
    open: `Open ${appName}`,
    settings: 'Settings',
    quit: `Quit ${appName}`,
    startAtLogin: 'Start at login',
    appSwitching: 'Switch profiles per app',
    profiles: 'Profiles',
    mute: 'Mute microphone',
    lighting: 'Lighting',
    noDevice: 'No device connected',
    notConnected: 'not connected',
    batteryUnknown: 'battery unknown',
    charging: 'charging',
    lowBatteryTitle: 'Battery low',
    lowBatteryBody: 'Plug in the headset to charge.'
  };
}

export type TrayCommand =
  | { type: 'show' }
  | { type: 'settings' }
  | { type: 'quit' }
  | { type: 'startAtLogin'; value: boolean }
  | { type: 'appSwitching'; value: boolean }
  | { type: 'activateProfile'; model: string; profileId: string }
  | { type: 'mute'; deviceId: string }
  | { type: 'lighting'; deviceId: string };

export type TrayNode =
  | { type: 'separator' }
  | { type: 'info'; label: string }
  | { type: 'item'; label: string; command: TrayCommand; enabled?: boolean }
  | { type: 'check'; label: string; checked: boolean; command: TrayCommand }
  | { type: 'radio'; label: string; checked: boolean; command: TrayCommand }
  | { type: 'submenu'; label: string; items: TrayNode[] };

export interface TrayMenuInput {
  appName: string;
  lang: TrayLang;
  devices: DeviceSummary[];
  profiles: ProfileStoreData;
  startAtLogin: boolean;
  appSwitching: boolean;
}

/** One-line battery summary, also used by the tray tooltip. */
export function trayDeviceLine(d: DeviceSummary, s: TrayStrings): string {
  if (!d.status.connected) return `${d.name}: ${s.notConnected}`;
  const battery = d.status.battery === null ? s.batteryUnknown : `${d.status.battery}%`;
  return d.status.charging ? `${d.name}: ${battery} · ${s.charging}` : `${d.name}: ${battery}`;
}

export function buildTrayMenu(input: TrayMenuInput): TrayNode[] {
  const s = trayStrings(input.lang, input.appName);
  const connected = input.devices.filter((d) => d.status.connected);
  const active = primaryDevice(input.devices);
  const nodes: TrayNode[] = [
    { type: 'item', label: s.open, command: { type: 'show' } },
    { type: 'item', label: s.settings, command: { type: 'settings' } },
    { type: 'separator' }
  ];

  if (connected.length) {
    for (const d of connected) nodes.push({ type: 'info', label: trayDeviceLine(d, s) });
  } else {
    nodes.push({ type: 'info', label: s.noDevice });
  }

  if (active) {
    const muted = muteState(active);
    if (muted !== null) {
      nodes.push({ type: 'check', label: s.mute, checked: muted, command: { type: 'mute', deviceId: active.id } });
    }
    const lighting = lightingState(active);
    if (lighting !== null) {
      nodes.push({ type: 'check', label: s.lighting, checked: lighting, command: { type: 'lighting', deviceId: active.id } });
    }
    const list = input.profiles.profiles.filter((p) => p.model === active.model);
    if (list.length) {
      const selected = active.activeProfileId ?? input.profiles.defaults[active.model] ?? null;
      nodes.push({
        type: 'submenu',
        label: s.profiles,
        items: list.map((p) => ({
          type: 'radio' as const,
          label: p.name,
          checked: p.id === selected,
          command: { type: 'activateProfile' as const, model: active.model, profileId: p.id }
        }))
      });
    }
  }

  nodes.push(
    { type: 'separator' },
    { type: 'check', label: s.startAtLogin, checked: input.startAtLogin, command: { type: 'startAtLogin', value: !input.startAtLogin } },
    { type: 'check', label: s.appSwitching, checked: input.appSwitching, command: { type: 'appSwitching', value: !input.appSwitching } },
    { type: 'separator' },
    { type: 'item', label: s.quit, command: { type: 'quit' } }
  );
  return nodes;
}
