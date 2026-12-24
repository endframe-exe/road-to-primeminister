import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import { validateLevelDefinition } from '../../src/game/levelSchema.ts';
import { BUILTIN_LEVELS } from '../../src/game/levels.ts';
import { GameSimulation } from '../../src/game/physics.ts';
import type { LevelDefinition } from '../../src/game/types.ts';

interface ShotCandidate {
  pullDx: number;
  pullDy: number;
  abilityTick: number | null;
}

function buildCandidateShots(projectileKind: string): ShotCandidate[] {
  const candidates: ShotCandidate[] = [];
  // From raised slingshot (352, 468), direct/low angles (-6..10 deg) reach ground structures directly
  const anglesDeg = [-4, 4, 12, 20, 28, 38, 48];
  const powers = [1.0, 0.85, 0.68];

  for (const power of powers) {
    const mag = CONFIG.slingshot.maxPull * power;
    for (const deg of anglesDeg) {
      const rad = (deg * Math.PI) / 180;
      const pullDx = -Math.cos(rad) * mag;
      const pullDy = Math.sin(rad) * mag;

      if (projectileKind === 'plain') {
        candidates.push({ pullDx, pullDy, abilityTick: null });
      } else if (projectileKind === 'boomer') {
        candidates.push({ pullDx, pullDy, abilityTick: 52 });
        candidates.push({ pullDx, pullDy, abilityTick: 65 });
        candidates.push({ pullDx, pullDy, abilityTick: null });
      } else if (projectileKind === 'splitter' || projectileKind === 'dart') {
        candidates.push({ pullDx, pullDy, abilityTick: 28 });
        candidates.push({ pullDx, pullDy, abilityTick: 40 });
        candidates.push({ pullDx, pullDy, abilityTick: null });
      } else if (projectileKind === 'bomb') {
        candidates.push({ pullDx, pullDy, abilityTick: null });
        candidates.push({ pullDx, pullDy, abilityTick: 46 });
      }
    }
  }
  return candidates;
}

/**
 * Greedy + beam search over shot angles, powers, and ability timings to verify
 * that each level can be won using its configured projectile queue.
 */
function findWinningSequence(level: LevelDefinition): ShotCandidate[] | null {
  interface Branch {
    shots: ShotCandidate[];
    targetsLeft: number;
    score: number;
    won: boolean;
  }

  function simulateSequence(shots: readonly ShotCandidate[]): {
    won: boolean;
    targetsLeft: number;
    score: number;
  } {
    const sim = new GameSimulation();
    sim.loadLevel(level);
    for (const shot of shots) {
      if (sim.getRenderState().status !== 'playing') {
        break;
      }
      sim.launchWithVector(shot.pullDx, shot.pullDy);
      for (let tick = 1; tick <= 520; tick++) {
        if (shot.abilityTick !== null && tick === shot.abilityTick) {
          sim.triggerActiveAbility();
        }
        sim.advance(CONFIG.loop.fixedDt);
        const st = sim.getRenderState();
        if (st.status === 'won') {
          return { won: true, targetsLeft: 0, score: st.score };
        }
        if (st.slingshot.activeProjectileKind !== null || st.status === 'lost') {
          break;
        }
      }
    }
    const finalState = sim.getRenderState();
    return {
      won: finalState.status === 'won',
      targetsLeft: finalState.targetsLeft,
      score: finalState.score,
    };
  }

  let beam: Branch[] = [{ shots: [], targetsLeft: level.gloops.length, score: 0, won: false }];

  for (let shotIdx = 0; shotIdx < level.projectiles.length; shotIdx++) {
    const kind = level.projectiles[shotIdx]!;
    const candidates = buildCandidateShots(kind);
    const nextBeam: Branch[] = [];

    for (const branch of beam) {
      for (const cand of candidates) {
        const seq = [...branch.shots, cand];
        const res = simulateSequence(seq);
        if (res.won) {
          return seq;
        }
        nextBeam.push({
          shots: seq,
          targetsLeft: res.targetsLeft,
          score: res.score,
          won: false,
        });
      }
    }

    // Keep top 4 most promising branches (fewest targets left, then highest damage/score)
    nextBeam.sort((a, b) => a.targetsLeft - b.targetsLeft || b.score - a.score);
    beam = nextBeam.slice(0, 4);
  }

  return null;
}

describe('Level schema validation', () => {
  it('validates all 12 built-in levels and includes "The Fortress"', () => {
    expect(BUILTIN_LEVELS.length).toBe(12);
    expect(BUILTIN_LEVELS.some((l) => l.name === 'The Fortress')).toBe(true);

    for (const lvl of BUILTIN_LEVELS) {
      const check = validateLevelDefinition(lvl);
      expect(check.valid).toBe(true);
    }
  });

  it('rejects invalid level JSON definitions', () => {
    expect(validateLevelDefinition(null).valid).toBe(false);
    expect(
      validateLevelDefinition({
        id: '',
        name: 'Bad',
        projectiles: ['invalid-proj'],
        blocks: [{ x: 2000, y: 500, width: 20, height: 20, material: 'titanium' }],
        gloops: [],
      }).valid,
    ).toBe(false);
  });
});

describe('Headless level stability and solvability across all 12 levels', () => {
  for (const level of BUILTIN_LEVELS) {
    it(`${level.id} (${level.name}) is stable before first shot and can be won`, () => {
      const sim = new GameSimulation();
      sim.loadLevel(level);

      // Step 2 seconds before first shot
      for (let i = 0; i < 120; i++) {
        sim.advance(CONFIG.loop.fixedDt);
      }
      const beforeShot = sim.getRenderState();
      expect(beforeShot.score).toBe(0);
      expect(beforeShot.targetsLeft).toBe(level.gloops.length);
      expect(sim.getMaxBodySpeed()).toBeLessThan(CONFIG.physics.settleSpeedThreshold);

      const solution = findWinningSequence(level);
      expect(solution).not.toBeNull();
    }, 20000);
  }
});
