// Mouse style "ergo": data in ./shell.ts (STYLES.ergo), built by the shared loft builder.
import type { ModelResult, Shape } from '../types';
import { buildStyled } from './shell';

export function build(shape: Shape): ModelResult {
  return buildStyled('ergo', shape);
}
