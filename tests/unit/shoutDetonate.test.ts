import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import { BUILTIN_LEVELS } from '../../src/game/levels.ts';
import { mirrorLevelForHandedness } from '../../src/game/levelSchema.ts';
import { GameSimulation } from '../../src/game/physics.ts';
import {
  RoomNoiseCalibrator,
  ShoutDetector,
  computeByteTimeDomainRms,
  computeTimeDomainRms,
} from '../../src/input/shoutDetector.ts';
import { loadSettings } from '../../src/ui/progressStorage.ts';

describe('Shout-to-Detonate Bomb (WebAudio volume only)', () => {
  it('is optional and disabled by default in config and settings', () => {
    expect(CONFIG.features.shoutDetonate).toBe(false);
    expect(loadSettings().featureFlags.shoutDetonate).toBe(false);
  });

  it('computes accurate RMS from float and byte time-domain WebAudio buffers', () => {
    const silence = new Float32Array(256);
    expect(computeTimeDomainRms(silence)).toBe(0);

    const tone = new Float32Array(256).fill(0.25);
    expect(computeTimeDomainRms(tone)).toBeCloseTo(0.25, 3);

    const byteMid = new Uint8Array(256).fill(128);
    expect(computeByteTimeDomainRms(byteMid)).toBe(0);
  });

  it('calibrates room noise over 2 seconds and computes threshold above ambient level', () => {
    const cal = new RoomNoiseCalibrator(2000);
    cal.start(1000);

    for (let t = 1100; t <= 2900; t += 100) {
      const snap = cal.update(0.03, t);
      expect(snap.phase).toBe('sampling');
    }

    const doneSnap = cal.update(0.03, 3050);
    expect(doneSnap.phase).toBe('done');
    expect(doneSnap.result).not.toBeNull();
    expect(doneSnap.result!.noiseFloor).toBeCloseTo(0.03, 3);
    expect(doneSnap.result!.threshold).toBeGreaterThan(0.08);
  });

  it('requires consecutive loud frames, enforces cooldown, and ducks during game sounds', () => {
    const det = new ShoutDetector();
    det.setThresholds(0.02, 0.12);

    // Single transient spike does NOT trigger
    expect(det.update(0.2, 100).triggered).toBe(false);
    // Quiets back down -> resets streak
    expect(det.update(0.02, 120).triggered).toBe(false);

    // Game plays an explosion sound -> detector ignores speaker bleed right after
    det.notifyGameSound(200, 200);
    const ducked1 = det.update(0.18, 250);
    const ducked2 = det.update(0.18, 270);
    expect(ducked1.ducked).toBe(true);
    expect(ducked1.triggered).toBe(false);
    expect(ducked2.triggered).toBe(false);

    // After game audio ducking window passes, genuine 2-frame shout triggers!
    expect(det.update(0.2, 800).triggered).toBe(false);
    expect(det.update(0.2, 820).triggered).toBe(true);

    // Cooldown prevents instant re-trigger
    expect(det.update(0.25, 900).triggered).toBe(false);
    expect(det.update(0.25, 920).triggered).toBe(false);
  });

  it('detonates only Bomb projectile via triggerBombAbility while pinch still detonates when mic is off/denied', () => {
    const sim = new GameSimulation();
    // Level with splitter first, bomb second
    const custom = mirrorLevelForHandedness(
      {
        ...BUILTIN_LEVELS[0]!,
        projectiles: ['splitter', 'bomb'],
      },
      'right',
      'middle',
    );
    sim.loadLevel(custom, { seed: 555 });

    // Launch Splitter: triggerBombAbility MUST ignore Splitter!
    expect(sim.launchWithVector(130, 20)).toBe(true);
    for (let i = 0; i < 6; i++) sim.advance(CONFIG.loop.fixedDt);
    expect(sim.triggerBombAbility()).toBe(false);

    // Let shot 1 finish
    for (let i = 0; i < 520 && sim.getRenderState().shotPhase === 'flying'; i++) {
      sim.advance(CONFIG.loop.fixedDt);
    }

    // Launch Bomb: triggerBombAbility MUST detonate Bomb!
    expect(sim.launchWithVector(130, 20)).toBe(true);
    for (let i = 0; i < 6; i++) sim.advance(CONFIG.loop.fixedDt);
    expect(sim.triggerBombAbility()).toBe(true);
    expect(sim.getRenderState().explosions.length).toBeGreaterThanOrEqual(1);

    // Verify pinch (`triggerActiveAbility`) ALSO still detonates a Bomb when no mic is used
    sim.loadLevel(custom, { seed: 555 });
    expect(sim.launchWithVector(130, 20)).toBe(true);
    for (let i = 0; i < 520 && sim.getRenderState().shotPhase === 'flying'; i++) {
      sim.advance(CONFIG.loop.fixedDt);
    }
    expect(sim.launchWithVector(130, 20)).toBe(true);
    for (let i = 0; i < 6; i++) sim.advance(CONFIG.loop.fixedDt);
    expect(sim.triggerActiveAbility()).toBe(true);
    expect(sim.getRenderState().explosions.length).toBeGreaterThanOrEqual(1);
  });
});
