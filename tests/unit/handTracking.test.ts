import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import { OneEuroFilter, OneEuroFilter2D } from '../../src/input/oneEuroFilter.ts';
import {
  HandLostTracker,
  PinchHysteresis,
  applyCursorSensitivity,
  computeCoverCrop,
  computeCursorMidpoint,
  computePinchRatio,
  mapLandmarkToLogical,
  mirrorLandmarkX,
  type NormalizedLandmark,
} from '../../src/input/pinchMath.ts';

describe('PinchHysteresis', () => {
  it('applies 0.35 on and 0.50 off thresholds without chatter', () => {
    const h = new PinchHysteresis(0.35, 0.5);
    expect(h.isPinching()).toBe(false);

    // Above 0.35 does not engage pinch
    expect(h.update(0.45)).toBe(false);
    expect(h.update(0.36)).toBe(false);

    // At or below 0.35 engages pinch
    expect(h.update(0.35)).toBe(true);

    // Stays pinched inside hysteresis deadband (0.35 < r < 0.50)
    expect(h.update(0.42)).toBe(true);
    expect(h.update(0.49)).toBe(true);

    // Releases only at or above 0.50
    expect(h.update(0.5)).toBe(false);

    // Stays unpinched inside deadband until <= 0.35 again
    expect(h.update(0.42)).toBe(false);
    expect(h.update(0.34)).toBe(true);
  });
});

describe('OneEuroFilter', () => {
  it('smooths stationary jitter while tracking fast movement', () => {
    const filter = new OneEuroFilter({ minCutoff: 1.2, beta: 0.015, dCutoff: 1.0 });
    const noisyInputs = [500, 506, 494, 505, 495, 504, 496];
    const outputs: number[] = [];

    noisyInputs.forEach((v, i) => {
      outputs.push(filter.filter(v, i * 33));
    });

    const inputSpread = Math.max(...noisyInputs) - Math.min(...noisyInputs);
    const outputSpread = Math.max(...outputs) - Math.min(...outputs);
    expect(outputSpread).toBeLessThan(inputSpread * 0.75);

    // Fast step to 1100 should catch up quickly
    let tracked = 0;
    for (let i = 0; i < 12; i++) {
      tracked = filter.filter(1100, (noisyInputs.length + i) * 33);
    }
    expect(tracked).toBeGreaterThan(1020);
  });

  it('supports 2D filtering and reset', () => {
    const f2d = new OneEuroFilter2D({ minCutoff: 1.0, beta: 0.02, dCutoff: 1.0 });
    const first = f2d.filter(100, 200, 0);
    expect(first).toEqual({ x: 100, y: 200 });
    f2d.reset();
    const afterReset = f2d.filter(400, 600, 100);
    expect(afterReset).toEqual({ x: 400, y: 600 });
  });
});

describe('HandLostTracker', () => {
  it('holds state under 250ms and cancels drag at or above 250ms', () => {
    const tracker = new HandLostTracker(250);
    tracker.onHandDetected({ x: 240, y: 660, pinching: true, confidence: 1, t: 1000 });

    const held = tracker.onHandMissing(1200);
    expect(held.pinching).toBe(true);
    expect(held.confidence).toBe(1);
    expect(held.cancelled).toBe(false);
    expect(held.x).toBe(240);

    const cancelled = tracker.onHandMissing(1250);
    expect(cancelled.pinching).toBe(false);
    expect(cancelled.confidence).toBe(0);
    expect(cancelled.cancelled).toBe(true);
  });
});

describe('Coordinate mapping and pinch ratio', () => {
  it('mirrors landmark x in one place and aligns cover-cropped 4:3 video to 1600x900', () => {
    expect(mirrorLandmarkX(0.25, true)).toBeCloseTo(0.75, 5);
    expect(mirrorLandmarkX(0.25, false)).toBeCloseTo(0.25, 5);

    const crop = computeCoverCrop(640, 480, 1600, 900);
    expect(crop.srcX).toBeCloseTo(0, 5);
    expect(crop.srcW).toBeCloseTo(1, 5);
    // 4:3 cropped to 16:9 keeps middle 75% of height -> srcY = 0.125, srcH = 0.75
    expect(crop.srcY).toBeCloseTo(0.125, 5);
    expect(crop.srcH).toBeCloseTo(0.75, 5);

    const center = mapLandmarkToLogical({ x: 0.5, y: 0.5 }, crop, 1600, 900, true);
    expect(center.x).toBeCloseTo(800, 3);
    expect(center.y).toBeCloseTo(450, 3);
  });

  it('computes midpoint cursor and pinch ratio from landmarks', () => {
    const landmarks: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    landmarks[0] = { x: 0.5, y: 0.8 }; // wrist
    landmarks[9] = { x: 0.5, y: 0.5 }; // middle MCP (length = 0.3)
    landmarks[4] = { x: 0.48, y: 0.4 }; // thumb tip
    landmarks[8] = { x: 0.52, y: 0.4 }; // index tip (dist = 0.04 -> ratio ~0.133)

    const ratio = computePinchRatio(landmarks, 1);
    expect(ratio).toBeCloseTo(0.04 / 0.3, 4);

    const crop = computeCoverCrop(1600, 900, CONFIG.display.logicalWidth, CONFIG.display.logicalHeight);
    const cursor = computeCursorMidpoint(landmarks, crop);
    expect(cursor).not.toBeNull();
    expect(cursor!.x).toBeCloseTo(800, 2);
    expect(cursor!.y).toBeCloseTo(360, 2);
  });

  it('maps central comfort region with sensitivity so full 180px pulls in every direction stay inside camera frame', () => {
    const sens = CONFIG.hand.sensitivityDefault; // 1.5
    // Comfortable hand origin near center-right (0.65, 0.5) in normalized camera coords
    const originNorm = { x: 0.65, y: 0.5 };
    const originLogical = {
      x: originNorm.x * CONFIG.display.logicalWidth,
      y: originNorm.y * CONFIG.display.logicalHeight,
    };
    const originMapped = applyCursorSensitivity(originLogical.x, originLogical.y, sens);

    // A full 180px mapped pull in each cardinal direction requires delta = 180 / sens in raw camera space
    const rawDelta = CONFIG.slingshot.maxPull / sens;
    const dirs = [
      { dx: -rawDelta, dy: 0 },
      { dx: rawDelta, dy: 0 },
      { dx: 0, dy: -rawDelta },
      { dx: 0, dy: rawDelta },
    ];

    for (const d of dirs) {
      const rawX = originLogical.x + d.dx;
      const rawY = originLogical.y + d.dy;
      const normX = rawX / CONFIG.display.logicalWidth;
      const normY = rawY / CONFIG.display.logicalHeight;
      // Hand stays comfortably inside [0.15, 0.85] of camera view
      expect(normX).toBeGreaterThanOrEqual(0.15);
      expect(normX).toBeLessThanOrEqual(0.85);
      expect(normY).toBeGreaterThanOrEqual(0.15);
      expect(normY).toBeLessThanOrEqual(0.85);

      const mapped = applyCursorSensitivity(rawX, rawY, sens);
      expect(Math.hypot(mapped.x - originMapped.x, mapped.y - originMapped.y)).toBeCloseTo(
        CONFIG.slingshot.maxPull,
        1,
      );
    }
  });
});
