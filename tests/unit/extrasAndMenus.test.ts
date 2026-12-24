import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import { generateDailyChallengeLevel } from '../../src/game/dailyChallenge.ts';
import { mirrorLevelForHandedness, validateLevelDefinition } from '../../src/game/levelSchema.ts';
import { BUILTIN_LEVELS } from '../../src/game/levels.ts';
import { GameSimulation } from '../../src/game/physics.ts';
import { TwoPlayerController } from '../../src/game/twoPlayer.ts';
import { PinchCalibrator } from '../../src/input/calibration.ts';
import { computeHandSpan, isOpenPalm, type NormalizedLandmark } from '../../src/input/pinchMath.ts';
import { HoverSelectTracker, OpenPalmPauseTracker, findMagneticHoverCandidate } from '../../src/ui/hoverSelect.ts';
import { isLevelUnlocked } from '../../src/ui/progressStorage.ts';

function makeHandLandmarks(open: boolean): NormalizedLandmark[] {
  const lm: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.6 }));
  lm[0] = { x: 0.5, y: 0.8 };
  lm[9] = { x: 0.5, y: 0.55 };
  if (open) {
    lm[4] = { x: 0.35, y: 0.55 };
    lm[8] = { x: 0.56, y: 0.32 };
    lm[6] = { x: 0.54, y: 0.45 };
    lm[12] = { x: 0.5, y: 0.3 };
    lm[10] = { x: 0.5, y: 0.44 };
    lm[16] = { x: 0.44, y: 0.33 };
    lm[14] = { x: 0.45, y: 0.46 };
    lm[20] = { x: 0.39, y: 0.38 };
    lm[18] = { x: 0.4, y: 0.5 };
  } else {
    lm[4] = { x: 0.5, y: 0.52 };
    lm[8] = { x: 0.51, y: 0.52 };
    lm[6] = { x: 0.52, y: 0.56 };
    lm[12] = { x: 0.5, y: 0.62 };
    lm[10] = { x: 0.5, y: 0.56 };
    lm[16] = { x: 0.47, y: 0.64 };
    lm[14] = { x: 0.47, y: 0.56 };
    lm[20] = { x: 0.44, y: 0.65 };
    lm[18] = { x: 0.44, y: 0.58 };
  }
  return lm;
}

describe('PinchCalibrator', () => {
  it('computes personalized hysteresis thresholds after 3 pinch-and-open cycles', () => {
    const cal = new PinchCalibrator(3);
    for (let cycle = 0; cycle < 3; cycle++) {
      cal.update(0.8);
      cal.update(0.24);
      const mid = cal.update(0.85);
      expect(mid.completedCycles).toBe(cycle + 1);
    }
    const snap = cal.getSnapshot();
    expect(snap.phase).toBe('done');
    expect(snap.result).not.toBeNull();
    expect(snap.result!.onThreshold).toBeGreaterThan(0.24);
    expect(snap.result!.offThreshold).toBeGreaterThan(snap.result!.onThreshold);
    expect(snap.result!.offThreshold).toBeLessThan(0.85);
  });
});

describe('Open palm pause & hover selection', () => {
  it('recognizes open palm vs closed fist and hand-too-close span', () => {
    expect(isOpenPalm(makeHandLandmarks(true), 1)).toBe(true);
    expect(isOpenPalm(makeHandLandmarks(false), 1)).toBe(false);

    const closeHand = makeHandLandmarks(true);
    closeHand[0] = { x: 0.5, y: 0.9 };
    closeHand[9] = { x: 0.5, y: 0.4 }; // span = 0.5 > 0.36
    expect(computeHandSpan(closeHand, 1)).toBeGreaterThan(CONFIG.hand.handTooCloseSpan);
  });

  it('triggers pause only after 10s continuous open palm hold', () => {
    const tracker = new OpenPalmPauseTracker();
    expect(tracker.update(true, 1000).triggered).toBe(false);
    expect(tracker.update(true, 6000).triggered).toBe(false);
    // Interrupt before 10s resets timer
    expect(tracker.update(false, 6500).progress).toBe(0);
    expect(tracker.update(true, 7000).triggered).toBe(false);
    expect(tracker.update(true, 16900).triggered).toBe(false);
    expect(tracker.update(true, 17000).triggered).toBe(true);
  });

  it('clicks hovered button after 1.0s dwell without mouse click', () => {
    const hover = new HoverSelectTracker(1000);
    let clicks = 0;
    const btn = { click: () => (clicks += 1) };

    expect(hover.update(btn, 0).triggered).toBe(false);
    expect(hover.update(btn, 600).progress).toBeCloseTo(0.6, 2);
    expect(clicks).toBe(0);
    expect(hover.update(btn, 1000).triggered).toBe(true);
    expect(clicks).toBe(1);
    // Does not double-click while still hovering
    expect(hover.update(btn, 1500).triggered).toBe(false);
    expect(clicks).toBe(1);
  });

  it('finds slightly magnetic hover targets and skips disabled targets', () => {
    const rects = [
      { left: 100, top: 100, right: 220, bottom: 164, disabled: false },
      { left: 260, top: 100, right: 380, bottom: 164, disabled: true },
    ];

    // Inside magnetic margin (12px outside right edge of button 0)
    const match = findMagneticHoverCandidate(232, 132, rects, 18, 0.3);
    expect(match).not.toBeNull();
    expect(match!.index).toBe(0);
    // Snapped slightly toward center (160, 132)
    expect(match!.snappedX).toBeLessThan(232);

    // Disabled button 1 should not be magnetically targeted
    expect(findMagneticHoverCandidate(320, 132, rects, 18, 0.3)).toBeNull();
  });
});

describe('Level unlock progression', () => {
  it('unlocks level 1 initially and unlocks subsequent levels on completion', () => {
    expect(isLevelUnlocked(0, BUILTIN_LEVELS, {})).toBe(true);
    expect(isLevelUnlocked(1, BUILTIN_LEVELS, {})).toBe(false);

    const prog = {
      [BUILTIN_LEVELS[0]!.id]: { stars: 2, bestScore: 1800, completed: true },
    };
    expect(isLevelUnlocked(1, BUILTIN_LEVELS, prog)).toBe(true);
    expect(isLevelUnlocked(2, BUILTIN_LEVELS, prog)).toBe(false);
  });
});

describe('Left/right handedness, TwoPlayerController, and Daily Challenge', () => {
  it('mirrors level layout horizontally for right-handed webcam play and applies slingshot height presets', () => {
    const base = BUILTIN_LEVELS[0]!;
    const right = mirrorLevelForHandedness(base, 'right', 'middle');
    expect(right.slingshot?.x).toBe(CONFIG.display.logicalWidth - CONFIG.slingshot.anchorX);
    expect(right.slingshot?.y).toBe(CONFIG.slingshot.heightPresets.middle);
    expect(right.blocks[0]!.x).toBe(CONFIG.display.logicalWidth - base.blocks[0]!.x);
    expect(right.gloops[0]!.x).toBe(CONFIG.display.logicalWidth - base.gloops[0]!.x);

    const leftHigh = mirrorLevelForHandedness(base, 'left', 'high');
    expect(leftHigh.slingshot?.x ?? CONFIG.slingshot.anchorX).toBe(CONFIG.slingshot.anchorX);
    expect(leftHigh.slingshot?.y).toBe(CONFIG.slingshot.heightPresets.high);
    expect(leftHigh.blocks[0]!.x).toBe(base.blocks[0]!.x);

    const rightLow = mirrorLevelForHandedness(base, 'right', 'low');
    expect(rightLow.slingshot?.y).toBe(CONFIG.slingshot.heightPresets.low);
  });

  it('alternates turns and computes winner in TwoPlayerController', () => {
    const tp = new TwoPlayerController();
    tp.setEnabled(true);
    expect(tp.getState().activePlayer).toBe(1);

    tp.recordShotDelta(1200);
    expect(tp.getState().activePlayer).toBe(2);
    expect(tp.getState().scores).toEqual([1200, 0]);

    tp.recordShotDelta(1600);
    expect(tp.getState().activePlayer).toBe(1);
    expect(tp.getState().scores).toEqual([1200, 1600]);
    expect(tp.getWinnerText()).toContain('Player 2 Wins');
  });

  it('generates deterministic, valid, stable daily challenge levels seeded from date', () => {
    const a1 = generateDailyChallengeLevel('2026-12-23');
    const a2 = generateDailyChallengeLevel('2026-12-23');
    const b = generateDailyChallengeLevel('2026-12-24');

    expect(a1).toEqual(a2);
    expect(a1.id).toBe('daily-2026-12-23');
    expect(b.id).toBe('daily-2026-12-24');
    expect(JSON.stringify(a1.blocks)).not.toBe(JSON.stringify(b.blocks));
    expect(validateLevelDefinition(a1).valid).toBe(true);
    expect(validateLevelDefinition(b).valid).toBe(true);

    const sim = new GameSimulation();
    sim.loadLevel(a1);
    for (let i = 0; i < 120; i++) sim.advance(CONFIG.loop.fixedDt);
    expect(sim.getRenderState().score).toBe(0);
    expect(sim.getMaxBodySpeed()).toBeLessThan(CONFIG.physics.settleSpeedThreshold);
  });
});
