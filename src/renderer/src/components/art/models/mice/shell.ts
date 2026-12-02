// Mouse bodies built the way they are designed: a top-view outline (left and right half-widths along the length),
// a side-view profile (height along the length) and a cross-section shape, lofted into one smooth closed shell with
// rounded nose and tail. Each style is data (dimensions in millimetres and control points taken from the usual
// proportions of the archetype) plus the parts it has: button split lines, wheel, DPI button, side buttons, logo,
// underglow, honeycomb holes, MMO side grid. Every LED is a zone (logo, wheel, dpi, underglow, left, back).
// Original archetypes only: no real product's exact shape, logo or branding.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { GROOVE, KEYCAP, LIGHT, RUBBER, SOFT } from '../materials';
import { flag, num, type ModelResult, type Shape } from '../types';

/** mm -> scene units (a 125 mm mouse is 12.5 long, like the other models). */
const MM = 0.1;

type Curve = Array<[t: number, v: number]>;

export interface StyleSpec {
  length: number;           // mm
  right: Curve;             // half-width on the right side (mm) along t (0 = nose, 1 = tail)
  left: Curve;              // half-width on the left side
  height: Curve;            // top height (mm)
  apexShift?: Curve;        // lateral shift of the top ridge (mm, + = right)
  sideRound?: number;       // cross-section side exponent (2 = round, 3 = boxy)
  topRound?: number;        // cross-section top exponent
  noseRound?: number;       // share of the length used to round the nose
  tailRound?: number;       // share of the length used to round the tail
  buttonEnd?: number;       // t where the main buttons end
  wheelAt?: number;         // t of the wheel centre
  sideButtons?: number;     // left side buttons (2 by default)
  rightSideButtons?: boolean;
  logoAt?: number;
  holes?: boolean;          // honeycomb perforation
  mmoGrid?: boolean;        // 12-button side grid
  backStrip?: boolean;      // light strip round the tail
  roll?: number;            // body roll in radians (vertical mice)
  view?: ModelResult['view'];
}

/** Catmull-Rom through [t, v] points, clamped at the ends. */
function curve(points: Curve): (t: number) => number {
  const p = [...points].sort((a, b) => a[0] - b[0]);
  return (t: number) => {
    if (t <= p[0][0]) return p[0][1];
    if (t >= p[p.length - 1][0]) return p[p.length - 1][1];
    let i = 0;
    while (t > p[i + 1][0]) i++;
    const p0 = p[Math.max(0, i - 1)], p1 = p[i], p2 = p[i + 1], p3 = p[Math.min(p.length - 1, i + 2)];
    const u = (t - p1[0]) / (p2[0] - p1[0]);
    // tangents scaled to the segment (uniform-ish Catmull-Rom on unevenly spaced knots)
    const m1 = ((p2[1] - p0[1]) / (p2[0] - p0[0] || 1)) * (p2[0] - p1[0]);
    const m2 = ((p3[1] - p1[1]) / (p3[0] - p1[0] || 1)) * (p2[0] - p1[0]);
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * p1[1] + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * p2[1] + (u3 - u2) * m2;
  };
}

const spow = (a: number, e: number) => Math.sign(a) * Math.pow(Math.abs(a), e);

export class MouseShell {
  readonly L: number;
  private wr: (t: number) => number;
  private wl: (t: number) => number;
  private h: (t: number) => number;
  private apex: (t: number) => number;
  private ns: number;
  private nt: number;
  private nose: number;
  private tail: number;

  constructor(s: StyleSpec, scale: { length: number; width: number; height: number }) {
    this.L = s.length * MM * scale.length;
    const sw = MM * scale.width, sh = MM * scale.height;
    const r = curve(s.right), l = curve(s.left), h = curve(s.height), a = curve(s.apexShift ?? [[0, 0], [1, 0]]);
    this.wr = (t) => r(t) * sw;
    this.wl = (t) => l(t) * sw;
    this.h = (t) => h(t) * sh;
    this.apex = (t) => a(t) * sw;
    this.ns = 2 / (s.sideRound ?? 2.6);
    this.nt = 2 / (s.topRound ?? 2.2);
    this.nose = s.noseRound ?? 0.07;
    this.tail = s.tailRound ?? 0.1;
  }

  /** Quarter-ellipse rounding of the nose and tail (0 at the very ends, 1 in the middle). */
  private ends(t: number): number {
    const a = t < this.nose ? t / this.nose : 1;
    const b = t > 1 - this.tail ? (1 - t) / this.tail : 1;
    return Math.sqrt(Math.max(0, 1 - (1 - a) ** 2)) * Math.sqrt(Math.max(0, 1 - (1 - b) ** 2));
  }

  /** Point on the shell: t along the length (0 nose), th across (0 right base, PI/2 top, PI left base). */
  point(t: number, th: number, out = new THREE.Vector3()): THREE.Vector3 {
    const e = this.ends(t);
    const c = Math.cos(th), s = Math.sin(th);
    const w = c >= 0 ? this.wr(t) : this.wl(t);
    const x = spow(c, this.ns) * w * e + this.apex(t) * Math.pow(Math.max(0, s), 3) * e;
    // Height: the ends drop less than they narrow (a nose is low, not a point).
    const he = 0.35 + 0.65 * e;
    const y = Math.pow(Math.max(0, s), this.nt) * this.h(t) * he * Math.min(1, e * 4);
    return out.set(x, y, (t - 0.5) * this.L);
  }

  /** Outward unit normal (finite differences). */
  normal(t: number, th: number, out = new THREE.Vector3()): THREE.Vector3 {
    const d = 1e-3;
    const a = this.point(Math.min(1, t + d), th).sub(this.point(Math.max(0, t - d), th));
    const b = this.point(t, th + d).sub(this.point(t, th - d));
    return out.crossVectors(a, b).normalize();
  }

  /** Orientation for a part sitting on the surface: x along the length, y = normal, z across. */
  frame(t: number, th: number): THREE.Quaternion {
    const n = this.normal(t, th);
    const along = this.point(Math.min(1, t + 1e-3), th).sub(this.point(Math.max(0, t - 1e-3), th)).normalize();
    const across = new THREE.Vector3().crossVectors(along, n).normalize();
    const along2 = new THREE.Vector3().crossVectors(n, across).normalize();
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(along2, n, across));
  }

  geometry(segT = 160, segTh = 96): THREE.BufferGeometry {
    const pos: number[] = [], idx: number[] = [];
    const v = new THREE.Vector3();
    for (let i = 0; i <= segT; i++) {
      const t = i / segT;
      for (let j = 0; j <= segTh; j++) { this.point(t, (j / segTh) * Math.PI, v); pos.push(v.x, v.y, v.z); }
    }
    const row = segTh + 1;
    for (let i = 0; i < segT; i++) for (let j = 0; j < segTh; j++) {
      const a = i * row + j, b = a + row;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  /** Base outline (x, z) going round the mouse at floor level. */
  outline(n = 120, inset = 0): THREE.Vector2[] {
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= n; i++) { const p = this.point(i / n, 0.02); pts.push(new THREE.Vector2(p.x - inset, p.z)); }
    for (let i = n; i >= 0; i--) { const p = this.point(i / n, Math.PI - 0.02); pts.push(new THREE.Vector2(p.x + inset, p.z)); }
    return pts;
  }

  /** A thin tube following the surface between two (t, th) points (button split lines, light strips). */
  line(from: [number, number], to: [number, number], radius: number, lift = 0.012, steps = 48): THREE.TubeGeometry {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= steps; i++) {
      const k = i / steps;
      const t = from[0] + (to[0] - from[0]) * k, th = from[1] + (to[1] - from[1]) * k;
      pts.push(this.point(t, th).add(this.normal(t, th).multiplyScalar(lift)));
    }
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), steps, radius, 6, false);
  }
}

/** The archetypes, in millimetres. Numbers follow typical published dimensions for each kind of mouse. */
export const STYLES: Record<string, StyleSpec> = {
  // Medium, slightly right-leaning shape (default).
  classic: {
    length: 124,
    right: [[0, 28], [0.25, 30], [0.5, 29.5], [0.7, 32], [0.88, 30], [1, 24]],
    left: [[0, 28], [0.25, 29.5], [0.5, 27.5], [0.7, 31], [0.88, 29.5], [1, 24]],
    height: [[0, 21], [0.18, 30], [0.42, 37], [0.6, 40], [0.78, 38], [0.92, 30], [1, 20]],
    apexShift: [[0, 0], [0.6, -1.5], [1, 0]]
  },
  // Right-handed ergonomic: tall rear hump, right flank flares out for ring/little fingers, thumb groove on the left.
  ergo: {
    length: 127, sideRound: 2.4, // ~127 x 68 x 44 mm class
    right: [[0, 27], [0.22, 30], [0.45, 33], [0.66, 36.5], [0.84, 34], [1, 25]],
    left: [[0, 29], [0.22, 29], [0.42, 25.5], [0.62, 28.5], [0.84, 29.5], [1, 23]],
    height: [[0, 23], [0.18, 32], [0.42, 40.5], [0.63, 44], [0.8, 42], [0.93, 33], [1, 21]],
    apexShift: [[0, -1], [0.5, -4], [0.75, -5], [1, -2]],
    view: { azimuth: -2.45, elevation: 0.5, fill: 0.92 }
  },
  // Symmetrical esports shape: low centred hump, flat-ish sides, pinched waist both sides.
  ambi: {
    length: 125, // ~125 x 63.5 x 40 mm class sideRound: 2.9, rightSideButtons: true,
    right: [[0, 29], [0.25, 31], [0.5, 28.5], [0.74, 31.5], [0.9, 30], [1, 24]],
    left: [[0, 29], [0.25, 31], [0.5, 28.5], [0.74, 31.5], [0.9, 30], [1, 24]],
    height: [[0, 21], [0.2, 30.5], [0.45, 37.5], [0.58, 40], [0.74, 38.5], [0.9, 30.5], [1, 20]]
  },
  // Ultralight perforated shell: low symmetrical body covered in hexagonal holes with light inside.
  honeycomb: {
    length: 128, // ~128 x 66 x 37.5 mm class sideRound: 2.7, holes: true,
    right: [[0, 30], [0.25, 32.5], [0.5, 30.5], [0.74, 33], [0.9, 31], [1, 25]],
    left: [[0, 30], [0.25, 32.5], [0.5, 30.5], [0.74, 33], [0.9, 31], [1, 25]],
    height: [[0, 20], [0.2, 28.5], [0.45, 35], [0.6, 37.5], [0.76, 36], [0.9, 28], [1, 19]]
  },
  // MMO: right-handed body with a wide left flank carrying a 3x4 button grid.
  mmo: {
    length: 119, // ~119 x 75 x 43 mm class sideRound: 2.2, sideButtons: 0, mmoGrid: true,
    right: [[0, 27], [0.25, 30], [0.5, 33], [0.7, 36], [0.86, 34], [1, 25]],
    left: [[0, 31], [0.25, 34], [0.45, 36], [0.65, 36], [0.85, 32], [1, 24]],
    height: [[0, 22], [0.2, 31], [0.45, 39], [0.62, 42.5], [0.8, 40], [0.93, 31], [1, 20]],
    apexShift: [[0, 0], [0.6, -2], [1, 0]],
    view: { azimuth: -2.0, elevation: 0.45, fill: 0.9 }
  },
  // Small, low fingertip/claw mouse: short, flat top set back, steep rear, light strip round the tail.
  fingertip: {
    length: 112, sideRound: 2.8, topRound: 2.6, backStrip: true, tailRound: 0.08,
    right: [[0, 26], [0.25, 28.5], [0.5, 28], [0.75, 30], [0.9, 29], [1, 24]],
    left: [[0, 26], [0.25, 28.5], [0.5, 28], [0.75, 30], [0.9, 29], [1, 24]],
    height: [[0, 18], [0.2, 26], [0.45, 33], [0.66, 35.5], [0.82, 34], [0.93, 26], [1, 16]]
  },
  // Vertical (handshake grip): a tall narrow body rolled to the right.
  vertical: {
    // ~108 x 71 x 70 mm class: the palm surface faces left, buttons on the right-hand slope.
    length: 108, sideRound: 2.1, topRound: 2.0, roll: 1.0, sideButtons: 2,
    right: [[0, 26], [0.3, 30], [0.6, 33], [0.85, 31], [1, 25]],
    left: [[0, 26], [0.3, 30], [0.6, 33], [0.85, 31], [1, 25]],
    height: [[0, 40], [0.25, 56], [0.55, 64], [0.8, 60], [0.95, 47], [1, 36]],
    view: { azimuth: -2.3, elevation: 0.35, fill: 0.92 }
  }
};

export function buildStyled(styleName: string, shape: Shape): ModelResult {
  const spec = STYLES[styleName] ?? STYLES.classic;
  const scale = {
    length: num(shape, 'length', 12, 8, 16) / 12,
    width: num(shape, 'width', 3.1, 2.2, 4.4) / 3.1,
    height: num(shape, 'height', 3.6, 2, 5) / 3.6
  };
  const sh = new MouseShell(spec, scale);
  const group = new THREE.Group();
  const body = new THREE.Group();
  const lights: THREE.MeshStandardMaterial[] = [];
  const zoneLights: Record<string, THREE.MeshStandardMaterial[]> = {};
  const lit = (zone: string) => { const m = LIGHT(); lights.push(m); (zoneLights[zone] ??= []).push(m); return m; };
  const groove = GROOVE();

  // Shell and base.
  const shell = new THREE.Mesh(sh.geometry(), SOFT());
  shell.castShadow = true;
  body.add(shell);
  const baseMat = RUBBER(); baseMat.side = THREE.DoubleSide;
  const base = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(sh.outline())), baseMat);
  base.rotation.x = Math.PI / 2;
  base.position.y = 0.01;
  body.add(base);

  // Main buttons: centre split and the rear edge of the buttons, as fine grooves.
  const bEnd = spec.buttonEnd ?? 0.4;
  const apexTh = Math.PI / 2;
  body.add(new THREE.Mesh(sh.line([0.0, apexTh], [bEnd - 0.03, apexTh], 0.03), groove));
  body.add(new THREE.Mesh(sh.line([bEnd, Math.PI * 0.27], [bEnd, Math.PI * 0.73], 0.028), groove));
  body.add(new THREE.Mesh(sh.line([0.02, Math.PI * 0.27], [bEnd, Math.PI * 0.27], 0.026), groove));
  body.add(new THREE.Mesh(sh.line([0.02, Math.PI * 0.73], [bEnd, Math.PI * 0.73], 0.026), groove));

  // Wheel in a slot, with a lit ring.
  const wAt = spec.wheelAt ?? 0.19;
  const wp = sh.point(wAt, apexTh), wq = sh.frame(wAt, apexTh);
  const slot = new THREE.Mesh(new RoundedBoxGeometry(1.5, 0.3, 0.62, 3, 0.12), groove);
  slot.position.copy(wp); slot.quaternion.copy(wq);
  body.add(slot);
  const wheelR = 0.48;
  const wheel = new THREE.Mesh(new THREE.CylinderGeometry(wheelR, wheelR, 0.34, 40, 1), RUBBER());
  // Lit ring round the wheel tread (its edge shows on both sides of the rubber).
  const wheelRing = new THREE.Mesh(new THREE.TorusGeometry(wheelR * 0.95, 0.045, 10, 48), lit('wheel'));
  wheel.quaternion.copy(wq).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)));
  wheel.position.copy(wp).add(sh.normal(wAt, apexTh).multiplyScalar(0.06));
  wheelRing.quaternion.copy(wq).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0)));
  wheelRing.position.copy(wheel.position);
  body.add(wheelRing, wheel);

  // DPI button with a small LED behind the wheel.
  const dAt = wAt + 0.13;
  const dpi = new THREE.Mesh(new RoundedBoxGeometry(0.55, 0.12, 0.32, 3, 0.06), KEYCAP());
  dpi.position.copy(sh.point(dAt, apexTh)); dpi.quaternion.copy(sh.frame(dAt, apexTh));
  body.add(dpi);
  const dpiLed = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), lit('dpi'));
  dpiLed.position.copy(sh.point(dAt + 0.045, apexTh)).add(sh.normal(dAt + 0.045, apexTh).multiplyScalar(0.03));
  body.add(dpiLed);

  // Side buttons (left, and right for symmetrical styles).
  const nSide = Math.round(num(shape, 'sideButtons', spec.sideButtons ?? 2, 0, 4));
  const sideRow = (th: number) => {
    for (let i = 0; i < nSide; i++) {
      const t = 0.3 + i * (0.26 / Math.max(1, nSide));
      const b = new THREE.Mesh(new RoundedBoxGeometry(0.26 * sh.L / Math.max(1, nSide) * 0.9, 0.16, 0.52, 3, 0.08), KEYCAP());
      b.position.copy(sh.point(t + 0.11 / Math.max(1, nSide), th)); b.quaternion.copy(sh.frame(t + 0.11 / Math.max(1, nSide), th));
      b.castShadow = true;
      body.add(b);
    }
  };
  if (!spec.mmoGrid) { sideRow(Math.PI * 0.8); if (spec.rightSideButtons) sideRow(Math.PI * 0.2); }

  // MMO grid: 3 columns x 4 rows of keys on the left flank, backlit.
  if (spec.mmoGrid) {
    const back = lit('left');
    const cap = new RoundedBoxGeometry(0.62, 0.14, 0.5, 3, 0.07);
    const keys = new THREE.InstancedMesh(cap, KEYCAP(), 12);
    const glow = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.04, 0.58), back, 12);
    const mtx = new THREE.Matrix4();
    let k = 0;
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
      const t = 0.27 + r * 0.07, th = Math.PI * (0.76 + c * 0.065);
      const p = sh.point(t, th), q = sh.frame(t, th), n = sh.normal(t, th);
      mtx.compose(p.clone().add(n.clone().multiplyScalar(0.05)), q, new THREE.Vector3(1, 1, 1)); keys.setMatrixAt(k, mtx);
      mtx.compose(p.clone().add(n.clone().multiplyScalar(-0.005)), q, new THREE.Vector3(1, 1, 1)); glow.setMatrixAt(k, mtx);
      k++;
    }
    keys.castShadow = true;
    keys.frustumCulled = false; glow.frustumCulled = false;
    body.add(glow, keys);
  }

  // Honeycomb: hexagonal holes over the palm and sides, each a dark rim with light inside.
  if (spec.holes) {
    const holes: Array<[number, number]> = [];
    for (let i = 0; i < 26; i++) {
      const t = 0.44 + i * 0.021;
      if (t > 0.95) break;
      for (let j = 0; j < 15; j++) {
        const th = Math.PI * (0.14 + j * 0.052 + (i % 2) * 0.026);
        if (th > Math.PI * 0.86) continue;
        holes.push([t, th]);
      }
    }
    // front of the button area too, outside the button grooves
    for (let i = 0; i < 6; i++) for (const side of [0.13, 0.19, 0.81, 0.87]) holes.push([0.08 + i * 0.05, Math.PI * side]);
    const rim = new THREE.InstancedMesh(new THREE.CircleGeometry(0.2, 6), groove, holes.length);
    const inner = new THREE.InstancedMesh(new THREE.CircleGeometry(0.135, 6), lit('back'), holes.length);
    const mtx = new THREE.Matrix4();
    const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
    holes.forEach(([t, th], i) => {
      const p = sh.point(t, th), n = sh.normal(t, th), q = sh.frame(t, th).multiply(turn);
      mtx.compose(p.clone().add(n.clone().multiplyScalar(0.012)), q, new THREE.Vector3(1, 1, 1)); rim.setMatrixAt(i, mtx);
      mtx.compose(p.clone().add(n.clone().multiplyScalar(0.018)), q, new THREE.Vector3(1, 1, 1)); inner.setMatrixAt(i, mtx);
    });
    rim.frustumCulled = false; inner.frustumCulled = false;
    body.add(rim, inner);
  } else {
    // Logo on the palm: an original mark (two nested chevrons).
    const lAt = spec.logoAt ?? 0.74;
    const mark = new THREE.Shape();
    mark.moveTo(-0.42, 0.3); mark.lineTo(0, -0.12); mark.lineTo(0.42, 0.3); mark.lineTo(0.42, 0.08); mark.lineTo(0, -0.36); mark.lineTo(-0.42, 0.08); mark.closePath();
    const logo = new THREE.Mesh(new THREE.ShapeGeometry(mark), lit('logo'));
    logo.position.copy(sh.point(lAt, apexTh)).add(sh.normal(lAt, apexTh).multiplyScalar(0.015));
    logo.quaternion.copy(sh.frame(lAt, apexTh)).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, Math.PI / 2)));
    body.add(logo);
  }

  // Light strip round the tail.
  if (spec.backStrip) body.add(new THREE.Mesh(sh.line([0.9, Math.PI * 0.12], [0.995, Math.PI * 0.5], 0.05, 0.01).clone(), lit('back')), new THREE.Mesh(sh.line([0.995, Math.PI * 0.5], [0.9, Math.PI * 0.88], 0.05, 0.01), lit('back')));

  // Underglow along the base.
  if (flag(shape, 'underglow', false)) {
    const pts = sh.outline(90, 0).map((p) => new THREE.Vector3(p.x * 1.005, 0.07, p.y * 1.005));
    const strip = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 180, 0.06, 6, true), lit('underglow'));
    strip.frustumCulled = false;
    body.add(strip);
  }

  // Vertical mice: roll the whole body and stand it on its flank.
  if (spec.roll) {
    body.rotation.z = spec.roll;
    body.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(body);
    body.position.y = -box.min.y;
    body.position.x = -(box.min.x + box.max.x) / 2;
  }
  // Nose towards +z, like the other models, so the default view shows buttons, wheel and the left flank.
  const turn = new THREE.Group();
  turn.rotation.y = Math.PI;
  turn.add(body);
  group.add(turn);
  return { root: group, lights, zoneLights, view: spec.view ?? { azimuth: -2.42, elevation: 0.5, fill: 0.92 }, sway: 0.16, floorGlow: flag(shape, 'underglow', false) ? 0.9 : 0.45 };
}
