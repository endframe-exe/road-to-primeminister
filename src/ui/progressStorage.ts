import { CONFIG } from '../config.ts';
import {
  validateLevelDefinition,
  type Handedness,
  type SlingshotHeight,
} from '../game/levelSchema.ts';
import type { LevelDefinition, ProgressMap } from '../game/types.ts';

export interface UserSettings {
  handedness: Handedness;
  slingshotHeight: SlingshotHeight;
  sensitivity: number;
  snowEnabled: boolean;
  pinchOnThreshold?: number;
  pinchOffThreshold?: number;
}

const DEFAULT_SETTINGS: UserSettings = {
  handedness: 'right',
  slingshotHeight: 'middle',
  sensitivity: CONFIG.hand.sensitivityDefault,
  snowEnabled: CONFIG.winter.snowEnabledDefault,
};

export function loadSettings(): UserSettings {
  const storage = getSafeStorage();
  if (!storage) return { ...DEFAULT_SETTINGS };
  try {
    const raw = storage.getItem(CONFIG.storage.settingsKey);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const handedness: Handedness = parsed.handedness === 'left' ? 'left' : 'right';
    const slingshotHeight: SlingshotHeight =
      parsed.slingshotHeight === 'low' || parsed.slingshotHeight === 'high'
        ? parsed.slingshotHeight
        : 'middle';
    const sensitivity =
      typeof parsed.sensitivity === 'number' && Number.isFinite(parsed.sensitivity)
        ? Math.max(CONFIG.hand.sensitivityMin, Math.min(CONFIG.hand.sensitivityMax, parsed.sensitivity))
        : CONFIG.hand.sensitivityDefault;
    const snowEnabled =
      typeof parsed.snowEnabled === 'boolean' ? parsed.snowEnabled : CONFIG.winter.snowEnabledDefault;
    const pinchOnThreshold =
      typeof parsed.pinchOnThreshold === 'number' && Number.isFinite(parsed.pinchOnThreshold)
        ? parsed.pinchOnThreshold
        : undefined;
    const pinchOffThreshold =
      typeof parsed.pinchOffThreshold === 'number' && Number.isFinite(parsed.pinchOffThreshold)
        ? parsed.pinchOffThreshold
        : undefined;
    return {
      handedness,
      slingshotHeight,
      sensitivity,
      snowEnabled,
      pinchOnThreshold,
      pinchOffThreshold,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: UserSettings): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.setItem(CONFIG.storage.settingsKey, JSON.stringify(settings));
  } catch {
    // Ignore storage errors.
  }
}

function getSafeStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function isLevelUnlocked(
  index: number,
  levels: readonly LevelDefinition[],
  progress: ProgressMap,
): boolean {
  if (index <= 0) return true;
  const cur = levels[index];
  if (cur && progress[cur.id]?.completed) return true;
  const prev = levels[index - 1];
  return Boolean(prev && progress[prev.id]?.completed);
}

export function loadProgress(): ProgressMap {
  const storage = getSafeStorage();
  if (!storage) {
    return {};
  }
  try {
    const raw = storage.getItem(CONFIG.storage.progressKey);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const result: ProgressMap = {};
    for (const [id, entry] of Object.entries(parsed)) {
      if (typeof entry === 'object' && entry !== null) {
        const e = entry as Record<string, unknown>;
        const stars = typeof e.stars === 'number' ? Math.max(0, Math.min(3, Math.floor(e.stars))) : 0;
        const bestScore = typeof e.bestScore === 'number' && Number.isFinite(e.bestScore) ? e.bestScore : 0;
        const completed = Boolean(e.completed);
        result[id] = { stars, bestScore, completed };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function saveLevelProgress(levelId: string, stars: number, score: number): ProgressMap {
  const current = loadProgress();
  const prev = current[levelId];
  const updated: ProgressMap = {
    ...current,
    [levelId]: {
      stars: Math.max(prev?.stars ?? 0, Math.max(0, Math.min(3, Math.floor(stars)))),
      bestScore: Math.max(prev?.bestScore ?? 0, Math.round(score)),
      completed: true,
    },
  };
  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.setItem(CONFIG.storage.progressKey, JSON.stringify(updated));
    } catch {
      // Ignore storage quota errors.
    }
  }
  return updated;
}

export function loadCustomLevels(): LevelDefinition[] {
  const storage = getSafeStorage();
  if (!storage) {
    return [];
  }
  try {
    const raw = storage.getItem(CONFIG.storage.customLevelsKey);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    const levels: LevelDefinition[] = [];
    for (const item of parsed) {
      const check = validateLevelDefinition(item);
      if (check.valid && check.level) {
        levels.push(check.level);
      }
    }
    return levels;
  } catch {
    return [];
  }
}

export function saveCustomLevels(levels: readonly LevelDefinition[]): void {
  const storage = getSafeStorage();
  if (!storage) {
    return;
  }
  try {
    storage.setItem(CONFIG.storage.customLevelsKey, JSON.stringify(levels));
  } catch {
    // Ignore storage quota errors.
  }
}
