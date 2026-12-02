// Mouse body styles, picked by device.json "model": { "style": "..." } (see schemas/device.schema.json).
import { buildStyled } from './shell';
import { pick, type ModelResult, type Shape } from '../types';
import { build as ergo } from './ergo';
import { build as ambi } from './ambi';
import { build as honeycomb } from './honeycomb';
import { build as mmo } from './mmo';
import { build as fingertip } from './fingertip';

export const MOUSE_STYLES = { classic: (s: Shape) => buildStyled('classic', s), ergo, ambi, honeycomb, mmo, fingertip } as const;
export type MouseStyle = keyof typeof MOUSE_STYLES;

/**
 * Styles modelled in Blender (art-src/mice/<style>.blend -> assets/<style>.glb). They replace the procedural model once
 * loaded; the procedural one stays as the instant first frame and the fallback. Inlined so no file access is needed.
 */
// Every style has a Blender model (art-src/mice/build_mouse.py). Each one is its own lazily loaded chunk, so the app
// only parses the model it shows; the procedural shell stays as the instant first frame and the fallback.
type GlbLoader = () => Promise<{ default: string }>;
export const MOUSE_STYLE_GLB: Partial<Record<MouseStyle, GlbLoader>> = {
  classic: () => import('./assets/classic.glb?inline'),
  ergo: () => import('./assets/ergo.glb?inline'),
  ambi: () => import('./assets/ambi.glb?inline'),
  honeycomb: () => import('./assets/honeycomb.glb?inline'),
  mmo: () => import('./assets/mmo.glb?inline'),
  fingertip: () => import('./assets/fingertip.glb?inline')
};

export function styleOf(shape: Shape): MouseStyle {
  return pick(shape, 'style', Object.keys(MOUSE_STYLES) as MouseStyle[], 'classic');
}

export function buildMouse(shape: Shape): ModelResult {
  return MOUSE_STYLES[styleOf(shape)](shape);
}
