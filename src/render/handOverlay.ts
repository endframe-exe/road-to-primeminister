import { CONFIG } from '../config.ts';
import {
  computeCoverCrop,
  mapLandmarkToLogical,
  type NormalizedLandmark,
} from '../input/pinchMath.ts';

const HAND_CONNECTIONS: ReadonlyArray<{ start: number; end: number }> = [
  { start: 0, end: 1 },
  { start: 1, end: 2 },
  { start: 2, end: 3 },
  { start: 3, end: 4 },
  { start: 0, end: 5 },
  { start: 5, end: 6 },
  { start: 6, end: 7 },
  { start: 7, end: 8 },
  { start: 5, end: 9 },
  { start: 9, end: 10 },
  { start: 10, end: 11 },
  { start: 11, end: 12 },
  { start: 9, end: 13 },
  { start: 13, end: 14 },
  { start: 14, end: 15 },
  { start: 15, end: 16 },
  { start: 13, end: 17 },
  { start: 0, end: 17 },
  { start: 17, end: 18 },
  { start: 18, end: 19 },
  { start: 19, end: 20 },
];

const FINGERTIP_INDICES = [4, 8, 12, 16, 20] as const;

// Per-landmark frost outline thickness (wrist/palm thicker -> tapered fingertips)
const JOINT_RADII: readonly number[] = [
  6.0, // 0: wrist
  5.2, 4.6, 3.6, 2.2, // 1-4: thumb
  4.8, 3.6, 2.8, 2.2, // 5-8: index
  4.8, 3.6, 2.8, 2.2, // 9-12: middle
  4.5, 3.4, 2.7, 2.1, // 13-16: ring
  4.2, 3.2, 2.5, 2.0, // 17-20: pinky
];

interface SparkleSlot {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  alpha: number;
}

export interface HandOverlayUpdateParams {
  dtSeconds: number;
  handActive: boolean;
  handDetected: boolean;
  rawLandmarks: readonly NormalizedLandmark[] | null;
  pinching: boolean;
  dragging: boolean;
  pinchRatio: number;
  pinchOnThreshold: number;
  pinchOffThreshold: number;
  videoWidth: number;
  videoHeight: number;
  logicalWidth: number;
  logicalHeight: number;
  reducedMotion: boolean;
  suppressHint?: boolean;
}

export interface HandOverlaySnapshot {
  visibilityAlpha: number;
  hintAlpha: number;
  pinchRingRadius: number;
  flashProgress: number;
  hasPose: boolean;
  interpolatedLandmarks: readonly NormalizedLandmark[];
  activeSparkleCount: number;
}

/**
 * Pure visual controller for the frosted hand overlay:
 * - Zero-lookahead exponential landmark interpolation (< 1 frame latency) for smooth 60 fps motion
 * - Tapered frost outline, small joints, and pooled fingertip sparkle trail
 * - Shrinking/snapping/flashing thumb-index pinch ring with drag state color shift
 * - Smooth fade-out and "Show me your hand" hint when hand tracking loses the hand
 */
export class HandOverlayController {
  private readonly interpolated: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
  }));
  private readonly mappedPts: { x: number; y: number }[] = Array.from({ length: 21 }, () => ({
    x: 0,
    y: 0,
  }));
  private readonly prevTips: { x: number; y: number; initialized: boolean }[] = Array.from(
    { length: FINGERTIP_INDICES.length },
    () => ({ x: 0, y: 0, initialized: false }),
  );
  private readonly sparkles: SparkleSlot[] = Array.from(
    { length: CONFIG.hand.fingertipSparkleCount },
    () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      age: 0,
      life: 0.28,
      size: 2,
      alpha: 0.4,
    }),
  );
  private sparkleCursor = 0;

  private hasPose = false;
  private visibilityAlpha = 0;
  private missingDurationMs = 0;
  private hintAlpha = 0;
  private prevPinching = false;
  private flashProgress = 0;
  private pinchRingRadius: number = CONFIG.hand.pinchRingMaxRadius;

  update(params: HandOverlayUpdateParams): void {
    const dt = Math.max(0, Math.min(0.1, params.dtSeconds));
    const dtMs = dt * 1000;

    if (!params.handActive) {
      this.hasPose = false;
      this.visibilityAlpha = 0;
      this.hintAlpha = 0;
      this.missingDurationMs = 0;
      this.flashProgress = 0;
      this.prevPinching = false;
      this.resetSparkles();
      return;
    }

    // 1. Landmark interpolation between detections (< 1 frame added latency)
    if (params.handDetected && params.rawLandmarks && params.rawLandmarks.length >= 21) {
      if (!this.hasPose || this.visibilityAlpha <= 0.02 || dtMs <= 0) {
        for (let i = 0; i < 21; i++) {
          const src = params.rawLandmarks[i]!;
          const dst = this.interpolated[i]!;
          dst.x = src.x;
          dst.y = src.y;
          dst.z = src.z ?? 0;
        }
        this.hasPose = true;
      } else {
        const alpha = 1 - Math.exp(-dtMs / Math.max(1, CONFIG.hand.overlayLerpTauMs));
        for (let i = 0; i < 21; i++) {
          const src = params.rawLandmarks[i]!;
          const dst = this.interpolated[i]!;
          dst.x += (src.x - dst.x) * alpha;
          dst.y += (src.y - dst.y) * alpha;
          dst.z = (dst.z ?? 0) + ((src.z ?? 0) - (dst.z ?? 0)) * alpha;
        }
      }

      this.missingDurationMs = 0;
      const fadeInStep = dtMs / Math.max(1, CONFIG.hand.overlayFadeInMs);
      this.visibilityAlpha = Math.min(1, this.visibilityAlpha + fadeInStep);
      const hintFadeOut = dtMs / Math.max(1, CONFIG.hand.overlayHintFadeMs);
      this.hintAlpha = Math.max(0, this.hintAlpha - hintFadeOut);
    } else {
      this.missingDurationMs += dtMs;
      const fadeOutStep = dtMs / Math.max(1, CONFIG.hand.overlayFadeOutMs);
      this.visibilityAlpha = Math.max(0, this.visibilityAlpha - fadeOutStep);
      if (this.visibilityAlpha <= 0.005) {
        this.hasPose = false;
      }
      if (!params.suppressHint && this.missingDurationMs >= CONFIG.hand.overlayHintDelayMs) {
        const hintFadeIn = dtMs / Math.max(1, CONFIG.hand.overlayHintFadeMs);
        this.hintAlpha = Math.min(1, this.hintAlpha + hintFadeIn);
      } else if (params.suppressHint) {
        this.hintAlpha = 0;
      }
      this.resetPrevTips();
    }

    // 2. Pinch ring sizing & snap/flash detection
    if (params.pinching && !this.prevPinching) {
      this.flashProgress = 1;
    }
    this.prevPinching = params.pinching;

    if (this.flashProgress > 0) {
      this.flashProgress = Math.max(0, this.flashProgress - dtMs / Math.max(1, CONFIG.hand.pinchFlashDurationMs));
    }

    const onThresh = params.pinchOnThreshold;
    const openRef = Math.max(onThresh + 0.35, params.pinchOffThreshold * 1.9);
    const clampedRatio = Number.isFinite(params.pinchRatio) ? params.pinchRatio : openRef;
    const openT = params.pinching
      ? 0
      : Math.max(0, Math.min(1, (clampedRatio - onThresh) / Math.max(0.05, openRef - onThresh)));
    const targetRadius =
      CONFIG.hand.pinchRingMinRadius +
      openT * (CONFIG.hand.pinchRingMaxRadius - CONFIG.hand.pinchRingMinRadius);
    const ringAlpha = dtMs > 0 ? 1 - Math.exp(-dtMs / 18) : 1;
    this.pinchRingRadius += (targetRadius - this.pinchRingRadius) * ringAlpha;

    // 3. Map interpolated landmarks & emit fingertip sparkles
    if (this.hasPose && params.videoWidth > 0 && params.videoHeight > 0) {
      const crop = computeCoverCrop(
        params.videoWidth,
        params.videoHeight,
        params.logicalWidth,
        params.logicalHeight,
      );
      for (let i = 0; i < 21; i++) {
        const p = mapLandmarkToLogical(
          this.interpolated[i]!,
          crop,
          params.logicalWidth,
          params.logicalHeight,
        );
        this.mappedPts[i]!.x = p.x;
        this.mappedPts[i]!.y = p.y;
      }

      if (params.handDetected && !params.reducedMotion && this.visibilityAlpha > 0.25) {
        for (let k = 0; k < FINGERTIP_INDICES.length; k++) {
          const tipIdx = FINGERTIP_INDICES[k]!;
          const tip = this.mappedPts[tipIdx]!;
          const prev = this.prevTips[k]!;
          if (prev.initialized) {
            const dx = tip.x - prev.x;
            const dy = tip.y - prev.y;
            const speed = Math.hypot(dx, dy);
            if (speed > 1.4) {
              const isPrimaryPinchFinger = tipIdx === 4 || tipIdx === 8;
              this.spawnSparkle(
                tip.x + (Math.sin(tip.y * 0.37) * 2),
                tip.y + (Math.cos(tip.x * 0.37) * 2),
                -dx * 1.8,
                -dy * 1.8 - 10,
                isPrimaryPinchFinger ? 0.48 : 0.32,
                isPrimaryPinchFinger ? 2.5 : 1.9,
              );
            }
          }
          prev.x = tip.x;
          prev.y = tip.y;
          prev.initialized = true;
        }
      }
    }

    // 4. Advance sparkle trail pool
    for (let i = 0; i < this.sparkles.length; i++) {
      const s = this.sparkles[i]!;
      if (!s.active) continue;
      if (params.reducedMotion) {
        s.active = false;
        continue;
      }
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        continue;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 0.92;
      s.vy *= 0.92;
    }
  }

  render(
    ctx: CanvasRenderingContext2D,
    params: {
      pinching: boolean;
      dragging: boolean;
      logicalWidth: number;
      logicalHeight: number;
      showDebugSkeleton: boolean;
      rawLandmarks: readonly NormalizedLandmark[] | null;
      videoWidth: number;
      videoHeight: number;
    },
  ): void {
    // 1. Soft glowing frost outline + joints + fingertip sparkles + thumb-index pinch ring
    if (this.hasPose && this.visibilityAlpha > 0.01) {
      const alpha = this.visibilityAlpha;
      const pts = this.mappedPts;

      ctx.save();
      this.drawSparkles(ctx, alpha);
      this.drawFrostedOutline(ctx, pts, alpha, params.pinching, params.dragging);
      this.drawPinchRing(ctx, pts, alpha, params.pinching, params.dragging);
      ctx.restore();
    }

    // 2. Full raw 21-point skeleton in debug mode only
    if (
      params.showDebugSkeleton &&
      params.rawLandmarks &&
      params.rawLandmarks.length >= 21 &&
      params.videoWidth > 0 &&
      params.videoHeight > 0
    ) {
      this.drawRawDebugSkeleton(
        ctx,
        params.rawLandmarks,
        params.videoWidth,
        params.videoHeight,
        params.logicalWidth,
        params.logicalHeight,
        params.pinching,
      );
    }

    // 3. Smooth "Show me your hand" hint when lost
    if (this.hintAlpha > 0.01) {
      this.drawShowHandHint(ctx, params.logicalWidth, this.hintAlpha);
    }
  }

  getSnapshot(): HandOverlaySnapshot {
    let activeSparkleCount = 0;
    for (let i = 0; i < this.sparkles.length; i++) {
      if (this.sparkles[i]!.active) activeSparkleCount++;
    }
    return {
      visibilityAlpha: this.visibilityAlpha,
      hintAlpha: this.hintAlpha,
      pinchRingRadius: this.pinchRingRadius,
      flashProgress: this.flashProgress,
      hasPose: this.hasPose,
      interpolatedLandmarks: this.interpolated,
      activeSparkleCount,
    };
  }

  private resetSparkles(): void {
    for (let i = 0; i < this.sparkles.length; i++) {
      this.sparkles[i]!.active = false;
    }
    this.resetPrevTips();
  }

  private resetPrevTips(): void {
    for (let i = 0; i < this.prevTips.length; i++) {
      this.prevTips[i]!.initialized = false;
    }
  }

  private spawnSparkle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    alpha: number,
    size: number,
  ): void {
    const slot = this.sparkles[this.sparkleCursor]!;
    this.sparkleCursor = (this.sparkleCursor + 1) % this.sparkles.length;
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.vx = vx;
    slot.vy = vy;
    slot.age = 0;
    slot.life = 0.26;
    slot.alpha = alpha;
    slot.size = size;
  }

  private drawSparkles(ctx: CanvasRenderingContext2D, visibilityAlpha: number): void {
    for (let i = 0; i < this.sparkles.length; i++) {
      const s = this.sparkles[i]!;
      if (!s.active) continue;
      const t = 1 - s.age / s.life;
      ctx.globalAlpha = s.alpha * t * visibilityAlpha;
      ctx.fillStyle = '#e0f2fe';
      const r = s.size * (0.4 + 0.6 * t);
      ctx.beginPath();
      ctx.moveTo(s.x, s.y - r * 1.6);
      ctx.lineTo(s.x + r * 0.55, s.y - r * 0.55);
      ctx.lineTo(s.x + r * 1.6, s.y);
      ctx.lineTo(s.x + r * 0.55, s.y + r * 0.55);
      ctx.lineTo(s.x, s.y + r * 1.6);
      ctx.lineTo(s.x - r * 0.55, s.y + r * 0.55);
      ctx.lineTo(s.x - r * 1.6, s.y);
      ctx.lineTo(s.x - r * 0.55, s.y - r * 0.55);
      ctx.closePath();
      ctx.fill();
    }
  }

  private drawFrostedOutline(
    ctx: CanvasRenderingContext2D,
    pts: readonly { x: number; y: number }[],
    alpha: number,
    pinching: boolean,
    dragging: boolean,
  ): void {
    const auraColor = dragging
      ? 'rgba(251, 191, 36, 0.26)'
      : pinching
        ? 'rgba(74, 222, 128, 0.25)'
        : 'rgba(125, 211, 252, 0.26)';
    const coreColor = dragging
      ? 'rgba(254, 240, 138, 0.78)'
      : pinching
        ? 'rgba(187, 247, 208, 0.78)'
        : 'rgba(224, 242, 254, 0.76)';

    // Outer soft frost aura + inner tapered bones
    for (const conn of HAND_CONNECTIONS) {
      const a = pts[conn.start];
      const b = pts[conn.end];
      if (!a || !b) continue;
      const rA = JOINT_RADII[conn.start] ?? 3.2;
      const rB = JOINT_RADII[conn.end] ?? 3.2;

      ctx.globalAlpha = alpha;
      this.fillTaperedSegment(ctx, a.x, a.y, rA * 2.15, b.x, b.y, rB * 2.15, auraColor);
      this.fillTaperedSegment(ctx, a.x, a.y, rA, b.x, b.y, rB, coreColor);
    }

    // Small glowing frost joints
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i]!;
      const r = JOINT_RADII[i] ?? 2.8;
      ctx.globalAlpha = alpha * 0.35;
      ctx.fillStyle = auraColor;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r * 1.65, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = alpha * 0.9;
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r * 0.72, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private fillTaperedSegment(
    ctx: CanvasRenderingContext2D,
    ax: number,
    ay: number,
    rA: number,
    bx: number,
    by: number,
    rB: number,
    fillStyle: string,
  ): void {
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    if (len < 0.5) return;
    const nx = -dy / len;
    const ny = dx / len;

    ctx.fillStyle = fillStyle;
    ctx.beginPath();
    ctx.moveTo(ax + nx * rA, ay + ny * rA);
    ctx.lineTo(bx + nx * rB, by + ny * rB);
    ctx.lineTo(bx - nx * rB, by - ny * rB);
    ctx.lineTo(ax - nx * rA, ay - ny * rA);
    ctx.closePath();
    ctx.fill();
  }

  private drawPinchRing(
    ctx: CanvasRenderingContext2D,
    pts: readonly { x: number; y: number }[],
    alpha: number,
    pinching: boolean,
    dragging: boolean,
  ): void {
    const thumb = pts[4];
    const index = pts[8];
    if (!thumb || !index) return;

    const cx = (thumb.x + index.x) * 0.5;
    const cy = (thumb.y + index.y) * 0.5;

    // Brief tight snap scale when pinch registers
    const snapScale = this.flashProgress > 0 ? 1 - this.flashProgress * 0.2 : 1;
    const radius = Math.max(6, this.pinchRingRadius * snapScale);

    const strokeColor = dragging
      ? '#fbbf24' // Warm amber while dragging slingshot
      : pinching
        ? '#4ade80' // Crisp emerald when pinched
        : '#bae6fd'; // Cool frost cyan while open

    const glowColor = dragging
      ? 'rgba(251, 146, 60, 0.38)'
      : pinching
        ? 'rgba(74, 222, 128, 0.34)'
        : 'rgba(125, 211, 252, 0.28)';

    // Soft outer halo
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 3.5, 0, Math.PI * 2);
    ctx.strokeStyle = glowColor;
    ctx.lineWidth = 6;
    ctx.stroke();

    // Main shrinking pinch ring
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = pinching || dragging ? 3.2 : 2.4;
    ctx.stroke();

    // Inner bright core dot while pinched/dragging
    if (pinching || dragging) {
      ctx.beginPath();
      ctx.arc(cx, cy, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = dragging ? '#fef08a' : '#dcfce7';
      ctx.fill();
    }

    // Snap & flash pulse when pinch engages
    if (this.flashProgress > 0.01) {
      const f = this.flashProgress;
      const expandR = radius + (1 - f) * 28;
      ctx.globalAlpha = alpha * f * 0.92;
      ctx.beginPath();
      ctx.arc(cx, cy, expandR, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3 * f + 1;
      ctx.stroke();

      // Radial flash sparks around ring
      for (let i = 0; i < 6; i++) {
        const ang = (i * Math.PI) / 3 + 0.3;
        const innerR = expandR - 4;
        const outerR = expandR + 6 * f;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * innerR, cy + Math.sin(ang) * innerR);
        ctx.lineTo(cx + Math.cos(ang) * outerR, cy + Math.sin(ang) * outerR);
        ctx.strokeStyle = dragging ? '#fde047' : '#e0f2fe';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }

  private drawRawDebugSkeleton(
    ctx: CanvasRenderingContext2D,
    landmarks: readonly NormalizedLandmark[],
    videoW: number,
    videoH: number,
    logicalW: number,
    logicalH: number,
    pinching: boolean,
  ): void {
    const crop = computeCoverCrop(videoW, videoH, logicalW, logicalH);
    const pts = landmarks.map((lm) => mapLandmarkToLogical(lm, crop, logicalW, logicalH));

    ctx.save();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = pinching ? 'rgba(74, 222, 128, 0.9)' : 'rgba(56, 189, 248, 0.85)';
    for (const conn of HAND_CONNECTIONS) {
      const a = pts[conn.start];
      const b = pts[conn.end];
      if (!a || !b) continue;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      if (!pt) continue;
      const isTip = i === 4 || i === 8;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, isTip ? 5.5 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = isTip ? (pinching ? '#4ade80' : '#facc15') : '#e2e8f0';
      ctx.fill();
    }
    ctx.restore();
  }

  private drawShowHandHint(
    ctx: CanvasRenderingContext2D,
    logicalWidth: number,
    alpha: number,
  ): void {
    const cx = logicalWidth / 2;
    const cy = 128;
    const pillW = 290;
    const pillH = 52;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.68)';
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(cx - pillW / 2, cy - pillH / 2, pillW, pillH, 999);
    ctx.fill();
    ctx.stroke();

    // Minimal hand silhouette badge
    const hx = cx - 108;
    ctx.fillStyle = '#bae6fd';
    ctx.beginPath();
    ctx.roundRect(hx - 8, cy - 3, 16, 14, 5);
    ctx.fill();
    for (let f = -1.5; f <= 1.5; f += 1) {
      ctx.beginPath();
      ctx.roundRect(hx + f * 4.5 - 1.5, cy - 12 + Math.abs(f) * 1.4, 3, 10, 1.5);
      ctx.fill();
    }

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 20px ui-rounded, "SF Pro Rounded", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Show me your hand', cx + 16, cy + 1);
    ctx.restore();
  }
}
