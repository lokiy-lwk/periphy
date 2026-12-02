import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BatteryTracker, RingBuffer } from '../src/main/features/battery/tracker';
import {
  BatteryHealthCenter, DEFAULT_BATTERY_HEALTH_CONFIG, evaluateBatteryHealth,
  INITIAL_BATTERY_HEALTH_STATE, sanitizeBatteryHealthConfig
} from '../src/main/features/battery/health';
import type { BatteryHealthConfig, BatteryHealthState } from '../src/main/features/battery/health';
import type { DeviceSummary } from '../src/shared/types';

const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'td-bh-')); return { d, done: () => rmSync(d, { recursive: true, force: true }) }; };

function dev(id: string, battery: number | null, charging: boolean | null = false, extra: Record<string, string | number | boolean | null> = {}): DeviceSummary {
  return {
    id, driverId: 'test', name: id, model: 'm', vendorId: 0, productId: 0, mock: true, experimental: false,
    protocolSource: '', category: 'headset', imageKey: 'headset',
    status: { connected: true, connection: 'usb', battery, charging, extra, updatedAt: 0 },
    descriptors: [], settings: {}, activeProfileId: null
  } as unknown as DeviceSummary;
}

// ---- Ring buffer ----------------------------------------------------------------------------
test('ring buffer evicts oldest and supports reset/clear', () => {
  const rb = new RingBuffer<number>(3);
  assert.equal(rb.capacity, 3);
  for (const v of [1, 2, 3, 4, 5]) rb.push(v);
  assert.equal(rb.size, 3);
  assert.deepEqual(rb.values(), [3, 4, 5]);
  assert.equal(rb.last, 5);
  rb.reset([10, 11, 12, 13]);
  assert.deepEqual(rb.values(), [11, 12, 13]);
  rb.clear();
  assert.equal(rb.size, 0);
  assert.equal(rb.last, undefined);
  assert.throws(() => new RingBuffer<number>(0), RangeError);
  assert.throws(() => new RingBuffer<number>(1.5), RangeError);
});

test('tracker keeps a configurable ring cap across reloads', () => {
  const { d, done } = tmp();
  let now = 1_000_000;
  const t = new BatteryTracker(d, { now: () => now, cap: 3 });
  for (const level of [100, 90, 80, 70]) {
    t.record([dev('d', level)]);
    now += 60_000;
  }
  const history = t.snapshot({}, 15)[0].history;
  assert.deepEqual(history.map((p) => p.level), [90, 80, 70]);
  t.flush();

  const reloaded = new BatteryTracker(d, { now: () => now, cap: 3 });
  assert.deepEqual(reloaded.snapshot({}, 15)[0].history.map((p) => p.level), [90, 80, 70]);

  const smaller = new BatteryTracker(d, { now: () => now, cap: 2 });
  assert.deepEqual(smaller.snapshot({}, 15)[0].history.map((p) => p.level), [80, 70]);
  done();
});

// ---- Stats / estimates ----------------------------------------------------------------------
test('stats: min/max/avg, discharge rate and time-to-empty', () => {
  const { d, done } = tmp();
  let now = 1_000_000;
  const t = new BatteryTracker(d, { now: () => now });
  const feed = (level: number, charging = false) => { t.record([dev('d', level, charging)]); };

  feed(80);
  now += 30 * 60_000; feed(75);
  now += 30 * 60_000; feed(70);

  const s = t.stats('d');
  assert.ok(s);
  assert.equal(s.samples, 3);
  assert.equal(s.min, 70);
  assert.equal(s.max, 80);
  assert.equal(s.avg, 75);
  assert.equal(s.dischargePerHour, 10);
  assert.equal(s.timeToEmptyMin, 420); // 70 % at 10 %/h
  assert.equal(s.lastChargeAt, null);
  assert.equal(s.lastFullAt, null);
  assert.equal(s.cycles.count, 0);
  assert.equal(s.cycles.basis, 'none');
  assert.equal(t.overview({ d: 25 }, 15)[0].stats?.timeToEmptyMin, 420);

  now += 30 * 60_000; feed(70, true); // charging: no estimate
  const charging = t.stats('d');
  assert.ok(charging);
  assert.equal(charging.timeToEmptyMin, null);
  assert.equal(charging.dischargePerHour, null);
  assert.equal(charging.lastChargeAt, now);
  done();
});

test('stats: no division by zero on flat/rising/single samples', () => {
  const { d, done } = tmp();
  let now = 1_000_000;
  const t = new BatteryTracker(d, { now: () => now });
  t.record([dev('d', 80)]);
  const one = t.stats('d');
  assert.ok(one);
  assert.equal(one.dischargePerHour, null);
  assert.equal(one.timeToEmptyMin, null);
  assert.equal(one.min, 80);
  assert.equal(one.max, 80);
  assert.equal(one.avg, 80);

  now += 30 * 60_000; t.record([dev('d', 90)]); // rising
  assert.equal(t.stats('d')?.timeToEmptyMin, null);

  now += 30 * 60_000; t.record([dev('d', 90)]); // flat, recorded because 5 min passed
  const flat = t.stats('d');
  assert.ok(flat);
  assert.equal(flat.dischargePerHour, null);
  assert.equal(flat.timeToEmptyMin, null);
  assert.equal(flat.samples, 3);
  done();
});

test('charge cycles are inferred from percent and voltage', () => {
  const { d, done } = tmp();
  let now = 1_000_000;
  const t = new BatteryTracker(d, { now: () => now, cap: 100 });
  const feed = (level: number, charging: boolean, extra: Record<string, string | number | boolean | null> = {}) => {
    t.record([dev('d', level, charging, extra)]);
    now += 5 * 60_000;
  };

  feed(20, false);
  feed(21, true);
  feed(60, true);
  feed(96, true);
  feed(100, true);
  const end1 = now;
  feed(100, false);

  let s = t.stats('d');
  assert.ok(s);
  assert.equal(s.cycles.count, 1);
  assert.equal(s.cycles.inferred, true);
  assert.equal(s.cycles.basis, 'percent');
  assert.equal(s.cycles.lastAt, end1);
  assert.equal(s.lastFullAt, end1);
  assert.equal(s.lastChargeAt, 1_000_000 + 5 * 60_000);

  // Second percent cycle.
  feed(15, false);
  feed(15, true);
  feed(100, true);
  const end2 = now;
  feed(100, false);
  assert.equal(t.stats('d')?.cycles.count, 2);
  assert.equal(t.stats('d')?.cycles.lastAt, end2);

  // Voltage-only evidence: percent stays high but the voltage curve starts low and ends full.
  feed(40, false, { batteryVoltage: 3450 });
  feed(40, true, { batteryVoltage: 3450 });
  feed(70, true, { batteryVoltage: 4150 });
  feed(70, false, { batteryVoltage: 4150 });

  s = t.stats('d');
  assert.ok(s);
  assert.equal(s.cycles.count, 3);
  assert.equal(s.cycles.basis, 'mixed');
  done();
});

test('unknown battery and disconnected devices record nothing', () => {
  const { d, done } = tmp();
  let now = 1_000_000;
  const t = new BatteryTracker(d, { now: () => now });
  const offline = { ...dev('off', 50), status: { ...dev('off', 50).status, connected: false } } as DeviceSummary;
  t.record([dev('ghost', null, null), dev('nan', Number.NaN, false), offline]);

  const rows = t.snapshot({}, 15);
  const ghost = rows.find((r) => r.deviceId === 'ghost');
  assert.ok(ghost);
  assert.equal(ghost.level, null);
  assert.deepEqual(ghost.history, []);
  assert.equal(t.stats('ghost'), null);
  const ghostOverview = t.overview({}, 15).find((r) => r.deviceId === 'ghost');
  assert.ok(ghostOverview);
  assert.equal(ghostOverview.stats, null);
  assert.equal(t.stats('off'), null);
  assert.equal(t.stats('nan'), null);
  assert.equal(t.snapshot({}, 15).find((r) => r.deviceId === 'nan')?.level, null);
  done();
});

test('history still expires after 24 h', () => {
  const { d, done } = tmp();
  let now = 1_000_000;
  const t = new BatteryTracker(d, { now: () => now });
  t.record([dev('d', 80)]);
  t.flush();
  now += 25 * 3600 * 1000;
  const t2 = new BatteryTracker(d, { now: () => now });
  assert.deepEqual(t2.snapshot({}, 15), []);
  assert.equal(t2.stats('d'), null);
  done();
});

// ---- Health evaluation ----------------------------------------------------------------------
const sample = (level: number | null, charging: boolean | null = false, at = 1000, deviceId = 'd') => ({ deviceId, level, charging, at });

test('health config sanitises thresholds and hysteresis', () => {
  const c = sanitizeBatteryHealthConfig({ low: 20, critical: 25 });
  assert.equal(c.low, 20);
  assert.equal(c.critical, 19);
  assert.equal(sanitizeBatteryHealthConfig({ low: 0 }).critical, 0);
  assert.equal(sanitizeBatteryHealthConfig({ low: 150 }).low, 100);
  assert.equal(sanitizeBatteryHealthConfig({ critical: -5 }).critical, 0);
  assert.equal(sanitizeBatteryHealthConfig({ hysteresis: -3 }).hysteresis, 0);
  assert.equal(sanitizeBatteryHealthConfig({ hysteresis: 500 }).hysteresis, 50);
  assert.equal(sanitizeBatteryHealthConfig({ snoozeUntil: Number.NaN }).snoozeUntil, null);
  assert.equal(sanitizeBatteryHealthConfig({ enabled: 'no' as unknown as boolean }).enabled, true);
});

test('low alert fires once per discharge cycle and re-arms after recovery', () => {
  let state: BatteryHealthState = { ...INITIAL_BATTERY_HEALTH_STATE };
  const at = (level: number, t: number, charging = false) => {
    const r = evaluateBatteryHealth(sample(level, charging, t), DEFAULT_BATTERY_HEALTH_CONFIG, state, t);
    state = r.state;
    return r.alert;
  };

  const first = at(15, 1);
  assert.ok(first);
  assert.equal(first.kind, 'low');
  assert.equal(first.threshold, 20);
  assert.equal(first.level, 15);
  assert.equal(at(14, 2), null);
  assert.equal(at(13, 3), null);

  // Recovery above low + hysteresis (25) re-arms.
  assert.equal(at(25, 4), null);
  const again = at(15, 5);
  assert.ok(again);
  assert.equal(again.kind, 'low');

  // Below the hysteresis band nothing re-arms.
  assert.equal(at(24, 6), null);
  assert.equal(at(15, 7), null);
});

test('critical precedence, escalation and hysteresis', () => {
  let state: BatteryHealthState = { ...INITIAL_BATTERY_HEALTH_STATE };
  const at = (level: number, t: number, charging = false) => {
    const r = evaluateBatteryHealth(sample(level, charging, t), DEFAULT_BATTERY_HEALTH_CONFIG, state, t);
    state = r.state;
    return r.alert;
  };

  assert.equal(at(25, 1), null);
  const low = at(18, 2);
  assert.equal(low?.kind, 'low');
  const critical = at(8, 3);
  assert.equal(critical?.kind, 'critical');
  assert.equal(critical?.threshold, 10);
  assert.equal(at(5, 4), null);

  // Re-arm at low + hysteresis, then critical again.
  assert.equal(at(25, 5), null);
  assert.equal(at(18, 6)?.kind, 'low');
  assert.equal(at(9, 7)?.kind, 'critical');
  assert.equal(at(9, 8), null);
});

test('charging starts a new cycle and re-arms alerts', () => {
  let state: BatteryHealthState = { ...INITIAL_BATTERY_HEALTH_STATE };
  const at = (level: number, charging: boolean, t: number) => {
    const r = evaluateBatteryHealth(sample(level, charging, t), DEFAULT_BATTERY_HEALTH_CONFIG, state, t);
    state = r.state;
    return r.alert;
  };

  assert.equal(at(18, false, 1)?.kind, 'low');
  assert.equal(at(18, false, 2), null);
  assert.equal(at(18, true, 3), null); // charging resets
  assert.equal(state.lowShown, false);
  assert.equal(state.criticalShown, false);
  assert.equal(at(19, false, 4)?.kind, 'low');
});

test('snooze suppresses alerts but they fire once after expiry', () => {
  const config: BatteryHealthConfig = { ...DEFAULT_BATTERY_HEALTH_CONFIG, snoozeUntil: 5000 };
  const snoozed = evaluateBatteryHealth(sample(15, false, 4000), config, INITIAL_BATTERY_HEALTH_STATE, 4000);
  assert.equal(snoozed.alert, null);
  assert.equal(snoozed.state.lowShown, false);

  const after = evaluateBatteryHealth(sample(15, false, 5001), config, snoozed.state, 5001);
  assert.ok(after.alert);
  assert.equal(after.alert.kind, 'low');
  assert.equal(evaluateBatteryHealth(sample(15, false, 5002), config, after.state, 5002).alert, null);
});

test('disabled and unknown samples never alert and do not disturb cycle state', () => {
  const off = { ...DEFAULT_BATTERY_HEALTH_CONFIG, enabled: false };
  const r1 = evaluateBatteryHealth(sample(1, false, 1), off, INITIAL_BATTERY_HEALTH_STATE, 1);
  assert.equal(r1.alert, null);
  assert.equal(r1.state.lowShown, false);

  const alerted = evaluateBatteryHealth(sample(12, false, 2), DEFAULT_BATTERY_HEALTH_CONFIG, INITIAL_BATTERY_HEALTH_STATE, 2);
  assert.ok(alerted.alert);
  for (const level of [null, Number.NaN, undefined as unknown as number]) {
    const r = evaluateBatteryHealth(sample(level, false, 3), DEFAULT_BATTERY_HEALTH_CONFIG, alerted.state, 3);
    assert.equal(r.alert, null);
    assert.equal(r.state.lowShown, true);
    assert.equal(r.state.criticalShown, false);
  }

  // Charging unknown: a reported low level still alerts.
  const unknownCharging = evaluateBatteryHealth(sample(8, null, 4), DEFAULT_BATTERY_HEALTH_CONFIG, INITIAL_BATTERY_HEALTH_STATE, 4);
  assert.equal(unknownCharging.alert?.kind, 'critical');
});

test('evaluation is pure and stable', () => {
  const state: BatteryHealthState = { ...INITIAL_BATTERY_HEALTH_STATE };
  const before = JSON.stringify(state);
  const config: BatteryHealthConfig = { ...DEFAULT_BATTERY_HEALTH_CONFIG };
  const a = evaluateBatteryHealth(sample(9, false, 10), config, state, 10);
  const b = evaluateBatteryHealth(sample(9, false, 10), config, state, 10);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(state), before);
  assert.notEqual(a.state, state);
});

test('health centre keeps per-device config, state and snooze', () => {
  const center = new BatteryHealthCenter({ low: 20 });
  assert.equal(center.configFor('a').enabled, true);
  assert.equal(center.configFor('a').critical, 10);

  const snoozeUntil = center.snooze('a', 60_000, 1_000_000);
  assert.equal(snoozeUntil, 1_060_000);
  assert.equal(center.configFor('a').snoozeUntil, 1_060_000);
  assert.equal(center.evaluate(sample(5, false, 1_000_500, 'a')), null);
  const alert = center.evaluate(sample(5, false, 1_060_001, 'a'));
  assert.equal(alert?.kind, 'critical');
  assert.equal(center.evaluate(sample(5, false, 1_060_002, 'a')), null);

  center.configure('b', { enabled: false });
  assert.equal(center.evaluate(sample(5, false, 1_000_000, 'b')), null);
  assert.equal(center.configFor('a').enabled, true);

  center.configure('a', { low: 30, critical: 25 });
  assert.equal(center.configFor('a').low, 30);
  assert.equal(center.configFor('a').critical, 25);
  center.configure('a', { critical: 40 });
  assert.equal(center.configFor('a').critical, 29);

  center.snooze('a', 0);
  assert.equal(center.configFor('a').snoozeUntil, null);
  assert.equal(center.stateFor('a').lastLevel, 5);
  center.reset('a');
  assert.equal(center.stateFor('a').lastLevel, null);
  assert.equal(center.stateFor('b').lastLevel, 5);
  center.reset();
  assert.equal(center.stateFor('b').lastLevel, null);
});
