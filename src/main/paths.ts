import { app } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Folder holding bundled runtime data (protocols/, resources/). */
export function appRoot(): string {
  return app.isPackaged ? process.resourcesPath : app.getAppPath();
}

export function resourcePath(): string {
  const p = join(appRoot(), 'resources');
  return existsSync(p) ? p : join(app.getAppPath(), 'resources');
}

export function bundledProtocolsDir(): string {
  return join(appRoot(), 'protocols');
}

/** Bundled device packs (devices/<vendor>/<model>/). */
export function bundledDevicesDir(): string {
  return join(appRoot(), 'devices');
}

/** Community device packs the user dropped into %APPDATA%/Periphy/devices. */
export function userDevicesDir(): string {
  return join(app.getPath('userData'), 'devices');
}

export function userProtocolsDir(): string {
  return join(app.getPath('userData'), 'protocols');
}
