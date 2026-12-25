import { describe, expect, it } from 'vitest';
import { VOICE_RECORDING_LINES } from '../../src/data/reactionLines.ts';
import { getStoryCatalog } from '../../src/data/storyContent.ts';
import {
  STORY_CHAPTERS,
  getStoryChapterPromotion,
  isChapterCompleted,
  isChapterUnlocked,
  isStoryLevelUnlocked,
} from '../../src/data/storyEngine.ts';
import { BUILTIN_LEVELS } from '../../src/game/levels.ts';
import type { ProgressMap } from '../../src/game/types.ts';

const DISALLOWED_PATTERNS: RegExp[] = [
  /\bangry\s*birds\b/i,
  /\brovio\b/i,
  /\bred\s*bird\b/i,
  /\bchuck\b/i,
  /\bmatilda\b/i,
  /\bnarendra\b/i,
  /\bmodi\b/i,
  /\brahul\s+gandhi\b/i,
  /\bkejriwal\b/i,
  /\bbjp\b/i,
  /\bcongress\b/i,
  /\btrinamool\b/i,
  /\bshiv\s*sena\b/i,
];

describe('Compliance, Asset Hygiene & Fresh/Returning Progression Audit', () => {
  it('contains zero real politician names, real parties, or copyrighted third-party asset names', () => {
    const texts: string[] = [];
    const catalog = getStoryCatalog();
    texts.push(catalog.satireNotice);
    for (const o of catalog.offices) {
      texts.push(o.title, o.party, o.symbol);
    }
    for (const b of catalog.chapters) {
      texts.push(b.chapterTitle, b.villainName, b.villainTitle, b.villainParty, b.villainSymbol);
      for (const d of b.dialogue) texts.push(d.speaker, d.line);
    }
    for (const ch of STORY_CHAPTERS) {
      texts.push(ch.titleHinglish, ch.titleEnglish, ch.villainName, ch.villainParty);
      for (const lvl of ch.levels) texts.push(lvl.name, lvl.description ?? '');
      for (const pool of Object.values(ch.eventLines)) {
        for (const l of pool ?? []) texts.push(l.speaker, l.hinglish, l.english);
      }
    }
    for (const spec of VOICE_RECORDING_LINES) {
      texts.push(spec.speaker, spec.cueTitle, spec.hinglish, spec.english, spec.stamp);
    }
    for (const lvl of BUILTIN_LEVELS) {
      texts.push(lvl.name, lvl.description ?? '');
    }

    const joined = texts.join('\n');
    for (const re of DISALLOWED_PATTERNS) {
      expect(re.test(joined), `Disallowed pattern matched: ${re}`).toBe(false);
    }
  });

  it('enforces clean progression gates for fresh vs returning Chapter 1 players', () => {
    const fresh: ProgressMap = {};
    expect(isChapterUnlocked(0, STORY_CHAPTERS, fresh)).toBe(true);
    expect(isStoryLevelUnlocked(0, 0, STORY_CHAPTERS, fresh)).toBe(true);
    expect(isStoryLevelUnlocked(0, 1, STORY_CHAPTERS, fresh)).toBe(false);
    expect(isChapterCompleted(STORY_CHAPTERS[0]!, fresh)).toBe(false);

    const returningPartial: ProgressMap = {
      'ch1-01': { stars: 2, bestScore: 1950, completed: true },
    };
    expect(isStoryLevelUnlocked(0, 1, STORY_CHAPTERS, returningPartial)).toBe(true);
    expect(isStoryLevelUnlocked(0, 2, STORY_CHAPTERS, returningPartial)).toBe(false);

    const returningComplete: ProgressMap = {
      'ch1-01': { stars: 3, bestScore: 3000, completed: true },
      'ch1-02': { stars: 3, bestScore: 4000, completed: true },
      'ch1-03': { stars: 3, bestScore: 4500, completed: true },
      'ch1-04': { stars: 3, bestScore: 6000, completed: true },
    };
    expect(isChapterCompleted(STORY_CHAPTERS[0]!, returningComplete)).toBe(true);
    expect(isChapterUnlocked(1, STORY_CHAPTERS, returningComplete)).toBe(true);
    expect(getStoryChapterPromotion('ch1-04', returningComplete)?.toOffice.id).toBe('office-2');
  });
});
