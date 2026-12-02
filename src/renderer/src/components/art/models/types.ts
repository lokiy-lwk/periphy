import * as THREE from 'three';
import type { Model3D } from '../../../../../shared/types';
import type { KeySpec } from '../keyboard-layout';

/** What a model builder returns; DeviceModel adds the camera, lights, floor shadow and glow. */
export interface ModelResult {
  /** The model, sitting on y = 0 (floor), roughly centred on x/z. */
  root: THREE.Group;
  /** Single-colour lighting elements (mouse logo/wheel/underglow, headset rings, mic ring). */
  lights: THREE.MeshStandardMaterial[];
  /**
   * Named lighting zones (logo, wheel, underglow, left, right, front, back, dpi, ...). Each zone takes its colour from the
   * device's lighting.zones value when it has one, else the effect colour. Materials here may also be in `lights`.
   */
  zoneLights?: Record<string, THREE.MeshStandardMaterial[]>;
  /** Per-key backlight (keyboards). */
  keys?: { mesh: THREE.InstancedMesh; specs: KeySpec[]; width: number };
  /** Preferred camera direction: azimuth from +z towards +x and elevation, in radians. */
  view: { azimuth: number; elevation: number; /** Share of the frame the model's bounding sphere fills (default 0.9). */ fill?: number };
  /** Idle sway amplitude in radians (default 0.22). */
  sway?: number;
  /** Strength of the coloured glow on the floor (0..1, default 0.6). */
  floorGlow?: number;
}

export type Shape = Model3D | undefined;

export const num = (s: Shape, k: string, def: number, min = -Infinity, max = Infinity): number => {
  const v = s?.[k];
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
};
export const flag = (s: Shape, k: string, def: boolean): boolean => (typeof s?.[k] === 'boolean' ? (s[k] as boolean) : def);
export const pick = <T extends string>(s: Shape, k: string, allowed: readonly T[], def: T): T => (allowed.includes(s?.[k] as T) ? (s![k] as T) : def);

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const bell = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2));
/** Signed superellipse power: sign(a)·|a|^(2/n). */
export const se = (a: number, n: number) => Math.sign(a) * Math.pow(Math.abs(a), 2 / n);
