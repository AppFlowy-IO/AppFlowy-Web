import { countCodePoints } from '@/utils/normalize-text';

import type { GenerationOptions } from './types';

/** Cloud validates enabled instructions in Unicode code points. */
export const MAX_INSTRUCTION_CHARACTERS = 1000;

export function instructionLength(options: Pick<GenerationOptions, 'instructions' | 'instructionsEnabled'>): number {
  return options.instructionsEnabled === false ? 0 : countCodePoints(options.instructions ?? '');
}

/** Hidden, unchecked optional settings must not affect generation; keep saved values for reopening. */
export function effectiveSlideOptions(options: GenerationOptions): GenerationOptions {
  return {
    ...options,
    ...(options.preconfigure === false && { audience: 'Auto', tone: 'auto', contentDensity: 'auto' }),
    ...(options.instructionsEnabled === false && { instructions: '' }),
  };
}
