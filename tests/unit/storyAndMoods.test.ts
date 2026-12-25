import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import {
  getChapterBeatForLevel,
  getPromotionForCompletedLevel,
  getStoryCatalog,
} from '../../src/data/storyContent.ts';
import {
  STORY_CHAPTERS,
  StoryDialogueDirector,
  isChapterUnlocked,
  isStoryLevelUnlocked,
} from '../../src/data/storyEngine.ts';
import { BUILTIN_LEVELS } from '../../src/game/levels.ts';
import { GameSimulation } from '../../src/game/physics.ts';
import type { LevelDefinition, ProgressMap, StoryEventType } from '../../src/game/types.ts';

function isChapterLevelWinnable(level: LevelDefinition): boolean {
  interface Branch {
    shots: Array<{ dx: number; dy: number; abilityTick: number | null }>;
    targetsLeft: number;
    score: number;
  }

  function simulate(shots: Branch['shots']): { won: boolean; targetsLeft: number; score: number } {
    const sim = new GameSimulation();
    sim.loadLevel(level);
    for (const s of shots) {
      if (sim.getRenderState().status !== 'playing') break;
      sim.launchWithVector(s.dx, s.dy);
      for (let tick = 1; tick <= 520; tick++) {
        if (s.abilityTick === tick) sim.triggerActiveAbility();
        sim.advance(CONFIG.loop.fixedDt);
        const st = sim.getRenderState();
        if (st.status === 'won') return { won: true, targetsLeft: 0, score: st.score };
        if (st.slingshot.activeProjectileKind !== null || st.status === 'lost') break;
      }
    }
    const st = sim.getRenderState();
    return { won: st.status === 'won', targetsLeft: st.targetsLeft, score: st.score };
  }

  let beam: Branch[] = [{ shots: [], targetsLeft: level.gloops.length, score: 0 }];
  for (const kind of level.projectiles) {
    const cands: Branch['shots'] = [];
    for (const p of [1.0, 0.85, 0.68]) {
      const mag = CONFIG.slingshot.maxPull * p;
      for (const deg of [-4, 4, 12, 20, 28, 38]) {
        const rad = (deg * Math.PI) / 180;
        const dx = -Math.cos(rad) * mag;
        const dy = Math.sin(rad) * mag;
        cands.push({ dx, dy, abilityTick: null });
        if (kind === 'splitter' || kind === 'dart') cands.push({ dx, dy, abilityTick: 32 });
        if (kind === 'bomb') cands.push({ dx, dy, abilityTick: 46 });
      }
    }
    const next: Branch[] = [];
    for (const b of beam) {
      for (const c of cands) {
        const seq = [...b.shots, c];
        const res = simulate(seq);
        if (res.won) return true;
        next.push({ shots: seq, targetsLeft: res.targetsLeft, score: res.score });
      }
    }
    next.sort((a, b) => a.targetsLeft - b.targetsLeft || b.score - a.score);
    beam = next.slice(0, 4);
  }
  return false;
}

describe('JSON Story Content, Chapter 1 System & Live Character Mood States', () => {
  it('loads JSON story offices, chapter beats, promotions, and satirical notice', () => {
    const catalog = getStoryCatalog();
    expect(catalog.satireNotice.toLowerCase()).toContain('fictional satire');
    expect(catalog.offices.length).toBeGreaterThanOrEqual(4);
    expect(getChapterBeatForLevel('level-01')?.villainName).toBe('Councillor Wobble');
    expect(getChapterBeatForLevel('boss-king-gloop')?.villainName).toBe('King Gloop');

    const p1 = getPromotionForCompletedLevel('level-03');
    expect(p1?.fromOffice.title).toBe('Frost Ward Councillor');
    expect(p1?.toOffice.title).toBe('Deputy Glacier Steward');
    expect(getPromotionForCompletedLevel('level-01')).toBeNull();
  });

  it('has complete Chapter 1 levels that are stable before shot, short Hinglish+English event pools, no consecutive repeats, and sequential chapter unlocking', () => {
    expect(STORY_CHAPTERS.length).toBe(4);
    const ch1 = STORY_CHAPTERS[0]!;
    expect(ch1.implemented).toBe(true);
    expect(ch1.levels.length).toBe(4);

    // Every Chapter 1 level settles cleanly with 0 score and full targets before shooting
    for (const lvl of ch1.levels) {
      const sim = new GameSimulation();
      sim.loadLevel(lvl);
      for (let i = 0; i < 120; i++) {
        sim.advance(CONFIG.loop.fixedDt);
      }
      expect(sim.getRenderState().score).toBe(0);
      expect(sim.getRenderState().targetsLeft).toBe(lvl.gloops.length);
      expect(sim.getMaxBodySpeed()).toBeLessThan(CONFIG.physics.settleSpeedThreshold);
      expect(isChapterLevelWinnable(lvl)).toBe(true);
    }

    // All 7 event pools present with short Hinglish + English text, speaker, mood & sound
    const requiredEvents: StoryEventType[] = [
      'level_start',
      'miss',
      'near_miss',
      'combo',
      'last_shot',
      'win',
      'lose',
    ];
    const director = new StoryDialogueDirector();
    for (const ev of requiredEvents) {
      const pool = ch1.eventLines[ev] ?? [];
      expect(pool.length).toBeGreaterThanOrEqual(3);
      for (const line of pool) {
        expect(line.speaker.length).toBeGreaterThan(0);
        expect(['idle', 'scared', 'taunt', 'defeated']).toContain(line.mood);
        expect(line.hinglish.length).toBeLessThanOrEqual(75);
        expect(line.english.length).toBeLessThanOrEqual(75);
        expect(line.hinglish).not.toBe(line.english);
      }

      // Never repeats a line twice in a row even across repeated identical RNG values
      let prevId: string | null = null;
      for (let attempt = 0; attempt < 8; attempt++) {
        const pickedHinglish = director.trigger(ev, {
          chapterId: 'ch-1',
          language: 'hinglish',
          randomFn: () => 0,
        })!;
        expect(pickedHinglish.id).not.toBe(prevId);
        prevId = pickedHinglish.id;
      }
    }

    // Chapters unlock strictly in order
    const emptyProg: ProgressMap = {};
    expect(isChapterUnlocked(0, STORY_CHAPTERS, emptyProg)).toBe(true);
    expect(isChapterUnlocked(1, STORY_CHAPTERS, emptyProg)).toBe(false);
    expect(isStoryLevelUnlocked(0, 0, STORY_CHAPTERS, emptyProg)).toBe(true);
    expect(isStoryLevelUnlocked(0, 1, STORY_CHAPTERS, emptyProg)).toBe(false);

    const ch1Done: ProgressMap = Object.fromEntries(
      ch1.levels.map((l) => [l.id, { stars: 2, bestScore: 2500, completed: true }]),
    );
    expect(isChapterUnlocked(1, STORY_CHAPTERS, ch1Done)).toBe(true);
    expect(isChapterUnlocked(2, STORY_CHAPTERS, ch1Done)).toBe(false);
  });

  it('emits story trigger events and transitions characters through idle, scared, taunt, and defeated moods', () => {
    const sim = new GameSimulation();
    sim.loadLevel(STORY_CHAPTERS[0]!.levels[0]!);
    expect(sim.consumeStoryEvents().map((e) => e.type)).toContain('level_start');

    // 1. Resting -> idle
    const idleState = sim.getRenderState();
    expect(idleState.characterMoodSummary?.gloop).toBe('idle');

    // 2. Aiming -> scared
    const anchor = idleState.slingshot;
    sim.advance(1 / 60, { x: anchor.anchorX, y: anchor.anchorY, pinching: true, confidence: 1, t: 16 });
    sim.advance(1 / 60, {
      x: anchor.anchorX + 120,
      y: anchor.anchorY - 30,
      pinching: true,
      confidence: 1,
      t: 32,
    });
    expect(sim.getRenderState().bodies.find((b) => b.kind === 'gloop')?.mood).toBe('scared');

    // 3. Fire miss -> miss event + taunt
    sim.advance(1 / 60, {
      x: anchor.anchorX + 35,
      y: anchor.anchorY + 140,
      pinching: false,
      confidence: 1,
      t: 48,
    });
    const firedEvents: StoryEventType[] = [];
    for (let i = 0; i < 600; i++) {
      sim.advance(1 / 60, { x: anchor.anchorX, y: anchor.anchorY, pinching: false, confidence: 1, t: 64 + i * 16.67 });
      firedEvents.push(...sim.consumeStoryEvents().map((e) => e.type));
      if (sim.getRenderState().shotPhase === 'ready' && i > 60) break;
    }
    expect(firedEvents).toContain('miss');
    expect(sim.getRenderState().characterMoodSummary?.gloop).toBe('taunt');

    // 4. Two-shot win -> win event + defeated mood
    sim.loadLevel(BUILTIN_LEVELS[0]!);
    const a = sim.getRenderState().slingshot;
    sim.advance(1 / 60, { x: a.anchorX, y: a.anchorY, pinching: true, confidence: 1, t: 50 });
    sim.advance(1 / 60, { x: a.anchorX - 135, y: a.anchorY + 22, pinching: true, confidence: 1, t: 160 });
    sim.advance(1 / 60, { x: a.anchorX - 135, y: a.anchorY + 22, pinching: false, confidence: 1, t: 320 });
    let sawDefeated = false;
    let clockMs = 340;
    for (let i = 0; i < 360; i++) {
      clockMs += 16.67;
      sim.advance(1 / 60, { x: a.anchorX, y: a.anchorY, pinching: false, confidence: 1, t: clockMs });
      const s = sim.getRenderState();
      if (s.characterMoodSummary?.gloop === 'defeated') sawDefeated = true;
      if (s.status === 'won' || (s.shotPhase === 'ready' && i > 40)) break;
    }
    if (sim.getRenderState().status !== 'won') {
      sim.advance(1 / 60, { x: a.anchorX, y: a.anchorY, pinching: true, confidence: 1, t: clockMs + 30 });
      sim.advance(1 / 60, { x: a.anchorX - 138, y: a.anchorY + 24, pinching: true, confidence: 1, t: clockMs + 140 });
      sim.advance(1 / 60, { x: a.anchorX - 138, y: a.anchorY + 24, pinching: false, confidence: 1, t: clockMs + 280 });
      for (let i = 0; i < 360; i++) {
        clockMs += 16.67;
        sim.advance(1 / 60, { x: a.anchorX, y: a.anchorY, pinching: false, confidence: 1, t: clockMs + 300 });
        const s = sim.getRenderState();
        if (s.characterMoodSummary?.gloop === 'defeated') sawDefeated = true;
        if (s.status === 'won') break;
      }
    }
    expect(sim.getRenderState().status).toBe('won');
    expect(sawDefeated).toBe(true);
    expect(sim.consumeStoryEvents().map((e) => e.type)).toContain('win');
  });
});

