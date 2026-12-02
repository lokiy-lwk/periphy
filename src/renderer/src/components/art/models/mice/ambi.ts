// Mouse style "ambi": data in ./shell.ts (STYLES.ambi), built by the shared loft builder.
import type { ModelResult, Shape } from '../types';
import { buildStyled } from './shell';

export function build(shape: Shape): ModelResult {
  return buildStyled('ambi', shape);
}
