import { CONFIG } from '../config.ts';

export interface TimedReactionSample {
  tMs: number;
}

/**
 * Memory-only rolling ring buffer for reaction frames.
 * Strictly capped by duration and frame count; never touches disk or network.
 */
export class RollingReactionBuffer<T extends TimedReactionSample> {
  private readonly maxDurationMs: number;
  private readonly maxFrames: number;
  private readonly onEvict?: (item: T) => void;
  private items: T[] = [];

  constructor(
    maxDurationMs: number = CONFIG.highlights.reactionBufferMs,
    maxFrames: number = CONFIG.highlights.reactionMaxFrames,
    onEvict?: (item: T) => void,
  ) {
    this.maxDurationMs = Math.max(100, maxDurationMs);
    this.maxFrames = Math.max(1, maxFrames);
    this.onEvict = onEvict;
  }

  push(item: T): void {
    this.items.push(item);
    const cutoff = item.tMs - this.maxDurationMs;
    while (this.items.length > 0 && (this.items[0]!.tMs < cutoff || this.items.length > this.maxFrames)) {
      const removed = this.items.shift()!;
      this.onEvict?.(removed);
    }
  }

  snapshot(): T[] {
    return [...this.items];
  }

  size(): number {
    return this.items.length;
  }

  clear(): void {
    if (this.onEvict) {
      for (const item of this.items) {
        this.onEvict(item);
      }
    }
    this.items = [];
  }
}

export function isBigHighlightShot(destroyedCount: number, scoreDelta: number): boolean {
  return (
    destroyedCount >= CONFIG.highlights.minDestroyedBodies ||
    scoreDelta >= CONFIG.highlights.minShotScore
  );
}

/**
 * Picks the reaction frame closest in relative time inside a frozen reaction snapshot.
 */
export function pickReactionFrameAt<T extends TimedReactionSample>(
  frames: readonly T[],
  progress01: number,
): T | null {
  if (frames.length === 0) {
    return null;
  }
  const clamped = Math.max(0, Math.min(1, progress01));
  const idx = Math.min(frames.length - 1, Math.floor(clamped * frames.length));
  return frames[idx] ?? frames[frames.length - 1] ?? null;
}

/**
 * Draws a 1080x1920 vertical highlight frame combining:
 * - Header & live animated score + destruction summary
 * - Slow-motion gameplay frame
 * - Webcam reaction frame (or Camera Off placeholder when played by mouse)
 */
export function drawHighlightPortraitFrame(
  ctx: CanvasRenderingContext2D,
  opts: {
    gameSource: CanvasImageSource;
    reactionSource: CanvasImageSource | null;
    levelName: string;
    score: number;
    shotScoreDelta: number;
    destroyedCount: number;
    slowMoActive: boolean;
  },
): void {
  const w = CONFIG.highlights.outputWidth;
  const h = CONFIG.highlights.outputHeight;

  ctx.clearRect(0, 0, w, h);

  // Portrait background gradient
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0f172a');
  bg.addColorStop(0.5, '#1e293b');
  bg.addColorStop(1, '#090d16');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // 1. Header Banner (y = 0..235)
  ctx.save();
  ctx.fillStyle = '#38bdf8';
  ctx.font = '800 30px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('PINCH SIEGE • HIGHLIGHT', w / 2, 74);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 44px system-ui, sans-serif';
  ctx.fillText(opts.levelName, w / 2, 132);

  // Score pill + destruction summary
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(140, 158, w - 280, 74, 37);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#fde047';
  ctx.font = '800 34px system-ui, sans-serif';
  ctx.fillText(
    `Score: ${opts.score}  (+${opts.shotScoreDelta} • ${opts.destroyedCount} smashed)`,
    w / 2,
    207,
  );
  ctx.restore();

  // 2. Gameplay Stage (y = 264..1020) — 16:9 1600x900 fit into 1020x574 card with zoom impact feel
  const gameBoxX = 30;
  const gameBoxY = 264;
  const gameBoxW = w - 60;
  const gameBoxH = Math.round((gameBoxW * 9) / 16); // 1020x574 -> bottom 838

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(gameBoxX, gameBoxY, gameBoxW, gameBoxH, 28);
  ctx.clip();
  ctx.drawImage(opts.gameSource, gameBoxX, gameBoxY, gameBoxW, gameBoxH);

  if (opts.slowMoActive) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.beginPath();
    ctx.roundRect(gameBoxX + 22, gameBoxY + 22, 230, 48, 24);
    ctx.fill();
    ctx.fillStyle = '#38bdf8';
    ctx.font = '800 24px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`SLOW-MO ${CONFIG.highlights.slowMoScale}x`, gameBoxX + 137, gameBoxY + 54);
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = 'rgba(186, 230, 253, 0.65)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(gameBoxX, gameBoxY, gameBoxW, gameBoxH, 28);
  ctx.stroke();
  ctx.restore();

  // 3. Webcam Reaction Card (y = 876..1780)
  const camBoxX = 60;
  const camBoxY = gameBoxY + gameBoxH + 38; // 876
  const camBoxW = w - 120; // 960
  const camBoxH = 880;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(camBoxX, camBoxY, camBoxW, camBoxH, 32);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
  ctx.fill();
  ctx.clip();

  if (opts.reactionSource) {
    ctx.drawImage(opts.reactionSource, camBoxX, camBoxY, camBoxW, camBoxH);
  } else {
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '700 32px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Played without webcam reaction', w / 2, camBoxY + camBoxH / 2);
  }

  // Reaction label badge
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  ctx.beginPath();
  ctx.roundRect(camBoxX + 24, camBoxY + 24, 280, 50, 25);
  ctx.fill();
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 24px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('WEBCAM REACTION', camBoxX + 164, camBoxY + 57);
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(camBoxX, camBoxY, camBoxW, camBoxH, 32);
  ctx.stroke();
  ctx.restore();

  // 4. Privacy footer (y = 1810..1900)
  ctx.save();
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 24px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Recorded on demand • Saved strictly on your device', w / 2, h - 72);
  ctx.restore();
}
