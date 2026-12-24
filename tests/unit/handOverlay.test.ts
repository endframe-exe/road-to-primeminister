import { describe, expect, it, vi } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import type { NormalizedLandmark } from '../../src/input/pinchMath.ts';
import { HandOverlayController } from '../../src/render/handOverlay.ts';

function makeHandLandmarks(offsetX: number, offsetY: number): NormalizedLandmark[] {
  return Array.from({ length: 21 }, (_, idx) => ({
    x: Math.max(0.05, Math.min(0.95, offsetX + (idx % 5) * 0.015)),
    y: Math.max(0.05, Math.min(0.95, offsetY + Math.floor(idx / 5) * 0.02)),
    z: 0,
  }));
}

function makeMockCtx() {
  const fillStyles: Array<string | CanvasGradient | CanvasPattern> = [];
  const strokeStyles: Array<string | CanvasGradient | CanvasPattern> = [];
  const texts: string[] = [];
  let _fillStyle: string | CanvasGradient | CanvasPattern = '';
  let _strokeStyle: string | CanvasGradient | CanvasPattern = '';

  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn((text: string) => texts.push(text)),
    globalAlpha: 1,
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    get fillStyle() {
      return _fillStyle;
    },
    set fillStyle(val: string | CanvasGradient | CanvasPattern) {
      _fillStyle = val;
      fillStyles.push(val);
    },
    get strokeStyle() {
      return _strokeStyle;
    },
    set strokeStyle(val: string | CanvasGradient | CanvasPattern) {
      _strokeStyle = val;
      strokeStyles.push(val);
    },
  };

  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    fillStyles,
    strokeStyles,
    texts,
  };
}

describe('HandOverlayController', () => {
  it('interpolates landmarks smoothly at 60 fps between 30 fps detections with under one frame added latency', () => {
    const overlay = new HandOverlayController();
    const dt = 1 / 60;
    const velocityXPerSec = 0.24; // normalized x/sec

    // Snap first pose cleanly at t=0 (zero initial lag)
    const pose0 = makeHandLandmarks(0.3, 0.5);
    overlay.update({
      dtSeconds: dt,
      handActive: true,
      handDetected: true,
      rawLandmarks: pose0,
      pinching: false,
      dragging: false,
      pinchRatio: 0.9,
      pinchOnThreshold: 0.35,
      pinchOffThreshold: 0.5,
      videoWidth: 1280,
      videoHeight: 720,
      logicalWidth: 1600,
      logicalHeight: 900,
      reducedMotion: false,
    });
    expect(overlay.getSnapshot().interpolatedLandmarks[8]!.x).toBeCloseTo(pose0[8]!.x, 6);

    // Feed 30 fps staircase updates at 60 fps render cadence for 30 frames (0.5 s)
    let currentPose = pose0;
    let totalLagMs = 0;
    let samples = 0;
    const midStepPositions: number[] = [];

    for (let frame = 1; frame <= 30; frame++) {
      const tSec = frame * dt;
      if (frame % 2 === 1) {
        // New 30 fps detection arrives every odd frame
        currentPose = makeHandLandmarks(0.3 + velocityXPerSec * tSec, 0.5);
      }

      overlay.update({
        dtSeconds: dt,
        handActive: true,
        handDetected: true,
        rawLandmarks: currentPose,
        pinching: false,
        dragging: false,
        pinchRatio: 0.9,
        pinchOnThreshold: 0.35,
        pinchOffThreshold: 0.5,
        videoWidth: 1280,
        videoHeight: 720,
        logicalWidth: 1600,
        logicalHeight: 900,
        reducedMotion: false,
      });

      const interpX = overlay.getSnapshot().interpolatedLandmarks[8]!.x;
      if (frame % 2 === 0) {
        midStepPositions.push(interpX);
      }
      if (frame >= 10) {
        // Measure tracking lag behind the latest received detection
        const spatialLag = Math.max(0, currentPose[8]!.x - interpX);
        const lagMs = (spatialLag / velocityXPerSec) * 1000;
        totalLagMs += lagMs;
        samples++;
      }
    }

    const avgLagMs = totalLagMs / samples;
    expect(avgLagMs).toBeLessThan(1000 / 60);
    // Even-numbered frames (between 30 fps detections) advance smoothly rather than repeating
    for (let i = 1; i < midStepPositions.length; i++) {
      expect(midStepPositions[i]!).toBeGreaterThan(midStepPositions[i - 1]!);
    }
  });

  it('shrinks the pinch ring, triggers snap flash on pinch, emits fingertip sparkles, and shifts color while dragging', () => {
    const overlay = new HandOverlayController();
    const dt = 1 / 60;

    // Open hand
    overlay.update({
      dtSeconds: dt,
      handActive: true,
      handDetected: true,
      rawLandmarks: makeHandLandmarks(0.4, 0.5),
      pinching: false,
      dragging: false,
      pinchRatio: 1.0,
      pinchOnThreshold: 0.35,
      pinchOffThreshold: 0.5,
      videoWidth: 1280,
      videoHeight: 720,
      logicalWidth: 1600,
      logicalHeight: 900,
      reducedMotion: false,
    });
    const openRadius = overlay.getSnapshot().pinchRingRadius;

    // Closing pinch moves ring smaller before triggering pinch=true
    for (let i = 0; i < 8; i++) {
      overlay.update({
        dtSeconds: dt,
        handActive: true,
        handDetected: true,
        rawLandmarks: makeHandLandmarks(0.42 + i * 0.015, 0.5),
        pinching: false,
        dragging: false,
        pinchRatio: 0.42,
        pinchOnThreshold: 0.35,
        pinchOffThreshold: 0.5,
        videoWidth: 1280,
        videoHeight: 720,
        logicalWidth: 1600,
        logicalHeight: 900,
        reducedMotion: false,
      });
    }
    const closingSnap = overlay.getSnapshot();
    expect(closingSnap.pinchRingRadius).toBeLessThan(openRadius);
    expect(closingSnap.activeSparkleCount).toBeGreaterThan(0);

    // Pinch engages -> flashProgress spikes and ring shifts to dragging color when dragging
    overlay.update({
      dtSeconds: dt,
      handActive: true,
      handDetected: true,
      rawLandmarks: makeHandLandmarks(0.55, 0.5),
      pinching: true,
      dragging: true,
      pinchRatio: 0.28,
      pinchOnThreshold: 0.35,
      pinchOffThreshold: 0.5,
      videoWidth: 1280,
      videoHeight: 720,
      logicalWidth: 1600,
      logicalHeight: 900,
      reducedMotion: false,
    });
    const pinchedSnap = overlay.getSnapshot();
    expect(pinchedSnap.flashProgress).toBeGreaterThan(0.8);

    const mock = makeMockCtx();
    overlay.render(mock.ctx, {
      pinching: true,
      dragging: true,
      logicalWidth: 1600,
      logicalHeight: 900,
      showDebugSkeleton: false,
      rawLandmarks: makeHandLandmarks(0.55, 0.5),
      videoWidth: 1280,
      videoHeight: 720,
    });
    // Dragging state shifts ring to warm amber (#fbbf24) and hides debug yellow raw tip (#facc15)
    expect(mock.strokeStyles).toContain('#fbbf24');
    expect(mock.fillStyles).not.toContain('#facc15');
  });

  it('fades smoothly when the hand is lost, shows hint, and draws raw skeleton only in debug mode', () => {
    const overlay = new HandOverlayController();
    const dt = 1 / 60;
    const pose = makeHandLandmarks(0.5, 0.5);

    for (let i = 0; i < 12; i++) {
      overlay.update({
        dtSeconds: dt,
        handActive: true,
        handDetected: true,
        rawLandmarks: pose,
        pinching: false,
        dragging: false,
        pinchRatio: 0.85,
        pinchOnThreshold: 0.35,
        pinchOffThreshold: 0.5,
        videoWidth: 1280,
        videoHeight: 720,
        logicalWidth: 1600,
        logicalHeight: 900,
        reducedMotion: false,
      });
    }
    expect(overlay.getSnapshot().visibilityAlpha).toBeCloseTo(1, 2);

    // Lose hand -> fades gradually rather than snapping to 0 on frame 1
    for (let i = 0; i < 6; i++) {
      overlay.update({
        dtSeconds: dt,
        handActive: true,
        handDetected: false,
        rawLandmarks: null,
        pinching: false,
        dragging: false,
        pinchRatio: Number.POSITIVE_INFINITY,
        pinchOnThreshold: 0.35,
        pinchOffThreshold: 0.5,
        videoWidth: 1280,
        videoHeight: 720,
        logicalWidth: 1600,
        logicalHeight: 900,
        reducedMotion: false,
      });
    }
    const midFade = overlay.getSnapshot();
    expect(midFade.visibilityAlpha).toBeGreaterThan(0.1);
    expect(midFade.visibilityAlpha).toBeLessThan(1);
    expect(midFade.hasPose).toBe(true);

    // Advance past fadeOutMs + hintDelayMs -> outline hidden, hint visible
    const steps = Math.ceil(
      (CONFIG.hand.overlayFadeOutMs + CONFIG.hand.overlayHintDelayMs + CONFIG.hand.overlayHintFadeMs) /
        16.67,
    );
    for (let i = 0; i < steps; i++) {
      overlay.update({
        dtSeconds: dt,
        handActive: true,
        handDetected: false,
        rawLandmarks: null,
        pinching: false,
        dragging: false,
        pinchRatio: Number.POSITIVE_INFINITY,
        pinchOnThreshold: 0.35,
        pinchOffThreshold: 0.5,
        videoWidth: 1280,
        videoHeight: 720,
        logicalWidth: 1600,
        logicalHeight: 900,
        reducedMotion: false,
      });
    }
    const lostSnap = overlay.getSnapshot();
    expect(lostSnap.visibilityAlpha).toBe(0);
    expect(lostSnap.hintAlpha).toBeGreaterThan(0.9);

    const mockHint = makeMockCtx();
    overlay.render(mockHint.ctx, {
      pinching: false,
      dragging: false,
      logicalWidth: 1600,
      logicalHeight: 900,
      showDebugSkeleton: false,
      rawLandmarks: null,
      videoWidth: 1280,
      videoHeight: 720,
    });
    expect(mockHint.texts).toContain('Show me your hand');

    // Debug skeleton mode renders raw landmarks (#facc15 tip markers) only when enabled
    const mockDebug = makeMockCtx();
    overlay.render(mockDebug.ctx, {
      pinching: false,
      dragging: false,
      logicalWidth: 1600,
      logicalHeight: 900,
      showDebugSkeleton: true,
      rawLandmarks: pose,
      videoWidth: 1280,
      videoHeight: 720,
    });
    expect(mockDebug.fillStyles).toContain('#facc15');
  });
});
