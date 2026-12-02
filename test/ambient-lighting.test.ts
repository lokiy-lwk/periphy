// Ambient lighting engine: frame -> zone colour mapping, layouts, smoothing, throttle and guards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AmbientEngine, averageZones, zoneRects, resolveOptions
} from '../src/main/features/lighting/ambient';
import type { ScreenFrame, ZoneRect } from '../src/main/features/lighting/ambient';

function solid(width: number, height: number, r: number, g: number, b: number, a = 255): ScreenFrame {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return { data, width, height };
}

/** 4x2 frame: left half red, right half blue. */
function splitFrame(): ScreenFrame {
  const frame = solid(4, 2, 0, 0, 0);
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 4; x++) {
      const i = (y * 4 + x) * 4;
      if (x < 2) { frame.data[i] = 255; frame.data[i + 1] = 0; frame.data[i + 2] = 0; }
      else { frame.data[i] = 0; frame.data[i + 1] = 0; frame.data[i + 2] = 255; }
    }
  }
  return frame;
}

const full = (width: number, height: number): ZoneRect[] => [{ x: 0, y: 0, width, height }];

test('solid frames map to the expected RGB values', () => {
  const cases: Array<[number, number, number, number, number]> = [
    [255, 0, 0, 4, 4],
    [0, 255, 0, 3, 2],
    [0, 0, 255, 1, 5],
    [128, 128, 128, 2, 2],
    [255, 255, 255, 2, 3],
    [10, 20, 30, 1, 1]
  ];
  for (const [r, g, b, w, h] of cases) {
    const [color] = averageZones(solid(w, h, r, g, b), full(w, h));
    assert.deepEqual(color, { r, g, b });
    const [engineColor] = new AmbientEngine().compute(solid(w, h, r, g, b), full(w, h), 0);
    assert.deepEqual(engineColor, { r, g, b });
  }
});

test('arbitrary zone rectangles sample only their region and clip to the frame', () => {
  const frame = splitFrame();
  const zones: ZoneRect[] = [
    { id: 'left', x: 0, y: 0, width: 2, height: 2 },
    { id: 'right', x: 2, y: 0, width: 2, height: 2 },
    { id: 'outside', x: 10, y: 0, width: 5, height: 2 },
    { id: 'partial', x: 3, y: 0, width: 5, height: 2 }
  ];
  const colors = averageZones(frame, zones);
  assert.deepEqual(colors[0], { r: 255, g: 0, b: 0 });
  assert.deepEqual(colors[1], { r: 0, g: 0, b: 255 });
  assert.deepEqual(colors[2], { r: 0, g: 0, b: 0 });
  assert.deepEqual(colors[3], { r: 0, g: 0, b: 255 });
  assert.equal(colors.length, 4);
});

test('averaging blends in linear light by default and in gamma space when linear:false', () => {
  const frame = solid(2, 1, 0, 0, 0);
  frame.data[4] = 255; frame.data[5] = 255; frame.data[6] = 255;
  frame.data[7] = 255;
  const [linear] = averageZones(frame, full(2, 1));
  // 0.5 in linear light encodes to ~186 in sRGB/gamma 2.2, not 128.
  assert.ok(Math.abs(linear.r - 186) <= 1, `linear average was ${linear.r}`);
  assert.equal(linear.r, linear.g);
  assert.equal(linear.g, linear.b);
  const [encoded] = averageZones(frame, full(2, 1), { linear: false });
  assert.equal(encoded.r, 128);
  const [customGamma] = averageZones(frame, full(2, 1), { gamma: 1 });
  assert.equal(customGamma.r, 128);
});

test('edge layouts tile the requested strip without gaps', () => {
  const screen = { width: 1000, height: 500 };
  const top = zoneRects(screen, { kind: 'edge', edge: 'top', count: 4, thickness: 0.2 });
  assert.deepEqual(top, [
    { x: 0, y: 0, width: 250, height: 100 },
    { x: 250, y: 0, width: 250, height: 100 },
    { x: 500, y: 0, width: 250, height: 100 },
    { x: 750, y: 0, width: 250, height: 100 }
  ]);
  const bottom = zoneRects(screen, { kind: 'edge', edge: 'bottom', count: 2, thickness: 0.1 });
  assert.deepEqual(bottom, [
    { x: 0, y: 450, width: 500, height: 50 },
    { x: 500, y: 450, width: 500, height: 50 }
  ]);
  const left = zoneRects(screen, { kind: 'edge', edge: 'left', count: 2, thickness: 0.2 });
  assert.deepEqual(left, [
    { x: 0, y: 0, width: 200, height: 250 },
    { x: 0, y: 250, width: 200, height: 250 }
  ]);
  const right = zoneRects(screen, { kind: 'edge', edge: 'right', count: 2, thickness: 0.2 });
  assert.deepEqual(right, [
    { x: 800, y: 0, width: 200, height: 250 },
    { x: 800, y: 250, width: 200, height: 250 }
  ]);
});

test('border layout walks the perimeter clockwise from the top-left', () => {
  const border = zoneRects({ width: 1000, height: 500 }, { kind: 'border', count: 2, thickness: 0.1 });
  assert.equal(border.length, 8);
  assert.deepEqual(border[0], { x: 0, y: 0, width: 500, height: 50 });
  assert.deepEqual(border[2], { x: 900, y: 0, width: 100, height: 250 });
  assert.deepEqual(border[4], { x: 500, y: 450, width: 500, height: 50 });
  assert.deepEqual(border[6], { x: 0, y: 250, width: 100, height: 250 });
});

test('grid layout is row-major and covers the screen', () => {
  const cells = zoneRects({ width: 300, height: 200 }, { kind: 'grid', cols: 2, rows: 3 });
  assert.equal(cells.length, 6);
  assert.deepEqual(cells[0], { x: 0, y: 0, width: 150, height: 67 });
  assert.deepEqual(cells[5], { x: 150, y: 133, width: 150, height: 67 });
  for (const cell of cells) {
    assert.ok(cell.x >= 0 && cell.y >= 0 && cell.x + cell.width <= 300 && cell.y + cell.height <= 200);
  }
});

test('smoothing converges monotonically to the target', () => {
  const engine = new AmbientEngine({ smoothing: 0.5 });
  const black = solid(2, 2, 0, 0, 0);
  const red = solid(2, 2, 255, 0, 0);
  let now = 0;
  const first = engine.compute(black, full(2, 2), now);
  assert.deepEqual(first[0], { r: 0, g: 0, b: 0 });
  const samples: number[] = [];
  for (let i = 1; i <= 12; i++) {
    now += 16;
    samples.push(engine.compute(red, full(2, 2), now)[0].r);
  }
  assert.ok(samples[0] < 255, 'smoothing must not jump straight to the target');
  for (let i = 1; i < samples.length; i++) assert.ok(samples[i] >= samples[i - 1], 'smoothing must be monotonic');
  assert.ok(samples[samples.length - 1] >= 254, `expected convergence, got ${samples[samples.length - 1]}`);
  assert.deepEqual(engine.compute(red, full(2, 2), now + 16)[0], { r: 255, g: 0, b: 0 });
});

test('smoothing:0 responds immediately and reset clears temporal state', () => {
  const engine = new AmbientEngine();
  const red = solid(1, 1, 255, 0, 0);
  assert.deepEqual(engine.compute(red, full(1, 1), 0)[0], { r: 255, g: 0, b: 0 });
  engine.setOptions({ smoothing: 0.5 });
  const black = solid(1, 1, 0, 0, 0);
  assert.equal(engine.compute(black, full(1, 1), 16)[0].r, 128);
  engine.reset();
  engine.setOptions({ smoothing: 0 });
  assert.deepEqual(engine.compute(red, full(1, 1), 32)[0], { r: 255, g: 0, b: 0 });
});

test('FPS throttle returns cached colours inside the target interval', () => {
  const engine = new AmbientEngine({ fps: 10 });
  const red = solid(1, 1, 255, 0, 0);
  const blue = solid(1, 1, 0, 0, 255);
  assert.deepEqual(engine.compute(red, full(1, 1), 0)[0], { r: 255, g: 0, b: 0 });
  assert.deepEqual(engine.compute(blue, full(1, 1), 50)[0], { r: 255, g: 0, b: 0 });
  assert.deepEqual(engine.compute(blue, full(1, 1), 99)[0], { r: 255, g: 0, b: 0 });
  assert.deepEqual(engine.compute(blue, full(1, 1), 100)[0], { r: 0, g: 0, b: 255 });
});

test('explicit intervalMs overrides fps and interval 0 disables throttling', () => {
  const engine = new AmbientEngine({ fps: 60, intervalMs: 1000 });
  const red = solid(1, 1, 255, 0, 0);
  const blue = solid(1, 1, 0, 0, 255);
  assert.deepEqual(engine.compute(red, full(1, 1), 0)[0], { r: 255, g: 0, b: 0 });
  assert.deepEqual(engine.compute(blue, full(1, 1), 500)[0], { r: 255, g: 0, b: 0 });
  assert.deepEqual(engine.compute(blue, full(1, 1), 1000)[0], { r: 0, g: 0, b: 255 });

  const unthrottled = new AmbientEngine({ intervalMs: 0 });
  assert.deepEqual(unthrottled.compute(red, full(1, 1), 0)[0], { r: 255, g: 0, b: 0 });
  assert.deepEqual(unthrottled.compute(blue, full(1, 1), 0)[0], { r: 0, g: 0, b: 255 });
});

test('invalid frames and zones are rejected', () => {
  const engine = new AmbientEngine();
  const zone = full(4, 4);
  assert.throws(() => engine.compute({ data: new Uint8Array(4 * 4 * 4 - 1), width: 4, height: 4 }, zone), RangeError);
  assert.throws(() => engine.compute({ data: new Uint8Array(4), width: 0, height: 1 }, zone), RangeError);
  assert.throws(() => engine.compute({ data: new Uint8Array(4), width: 1.5, height: 1 }, zone), RangeError);
  assert.throws(() => engine.compute({ data: new Uint8Array(4), width: 1, height: Number.NaN }, zone), RangeError);
  const noData = { data: null, width: 4, height: 4 } as unknown as ScreenFrame;
  assert.throws(() => engine.compute(noData, zone), TypeError);
  const shortAccessor = { data: { length: 3 }, width: 1, height: 1 } as unknown as ScreenFrame;
  assert.throws(() => engine.compute(shortAccessor, zone), RangeError);
  assert.throws(() => engine.compute(solid(1, 1, 0, 0, 0), [{ x: 0, y: 0, width: Number.NaN, height: 1 }]), RangeError);
  assert.throws(() => engine.compute(solid(1, 1, 0, 0, 0), [{ x: 0, y: 0, width: -1, height: 1 }]), RangeError);
  assert.throws(() => engine.compute(solid(1, 1, 0, 0, 0), null as unknown as ZoneRect[]), TypeError);
});

test('zoneRects rejects invalid screens and layouts', () => {
  assert.throws(() => zoneRects({ width: 0, height: 10 }, { kind: 'grid', cols: 1, rows: 1 }), RangeError);
  assert.throws(() => zoneRects({ width: 10, height: 10 }, { kind: 'edge', edge: 'top', count: 0 }), RangeError);
  assert.throws(() => zoneRects({ width: 10, height: 10 }, { kind: 'edge', edge: 'top', count: 2.5 }), RangeError);
  assert.throws(() => zoneRects({ width: 10, height: 10 }, { kind: 'grid', cols: 33, rows: 1 }), RangeError);
  assert.throws(() => zoneRects({ width: 10, height: 10 }, { kind: 'nope' } as never), TypeError);
  assert.throws(() => zoneRects({ width: 10, height: 10 }, { kind: 'edge', edge: 'top', count: 1, thickness: 0 }), RangeError);
});

test('brightness and saturation are clamped and applied', () => {
  const frame = solid(2, 2, 200, 100, 50);
  const zones = full(2, 2);
  const base = averageZones(frame, zones);
  assert.deepEqual(base[0], { r: 200, g: 100, b: 50 });

  const half = averageZones(frame, zones, { brightness: 0.5 });
  assert.deepEqual(half[0], { r: 100, g: 50, b: 25 });
  const off = averageZones(frame, zones, { brightness: 0 });
  assert.deepEqual(off[0], { r: 0, g: 0, b: 0 });
  const overshoot = averageZones(frame, zones, { brightness: 5 });
  assert.deepEqual(overshoot, base, 'brightness above 1 must clamp to 1');

  const grey = averageZones(frame, zones, { saturation: 0 });
  assert.deepEqual(grey[0], { r: 118, g: 118, b: 118 });
  const boosted = averageZones(frame, zones, { saturation: 10 });
  const boosted3 = averageZones(frame, zones, { saturation: 3 });
  assert.deepEqual(boosted, boosted3, 'saturation above 3 must clamp to 3');
  assert.deepEqual(boosted[0], { r: 255, g: 65, b: 0 });

  const resolved = resolveOptions({ brightness: 9, saturation: 9, fps: 1000, smoothing: 5, gamma: 0.01 });
  assert.equal(resolved.brightness, 1);
  assert.equal(resolved.saturation, 3);
  assert.equal(resolved.intervalMs, 1000 / 240);
  assert.equal(resolved.smoothing, 0.999);
  assert.equal(resolved.gamma, 0.5);
  assert.throws(() => resolveOptions({ brightness: Number.NaN }), TypeError);
  assert.throws(() => resolveOptions({ linear: 'yes' } as never), TypeError);
});
