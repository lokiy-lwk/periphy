// Procedural keyboard: a rounded case with a top frame, instanced sculpted keycaps and a per-key backlight glowing
// between them. Works for every form factor (60 % to full size) from the key list; the animation loop colours each key
// (per-key colours by key id, zone colours, or the effect colour).
//
// Per-product shape (device.json "model"): size, macroKeys (column of G-keys), mediaKeys (media keys + volume roller),
// lowProfile (thin case, flat caps), wristRest, caseColor.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { KeySpec } from '../keyboard-layout';
import { withExtras } from '../keyboard-sizes';
import { SHELL } from './materials';
import { flag, num, pick, type ModelResult, type Shape } from './types';

const CASE_COLORS = { black: 0x14161c, grey: 0x3a3f4a, silver: 0x9aa1ad, white: 0xe4e6ea } as const;
const CAP_COLORS = { black: 0x171a22, grey: 0x1d2028, silver: 0x1b1e26, white: 0xf1f2f4 } as const;

export function keyboardModel(baseSpecs: KeySpec[], shape?: Shape): ModelResult {
  const low = flag(shape, 'lowProfile', false);
  const color = pick(shape, 'caseColor', ['black', 'grey', 'silver', 'white'] as const, 'black');
  const specs = withExtras(baseSpecs, { macroKeys: num(shape, 'macroKeys', 0, 0, 6), mediaKeys: flag(shape, 'mediaKeys', false) });
  const minX = Math.min(...specs.map((k) => k.x)), minY = Math.min(...specs.map((k) => k.y));
  const width = Math.max(...specs.map((k) => k.x + k.w)) - minX;
  const depth = Math.max(...specs.map((k) => k.y + (k.h ?? 1))) - minY;
  const group = new THREE.Group();
  const board = new THREE.Group();
  const MARGIN = low ? 0.4 : 0.55, CASE_H = low ? 0.42 : 0.78, CAP_H = low ? 0.24 : 0.46;

  // Case: a rounded tray (aluminium-look when silver/grey) with a darker plate between the keys.
  const shellMat = color === 'black' ? SHELL() : new THREE.MeshPhysicalMaterial({ color: CASE_COLORS[color], roughness: color === 'white' ? 0.55 : 0.38, metalness: color === 'white' ? 0 : 0.55, clearcoat: 0.2 });
  const shell = new THREE.Mesh(new RoundedBoxGeometry(width + MARGIN * 2, CASE_H, depth + MARGIN * 2, 5, low ? 0.18 : 0.32), shellMat);
  shell.castShadow = true;
  shell.position.set(width / 2, CASE_H / 2, depth / 2);
  board.add(shell);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(width + 0.2, 0.04, depth + 0.2), new THREE.MeshStandardMaterial({ color: color === 'white' ? 0xcfd2d8 : 0x07080b, roughness: 0.9 }));
  plate.position.set(width / 2, CASE_H + 0.005, depth / 2);
  board.add(plate);

  // Keycaps: sculpted (narrower top) for normal boards, flat chiclet-like caps for low-profile ones.
  const cap = new RoundedBoxGeometry(0.86, CAP_H, 0.86, 3, low ? 0.08 : 0.13);
  if (!low) {
    const p = cap.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.1) { p.setX(i, p.getX(i) * 0.9); p.setZ(i, p.getZ(i) * 0.88); }
    cap.computeVertexNormals();
  }
  const capMat = new THREE.MeshPhysicalMaterial({ color: CAP_COLORS[color], roughness: 0.62, metalness: 0.02, clearcoat: 0.12, clearcoatRoughness: 0.7, transparent: color === 'white', opacity: color === 'white' ? 0.92 : 1 });
  const caps = new THREE.InstancedMesh(cap, capMat, specs.length);
  const glow = new THREE.InstancedMesh(new THREE.BoxGeometry(0.96, 0.06, 0.96), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), specs.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  specs.forEach((k, i) => {
    const h = k.h ?? 1;
    const cx = k.x - minX + k.w / 2, cz = k.y - minY + h / 2;
    m.compose(new THREE.Vector3(cx, CASE_H + CAP_H / 2 + 0.07, cz), q, new THREE.Vector3((k.w - 0.14) / 0.86, 1, (h - 0.14) / 0.86));
    caps.setMatrixAt(i, m);
    m.compose(new THREE.Vector3(cx, CASE_H + 0.06, cz), q, new THREE.Vector3(k.w, 1, h));
    glow.setMatrixAt(i, m);
    glow.setColorAt(i, new THREE.Color(0xffffff));
  });
  caps.castShadow = true;
  board.add(caps, glow);

  // Volume roller at the top right, next to the media keys.
  if (flag(shape, 'mediaKeys', false)) {
    const roller = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.1, 40), new THREE.MeshPhysicalMaterial({ color: 0x8a909c, metalness: 0.85, roughness: 0.3 }));
    roller.rotation.z = Math.PI / 2;
    roller.position.set(width - 0.75, CASE_H + 0.18, 0.35);
    roller.castShadow = true;
    board.add(roller);
  }

  // Wrist rest: a soft rounded slab in front of the board.
  if (flag(shape, 'wristRest', false)) {
    const rest = new THREE.Mesh(new RoundedBoxGeometry(width + MARGIN * 2 - 0.4, CASE_H * 0.7, 2.6, 5, 0.5), new THREE.MeshStandardMaterial({ color: color === 'white' ? 0xd9dbe0 : 0x101217, roughness: 0.95 }));
    rest.position.set(width / 2, CASE_H * 0.35, depth + MARGIN + 1.55);
    rest.castShadow = true;
    board.add(rest);
  }

  // Typing angle: the back edge sits a little higher (low-profile boards are flatter).
  board.position.set(-width / 2, 0, -depth / 2);
  const tilt = new THREE.Group();
  tilt.add(board);
  tilt.rotation.x = low ? 0.03 : 0.06;
  group.add(tilt);
  // Keyboards are wide and thin: look from higher up and let the bounding sphere overflow the frame vertically, so the
  // board fills the width of its box instead of floating in the middle.
  const keySpecs = specs.map((k) => ({ ...k, x: k.x - minX, y: k.y - minY }));
  return { root: group, lights: [], keys: { mesh: glow, specs: keySpecs, width }, view: { azimuth: -0.2, elevation: 0.9, fill: 1.16 }, sway: 0.07, floorGlow: 0.5 };
}
