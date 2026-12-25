import { describe, expect, it } from 'vitest';
import {
  getChapterBeatForLevel,
  getPromotionForCompletedLevel,
  getStoryCatalog,
} from '../../src/data/storyContent.ts';
import { BUILTIN_LEVELS } from '../../src/game/levels.ts';
import { GameSimulation } from '../../src/game/physics.ts';

describe('JSON Story Content & Live Character Mood States', () => {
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

  it('transitions gloops and projectiles through idle, scared, taunt, and defeated moods from live game events', () => {
    const sim = new GameSimulation();
    sim.loadLevel(BUILTIN_LEVELS[0]!);

    // 1. Initial resting state -> gloops & queued projectiles are idle
    const idleState = sim.getRenderState();
    expect(idleState.characterMoodSummary?.gloop).toBe('idle');
    expect(idleState.bodies.find((b) => b.kind === 'gloop')?.mood).toBe('idle');

    // 2. Pulling slingshot -> gloops react with scared, active aim -> taunt
    const anchor = idleState.slingshot;
    sim.advance(1 / 60, { x: anchor.anchorX, y: anchor.anchorY, pinching: true, confidence: 1, t: 16 });
    sim.advance(1 / 60, {
      x: anchor.anchorX + 120,
      y: anchor.anchorY - 30,
      pinching: true,
      confidence: 1,
      t: 32,
    });
    const scaredState = sim.getRenderState();
    expect(scaredState.bodies.find((b) => b.kind === 'gloop')?.mood).toBe('scared');

    // 3. Fire wildly away (high upward lob to empty sky) so shot misses -> gloops taunt!
    sim.advance(1 / 60, {
      x: anchor.anchorX + 35,
      y: anchor.anchorY + 140,
      pinching: false,
      confidence: 1,
      t: 48,
    });
    for (let i = 0; i < 600; i++) {
      sim.advance(1 / 60, { x: anchor.anchorX, y: anchor.anchorY, pinching: false, confidence: 1, t: 64 + i * 16.67 });
      if (sim.getRenderState().shotPhase === 'ready' && i > 60) {
        break;
      }
    }
    const afterMiss = sim.getRenderState();
    expect(afterMiss.characterMoodSummary?.gloop).toBe('taunt');
    expect(afterMiss.bodies.find((b) => b.kind === 'gloop')?.mood).toBe('taunt');

    // 4. Aim right from anchor to smash Level 1 tower & defeat Gloop -> defeated mood triggered cleanly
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
  });
});
