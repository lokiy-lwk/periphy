// Model registry: picks the procedural builder for an illustration key and its per-product shape.
import type { ArtKind } from '../DeviceArt';
import type { KeySpec } from '../keyboard-layout';
import { FULL_KEYS, TKL_KEYS } from '../keyboard-layout';
import { gamepadModel } from './gamepad';
import { genericModel } from './generic';
import { headsetModel } from './headset';
import { keyboardModel } from './keyboard';
import { micModel } from './mic';
import { buildMouse } from './mice';
import type { ModelResult, Shape } from './types';

export type { ModelResult, Shape } from './types';
export { glbModel, GLB_LIGHT_NAME, BUNDLED_VIEW } from './glb';

import { MOUSE_STYLE_GLB, styleOf } from './mice';

/** Loader of the Blender-made model bundled for this kind + shape (art-src/<category>/<style>.blend), or undefined. */
export function bundledGlb(kind: ArtKind, shape: Shape): (() => Promise<{ default: string }>) | undefined {
  if (shape?.file) return undefined;
  if (kind === 'mouse') return MOUSE_STYLE_GLB[styleOf(shape)];
  if (kind === 'headset-over-ear' && shape?.style === 'gaming') return () => import('./headsets/assets/gaming.glb?inline');
  return undefined;
}

export function buildModel(kind: ArtKind, shape: Shape, keys?: KeySpec[]): ModelResult {
  switch (kind) {
    case 'mouse': return buildMouse(shape);
    case 'keyboard-full': return keyboardModel(keys ?? FULL_KEYS, shape);
    case 'keyboard-tkl': return keyboardModel(keys ?? TKL_KEYS, shape);
    case 'headset-over-ear': return headsetModel(shape);
    case 'mic-usb': return micModel();
    case 'gamepad': return gamepadModel();
    default: return genericModel();
  }
}
