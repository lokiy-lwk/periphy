// Fallback model for devices without a dedicated shape: a rounded puck with a lit strip.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { LIGHT, SHELL } from './materials';
import type { ModelResult } from './types';

export function genericModel(): ModelResult {
  const root = new THREE.Group();
  const box = new THREE.Mesh(new RoundedBoxGeometry(6, 1.6, 4, 5, 0.5), SHELL());
  box.castShadow = true;
  box.position.y = 0.8;
  root.add(box);
  const mat = LIGHT();
  const strip = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.08, 0.08), mat);
  strip.position.set(0, 0.5, 2.02);
  root.add(strip);
  const group = new THREE.Group();
  group.add(root);
  return { root: group, lights: [mat], view: { azimuth: -0.5, elevation: 0.45 } };
}
