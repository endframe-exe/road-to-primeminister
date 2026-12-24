import { Bodies, Body, Composite, World } from 'matter-js';
import { CONFIG } from '../config.ts';

export interface SilhouetteAnchor {
  x: number;
  y: number;
}

export interface SilhouetteAnchors {
  detected: boolean;
  coverage: number;
  centerX: number;
  head: SilhouetteAnchor | null;
  leftShoulder: SilhouetteAnchor | null;
  rightShoulder: SilhouetteAnchor | null;
}

export interface SilhouettePoint {
  x: number;
  y: number;
}

const COLLIDER_HEIGHT = 280;
const OFFSCREEN_Y = 2400;

/**
 * Converts a raw `gridCols x gridRows` confidence mask into smoothed static Matter.js
 * surface colliders with a height deadband and per-tick motion cap so resting stacks
 * never jitter or get launched violently. Zero DOM or camera imports.
 */
export class SilhouetteColliderSystem {
  readonly cols: number;
  readonly rows: number;
  readonly numColliders: number;

  private readonly emaMask: Float32Array;
  private readonly smoothMask: Float32Array;
  private readonly binaryMask: Uint8Array;
  private hasMask = false;

  private readonly targetTopY: Float32Array;
  private readonly currentTopY: Float32Array;
  private readonly colActive: Uint8Array;
  private readonly colBodies: Body[] = [];
  private readonly colWidth: number;
  private readonly contourPoints: SilhouettePoint[] = [];

  private anchors: SilhouetteAnchors = {
    detected: false,
    coverage: 0,
    centerX: CONFIG.display.logicalWidth * 0.48,
    head: null,
    leftShoulder: null,
    rightShoulder: null,
  };

  constructor(
    cols: number = CONFIG.segmentation.gridCols,
    rows: number = CONFIG.segmentation.gridRows,
    numColliders: number = CONFIG.segmentation.colliderColumns,
  ) {
    this.cols = cols;
    this.rows = rows;
    this.numColliders = numColliders;
    this.emaMask = new Float32Array(cols * rows);
    this.smoothMask = new Float32Array(cols * rows);
    this.binaryMask = new Uint8Array(cols * rows);
    this.targetTopY = new Float32Array(numColliders);
    this.currentTopY = new Float32Array(numColliders);
    this.colActive = new Uint8Array(numColliders);
    this.colWidth = CONFIG.display.logicalWidth / numColliders;
    this.targetTopY.fill(OFFSCREEN_Y);
    this.currentTopY.fill(OFFSCREEN_Y);
  }

  mountToWorld(world: World): void {
    if (this.colBodies.length === 0) {
      for (let i = 0; i < this.numColliders; i++) {
        const cx = (i + 0.5) * this.colWidth;
        const body = Bodies.rectangle(cx, OFFSCREEN_Y, this.colWidth * 0.94, COLLIDER_HEIGHT, {
          isStatic: true,
          friction: 0.92,
          frictionStatic: 1.0,
          restitution: CONFIG.segmentation.surfaceRestitution,
          chamfer: { radius: 8 },
          label: `silhouette-col-${i}`,
        });
        this.colBodies.push(body);
      }
    }
    Composite.add(world, this.colBodies);
  }

  reset(): void {
    this.emaMask.fill(0);
    this.smoothMask.fill(0);
    this.binaryMask.fill(0);
    this.hasMask = false;
    this.targetTopY.fill(OFFSCREEN_Y);
    this.currentTopY.fill(OFFSCREEN_Y);
    this.colActive.fill(0);
    this.contourPoints.length = 0;
    this.anchors = {
      detected: false,
      coverage: 0,
      centerX: CONFIG.display.logicalWidth * 0.48,
      head: null,
      leftShoulder: null,
      rightShoulder: null,
    };
    for (let i = 0; i < this.colBodies.length; i++) {
      const b = this.colBodies[i]!;
      Body.setPosition(b, { x: (i + 0.5) * this.colWidth, y: OFFSCREEN_Y });
    }
  }

  /**
   * Ingests a new segmentation confidence grid, applies temporal EMA + spatial 3x3
   * smoothing + hysteresis thresholding, and extracts silhouette target heights & anchors.
   */
  ingestMask(rawGrid: Float32Array): SilhouetteAnchors {
    const len = this.cols * this.rows;
    if (rawGrid.length < len) return this.anchors;

    if (!this.hasMask) {
      this.emaMask.set(rawGrid.subarray(0, len));
      this.hasMask = true;
    } else {
      const a = CONFIG.segmentation.emaAlpha;
      const inv = 1 - a;
      for (let i = 0; i < len; i++) {
        this.emaMask[i] = this.emaMask[i]! * inv + rawGrid[i]! * a;
      }
    }

    // 3x3 spatial smooth
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        let sum = 0;
        let count = 0;
        for (let dr = -1; dr <= 1; dr++) {
          const rr = r + dr;
          if (rr < 0 || rr >= this.rows) continue;
          for (let dc = -1; dc <= 1; dc++) {
            const cc = c + dc;
            if (cc < 0 || cc >= this.cols) continue;
            sum += this.emaMask[rr * this.cols + cc]!;
            count++;
          }
        }
        const idx = r * this.cols + c;
        const val = sum / count;
        this.smoothMask[idx] = val;
        this.binaryMask[idx] = this.binaryMask[idx]
          ? val >= CONFIG.segmentation.offThreshold
            ? 1
            : 0
          : val >= CONFIG.segmentation.onThreshold
            ? 1
            : 0;
      }
    }

    return this.extractProfile();
  }

  /**
   * Advances persistent static silhouette bodies toward target heights using a
   * jitter deadband and capped step speed so resting stacks stay calm and never launch.
   */
  stepColliders(): void {
    if (this.colBodies.length === 0) return;
    const maxStep = CONFIG.segmentation.maxColliderStepPx;
    const deadband = CONFIG.segmentation.heightDeadbandPx;

    for (let i = 0; i < this.numColliders; i++) {
      const body = this.colBodies[i]!;
      const cx = (i + 0.5) * this.colWidth;

      if (!this.colActive[i]) {
        this.currentTopY[i] = OFFSCREEN_Y;
        if (Math.abs(body.position.y - OFFSCREEN_Y) > 10) {
          Body.setPosition(body, { x: cx, y: OFFSCREEN_Y });
        }
        continue;
      }

      const targetY = this.targetTopY[i]!;
      let curY = this.currentTopY[i]!;
      if (curY >= OFFSCREEN_Y - 100) {
        // First activation: snap immediately into place beneath air
        curY = targetY;
      } else {
        const diff = targetY - curY;
        if (Math.abs(diff) > deadband) {
          const clampedDelta = Math.max(-maxStep, Math.min(maxStep, diff));
          curY += clampedDelta;
        }
      }

      this.currentTopY[i] = curY;
      Body.setPosition(body, { x: cx, y: curY + COLLIDER_HEIGHT / 2 });
      Body.setVelocity(body, { x: 0, y: 0 });
    }
  }

  getBodies(): readonly Body[] {
    return this.colBodies;
  }

  isSilhouetteBody(body: Body): boolean {
    return this.colBodies.includes(body);
  }

  getAnchors(): SilhouetteAnchors {
    return this.anchors;
  }

  getContourPoints(): readonly SilhouettePoint[] {
    return this.contourPoints;
  }

  private extractProfile(): SilhouetteAnchors {
    const h = CONFIG.display.logicalHeight;
    const w = CONFIG.display.logicalWidth;
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;

    let activeCells = 0;
    let sumX = 0;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        if (this.binaryMask[r * this.cols + c]) {
          activeCells++;
          sumX += ((c + 0.5) / this.cols) * w;
        }
      }
    }

    const coverage = activeCells / (this.cols * this.rows);
    if (coverage < CONFIG.segmentation.minSilhouetteCoverage || activeCells === 0) {
      this.colActive.fill(0);
      this.contourPoints.length = 0;
      this.anchors = {
        detected: false,
        coverage,
        centerX: this.anchors.centerX,
        head: null,
        leftShoulder: null,
        rightShoulder: null,
      };
      return this.anchors;
    }

    const centerX = sumX / activeCells;
    const colsPerCollider = this.cols / this.numColliders;

    for (let i = 0; i < this.numColliders; i++) {
      const cStart = Math.floor(i * colsPerCollider);
      const cEnd = Math.min(this.cols - 1, Math.ceil((i + 1) * colsPerCollider) - 1);

      let bestRow = -1;
      for (let r = 0; r < this.rows - 1; r++) {
        let solidHere = false;
        let solidBelow = false;
        for (let c = cStart; c <= cEnd; c++) {
          if (this.binaryMask[r * this.cols + c]) solidHere = true;
          if (this.binaryMask[(r + 1) * this.cols + c]) solidBelow = true;
        }
        if (solidHere && solidBelow) {
          bestRow = r;
          break;
        }
      }

      if (bestRow >= 0) {
        this.colActive[i] = 1;
        const rawY = (bestRow / this.rows) * h;
        this.targetTopY[i] = Math.min(groundTopY - 12, Math.max(90, rawY));
      } else {
        this.colActive[i] = 0;
        this.targetTopY[i] = OFFSCREEN_Y;
      }
    }

    // Light 3-tap horizontal smooth over active target surface heights + contour points
    this.contourPoints.length = 0;
    const rawTargets = Float32Array.from(this.targetTopY);
    for (let i = 0; i < this.numColliders; i++) {
      if (!this.colActive[i]) continue;
      let sum = rawTargets[i]!;
      let cnt = 1;
      if (i > 0 && this.colActive[i - 1]) {
        sum += rawTargets[i - 1]!;
        cnt++;
      }
      if (i + 1 < this.numColliders && this.colActive[i + 1]) {
        sum += rawTargets[i + 1]!;
        cnt++;
      }
      const smoothY = sum / cnt;
      this.targetTopY[i] = smoothY;
      this.contourPoints.push({ x: (i + 0.5) * this.colWidth, y: smoothY });
    }

    // Determine head crown and left/right shoulder anchors from active columns
    let headIdx = -1;
    let minHeadY = Number.POSITIVE_INFINITY;
    for (let i = 0; i < this.numColliders; i++) {
      if (!this.colActive[i]) continue;
      const cx = (i + 0.5) * this.colWidth;
      if (Math.abs(cx - centerX) <= 130 && this.targetTopY[i]! < minHeadY) {
        minHeadY = this.targetTopY[i]!;
        headIdx = i;
      }
    }

    const head =
      headIdx >= 0
        ? { x: (headIdx + 0.5) * this.colWidth, y: minHeadY }
        : null;

    const pickShoulder = (side: -1 | 1): SilhouetteAnchor | null => {
      const originX = head ? head.x : centerX;
      let bestScore = -1;
      let best: SilhouetteAnchor | null = null;
      for (let i = 0; i < this.numColliders; i++) {
        if (!this.colActive[i]) continue;
        const cx = (i + 0.5) * this.colWidth;
        const dx = (cx - originX) * side;
        if (dx < 85 || dx > 250) continue;
        const y = this.targetTopY[i]!;
        // Prefer flat plateau below crown
        const heightBelowHead = head ? y - head.y : 60;
        if (heightBelowHead < 25) continue;
        const score = 300 - Math.abs(dx - 145) - Math.abs(heightBelowHead - 110);
        if (score > bestScore) {
          bestScore = score;
          best = { x: cx, y };
        }
      }
      return best;
    };

    this.anchors = {
      detected: Boolean(head),
      coverage,
      centerX,
      head,
      leftShoulder: pickShoulder(-1),
      rightShoulder: pickShoulder(1),
    };
    return this.anchors;
  }
}
