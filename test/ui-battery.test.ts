import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatMinutes, formatDischarge, estimateLabel,
  DEFAULT_BATTERY_HEALTH, effectiveBatteryConfig, sanitizeBatteryConfig, batteryConfigPatch
} from '../src/renderer/src/lib/battery-format';
import type { BatteryDeviceConfig, BatteryStats } from '../src/shared/app-features';

const stats = (over: Partial<BatteryStats> = {}): BatteryStats => ({
  deviceId: 'd', samples: 4, min: 40, max: 90, avg: 65.4, dischargePerHour: 8,
  timeToEmptyMin: 300, lastChargeAt: null, lastFullAt: null,
  cycles: { count: 2, inferred: true, basis: 'percent', lastAt: null }, ...over
});

test('effectiveBatteryConfig fills defaults without mutating the map', () => {
  const devices: Record<string, BatteryDeviceConfig> = {
    a: { enabled: false, low: 30, critical: 15, hysteresis: 8, snoozeUntil: 99 }
  };
  assert.deepEqual(effectiveBatteryConfig(devices, 'b'), { ...DEFAULT_BATTERY_HEALTH });
  assert.deepEqual(effectiveBatteryConfig(devices, 'a'), { enabled: false, low: 30, critical: 15, hysteresis: 8, snoozeUntil: 99 });
  assert.equal(devices.a.low, 30);
  assert.equal(effectiveBatteryConfig(undefined, 'x').enabled, true);
});

test('sanitizeBatteryConfig clamps and keeps critical below low', () => {
  const base: BatteryDeviceConfig = { enabled: true, low: 20, critical: 10, hysteresis: 5, snoozeUntil: null };
  assert.deepEqual(sanitizeBatteryConfig({ low: 55.7, critical: 55, hysteresis: 99 }, base), {
    enabled: true, low: 56, critical: 55, hysteresis: 50, snoozeUntil: null
  });
  assert.equal(sanitizeBatteryConfig({ low: 30, critical: 45 }, base).critical, 29);
  assert.equal(sanitizeBatteryConfig({ low: 0, critical: 45 }, base).critical, 0);
  assert.equal(sanitizeBatteryConfig({ low: -5, critical: -7 }, base).low, 0);
  assert.equal(sanitizeBatteryConfig({ low: 150 }, base).low, 100);
  assert.equal(sanitizeBatteryConfig({ low: Number.NaN }, base).low, 20);
});

test('batteryConfigPatch preserves the other devices', () => {
  const devices: Record<string, BatteryDeviceConfig> = {
    a: { enabled: true, low: 20, critical: 10, hysteresis: 5, snoozeUntil: null },
    b: { enabled: false, low: 40, critical: 20, hysteresis: 2, snoozeUntil: 5 }
  };
  const next = batteryConfigPatch(devices, 'a', { low: 35, critical: 40 });
  assert.equal(next.a.low, 35);
  assert.equal(next.a.critical, 34);
  assert.deepEqual(next.b, devices.b);
  assert.notEqual(next, devices);
  assert.equal(devices.a.low, 20);
});

test('formatMinutes and formatDischarge produce locale-neutral units', () => {
  assert.equal(formatMinutes(null), null);
  assert.equal(formatMinutes(Number.NaN), null);
  assert.equal(formatMinutes(-2), null);
  assert.equal(formatMinutes(0), '0 min');
  assert.equal(formatMinutes(45.4), '45 min');
  assert.equal(formatMinutes(60), '1 h 00');
  assert.equal(formatMinutes(185), '3 h 05');
  assert.equal(formatMinutes(300, 'fr'), '5 h 00');

  assert.equal(formatDischarge(null), null);
  assert.equal(formatDischarge(0), null);
  assert.equal(formatDischarge(4.24), '4.2 %/h');
  assert.equal(formatDischarge(14.6), '15 %/h');
});

test('estimateLabel prefers time-to-empty then discharge', () => {
  assert.equal(estimateLabel(null), null);
  assert.equal(estimateLabel(stats()), '5 h 00');
  assert.equal(estimateLabel(stats({ timeToEmptyMin: null })), '8.0 %/h');
  assert.equal(estimateLabel(stats({ timeToEmptyMin: null, dischargePerHour: null })), null);
});
