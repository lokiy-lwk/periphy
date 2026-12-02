// Deterministic virtual HID device for tests, scenarios and `npm run emulate`.
// Production code never imports this folder; it only plugs into the existing driver seams.
export * from './types';
export * from './device';
export * from './transcript';
export * from './pack';
export * from './scenario';
export * from './hid-module';
