import { validateLevelDefinition } from './levelSchema.ts';
import rawLevels from './levels.json';
import type { LevelDefinition } from './types.ts';

export const BUILTIN_LEVELS: readonly LevelDefinition[] = (rawLevels as unknown[]).map((raw, index) => {
  const result = validateLevelDefinition(raw);
  if (!result.valid || !result.level) {
    throw new Error(`Invalid built-in level at index ${index}: ${result.errors.join('; ')}`);
  }
  return result.level;
});
