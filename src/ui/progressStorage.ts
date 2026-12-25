import { CONFIG, type FeatureFlagKey, type FeatureFlags } from '../config.ts';
import type { StoryLanguage } from '../data/storyEngine.ts';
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
  storyLanguage: StoryLanguage;
  musicVolume: number;
  voiceVolume: number;
  effectsVolume: number;
  subtitlesEnabled: boolean;
  featureFlags: FeatureFlags;
  pinchOnThreshold?: number;
  pinchOffThreshold?: number;
  shoutNoiseFloor?: number;
  shoutThreshold?: number;
}

const DEFAULT_SETTINGS: UserSettings = {
  handedness: 'right',
  slingshotHeight: 'middle',
  sensitivity: CONFIG.hand.sensitivityDefault,
  snowEnabled: CONFIG.features.winterSnow,
  storyLanguage: 'hinglish',
  musicVolume: CONFIG.audio.musicVolumeDefault,
  voiceVolume: CONFIG.audio.voiceVolumeDefault,
  effectsVolume: CONFIG.audio.effectsVolumeDefault,
  subtitlesEnabled: CONFIG.audio.subtitlesDefault,
  featureFlags: { ...CONFIG.features },
};

function clampVolume(v: unknown, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(0, Math.min(1, v));
}

export function loadSettings(): UserSettings {
  const storage = getSafeStorage();
  if (!storage) {
    return { ...DEFAULT_SETTINGS, featureFlags: { ...DEFAULT_SETTINGS.featureFlags } };
  }
  try {
    const raw = storage.getItem(CONFIG.storage.settingsKey);
    if (!raw) {
      return { ...DEFAULT_SETTINGS, featureFlags: { ...DEFAULT_SETTINGS.featureFlags } };
    }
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

    const featureFlags: FeatureFlags = { ...CONFIG.features };
    if (typeof parsed.featureFlags === 'object' && parsed.featureFlags !== null) {
      const ff = parsed.featureFlags as Record<string, unknown>;
      for (const key of Object.keys(CONFIG.features) as FeatureFlagKey[]) {
        if (typeof ff[key] === 'boolean') {
          featureFlags[key] = ff[key] as boolean;
        }
      }
    }
    if (typeof parsed.snowEnabled === 'boolean' && (typeof parsed.featureFlags !== 'object' || parsed.featureFlags === null || typeof (parsed.featureFlags as Record<string, unknown>).winterSnow !== 'boolean')) {
      featureFlags.winterSnow = parsed.snowEnabled;
    }
    const snowEnabled = featureFlags.winterSnow;
    const storyLanguage: StoryLanguage = parsed.storyLanguage === 'english' ? 'english' : 'hinglish';
    const musicVolume = clampVolume(parsed.musicVolume, CONFIG.audio.musicVolumeDefault);
    const voiceVolume = clampVolume(parsed.voiceVolume, CONFIG.audio.voiceVolumeDefault);
    const effectsVolume = clampVolume(parsed.effectsVolume, CONFIG.audio.effectsVolumeDefault);
    const subtitlesEnabled =
      typeof parsed.subtitlesEnabled === 'boolean'
        ? parsed.subtitlesEnabled
        : CONFIG.audio.subtitlesDefault;

    const pinchOnThreshold =
      typeof parsed.pinchOnThreshold === 'number' && Number.isFinite(parsed.pinchOnThreshold)
        ? parsed.pinchOnThreshold
        : undefined;
    const pinchOffThreshold =
      typeof parsed.pinchOffThreshold === 'number' && Number.isFinite(parsed.pinchOffThreshold)
        ? parsed.pinchOffThreshold
        : undefined;
    const shoutNoiseFloor =
      typeof parsed.shoutNoiseFloor === 'number' && Number.isFinite(parsed.shoutNoiseFloor)
        ? parsed.shoutNoiseFloor
        : undefined;
    const shoutThreshold =
      typeof parsed.shoutThreshold === 'number' && Number.isFinite(parsed.shoutThreshold)
        ? parsed.shoutThreshold
        : undefined;
    return {
      handedness,
      slingshotHeight,
      sensitivity,
      snowEnabled,
      storyLanguage,
      musicVolume,
      voiceVolume,
      effectsVolume,
      subtitlesEnabled,
      featureFlags,
      pinchOnThreshold,
      pinchOffThreshold,
      shoutNoiseFloor,
      shoutThreshold,
    };
  } catch {
    return { ...DEFAULT_SETTINGS, featureFlags: { ...DEFAULT_SETTINGS.featureFlags } };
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
