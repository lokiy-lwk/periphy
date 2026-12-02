// Procedural over-ear headset, original design: a steel-look band with a padded suspension, sliders and
// forks, lathe-turned ear cups (round or oval) with soft cushions, an outer cap with an optional lit ring,
// and an optional boom microphone with a lit tip. device.json "model": cups, rings, mic.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { LIGHT, MATTE, METAL, RUBBER, SHELL, SOFT } from './materials';
import { flag, pick, type ModelResult, type Shape } from './types';

export function headsetModel(shape: Shape): ModelResult {
  const cups = pick(shape, 'cups', ['round', 'oval'] as const, 'round');
  const rings = flag(shape, 'rings', true);
  const mic = pick(shape, 'mic', ['boom', 'none'] as const, 'boom');
  const root = new THREE.Group();
  const lights: THREE.MeshStandardMaterial[] = [];
  const oval = cups === 'oval' ? 1.22 : 1;

  // Headband: outer steel-look arc, inner padded suspension strap.
  const R = 4.3;
  const arc = (r: number, from: number, to: number, lift = 0.6) => Array.from({ length: 48 }, (_, i) => {
    const a = from + (i / 47) * (to - from);
    return new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r * 1.05 + lift, 0);
  });
  const band = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arc(R, 0.16, Math.PI - 0.16)), 96, 0.24, 16), SHELL());
  band.scale.z = 1.9;
  band.castShadow = true;
  root.add(band);
  const rail = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arc(R + 0.02, 0.5, Math.PI - 0.5)), 80, 0.07, 8), METAL());
  rail.position.z = 0.5;
  root.add(rail);
  const strap = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arc(R - 0.55, 0.5, Math.PI - 0.5, 0.75)), 80, 0.2, 12), RUBBER());
  strap.scale.z = 2.6;
  root.add(strap);

  // Ear cups.
  const profile = [new THREE.Vector2(0, 0), new THREE.Vector2(1.55, 0), new THREE.Vector2(1.98, 0.2), new THREE.Vector2(2.12, 0.62), new THREE.Vector2(2.02, 1.12), new THREE.Vector2(1.6, 1.36), new THREE.Vector2(0, 1.4)];
  const ringMat = LIGHT();
  if (rings) lights.push(ringMat);
  for (const side of [-1, 1]) {
    const cup = new THREE.Group();
    const shell = new THREE.Mesh(new THREE.LatheGeometry(profile, 64), SOFT());
    shell.castShadow = true;
    shell.rotation.z = side * Math.PI / 2;
    cup.add(shell);
    // The cup's local origin is the centre of its outer face; the cushion sits 1.4 units inwards.
    // Outer cap: a flat disc on the outer face, ringed by the light.
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.42, 1.48, 0.14, 64), SHELL());
    cap.rotation.z = Math.PI / 2;
    cap.position.x = side * 0.05;
    cup.add(cap);
    if (rings) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.055, 10, 96), ringMat);
      ring.rotation.y = Math.PI / 2;
      ring.position.x = side * 0.04;
      cup.add(ring);
    }
    // Cushion: a fat torus on the inside, protein-leather dark, and the speaker cloth inside it.
    const cushion = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.52, 20, 64), RUBBER());
    cushion.rotation.y = Math.PI / 2;
    cushion.position.x = -side * 1.4;
    cup.add(cushion);
    const fabric = new THREE.Mesh(new THREE.CircleGeometry(1.3, 48), new THREE.MeshStandardMaterial({ color: 0x0d0f14, roughness: 1, side: THREE.DoubleSide }));
    fabric.rotation.y = -side * Math.PI / 2;
    fabric.position.x = -side * 1.3;
    cup.add(fabric);
    cup.scale.set(1, oval, 1);
    // Fork: a half ring over the cup and a slider into the band.
    const forkR = 2.3 * Math.max(1, oval * 0.92);
    const fork = new THREE.Mesh(new THREE.TorusGeometry(forkR, 0.11, 10, 48, Math.PI), MATTE());
    fork.rotation.y = Math.PI / 2;
    fork.position.x = -side * 0.62;
    fork.position.y = 0.05;
    const slider = new THREE.Mesh(new RoundedBoxGeometry(0.34, 1.4, 0.5, 2, 0.1), METAL());
    slider.position.set(-side * 0.62, forkR + 0.55, 0);
    const holder = new THREE.Group();
    holder.add(cup, fork, slider);
    holder.position.set(side * (R + 0.15), -0.4 - (oval - 1) * 1.2, 0);
    holder.rotation.z = side * 0.06;
    root.add(holder);
  }

  // Boom microphone on the left cup.
  if (mic === 'boom') {
    const boom = [new THREE.Vector3(-4.2, -1.5, 0.9), new THREE.Vector3(-3.7, -2.6, 2.1), new THREE.Vector3(-2.6, -3.15, 2.9), new THREE.Vector3(-1.5, -3.2, 3.15)];
    root.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(boom), 48, 0.1, 10), MATTE()));
    const tip = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.42, 6, 16), SOFT());
    tip.rotation.z = Math.PI / 2;
    tip.position.copy(boom[3]);
    root.add(tip);
    const tipMat = LIGHT(); lights.push(tipMat);
    const led = new THREE.Mesh(new THREE.TorusGeometry(0.225, 0.03, 8, 32), tipMat);
    led.rotation.y = Math.PI / 2;
    led.position.copy(boom[3]).add(new THREE.Vector3(0.36, 0, 0));
    root.add(led);
  }

  // Stand the headset on its cups: lowest point to y = 0.
  const box = new THREE.Box3().setFromObject(root);
  root.position.y = -box.min.y;
  const group = new THREE.Group();
  group.add(root);
  return { root: group, lights, view: { azimuth: -0.55, elevation: 0.2, fill: 0.95 }, sway: 0.22, floorGlow: rings ? 0.6 : 0.35 };
}
