import { CONFIG } from '../config.ts';
import type { ParticlePool } from './particles.ts';

export interface SnowflakeSlot {
  x: number;
  y: number;
  layer: 0 | 1 | 2;
  radius: number;
  speedY: number;
  phase: number;
  alpha: number;
}

/**
 * Fixed-capacity, object-reusing 3-layer winter snowfall pool with gentle wind.
 */
export class SnowfallPool {
  readonly flakes: SnowflakeSlot[];
  private timeSeconds = 0;

  constructor(count: number = CONFIG.winter.snowfallCount) {
    let rng = 0x9e3779b9;
    const nextRand = () => {
      rng = (1664525 * rng + 1013904223) >>> 0;
      return rng / 0xffffffff;
    };

    const layerSpecs = [
      { radiusMin: 1.4, radiusSpan: 0.9, speedMin: 26, speedSpan: 14, alpha: 0.42 },
      { radiusMin: 2.3, radiusSpan: 1.1, speedMin: 46, speedSpan: 18, alpha: 0.65 },
      { radiusMin: 3.4, radiusSpan: 1.4, speedMin: 70, speedSpan: 24, alpha: 0.88 },
    ] as const;

    this.flakes = Array.from({ length: count }, (_, idx) => {
      const layer = (idx % 3) as 0 | 1 | 2;
      const spec = layerSpecs[layer];
      return {
        x: nextRand() * CONFIG.display.logicalWidth,
        y: nextRand() * CONFIG.display.logicalHeight,
        layer,
        radius: spec.radiusMin + nextRand() * spec.radiusSpan,
        speedY: spec.speedMin + nextRand() * spec.speedSpan,
        phase: nextRand() * Math.PI * 2,
        alpha: spec.alpha,
      };
    });
  }

  /**
   * Advances all snowflakes in place and invokes onSettle when a flake crosses groundY.
   */
  step(
    dtSeconds: number,
    reducedMotion: boolean,
    onGroundSettle?: (x: number) => void,
    activeScale = 1,
  ): void {
    if (reducedMotion || dtSeconds <= 0 || activeScale <= 0) {
      return;
    }
    this.timeSeconds += dtSeconds;
    const w = CONFIG.display.logicalWidth;
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;
    const baseWind = CONFIG.winter.windSpeed;
    const activeCount = Math.max(
      1,
      Math.min(this.flakes.length, Math.round(this.flakes.length * Math.min(1, activeScale))),
    );

    for (let i = 0; i < activeCount; i++) {
      const f = this.flakes[i]!;
      const depthScale = f.layer === 0 ? 0.55 : f.layer === 1 ? 0.85 : 1.18;
      const sway = Math.sin(this.timeSeconds * 1.4 + f.phase) * (10 + f.layer * 7);
      f.x += (baseWind * depthScale + sway) * dtSeconds;
      f.y += f.speedY * dtSeconds;

      if (f.x < -10) f.x += w + 20;
      else if (f.x > w + 10) f.x -= w + 20;

      if (f.y >= groundTopY) {
        onGroundSettle?.(f.x);
        f.y = -8;
      }
    }
  }
}

export interface BlockSnowTarget {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
}

/**
 * Tracks capped snow accumulation on the ground columns and blocks,
 * plus impact puffs and hand/cursor swipe brushing.
 */
export class SnowPileSystem {
  readonly groundColumns: Float32Array;
  private readonly blockSnow = new Map<string, number>();

  constructor(columnCount: number = CONFIG.winter.groundColumns) {
    this.groundColumns = new Float32Array(columnCount);
    this.reset();
  }

  reset(blockIds: readonly string[] = []): void {
    this.groundColumns.fill(CONFIG.winter.initialGroundSnowDepth);
    this.blockSnow.clear();
    for (const id of blockIds) {
      this.blockSnow.set(id, CONFIG.winter.initialBlockSnowDepth);
    }
  }

  ensureBlock(id: string): void {
    if (!this.blockSnow.has(id)) {
      this.blockSnow.set(id, CONFIG.winter.initialBlockSnowDepth);
    }
  }

  getBlockSnow(id: string): number {
    return this.blockSnow.get(id) ?? 0;
  }

  accumulateGroundAt(x: number, amount = 0.25): void {
    const colW = CONFIG.display.logicalWidth / this.groundColumns.length;
    const idx = Math.max(0, Math.min(this.groundColumns.length - 1, Math.floor(x / colW)));
    const cur = this.groundColumns[idx] ?? 0;
    const next = Math.min(CONFIG.winter.maxGroundSnowDepth, cur + amount);
    this.groundColumns[idx] = next;
  }

  accumulateBlocks(blocks: readonly BlockSnowTarget[], dtSeconds: number): void {
    if (dtSeconds <= 0) return;
    const rate = 0.75 * dtSeconds;
    for (const b of blocks) {
      // Only pile snow on blocks that are mostly upright/flat (not tumbling vertically)
      if (Math.abs(Math.sin(b.angle)) > 0.65) continue;
      const cur = this.blockSnow.get(b.id) ?? 0;
      if (cur < CONFIG.winter.maxBlockSnowDepth) {
        this.blockSnow.set(b.id, Math.min(CONFIG.winter.maxBlockSnowDepth, cur + rate));
      }
    }
  }

  /**
   * Puffs snow off ground columns and nearby blocks at (cx, cy). Returns amount puffed.
   */
  puffAt(
    cx: number,
    cy: number,
    radius: number,
    blocks: readonly BlockSnowTarget[],
    particles: ParticlePool,
    reducedMotion: boolean,
  ): number {
    let totalRemoved = 0;
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;

    if (Math.abs(cy - groundTopY) <= radius + 24) {
      const colW = CONFIG.display.logicalWidth / this.groundColumns.length;
      const startIdx = Math.max(0, Math.floor((cx - radius) / colW));
      const endIdx = Math.min(this.groundColumns.length - 1, Math.ceil((cx + radius) / colW));
      for (let i = startIdx; i <= endIdx; i++) {
        const colX = (i + 0.5) * colW;
        const dist = Math.abs(colX - cx);
        if (dist <= radius) {
          const cur = this.groundColumns[i] ?? 0;
          if (cur > 0.2) {
            const take = cur * Math.max(0.35, 1 - dist / radius);
            this.groundColumns[i] = Math.max(0, cur - take);
            totalRemoved += take;
          }
        }
      }
    }

    for (const b of blocks) {
      const cur = this.blockSnow.get(b.id) ?? 0;
      if (cur <= 0.2) continue;
      const topY = b.y - b.height / 2;
      if (Math.abs(cx - b.x) <= b.width / 2 + radius && Math.abs(cy - topY) <= radius + 24) {
        this.blockSnow.set(b.id, 0);
        totalRemoved += cur;
      }
    }

    if (totalRemoved > 0.4) {
      const count = reducedMotion
        ? Math.max(2, Math.ceil(CONFIG.winter.puffCountImpact / 3))
        : CONFIG.winter.puffCountImpact;
      particles.spawnBurst('snow', cx, cy, count, 60, 240);
    }

    return totalRemoved;
  }

  /**
   * Brushes snow away when hand/cursor swipes through ground or block snow caps.
   */
  brushSwipe(
    x: number,
    y: number,
    speedPxPerFrame: number,
    blocks: readonly BlockSnowTarget[],
    particles: ParticlePool,
    reducedMotion: boolean,
  ): number {
    if (speedPxPerFrame < CONFIG.winter.brushMinSpeed) {
      return 0;
    }
    return this.puffAt(x, y, CONFIG.winter.brushRadius, blocks, particles, reducedMotion);
  }
}
