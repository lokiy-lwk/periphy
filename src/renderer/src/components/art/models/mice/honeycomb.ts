// Mouse style "honeycomb": data in ./shell.ts (STYLES.honeycomb), built by the shared loft builder.
import type { ModelResult, Shape } from '../types';
import { buildStyled } from './shell';

export function build(shape: Shape): ModelResult {
  return buildStyled('honeycomb', shape);
}
