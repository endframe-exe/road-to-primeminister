import { Common } from 'matter-js';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import {
  CHALLENGE_FORMAT_VERSION,
  encodeChallengeHash,
  parseChallengeHash,
  replayChallengeRun,
} from '../../src/game/challengeLink.ts';
import { generateDailyChallengeLevel } from '../../src/game/dailyChallenge.ts';
import { mirrorLevelForHandedness } from '../../src/game/levelSchema.ts';
import { BUILTIN_LEVELS } from '../../src/game/levels.ts';
import { GameSimulation } from '../../src/game/physics.ts';
import { ReplayInput } from '../../src/input/ReplayInput.ts';

function toBase64UrlJson(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '');
}

describe('Deterministic Physics & Challenge Link', () => {
  it('replays a multi-shot run with abilities deterministically to produce the exact same score', () => {
    const level = BUILTIN_LEVELS[2]!; // level-03 (includes Splitter mid-air ability)
    const oriented = mirrorLevelForHandedness(level, 'right', 'middle');
    const seed = 424242;

    const sim = new GameSimulation();
    sim.setReducedMotion(true);
    sim.loadLevel(oriented, { seed });

    // Drive via ReplayInput with launch + mid-air Splitter ability trigger
    const replayInput = new ReplayInput(
      [
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 40 },
        { x: 1392, y: 492, pinching: true, confidence: 1, t: 180 },
        { x: 1392, y: 492, pinching: false, confidence: 1, t: 280 },
        // Mid-air pinch triggers Splitter ability
        { x: 1392, y: 492, pinching: true, confidence: 1, t: 620 },
        { x: 1392, y: 492, pinching: false, confidence: 1, t: 700 },
        // Second shot
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 4200 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 4240 },
        { x: 1388, y: 495, pinching: true, confidence: 1, t: 4380 },
        { x: 1388, y: 495, pinching: false, confidence: 1, t: 4480 },
      ],
      false,
    );

    for (let tick = 0; tick < 600; tick++) {
      sim.advance(CONFIG.loop.fixedDt, replayInput.poll(tick * (1000 / 60)));
      if (sim.getRenderState().status !== 'playing') break;
    }

    const originalRun = sim.getChallengeRunData();
    expect(originalRun.shots.length).toBeGreaterThanOrEqual(1);
    expect(originalRun.score).toBeGreaterThan(0);

    // Encode to URL hash, scramble global Matter.js ID counter, parse, and replay twice
    const hash = encodeChallengeHash({
      levelId: originalRun.levelId!,
      seed: originalRun.seed,
      score: originalRun.score,
      handedness: 'right',
      slingshotHeight: 'middle',
      shots: originalRun.shots,
    });

    const parsed = parseChallengeHash(`https://example.test/${hash}`);
    expect(parsed).not.toBeNull();
    expect(parsed!.ok).toBe(true);
    if (!parsed || !parsed.ok) return;

    (Common as unknown as { _nextId: number; _seed: number })._nextId = 87654;
    (Common as unknown as { _nextId: number; _seed: number })._seed = 99999;

    const replay1 = replayChallengeRun(parsed.payload)!;
    const replay2 = replayChallengeRun(parsed.payload)!;

    expect(replay1.score).toBe(originalRun.score);
    expect(replay2.score).toBe(originalRun.score);
    expect(replay1.ghostShots.length).toBe(originalRun.shots.length);
    expect(replay1.ghostShots[0]!.frames.length).toBeGreaterThan(10);
  });

  it('rejects old link versions and newer unsupported versions clearly', () => {
    const oldV1Hash = `#challenge=${toBase64UrlJson({
      v: 1,
      levelId: 'level-01',
      seed: 12345,
      score: 1200,
      handedness: 'right',
      slingshotHeight: 'middle',
      shots: [{ dx: 135, dy: 22, abilityTick: null }],
    })}`;
    const resV1 = parseChallengeHash(oldV1Hash);
    expect(resV1).not.toBeNull();
    expect(resV1!.ok).toBe(false);
    if (resV1 && !resV1.ok) {
      expect(resV1.reason).toBe('outdated_version');
      expect(resV1.message).toContain('v1');
      expect(resV1.message).toContain(`v${CHALLENGE_FORMAT_VERSION}`);
    }

    const futureHash = `#challenge=${toBase64UrlJson({
      v: CHALLENGE_FORMAT_VERSION + 5,
      levelId: 'level-01',
      seed: 12345,
      score: 1200,
      handedness: 'right',
      slingshotHeight: 'middle',
      shots: [{ dx: 135, dy: 22, abilityTick: null }],
    })}`;
    const resFuture = parseChallengeHash(futureHash);
    expect(resFuture?.ok).toBe(false);
    if (resFuture && !resFuture.ok) {
      expect(resFuture.reason).toBe('unsupported_version');
    }
  });

  it('stores zero camera data in the generated link and rejects links containing camera fields', () => {
    const hash = encodeChallengeHash({
      levelId: 'level-01',
      seed: 777,
      score: 3400,
      handedness: 'right',
      slingshotHeight: 'middle',
      shots: [{ dx: 135, dy: 22, abilityTick: null, kind: 'plain' }],
    });

    const token = hash.slice(CONFIG.challenge.hashPrefix.length);
    const decodedJson = atob(token.replaceAll('-', '+').replaceAll('_', '/'));
    const lower = decodedJson.toLowerCase();
    for (const forbidden of ['camera', 'video', 'landmark', 'bitmap', 'image', 'face', 'segmentation']) {
      expect(lower).not.toContain(forbidden);
    }

    const tampered = `#challenge=${toBase64UrlJson({
      v: CHALLENGE_FORMAT_VERSION,
      levelId: 'level-01',
      seed: 777,
      score: 3400,
      handedness: 'right',
      slingshotHeight: 'middle',
      shots: [{ dx: 135, dy: 22, abilityTick: null }],
      landmarks: [{ x: 0.5, y: 0.5 }],
    })}`;
    const tamperedRes = parseChallengeHash(tampered);
    expect(tamperedRes?.ok).toBe(false);
  });

  it('supports Daily Challenge links deterministically with zero server', () => {
    const daily = generateDailyChallengeLevel('2026-12-24');
    const hash = encodeChallengeHash({
      levelId: daily.id,
      seed: 9001,
      score: 1500,
      handedness: 'right',
      slingshotHeight: 'middle',
      shots: [{ dx: 140, dy: 20, abilityTick: null }],
    });
    const parsed = parseChallengeHash(hash);
    expect(parsed?.ok).toBe(true);
    if (parsed && parsed.ok) {
      const replay = replayChallengeRun(parsed.payload);
      expect(replay).not.toBeNull();
      expect(replay!.level.id).toBe('daily-2026-12-24');
      expect(replay!.ghostShots.length).toBe(1);
    }
  });
});
