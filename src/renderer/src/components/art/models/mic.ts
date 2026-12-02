// Procedural USB microphone, original design: a perforated metal grille (canvas alpha mask over a dark
// capsule), a satin body with a gain knob and a lit mute strip, held by a yoke on a weighted round base.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { LIGHT, MATTE, METAL, SHELL, SOFT } from './materials';
import type { ModelResult } from './types';

function perforation(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = '#000';
  const step = 16;
  for (let y = 0; y < 256 + step; y += step) {
    for (let x = 0; x < 256 + step; x += step) {
      g.beginPath();
      g.arc(x + ((y / step) % 2 ? step / 2 : 0), y, 5.2, 0, Math.PI * 2);
      g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(10, 5);
  return t;
}

export function micModel(): ModelResult {
  const root = new THREE.Group();
  const lights: THREE.MeshStandardMaterial[] = [];
  const R = 1.25;

  // Body: a slightly tapered satin cylinder with a seam line.
  const body = new THREE.Mesh(new THREE.CylinderGeometry(R, R * 0.94, 3.6, 64), SOFT());
  body.position.y = 3.0;
  body.castShadow = true;
  root.add(body);
  const seam = new THREE.Mesh(new THREE.TorusGeometry(R + 0.005, 0.02, 6, 64), new THREE.MeshStandardMaterial({ color: 0x050608, roughness: 1 }));
  seam.rotation.x = Math.PI / 2;
  seam.position.y = 4.78;
  root.add(seam);

  // Grille: dark core plus a perforated metal shell (cylinder + dome).
  const core = new THREE.Mesh(new THREE.CapsuleGeometry(R * 0.96, 1.4, 12, 48), new THREE.MeshStandardMaterial({ color: 0x050608, roughness: 1 }));
  core.position.y = 5.55;
  root.add(core);
  const grilleMat = new THREE.MeshStandardMaterial({ color: 0x9aa2b4, metalness: 0.85, roughness: 0.35, alphaMap: perforation(), alphaTest: 0.5, side: THREE.DoubleSide });
  const grille = new THREE.Mesh(new THREE.CapsuleGeometry(R * 1.01, 1.4, 12, 48), grilleMat);
  grille.position.y = 5.55;
  grille.castShadow = true;
  root.add(grille);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(R + 0.02, 0.07, 10, 64), METAL());
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 4.86;
  root.add(collar);
  // Lit ring under the grille.
  const ringMat = LIGHT(); lights.push(ringMat);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(R + 0.03, 0.035, 8, 96), ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 4.68;
  root.add(ring);

  // Front controls: a gain knob and a lit mute strip.
  const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.32, 48), METAL());
  knob.rotation.x = Math.PI / 2;
  knob.position.set(0, 2.6, R + 0.08);
  root.add(knob);
  const knobCap = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.36, 0.06, 48), SHELL());
  knobCap.rotation.x = Math.PI / 2;
  knobCap.position.set(0, 2.6, R + 0.25);
  root.add(knobCap);
  const muteMat = LIGHT(); lights.push(muteMat);
  const mute = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.16, 0.08, 2, 0.04), muteMat);
  mute.position.set(0, 3.6, R - 0.01);
  root.add(mute);

  // Yoke and base.
  const yoke = new THREE.Mesh(new THREE.TorusGeometry(R + 0.35, 0.1, 10, 48, Math.PI), MATTE());
  yoke.rotation.z = Math.PI;
  yoke.position.y = 2.4;
  root.add(yoke);
  for (const s of [-1, 1]) {
    const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.18, 24), METAL());
    bolt.rotation.z = Math.PI / 2;
    bolt.position.set(s * (R + 0.42), 2.4, 0);
    root.add(bolt);
  }
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.75, 24), MATTE());
  neck.position.y = 0.5;
  root.add(neck);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.3, 0.34, 64), SHELL());
  base.position.y = 0.17;
  base.castShadow = true;
  root.add(base);
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(2.25, 2.25, 0.04, 64), new THREE.MeshStandardMaterial({ color: 0x050608, roughness: 1 }));
  foot.position.y = 0.02;
  root.add(foot);

  const group = new THREE.Group();
  group.add(root);
  return { root: group, lights, view: { azimuth: -0.5, elevation: 0.16, fill: 0.95 }, sway: 0.25, floorGlow: 0.5 };
}
