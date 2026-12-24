import { CONFIG } from '../config.ts';
import { GameSimulation } from '../game/physics.ts';
import type { LevelDefinition } from '../game/types.ts';
import type { InputFrame } from '../input/InputSource.ts';
import { ReplayInput } from '../input/ReplayInput.ts';
import { computeCoverCrop } from '../input/pinchMath.ts';
import { Renderer } from '../render/renderer.ts';
import {
  RollingReactionBuffer,
  drawHighlightPortraitFrame,
  pickReactionFrameAt,
} from './highlightBuffer.ts';
import { startLocalCanvasRecording, type SaveClipResult } from './shotClipRecorder.ts';

export interface ReactionCanvasFrame {
  tMs: number;
  canvas: HTMLCanvasElement;
}

export interface HighlightCandidate {
  snapshotLevel: LevelDefinition;
  seed: number;
  frames: InputFrame[];
  reactionFrames: ReactionCanvasFrame[];
  levelName: string;
  finalScore: number;
  shotScoreDelta: number;
  destroyedCount: number;
}

/**
 * Maintains an opt-in, strictly in-memory rolling buffer of small mirrored webcam reaction frames.
 * Captures nothing when disabled; never writes to disk or network.
 */
export class WebcamReactionSampler {
  private readonly buffer = new RollingReactionBuffer<ReactionCanvasFrame>(
    CONFIG.highlights.reactionBufferMs,
    CONFIG.highlights.reactionMaxFrames,
  );
  private lastSampleMs = -Infinity;

  sampleIfEnabled(
    enabled: boolean,
    video: HTMLVideoElement | null,
    nowMs: number,
  ): void {
    if (!enabled) {
      if (this.buffer.size() > 0) {
        this.buffer.clear();
      }
      return;
    }
    if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      return;
    }
    if (nowMs - this.lastSampleMs < CONFIG.highlights.reactionSampleIntervalMs) {
      return;
    }
    if (typeof document === 'undefined') {
      return;
    }
    this.lastSampleMs = nowMs;

    const rw = CONFIG.highlights.reactionWidth;
    const rh = CONFIG.highlights.reactionHeight;
    const frameCanvas = document.createElement('canvas');
    frameCanvas.width = rw;
    frameCanvas.height = rh;
    const ctx = frameCanvas.getContext('2d');
    if (!ctx) return;

    const crop = computeCoverCrop(video.videoWidth, video.videoHeight, rw, rh);
    ctx.save();
    if (CONFIG.hand.mirrorVideo) {
      ctx.translate(rw, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, rw, rh);
    ctx.restore();

    this.buffer.push({ tMs: nowMs, canvas: frameCanvas });
  }

  snapshotFrozen(): ReactionCanvasFrame[] {
    return this.buffer.snapshot();
  }

  size(): number {
    return this.buffer.size();
  }

  clear(): void {
    this.buffer.clear();
  }
}

/**
 * Generates a 1080x1920 vertical slow-motion highlight video combining gameplay replay,
 * mirrored webcam reaction buffer, and live score. Runs ONLY when the user presses "Save highlight"
 * and never leaves the device.
 */
export async function saveHighlightClip(candidate: HighlightCandidate): Promise<SaveClipResult> {
  if (typeof document === 'undefined') {
    return { ok: false, message: 'Document is unavailable.' };
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = CONFIG.highlights.outputWidth;
  outCanvas.height = CONFIG.highlights.outputHeight;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    return { ok: false, message: 'Could not initialize portrait canvas context.' };
  }

  const rec = startLocalCanvasRecording(outCanvas, 30);
  if (!rec.ok) {
    return rec;
  }

  const gameCanvas = document.createElement('canvas');
  gameCanvas.width = CONFIG.display.logicalWidth;
  gameCanvas.height = CONFIG.display.logicalHeight;

  const sim = new GameSimulation();
  sim.setReducedMotion(true);
  sim.loadLevel(candidate.snapshotLevel, { seed: candidate.seed });
  const replay = new ReplayInput(candidate.frames, false);
  const renderer = new Renderer(gameCanvas);

  const lastInputT = candidate.frames[candidate.frames.length - 1]?.t ?? 500;
  const totalSimMs = Math.max(2200, lastInputT + 2200);
  let simElapsedMs = 0;
  let lastWallMs = performance.now();

  await new Promise<void>((resolve) => {
    const stepFrame = (nowMs: number) => {
      const realDtMs = Math.min(50, Math.max(10, nowMs - lastWallMs));
      lastWallMs = nowMs;

      const preState = sim.getRenderState();
      const slowMoActive = preState.shotPhase === 'flying';
      const simDtMs = realDtMs * (slowMoActive ? CONFIG.highlights.slowMoScale : 1);
      simElapsedMs += simDtMs;

      const inputFrame = replay.poll(simElapsedMs);
      sim.advance(simDtMs / 1000, inputFrame);
      const state = sim.getRenderState();

      renderer.render(state, {
        showDebug: false,
        fps: 60,
        inputKind: 'replay',
        inputFrame,
        handVideo: null,
        handLandmarks: null,
        handMetrics: null,
      });

      const progress01 = Math.max(0, Math.min(1, simElapsedMs / totalSimMs));
      const reactionFrame = pickReactionFrameAt(candidate.reactionFrames, progress01);

      drawHighlightPortraitFrame(outCtx, {
        gameSource: gameCanvas,
        reactionSource: reactionFrame?.canvas ?? null,
        levelName: candidate.levelName,
        score: Math.max(state.score, progress01 > 0.85 ? candidate.finalScore : state.score),
        shotScoreDelta: candidate.shotScoreDelta,
        destroyedCount: candidate.destroyedCount,
        slowMoActive,
      });

      const done =
        simElapsedMs >= totalSimMs ||
        state.status === 'won' ||
        state.status === 'lost' ||
        (state.shotsCompleted >= 1 && state.shotPhase === 'ready');

      if (done) {
        resolve();
        return;
      }
      window.requestAnimationFrame(stepFrame);
    };
    window.requestAnimationFrame(stepFrame);
  });

  await rec.session.stopAndDownload(`pinch-siege-highlight-${Date.now()}.webm`);

  return {
    ok: true,
    message:
      '1080x1920 highlight saved to Downloads. Recording ran only after you pressed Save highlight and never left your device.',
  };
}
