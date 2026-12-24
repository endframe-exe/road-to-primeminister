import { describe, expect, it, vi } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import { ParticlePool } from '../../src/game/particles.ts';
import { GameSimulation } from '../../src/game/physics.ts';
import type { LevelDefinition } from '../../src/game/types.ts';
import { SnowfallPool, SnowPileSystem } from '../../src/game/winter.ts';
import { OneEuroFilter } from '../../src/input/oneEuroFilter.ts';

describe('Winter theme systems & frame budget', () => {
  it('runs snowfall across 3 depth layers, reuses objects, and stops under reduced motion', () => {
    const pool = new SnowfallPool(150);
    expect(pool.flakes).toHaveLength(150);

    const layers = new Set(pool.flakes.map((f) => f.layer));
    expect(layers).toEqual(new Set([0, 1, 2]));

    const firstSlotRef = pool.flakes[0];
    const startX = firstSlotRef!.x;
    const startY = firstSlotRef!.y;

    pool.step(0.5, true);
    expect(firstSlotRef!.x).toBe(startX);
    expect(firstSlotRef!.y).toBe(startY);

    pool.step(0.5, false);
    expect(pool.flakes[0]).toBe(firstSlotRef);
    expect(firstSlotRef!.y).not.toBe(startY);
    expect(firstSlotRef!.x).not.toBe(startX);
  });

  it('caps accumulated ground/block snow depth, puffs on impact, and brushes off on fast swipe', () => {
    const pile = new SnowPileSystem(80);
    const particles = new ParticlePool(60);
    const block = { id: 'b1', x: 500, y: 400, width: 80, height: 24, angle: 0 };
    pile.ensureBlock(block.id);

    for (let i = 0; i < 200; i++) {
      pile.accumulateGroundAt(500, 1.0);
      pile.accumulateBlocks([block], 1.0);
    }

    const colIdx = Math.floor((500 / CONFIG.display.logicalWidth) * pile.groundColumns.length);
    expect(pile.groundColumns[colIdx]).toBe(CONFIG.winter.maxGroundSnowDepth);
    expect(pile.getBlockSnow('b1')).toBe(CONFIG.winter.maxBlockSnowDepth);

    // Slow move does not brush snow
    const slowCleared = pile.brushSwipe(500, 400 - 12, CONFIG.winter.brushMinSpeed - 1, [block], particles, false);
    expect(slowCleared).toBe(0);
    expect(pile.getBlockSnow('b1')).toBe(CONFIG.winter.maxBlockSnowDepth);

    // Fast swipe brushes snow away and emits pooled snow particles
    const fastCleared = pile.brushSwipe(500, 400 - 12, CONFIG.winter.brushMinSpeed + 8, [block], particles, false);
    expect(fastCleared).toBeGreaterThan(0);
    expect(pile.getBlockSnow('b1')).toBe(0);
    expect(particles.slots).toHaveLength(60);
    expect(particles.slots.some((s) => s.active && s.kind === 'snow')).toBe(true);
  });

  it('puffs snow off ground & blocks on impact with crunch sound and respects snow toggle', () => {
    const crunchSpy = vi.fn();
    const sim = new GameSimulation({ onSnowCrunch: crunchSpy });
    expect(sim.getRenderState().snowEnabled).toBe(true);

    const dropLevel: LevelDefinition = {
      id: 'snow-impact-test',
      name: 'Snow Impact',
      description: 'Test snow puff on impact',
      projectiles: ['plain'],
      blocks: [
        { id: 'drop-b1', material: 'wood', x: 960, y: 200, width: 60, height: 40 },
      ],
      gloops: [{ id: 'g1', x: 1120, y: 610 }],
      tnts: [],
      starThresholds: [500, 1000, 1500],
    };

    sim.loadLevel(dropLevel);
    for (let i = 0; i < 120; i++) {
      sim.advance(1 / 60, { x: 0, y: 0, pinching: false, confidence: 0, t: i * 16.67 });
      sim.stepSnowEffects(1 / 60);
    }

    expect(crunchSpy).toHaveBeenCalled();

    sim.setSnowEnabled(false);
    expect(sim.getRenderState().snowEnabled).toBe(false);
    expect(sim.getRenderState().features.winterSnow).toBe(false);

    sim.setFeatureFlags({ ...CONFIG.features, screenEffects: false });
    const st = sim.getRenderState();
    expect(st.features.screenEffects).toBe(false);
    expect(st.shakeOffsetX).toBe(0);
    expect(st.shakeOffsetY).toBe(0);
    expect(st.timeScale).toBe(1);
  });

  it('sustains < 16.67 ms per step with 100 physics bodies, 3-layer snowfall, particle pool, and filter work', () => {
    const sim = new GameSimulation();
    const blocks: LevelDefinition['blocks'] = [];
    for (let row = 0; row < 10; row++) {
      for (let col = 0; col < 10; col++) {
        blocks.push({
          id: `b_${row}_${col}`,
          material: (row + col) % 3 === 0 ? 'glass' : (row + col) % 3 === 1 ? 'wood' : 'stone',
          x: 780 + col * 48,
          y: 620 - row * 28,
          width: 44,
          height: 24,
        });
      }
    }

    sim.loadLevel({
      id: 'perf-100-winter',
      name: 'Perf 100 Winter',
      description: '100-body winter perf benchmark',
      projectiles: ['plain', 'bomb'],
      blocks,
      gloops: [{ id: 'g1', x: 1320, y: 618 }],
      tnts: [],
      starThresholds: [500, 1000, 1500],
    });

    const filterX = new OneEuroFilter({ minCutoff: 1.2, beta: 0.015, dCutoff: 1.0 });
    const filterY = new OneEuroFilter({ minCutoff: 1.2, beta: 0.015, dCutoff: 1.0 });

    const samplesMs: number[] = [];
    for (let tick = 1; tick <= 120; tick++) {
      const tMs = tick * (1000 / 60);
      const t0 = performance.now();
      const fx = filterX.filter(800 + Math.sin(tick * 0.1) * 180, tMs / 1000);
      const fy = filterY.filter(450 + Math.cos(tick * 0.1) * 90, tMs / 1000);
      sim.advance(1 / 60, { x: fx, y: fy, pinching: false, confidence: 1, t: tMs });
      sim.stepSnowEffects(1 / 60, fx, fy, 12);
      const state = sim.getRenderState();
      if (state.bodies.length < 100) {
        throw new Error(`Expected >= 100 bodies, got ${state.bodies.length}`);
      }
      samplesMs.push(performance.now() - t0);
    }

    const avgMs = samplesMs.reduce((a, b) => a + b, 0) / samplesMs.length;
    const sorted = [...samplesMs].sort((a, b) => a - b);
    const p95Ms = sorted[Math.floor(sorted.length * 0.95)]!;
    // eslint-disable-next-line no-console
    console.info(`[Headless 100-body Winter Step] avg=${avgMs.toFixed(3)} ms, p95=${p95Ms.toFixed(3)} ms`);
    expect(avgMs).toBeLessThan(12);
    expect(p95Ms).toBeLessThan(16.67);
  });
});
