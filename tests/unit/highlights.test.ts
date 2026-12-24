import { describe, expect, it, vi } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import { mirrorLevelForHandedness } from '../../src/game/levelSchema.ts';
import { BUILTIN_LEVELS } from '../../src/game/levels.ts';
import { GameSimulation } from '../../src/game/physics.ts';
import {
  RollingReactionBuffer,
  drawHighlightPortraitFrame,
  isBigHighlightShot,
  pickReactionFrameAt,
} from '../../src/ui/highlightBuffer.ts';
import { loadSettings } from '../../src/ui/progressStorage.ts';

describe('Opt-in Highlights & 1080x1920 Compositor', () => {
  it('defaults highlights feature flag to OFF so nothing is recorded without user opt-in', () => {
    expect(CONFIG.features.highlights).toBe(false);
    expect(loadSettings().featureFlags.highlights).toBe(false);
  });

  it('maintains a strictly capped in-memory rolling buffer and evicts old frames cleanly', () => {
    const evicted: number[] = [];
    const buf = new RollingReactionBuffer<{ tMs: number; frameId: number }>(
      1000,
      5,
      (item) => evicted.push(item.frameId),
    );

    for (let i = 0; i < 8; i++) {
      buf.push({ tMs: i * 200, frameId: i });
    }

    expect(buf.size()).toBeLessThanOrEqual(5);
    expect(evicted.length).toBeGreaterThanOrEqual(3);
    const snap = buf.snapshot();
    expect(snap[snap.length - 1]!.frameId).toBe(7);

    // Clear frees all remaining frames in memory
    buf.clear();
    expect(buf.size()).toBe(0);
    expect(evicted.length).toBe(8);
  });

  it('detects big destruction shots in simulation via lastShotSummary', () => {
    const glassHouse = mirrorLevelForHandedness(BUILTIN_LEVELS[1]!, 'right', 'middle');
    const sim = new GameSimulation();
    sim.setReducedMotion(true);
    sim.loadLevel(glassHouse, { seed: 101 });

    // Launch into Glass House panes for multi-block destruction
    expect(sim.launchWithVector(142, 22)).toBe(true);
    for (let t = 0; t < 360; t++) {
      sim.advance(CONFIG.loop.fixedDt);
      if (sim.getRenderState().shotPhase === 'ready' || sim.getRenderState().status !== 'playing') {
        break;
      }
    }

    const summary = sim.getRenderState().lastShotSummary;
    expect(summary).toBeDefined();
    expect(summary!.destroyedCount).toBeGreaterThanOrEqual(CONFIG.highlights.minDestroyedBodies);
    expect(isBigHighlightShot(summary!.destroyedCount, summary!.scoreDelta)).toBe(true);
    expect(isBigHighlightShot(1, 200)).toBe(false);
  });

  it('composites a 1080x1920 vertical slow-mo highlight with score and webcam reaction', () => {
    const calls: string[] = [];
    const mockCtx = {
      clearRect: vi.fn(),
      createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      fillRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      clip: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      drawImage: vi.fn(() => calls.push('drawImage')),
      fillText: vi.fn((text: string) => calls.push(`text:${text}`)),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'center',
    } as unknown as CanvasRenderingContext2D;

    const fakeGameCanvas = { width: 1600, height: 900 } as HTMLCanvasElement;
    const fakeReactionCanvas = { width: 320, height: 180 } as HTMLCanvasElement;

    drawHighlightPortraitFrame(mockCtx, {
      gameSource: fakeGameCanvas,
      reactionSource: fakeReactionCanvas,
      levelName: 'Glass House',
      score: 2450,
      shotScoreDelta: 2450,
      destroyedCount: 5,
      slowMoActive: true,
    });

    expect(CONFIG.highlights.outputWidth).toBe(1080);
    expect(CONFIG.highlights.outputHeight).toBe(1920);
    expect(calls.filter((c) => c === 'drawImage').length).toBe(2);
    expect(calls.some((c) => c.includes('Score: 2450'))).toBe(true);
    expect(calls.some((c) => c.includes('SLOW-MO 0.45x'))).toBe(true);
    expect(calls.some((c) => c.includes('WEBCAM REACTION'))).toBe(true);

    const sample = pickReactionFrameAt([{ tMs: 0 }, { tMs: 100 }, { tMs: 200 }], 0.6);
    expect(sample?.tMs).toBe(100);
  });
});
