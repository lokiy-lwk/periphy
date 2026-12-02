// Bridge between the device list and BatteryHealthCenter. Extracted from the feature wiring so the
// alert dedupe/snooze path can be tested without Electron.
import type { DeviceSummary } from '../../../shared/types';
import type { BatteryAlert, BatteryHealthCenter } from './health';

/**
 * Evaluate every connected device that reports a battery level. `now` is passed through so the
 * caller can use one timestamp for the whole list (and tests can control the clock).
 */
export function evaluateDeviceBatteryAlerts(center: BatteryHealthCenter, list: DeviceSummary[], now: number): BatteryAlert[] {
  const alerts: BatteryAlert[] = [];
  for (const device of list) {
    const level = device.status.battery;
    if (!device.status.connected || typeof level !== 'number' || !Number.isFinite(level)) continue;
    const alert = center.evaluate({ deviceId: device.id, level, charging: device.status.charging, at: now }, now);
    if (alert) alerts.push(alert);
  }
  return alerts;
}
