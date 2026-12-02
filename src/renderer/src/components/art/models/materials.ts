import * as THREE from 'three';

/** Glossy painted shell. */
export const SHELL = () => new THREE.MeshPhysicalMaterial({ color: 0x1a1e28, roughness: 0.42, metalness: 0.05, clearcoat: 0.55, clearcoatRoughness: 0.35 });
/** Soft-touch body plastic (less shiny than SHELL). */
export const SOFT = () => new THREE.MeshPhysicalMaterial({ color: 0x14171f, roughness: 0.62, metalness: 0.04, clearcoat: 0.18, clearcoatRoughness: 0.6 });
/** Glossy button caps, a touch lighter than the body. */
export const KEYCAP = () => new THREE.MeshPhysicalMaterial({ color: 0x20252f, roughness: 0.34, metalness: 0.05, clearcoat: 0.7, clearcoatRoughness: 0.22 });
export const MATTE = () => new THREE.MeshStandardMaterial({ color: 0x0f1117, roughness: 0.85, metalness: 0 });
export const RUBBER = () => new THREE.MeshStandardMaterial({ color: 0x121419, roughness: 0.95 });
export const GROOVE = () => new THREE.MeshStandardMaterial({ color: 0x030407, roughness: 1 });
export const METAL = () => new THREE.MeshStandardMaterial({ color: 0x8a92a3, roughness: 0.35, metalness: 0.85 });
/** Emissive material the animation loop recolours (rig.lights). */
export const LIGHT = () => new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveIntensity: 2.2, roughness: 0.4, toneMapped: false });
