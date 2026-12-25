import { CONFIG } from '../config.ts';
import { validateLevelDefinition } from '../game/levelSchema.ts';
import type {
  CharacterMood,
  LevelDefinition,
  ProgressMap,
  StoryEventType,
} from '../game/types.ts';
import rawStoryData from './storyData.json';
import { getOfficeById, type StoryOffice } from './storyContent.ts';

export type StoryLanguage = 'hinglish' | 'english';
export type StoryVoiceSoundCue = 'chuckle' | 'gasp' | 'fanfare' | 'sigh' | 'bell' | 'boop';

export interface StoryEventLineDef {
  id: string;
  speaker: string;
  mood: CharacterMood;
  sound?: StoryVoiceSoundCue;
  hinglish: string;
  english: string;
}

export interface StoryChapterDef {
  id: string;
  order: number;
  numberLabel: string;
  titleHinglish: string;
  titleEnglish: string;
  subtitleHinglish: string;
  subtitleEnglish: string;
  officeId: string;
  nextOfficeId: string;
  implemented: boolean;
  unlockAfterChapterId: string | null;
  villainName: string;
  villainParty: string;
  villainColor: string;
  levels: LevelDefinition[];
  eventLines: Partial<Record<StoryEventType, StoryEventLineDef[]>>;
}

export interface ResolvedDialogueLine {
  id: string;
  speaker: string;
  mood: CharacterMood;
  sound?: StoryVoiceSoundCue;
  text: string;
  event: StoryEventType;
}

interface RawStoryJson {
  storyChapters?: unknown[];
}

function parseValidatedStoryChapters(): StoryChapterDef[] {
  const raw = rawStoryData as RawStoryJson;
  const list = Array.isArray(raw.storyChapters) ? raw.storyChapters : [];
  return list.map((item) => {
    const ch = item as StoryChapterDef;
    const validLevels: LevelDefinition[] = [];
    if (Array.isArray(ch.levels)) {
      for (const lvl of ch.levels) {
        const res = validateLevelDefinition(lvl);
        if (!res.valid || !res.level) {
          throw new Error(`Invalid story level in ${ch.id}: ${res.errors.join('; ')}`);
        }
        validLevels.push(res.level);
      }
    }
    return {
      ...ch,
      levels: validLevels,
      eventLines: ch.eventLines ?? {},
    };
  });
}

export const STORY_CHAPTERS: readonly StoryChapterDef[] = parseValidatedStoryChapters();

export function getStoryChapters(): readonly StoryChapterDef[] {
  return STORY_CHAPTERS;
}

export function findStoryChapterForLevel(levelId: string | null): StoryChapterDef | null {
  if (!levelId) return null;
  return STORY_CHAPTERS.find((ch) => ch.levels.some((l) => l.id === levelId)) ?? null;
}

export function isChapterCompleted(chapter: StoryChapterDef, progress: ProgressMap): boolean {
  if (!chapter.implemented || chapter.levels.length === 0) {
    return false;
  }
  return chapter.levels.every((lvl) => Boolean(progress[lvl.id]?.completed));
}

export function isChapterUnlocked(
  chapterIndex: number,
  chapters: readonly StoryChapterDef[],
  progress: ProgressMap,
): boolean {
  if (chapterIndex <= 0) return true;
  const prev = chapters[chapterIndex - 1];
  return Boolean(prev && isChapterCompleted(prev, progress));
}

export function isStoryLevelUnlocked(
  chapterIndex: number,
  levelIndex: number,
  chapters: readonly StoryChapterDef[],
  progress: ProgressMap,
): boolean {
  if (!isChapterUnlocked(chapterIndex, chapters, progress)) {
    return false;
  }
  const ch = chapters[chapterIndex];
  if (!ch || !ch.implemented) return false;
  if (levelIndex <= 0) return true;
  const cur = ch.levels[levelIndex];
  if (cur && progress[cur.id]?.completed) return true;
  const prev = ch.levels[levelIndex - 1];
  return Boolean(prev && progress[prev.id]?.completed);
}

export function getStoryChapterPromotion(
  completedLevelId: string | null,
  progress: ProgressMap,
): { fromOffice: StoryOffice; toOffice: StoryOffice; chapter: StoryChapterDef } | null {
  if (!completedLevelId) return null;
  const chapter = findStoryChapterForLevel(completedLevelId);
  if (!chapter || chapter.levels.length === 0) return null;
  const lastLevel = chapter.levels[chapter.levels.length - 1];
  if (lastLevel?.id !== completedLevelId) return null;
  if (!isChapterCompleted(chapter, progress)) return null;
  return {
    fromOffice: getOfficeById(chapter.officeId),
    toOffice: getOfficeById(chapter.nextOfficeId),
    chapter,
  };
}

/**
 * Picks reactive story lines from JSON pools for game events, guaranteeing the same
 * line ID never plays twice in a row.
 */
export class StoryDialogueDirector {
  private lastGlobalLineId: string | null = null;
  private lastLineByEvent = new Map<StoryEventType, string>();
  private rngCursor = 0;

  reset(): void {
    this.lastGlobalLineId = null;
    this.lastLineByEvent.clear();
  }

  trigger(
    event: StoryEventType,
    opts?: {
      chapterId?: string | null;
      language?: StoryLanguage;
      randomFn?: () => number;
    },
  ): ResolvedDialogueLine | null {
    const chId = opts?.chapterId ?? STORY_CHAPTERS[0]?.id ?? 'ch-1';
    const chapter = STORY_CHAPTERS.find((c) => c.id === chId) ?? STORY_CHAPTERS[0];
    if (!chapter) return null;

    const pool = chapter.eventLines[event] ?? STORY_CHAPTERS[0]?.eventLines[event] ?? [];
    if (pool.length === 0) return null;

    const prevEventLineId = this.lastLineByEvent.get(event) ?? null;
    let candidates = pool.filter(
      (line) => line.id !== prevEventLineId && line.id !== this.lastGlobalLineId,
    );
    if (candidates.length === 0) {
      candidates = pool.filter((line) => line.id !== prevEventLineId);
    }
    if (candidates.length === 0) {
      candidates = pool;
    }

    const r = opts?.randomFn
      ? Math.max(0, Math.min(0.999999, opts.randomFn()))
      : (() => {
          this.rngCursor = (this.rngCursor + 1) % candidates.length;
          return (this.rngCursor + 0.1) / candidates.length;
        })();
    const chosen = candidates[Math.floor(r * candidates.length) % candidates.length]!;

    this.lastLineByEvent.set(event, chosen.id);
    this.lastGlobalLineId = chosen.id;

    const lang = opts?.language ?? 'hinglish';
    return {
      id: chosen.id,
      speaker: chosen.speaker,
      mood: chosen.mood,
      sound: chosen.sound,
      text: lang === 'english' ? chosen.english : chosen.hinglish,
      event,
    };
  }
}

function getSafeStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadStoryProgress(): ProgressMap {
  const storage = getSafeStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(CONFIG.storage.storyProgressKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const out: ProgressMap = {};
    for (const [id, entry] of Object.entries(parsed)) {
      if (typeof entry === 'object' && entry !== null) {
        const e = entry as Record<string, unknown>;
        out[id] = {
          stars: typeof e.stars === 'number' ? Math.max(0, Math.min(3, Math.floor(e.stars))) : 0,
          bestScore: typeof e.bestScore === 'number' && Number.isFinite(e.bestScore) ? e.bestScore : 0,
          completed: Boolean(e.completed),
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveStoryLevelProgress(
  levelId: string,
  stars: number,
  score: number,
): ProgressMap {
  const cur = loadStoryProgress();
  const prev = cur[levelId];
  const updated: ProgressMap = {
    ...cur,
    [levelId]: {
      stars: Math.max(prev?.stars ?? 0, Math.max(0, Math.min(3, Math.floor(stars)))),
      bestScore: Math.max(prev?.bestScore ?? 0, Math.round(score)),
      completed: true,
    },
  };
  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.setItem(CONFIG.storage.storyProgressKey, JSON.stringify(updated));
    } catch {
      // Ignore quota errors cleanly.
    }
  }
  return updated;
}
