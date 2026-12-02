// A device pack may ship its own model: device.json "model": { "file": "model.glb", "license", "author" }.
// The main process reads the file read-only from the pack folder (devices:modelFile) and hands the bytes
// over IPC; here GLTFLoader parses them (no network or file access from the page). The model is scaled to
// the same size as the procedural ones and stood on the floor. Meshes or materials whose name contains
// "rgb", "led", "light" or "glow" become lighting elements and follow the device's lighting settings; a suffix names
// the lighting zone ("led_logo", "led_wheel", "led_underglow", "led_left", "led_back", "led_dpi").
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { DeviceCategory } from '../../../../../shared/types';
import { LIGHT } from './materials';
import type { ModelResult } from './types';

export const GLB_LIGHT_NAME = /(^|[^a-z])(rgb|led|light|lights|glow)([^a-z]|$)/i;

const VIEW: Record<DeviceCategory, ModelResult['view']> = {
  mouse: { azimuth: -2.42, elevation: 0.5, fill: 0.92 },
  keyboard: { azimuth: -0.32, elevation: 0.72, fill: 1.02 },
  headset: { azimuth: -0.55, elevation: 0.2, fill: 0.95 },
  microphone: { azimuth: -0.5, elevation: 0.16, fill: 0.95 },
  controller: { azimuth: -0.35, elevation: 0.5, fill: 0.95 },
  lighting: { azimuth: -0.5, elevation: 0.5, fill: 0.95 }
};

/** View for the bundled Blender models (art-src/): their nose points to +z, so look from the front left. */
export const BUNDLED_VIEW: Partial<Record<DeviceCategory, ModelResult['view']>> = {
  mouse: { azimuth: -0.75, elevation: 0.55, fill: 1.0 }
};

export async function glbModel(data: ArrayBuffer, category: DeviceCategory, view?: ModelResult['view']): Promise<ModelResult> {
  const gltf = await new GLTFLoader().parseAsync(data, '');
  const scene = gltf.scene;
  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  const longest = Math.max(size.x, size.y, size.z);
  if (!Number.isFinite(longest) || longest <= 0) throw new Error('empty model');
  scene.scale.multiplyScalar(12 / longest);
  box.setFromObject(scene);
  const centre = box.getCenter(new THREE.Vector3());
  scene.position.x -= centre.x;
  scene.position.z -= centre.z;
  scene.position.y -= box.min.y;
  const lights: THREE.MeshStandardMaterial[] = [];
  const zoneLights: Record<string, THREE.MeshStandardMaterial[]> = {};
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const litMat = mats.find((m) => m && GLB_LIGHT_NAME.test(m.name));
    if (GLB_LIGHT_NAME.test(mesh.name) || litMat) {
      const m = LIGHT();
      lights.push(m);
      mesh.material = m;
      // "led_logo", "rgb-wheel", "glow underglow" ... -> lighting zone "logo", "wheel", "underglow" (mesh name, else material name).
      const zoneOf = (n: string) => /(?:rgb|led|light|lights|glow)[ _.-]+([a-z0-9]+)/i.exec(n)?.[1]?.toLowerCase();
      const zone = zoneOf(mesh.name) ?? (litMat ? zoneOf(litMat.name) : undefined);
      if (zone) (zoneLights[zone] ??= []).push(m);
    }
  });
  const group = new THREE.Group();
  group.add(scene);
  return { root: group, lights, zoneLights, view: view ?? VIEW[category] ?? VIEW.mouse, sway: 0.2, floorGlow: 0.5 };
}
