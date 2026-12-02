// Procedural gamepad, original generic design (not a copy of any product): a rounded body with two grips,
// two thumbsticks, a d-pad, four face buttons, a touchpad and a lightbar strip (the "lightbar" lighting zone).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { GROOVE, KEYCAP, LIGHT, MATTE, RUBBER, SHELL, SOFT } from './materials';
import type { ModelResult } from './types';

export function gamepadModel(): ModelResult {
  const root = new THREE.Group();
  const lights: THREE.MeshStandardMaterial[] = [];

  // Centre body and the two grips (flattened spheres blended into the body).
  const body = new THREE.Mesh(new RoundedBoxGeometry(7.4, 1.3, 3.2, 6, 0.6), SHELL());
  body.position.y = 1.5;
  body.castShadow = true;
  root.add(body);
  for (const s of [-1, 1]) {
    const grip = new THREE.Mesh(new THREE.SphereGeometry(1.45, 40, 24), SOFT());
    grip.scale.set(1, 1.05, 1.75);
    grip.position.set(s * 3.6, 1.45, 1.35);
    grip.rotation.y = s * 0.28;
    grip.castShadow = true;
    root.add(grip);
  }

  const top = 2.15;
  // Thumbsticks.
  for (const [x, z] of [[-1.7, 0.85], [1.7, 0.85]] as const) {
    const well = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.05, 40), GROOVE());
    well.position.set(x, top, z);
    root.add(well);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 0.4, 24), MATTE());
    stem.position.set(x, top + 0.2, z);
    root.add(stem);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.4, 0.2, 40), RUBBER());
    cap.position.set(x, top + 0.46, z);
    root.add(cap);
  }

  // D-pad (plus shape) and face buttons.
  const dx = -2.9, dz = -0.35;
  for (const [w, d] of [[1.15, 0.38], [0.38, 1.15]] as const) {
    const arm = new THREE.Mesh(new RoundedBoxGeometry(w, 0.16, d, 2, 0.05), KEYCAP());
    arm.position.set(dx, top + 0.04, dz);
    root.add(arm);
  }
  const fx = 2.9, fz = -0.35;
  for (const [ox, oz] of [[0, -0.55], [0, 0.55], [-0.55, 0], [0.55, 0]] as const) {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.14, 28), KEYCAP());
    b.position.set(fx + ox, top + 0.05, fz + oz);
    root.add(b);
  }

  // Touchpad and centre buttons.
  const pad = new THREE.Mesh(new RoundedBoxGeometry(2.3, 0.08, 1.1, 3, 0.1), MATTE());
  pad.position.set(0, top + 0.02, -0.5);
  root.add(pad);
  for (const s of [-1, 1]) {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.08, 16), KEYCAP());
    b.position.set(s * 1.55, top + 0.03, -0.75);
    root.add(b);
  }

  // Shoulder buttons.
  for (const s of [-1, 1]) {
    const sh = new THREE.Mesh(new RoundedBoxGeometry(1.7, 0.45, 0.7, 3, 0.2), KEYCAP());
    sh.position.set(s * 2.6, 2.1, -1.55);
    root.add(sh);
  }

  // Lightbar: a glowing strip along the touchpad's edge (lighting zone "lightbar").
  const barMat = LIGHT();
  lights.push(barMat);
  const bar = new THREE.Mesh(new RoundedBoxGeometry(2.6, 0.06, 0.1, 2, 0.03), barMat);
  bar.position.set(0, top + 0.03, 0.2);
  root.add(bar);

  const group = new THREE.Group();
  group.add(root);
  return { root: group, lights, zoneLights: { lightbar: [barMat] }, view: { azimuth: -0.35, elevation: 0.5, fill: 0.95 }, sway: 0.2, floorGlow: 0.55 };
}
