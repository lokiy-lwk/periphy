// Procedural gaming mouse, original design. One parametric shell (plan outline with a tapered nose and
// a grip waist, a hump profile, a cross-section with concave sides over a flared base), two button
// plates floating over a dark seam so the split reads clearly, a ridged rubber wheel in a slot, a DPI
// button, side buttons, rubber side grips, a lit emblem on the palm and an optional underglow strip.
// Shape parameters come from device.json "model" (length, width, height, humpPosition, ambidextrous,
// sideButtons, underglow); everything has a sensible default.
import * as THREE from 'three';
import { ParametricGeometry } from 'three/examples/jsm/geometries/ParametricGeometry.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { KEYCAP, LIGHT, RUBBER } from './materials';
import { bell, flag, num, se, smooth, type ModelResult, type Shape } from './types';

const TAU = Math.PI * 2;

export function mouseModel(shape: Shape): ModelResult {
  const L = num(shape, 'length', 12, 8, 16);
  const W = num(shape, 'width', 3.1, 2.2, 4.4);
  const H = num(shape, 'height', 3.6, 2, 5);
  const hump = num(shape, 'humpPosition', 0.62, 0, 1);
  const ambi = flag(shape, 'ambidextrous', false);
  const sideCount = Math.round(num(shape, 'sideButtons', 2, 0, 4));
  const underglow = flag(shape, 'underglow', false);
  const BASE = 0.3;

  /* ---------- the shell surface ---------- */
  // u: 0 = nose, 1 = tail. theta: 0 = right side, pi/2 = top, pi = left side, 3pi/2 = bottom.
  const halfW = (u: number, side: number) => {
    const ends = Math.pow(Math.max(0, Math.sin(Math.PI * u)), 0.16);
    const taper = 0.86 + 0.14 * smooth(0, 0.68, u);
    const waist = 1 - (ambi ? 0.07 : side < 0 ? 0.09 : 0.05) * bell(u, 0.5, 0.16);
    const palm = ambi ? 1 : side > 0 ? 1 + 0.05 * bell(u, 0.74, 0.15) : 1 + 0.03 * bell(u, 0.68, 0.18);
    return W * ends * taper * waist * palm;
  };
  const topH = (u: number) => {
    const ends = Math.pow(Math.max(0, Math.sin(Math.PI * u)), 0.2);
    const sigma = u < hump ? 0.44 : 0.26;
    return H * ends * (0.56 + 0.44 * Math.exp(-(((u - hump) / sigma) ** 2)));
  };
  const concL = ambi ? 0.06 : 0.085, concR = ambi ? 0.06 : 0.045;
  const P = (u: number, th: number, out: THREE.Vector3): THREE.Vector3 => {
    const c = Math.cos(th), s = Math.sin(th);
    const side = c >= 0 ? 1 : -1;
    const hw = halfW(u, side);
    const z = (u - 0.5) * L;
    if (s >= 0) {
      const phi = Math.asin(Math.min(1, s));
      const dent = 1 - (side > 0 ? concR : concL) * bell(phi, 0.55, 0.28) * bell(u, 0.55, 0.26);
      return out.set(hw * se(c, 2.6) * dent, topH(u) * se(s, 2.4), z);
    }
    return out.set(hw * se(c, 7), BASE * se(s, 7), z);
  };
  const ta = new THREE.Vector3(), tb = new THREE.Vector3(), tc = new THREE.Vector3(), td = new THREE.Vector3(), tn = new THREE.Vector3();
  const E = 1e-3;
  /** Outward surface normal (finite differences). */
  const normalAt = (u: number, th: number, out: THREE.Vector3) => {
    P(Math.min(1, u + E), th, ta).sub(P(Math.max(0, u - E), th, tb));
    P(u, th + E, tc).sub(P(u, th - E, td));
    return out.crossVectors(tc, ta).normalize();
  };
  /** Angle on the top half where the shell reaches x (inverse of the superellipse near the top). */
  const thetaForX = (u: number, x: number) => {
    const hw = halfW(u, x >= 0 ? 1 : -1);
    const c = Math.sign(x) * Math.min(1, Math.pow(Math.abs(x) / hw, 1 / 0.769));
    return Math.acos(c);
  };
  /** A surface patch over (u, theta) lifted by `offset` along the normal. theta must decrease with b. */
  const patch = (uOf: (a: number) => number, thOf: (a: number, b: number) => number, offset: number, segA = 48, segB = 20) =>
    new ParametricGeometry((a, b, t) => {
      const u = uOf(a), th = thOf(a, b);
      P(u, th, t);
      return t.addScaledVector(normalAt(u, th, tn), offset);
    }, segA, segB);
  const lerp = (x: number, y: number, k: number) => x + (y - x) * k;

  const root = new THREE.Group();
  const lights: THREE.MeshStandardMaterial[] = [];

  // Main buttons: front 42 % of the top, split down the middle, with a slot for the wheel.
  const UB = 0.42, U0 = 0.014, EDGE = 0.62, GAP = 0.018;
  const slot = (u: number) => 0.13 * smooth(0.07, 0.11, u) * (1 - smooth(0.35, 0.39, u));

  const SLICES = 180, STACKS = 120;
  const bodyGeo = new ParametricGeometry((a, b, t) => P(a, (1 - b) * TAU, t), SLICES, STACKS);
  {
    // Vertex colours: soft-touch shell, a near-black seam under the buttons and a matte base.
    const shell = new THREE.Color(0x1d212c), seam = new THREE.Color(0x050608), base = new THREE.Color(0x0b0c10);
    const n = bodyGeo.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i <= STACKS; i++) {
      const th = (1 - i / STACKS) * TAU;
      const s = Math.sin(th);
      const phi = s > 0 ? Math.asin(Math.min(1, s)) : -1;
      for (let j = 0; j <= SLICES; j++) {
        const u = j / SLICES;
        const k = (i * (SLICES + 1) + j) * 3;
        const c = s < -0.12 ? base : u > U0 * 0.5 && u < UB + 0.01 && phi > EDGE - 0.05 ? seam : shell;
        col[k] = c.r; col[k + 1] = c.g; col[k + 2] = c.b;
      }
    }
    bodyGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const bodyMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.56, metalness: 0.04, clearcoat: 0.3, clearcoatRoughness: 0.5 });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.castShadow = true;
  root.add(body);

  const capMat = KEYCAP();
  capMat.side = THREE.DoubleSide;
  const uButton = (a: number) => lerp(U0, UB - 0.007, a);
  // Right button: from the side edge (EDGE) up to the centre gap; left button mirrors it.
  const right = new THREE.Mesh(patch(uButton, (a, b) => lerp(Math.PI / 2 - GAP - slot(uButton(a)), EDGE, b), 0.028, 64, 28), capMat);
  const left = new THREE.Mesh(patch(uButton, (a, b) => lerp(Math.PI - EDGE, Math.PI / 2 + GAP + slot(uButton(a)), b), 0.028, 64, 28), capMat);
  right.castShadow = left.castShadow = true;
  root.add(right, left);

  // Rubber side grips below the buttons, and a second panel on the right of ambidextrous shapes.
  const gripMat = RUBBER();
  gripMat.side = THREE.DoubleSide;
  const uGrip = (a: number) => lerp(0.34, 0.8, a);
  root.add(new THREE.Mesh(patch(uGrip, (_a, b) => lerp(Math.PI - 0.05, Math.PI - 0.32, b), 0.012, 40, 10), gripMat));
  root.add(new THREE.Mesh(patch(uGrip, (_a, b) => lerp(0.32, 0.05, b), 0.012, 40, 10), gripMat));

  /* ---------- wheel, DPI button ---------- */
  const uW = 0.215, R = 0.62, WW = 0.5;
  const wheelGeo = (() => {
    const rc = 0.12, pts: THREE.Vector2[] = [new THREE.Vector2(0.001, -WW / 2)];
    for (let i = 0; i <= 6; i++) { const a = -Math.PI / 2 + (i / 6) * (Math.PI / 2); pts.push(new THREE.Vector2(R - rc + Math.cos(a) * rc, -WW / 2 + rc + Math.sin(a) * rc)); }
    for (let i = 0; i <= 6; i++) { const a = (i / 6) * (Math.PI / 2); pts.push(new THREE.Vector2(R - rc + Math.cos(a) * rc, WW / 2 - rc + Math.sin(a) * rc)); }
    pts.push(new THREE.Vector2(0.001, WW / 2));
    const g = new THREE.LatheGeometry(pts, 96);
    // Tread: fine ridges on the rolling surface.
    const p = g.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const r = Math.hypot(v.x, v.z);
      if (r < R - 0.06) continue;
      const k = 1 + 0.045 * Math.max(0, Math.cos(Math.atan2(v.z, v.x) * 34));
      p.setXYZ(i, v.x * k, v.y, v.z * k);
    }
    g.computeVertexNormals();
    g.rotateZ(Math.PI / 2);
    return g;
  })();
  const wheelTop = topH(uW);
  const wheel = new THREE.Mesh(wheelGeo, RUBBER());
  wheel.position.set(0, wheelTop - R * 0.38, (uW - 0.5) * L);
  wheel.castShadow = true;
  root.add(wheel);
  const wheelLight = LIGHT(); lights.push(wheelLight);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(R * 0.985, 0.028, 8, 64), wheelLight);
  ring.rotation.y = Math.PI / 2;
  ring.position.copy(wheel.position);
  root.add(ring);

  const uD = 0.322;
  const dpi = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.16, 0.58, 2, 0.06), KEYCAP());
  const slope = Math.atan2(topH(uD + 0.01) - topH(uD - 0.01), 0.02 * L);
  dpi.position.set(0, topH(uD) + 0.035, (uD - 0.5) * L);
  dpi.rotation.x = -slope;
  root.add(dpi);

  /* ---------- side buttons ---------- */
  const sideButton = (u0: number, u1: number, phi: number, onLeft: boolean) => {
    const uc = (u0 + u1) / 2;
    const th = onLeft ? Math.PI - phi : phi;
    const pos = P(uc, th, new THREE.Vector3());
    const n = normalAt(uc, th, new THREE.Vector3());
    const t = P(u1, th, new THREE.Vector3()).sub(P(u0, th, new THREE.Vector3()));
    const len = t.length();
    t.normalize();
    const x = new THREE.Vector3().crossVectors(t, n).normalize();
    const geo = new THREE.CapsuleGeometry(0.17, Math.max(0.1, len - 0.34), 6, 16);
    const m = new THREE.Mesh(geo, KEYCAP());
    m.matrixAutoUpdate = false;
    const basis = new THREE.Matrix4().makeBasis(x, t, n);
    m.matrix.compose(pos.addScaledVector(n, 0.02), new THREE.Quaternion().setFromRotationMatrix(basis), new THREE.Vector3(1, 1, 0.5));
    m.castShadow = true;
    return m;
  };
  if (sideCount > 0) {
    const span = [0.31, 0.66], seg = (span[1] - span[0]) / sideCount;
    for (let i = 0; i < sideCount; i++) {
      const u0 = span[0] + i * seg + 0.006, u1 = span[0] + (i + 1) * seg - 0.006;
      root.add(sideButton(u0, u1, 0.44, true));
      if (ambi) root.add(sideButton(u0, u1, 0.44, false));
    }
  }

  /* ---------- emblem on the palm (Periphy hexagon, original) ---------- */
  const logoMat = LIGHT(); lights.push(logoMat);
  {
    const hex = (r: number) => Array.from({ length: 6 }, (_, i) => { const a = Math.PI / 6 + (i * Math.PI) / 3; return new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r); });
    const outer = new THREE.Shape(hex(0.62));
    outer.holes.push(new THREE.Path(hex(0.47).reverse()));
    const shapes: THREE.Shape[] = [outer];
    // Three level bars inside the hexagon.
    [[-0.2, 0.3], [0, 0.42], [0.2, 0.22]].forEach(([x, h]) => {
      const s = new THREE.Shape();
      s.moveTo(x - 0.045, -h / 2); s.lineTo(x + 0.045, -h / 2); s.lineTo(x + 0.045, h / 2); s.lineTo(x - 0.045, h / 2); s.closePath();
      shapes.push(s);
    });
    const geo = new THREE.ShapeGeometry(shapes, 6);
    const uL = Math.min(0.86, Math.max(0.62, hump + 0.14));
    const p = geo.attributes.position;
    const v = new THREE.Vector3(), nn = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      const sx = p.getX(i), sy = p.getY(i);
      const u = uL - sy / L;
      const th = thetaForX(u, sx);
      P(u, th, v).addScaledVector(normalAt(u, th, nn), 0.016);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    root.add(new THREE.Mesh(geo, logoMat));
  }

  /* ---------- underglow ---------- */
  if (underglow) {
    const underMat = LIGHT(); lights.push(underMat);
    const loop: THREE.Vector3[] = [];
    for (let i = 0; i <= 64; i++) { const u = 0.03 + (i / 64) * 0.94; loop.push(P(u, -0.06, new THREE.Vector3()).add(new THREE.Vector3(0.03, 0, 0))); }
    for (let i = 64; i >= 0; i--) { const u = 0.03 + (i / 64) * 0.94; loop.push(P(u, Math.PI + 0.06, new THREE.Vector3()).add(new THREE.Vector3(-0.03, 0, 0))); }
    root.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(loop, true), 200, 0.045, 6, true), underMat));
  }

  // Sit on the floor.
  root.position.y = BASE;
  const group = new THREE.Group();
  group.add(root);
  return { root: group, lights, view: { azimuth: -2.42, elevation: 0.5, fill: 0.92 }, sway: 0.16, floorGlow: underglow ? 0.9 : 0.45 };
}
