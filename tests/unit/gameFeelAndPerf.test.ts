import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import { ParticlePool } from '../../src/game/particles.ts';
import { GameSimulation } from '../../src/game/physics.ts';
import { ReplayInput } from '../../src/input/ReplayInput.ts';

describe('ParticlePool', () => {
  it('caps active particles and reuses pre-allocated slot objects', () => {
    const pool = new ParticlePool(24);
    const initialRefs = new Set(pool.slots);

    pool.spawnBurst('glass', 500, 500, 15);
    expect(pool.countActive()).toBe(15);

    pool.spawnBurst('wood', 600, 500, 20);
    expect(pool.countActive()).toBe(24);

    // Verify zero new slot allocations happened
    for (const slot of pool.slots) {
      expect(initialRefs.has(slot)).toBe(true);
    }
  });
});

describe('Game feel: slow motion, reduced motion, and audio hooks', () => {
  it('triggers slow motion on final target hit and disables shake/slow-mo under reduced motion', () => {
    const sim = new GameSimulation();
    sim.loadLevel({
      id: 'slowmo-test',
      name: 'SlowMo',
      description: '',
      projectiles: ['plain'],
      blocks: [],
      gloops: [{ x: 750, y: 624 }],
      tnts: [],
    });

    // Aim straight toward (750, 624) from (352, 468)
    sim.launchWithVector(-120, -25);
    let sawSlowMo = false;
    for (let i = 0; i < 120; i++) {
      sim.advance(CONFIG.loop.fixedDt);
      const st = sim.getRenderState();
      if (st.timeScale < 1) {
        sawSlowMo = true;
        break;
      }
    }
    expect(sawSlowMo).toBe(true);

    // With reducedMotion enabled, timeScale stays 1 and shake offsets stay 0
    const reducedSim = new GameSimulation();
    reducedSim.setReducedMotion(true);
    reducedSim.loadLevel({
      id: 'reduced-test',
      name: 'Reduced',
      description: '',
      projectiles: ['bomb'],
      blocks: [],
      gloops: [{ x: 750, y: 624 }],
      tnts: [{ x: 710, y: 625 }],
    });
    reducedSim.launchWithVector(-120, -25);
    for (let i = 0; i < 120; i++) {
      reducedSim.advance(CONFIG.loop.fixedDt);
      const st = reducedSim.getRenderState();
      expect(st.timeScale).toBe(1);
      expect(st.shakeOffsetX).toBe(0);
      expect(st.shakeOffsetY).toBe(0);
    }
  });

  it('emits band creak and impact sound hooks during slingshot stretch and collision', () => {
    let creakCount = 0;
    let impactCount = 0;
    const sim = new GameSimulation({
      onBandCreak() {
        creakCount += 1;
      },
      onImpact() {
        impactCount += 1;
      },
    });
    sim.loadLevel({
      id: 'audio-hooks',
      name: 'Audio Hooks',
      description: '',
      projectiles: ['plain'],
      blocks: [{ x: 720, y: 598, width: 30, height: 100, material: 'wood' }],
      gloops: [{ x: 790, y: 624 }],
      tnts: [],
    });

    const ax = CONFIG.slingshot.anchorX;
    const ay = CONFIG.slingshot.anchorY;
    const replay = new ReplayInput([
      { x: ax, y: ay, pinching: true, confidence: 1, t: 0 },
      { x: ax - 60, y: ay + 20, pinching: true, confidence: 1, t: 60 },
      { x: ax - 130, y: ay + 40, pinching: true, confidence: 1, t: 120 },
      { x: ax - 130, y: ay + 40, pinching: false, confidence: 1, t: 220 },
    ]);

    for (let i = 0; i < 140; i++) {
      sim.advance(CONFIG.loop.fixedDt, replay.poll(i * (1000 / 60)));
    }
    expect(creakCount).toBeGreaterThanOrEqual(2);
    expect(impactCount).toBeGreaterThanOrEqual(1);
  });
});

describe('100-body 60-fps budget', () => {
  it('simulates 100 dynamic bodies well within a 16.6ms per-frame budget', () => {
    const blocks = [];
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;
    for (let col = 0; col < 10; col++) {
      for (let row = 0; row < 9; row++) {
        blocks.push({
          x: 750 + col * 58,
          y: groundTopY - 22 - row * 44,
          width: 44,
          height: 44,
          material: (row % 3 === 0 ? 'stone' : row % 3 === 1 ? 'wood' : 'glass') as
            | 'stone'
            | 'wood'
            | 'glass',
        });
      }
    }

    const sim = new GameSimulation();
    sim.loadLevel({
      id: 'perf-100',
      name: 'Perf 100',
      description: '',
      projectiles: ['bomb', 'plain'],
      blocks,
      gloops: Array.from({ length: 10 }, (_, i) => ({ x: 750 + i * 58, y: groundTopY - 9 * 44 - 24 })),
      tnts: [{ x: 960, y: groundTopY - 23 }],
    });

    const totalBodies = sim
      .getRenderState()
      .bodies.filter((b) => b.kind !== 'ground').length;
    expect(totalBodies).toBeGreaterThanOrEqual(100);

    sim.launchWithVector(-175, 25);
    const startMs = performance.now();
    const frames = 180;
    for (let i = 0; i < frames; i++) {
      sim.advance(CONFIG.loop.fixedDt);
      sim.getRenderState();
    }
    const elapsedMs = performance.now() - startMs;
    const avgFrameMs = elapsedMs / frames;
    expect(avgFrameMs).toBeLessThan(12);
  });
});
