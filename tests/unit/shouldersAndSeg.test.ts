import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import { GameSimulation } from '../../src/game/physics.ts';
import { SHOULDERS_LEVELS } from '../../src/game/shouldersLevels.ts';
import { OneEuroFilter2D } from '../../src/input/oneEuroFilter.ts';
import { computeCoverCrop } from '../../src/input/pinchMath.ts';
import {
  generateSyntheticSilhouetteMask,
  sampleConfidenceMaskToGrid,
} from '../../src/input/silhouetteMath.ts';

describe('Selfie segmentation & On Your Shoulders mode', () => {
  it('mirrors and cover-crops segmentation masks consistently with video and hand landmarks', () => {
    const mw = 40;
    const mh = 30;
    const raw = new Float32Array(mw * mh);
    // Bright silhouette dot at raw left side (x = 0.25 * mw = 10, y = 0.5 * mh = 15)
    raw[15 * mw + 10] = 0.95;

    // 4:3 webcam cropped to 16:9 (crop.srcX=0, srcW=1, srcY=0.125, srcH=0.75)
    const crop = computeCoverCrop(640, 480, 1600, 900);
    const gridCols = 40;
    const gridRows = 22;
    const grid = sampleConfidenceMaskToGrid(raw, mw, mh, crop, gridCols, gridRows, true);

    // Mirrored x = 0.75 -> col ~ 30, middle y -> row ~ 11
    let maxVal = 0;
    let maxCol = -1;
    let maxRow = -1;
    for (let r = 0; r < gridRows; r++) {
      for (let c = 0; c < gridCols; c++) {
        const v = grid[r * gridCols + c]!;
        if (v > maxVal) {
          maxVal = v;
          maxCol = c;
          maxRow = r;
        }
      }
    }
    expect(maxVal).toBeCloseTo(0.95, 4);
    expect(Math.abs(maxCol - 29)).toBeLessThanOrEqual(1);
    expect(Math.abs(maxRow - 11)).toBeLessThanOrEqual(1);
  });

  it('completes 3s countdown, rests stacks on head without jitter, and caps upward motion', () => {
    const sim = new GameSimulation();
    sim.loadShouldersLevel(SHOULDERS_LEVELS[0]!);

    const mask = generateSyntheticSilhouetteMask(680, 420);
    // 3.2 seconds at 1/60s = 192 ticks
    for (let t = 0; t < 192; t++) {
      if (t % 5 === 0) sim.updateSegmentationMask(mask);
      sim.advance(1 / 60);
    }

    const activeState = sim.getRenderState();
    expect(activeState.shoulders?.phase).toBe('active');
    expect(activeState.targetsLeft).toBe(1);

    // Hold with mild 12 Hz confidence noise across 3 seconds (180 ticks) -> stack must rest calmly without jitter
    const noisyMask = new Float32Array(mask.length);
    for (let t = 0; t < 180; t++) {
      if (t % 5 === 0) {
        for (let i = 0; i < mask.length; i++) {
          const jitter = ((i + t) % 2 === 0 ? 1 : -1) * 0.04;
          noisyMask[i] = Math.max(0, Math.min(1, mask[i]! + jitter));
        }
        sim.updateSegmentationMask(noisyMask);
      }
      sim.advance(1 / 60);
    }

    const settledState = sim.getRenderState();
    expect(settledState.targetsLeft).toBe(1);
    expect(settledState.score).toBe(0);
    const gloop = settledState.bodies.find((b) => b.kind === 'gloop');
    expect(gloop).toBeDefined();
    expect(Math.hypot(gloop!.vx ?? 0, gloop!.vy ?? 0)).toBeLessThan(0.35);

    // Sudden upward silhouette jerk must not launch resting bodies violently
    const raisedMask = generateSyntheticSilhouetteMask(680, 290);
    sim.updateSegmentationMask(raisedMask);
    for (let t = 0; t < 20; t++) {
      sim.advance(1 / 60);
      for (const b of sim.getRenderState().bodies) {
        if (b.kind === 'block' || b.kind === 'gloop') {
          expect(b.vy ?? 0).toBeGreaterThanOrEqual(-7.0);
        }
      }
    }
  });

  it('awards dodge bonus when leaning away from falling hazard blocks', () => {
    const sim = new GameSimulation();
    sim.loadShouldersLevel(SHOULDERS_LEVELS[2]!); // Falling Rubble level

    const centerMask = generateSyntheticSilhouetteMask(680, 420);
    for (let t = 0; t < 190; t++) {
      if (t % 5 === 0) sim.updateSegmentationMask(centerMask);
      sim.advance(1 / 60);
    }
    expect(sim.getRenderState().shoulders?.phase).toBe('active');

    // Lean significantly left (> dodgeShiftPx) while overhead blocks drop
    const shiftedMask = generateSyntheticSilhouetteMask(500, 420);
    for (let t = 0; t < 160; t++) {
      if (t % 5 === 0) sim.updateSegmentationMask(shiftedMask);
      sim.advance(1 / 60);
    }

    const afterDodge = sim.getRenderState();
    expect(afterDodge.shoulders?.dodgeCount ?? 0).toBeGreaterThan(0);
    expect(afterDodge.score).toBeGreaterThanOrEqual(CONFIG.segmentation.dodgeBonusScore);
  });

  it('meets < 22.2ms (45 fps) frame budget during combined segmentation grid ingest + hand filter + physics', () => {
    const sim = new GameSimulation();
    sim.loadShouldersLevel(SHOULDERS_LEVELS[4]!); // 5th level: head + both shoulders + drops
    const filter = new OneEuroFilter2D({ minCutoff: 1.2, beta: 0.015, dCutoff: 1.0 });
    const rawMask = new Float32Array(256 * 144).fill(0.9);
    const crop = computeCoverCrop(1280, 720, 1600, 900);
    const grid = new Float32Array(CONFIG.segmentation.gridCols * CONFIG.segmentation.gridRows);

    const warmupMask = generateSyntheticSilhouetteMask(680, 420);
    for (let t = 0; t < 190; t++) {
      if (t % 5 === 0) sim.updateSegmentationMask(warmupMask);
      sim.advance(1 / 60);
    }

    const times: number[] = [];
    for (let f = 0; f < 120; f++) {
      const t0 = performance.now();
      filter.filter(720 + Math.sin(f * 0.1) * 40, 450, f * (1000 / 60));
      if (f % 5 === 0) {
        sampleConfidenceMaskToGrid(
          rawMask,
          256,
          144,
          crop,
          CONFIG.segmentation.gridCols,
          CONFIG.segmentation.gridRows,
          true,
          grid,
        );
        sim.updateSegmentationMask(warmupMask);
      }
      sim.advance(1 / 60);
      sim.stepSnowEffects(1 / 60);
      sim.getRenderState();
      times.push(performance.now() - t0);
    }

    const avgMs = times.reduce((a, b) => a + b, 0) / times.length;
    const sorted = [...times].sort((a, b) => a - b);
    const p95Ms = sorted[Math.floor(sorted.length * 0.95)]!;
    // eslint-disable-next-line no-console
    console.info(`[Headless Shoulders+Seg Step] avg=${avgMs.toFixed(3)} ms, p95=${p95Ms.toFixed(3)} ms`);
    expect(avgMs).toBeLessThan(22.22);
    expect(p95Ms).toBeLessThan(22.22);
  });
});
