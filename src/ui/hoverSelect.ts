import { CONFIG } from '../config.ts';

export class OpenPalmPauseTracker {
  private readonly holdMs: number;
  private startMs: number | null = null;
  private firedThisHold = false;

  constructor(holdMs: number = CONFIG.hand.openPalmPauseMs) {
    this.holdMs = holdMs;
  }

  update(isOpenPalm: boolean, nowMs: number): { progress: number; triggered: boolean } {
    if (!isOpenPalm) {
      this.startMs = null;
      this.firedThisHold = false;
      return { progress: 0, triggered: false };
    }

    if (this.startMs === null) {
      this.startMs = nowMs;
      return { progress: 0, triggered: false };
    }

    const elapsed = Math.max(0, nowMs - this.startMs);
    const progress = Math.min(1, elapsed / this.holdMs);

    if (elapsed >= this.holdMs && !this.firedThisHold) {
      this.firedThisHold = true;
      return { progress: 1, triggered: true };
    }

    return { progress, triggered: false };
  }

  reset(): void {
    this.startMs = null;
    this.firedThisHold = false;
  }
}

export interface HoverTargetLike {
  click(): void;
  disabled?: boolean;
}

export interface HoverRectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  disabled?: boolean;
}

export function findMagneticHoverCandidate(
  cursorX: number,
  cursorY: number,
  rects: readonly HoverRectLike[],
  magnetMarginPx: number = CONFIG.hand.hoverMagnetMarginPx,
  magnetStrength: number = CONFIG.hand.hoverMagnetStrength,
): { index: number; snappedX: number; snappedY: number } | null {
  let bestIdx = -1;
  let bestDist = Number.POSITIVE_INFINITY;

  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]!;
    if (r.disabled || r.right <= r.left || r.bottom <= r.top) continue;

    const clampedX = Math.max(r.left, Math.min(r.right, cursorX));
    const clampedY = Math.max(r.top, Math.min(r.bottom, cursorY));
    const dist = Math.hypot(cursorX - clampedX, cursorY - clampedY);

    if (dist <= magnetMarginPx && dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }

  if (bestIdx < 0) {
    return null;
  }

  const chosen = rects[bestIdx]!;
  const centerX = (chosen.left + chosen.right) / 2;
  const centerY = (chosen.top + chosen.bottom) / 2;
  return {
    index: bestIdx,
    snappedX: cursorX + (centerX - cursorX) * magnetStrength,
    snappedY: cursorY + (centerY - cursorY) * magnetStrength,
  };
}

export class HoverSelectTracker {
  private readonly dwellMs: number;
  private currentTarget: HoverTargetLike | null = null;
  private enterMs = 0;
  private triggeredForTarget = false;

  constructor(dwellMs: number = CONFIG.hand.hoverSelectMs) {
    this.dwellMs = dwellMs;
  }

  update(
    target: HoverTargetLike | null,
    nowMs: number,
  ): { target: HoverTargetLike | null; progress: number; triggered: boolean } {
    if (!target || target.disabled) {
      this.currentTarget = null;
      this.enterMs = 0;
      this.triggeredForTarget = false;
      return { target: null, progress: 0, triggered: false };
    }

    if (target !== this.currentTarget) {
      this.currentTarget = target;
      this.enterMs = nowMs;
      this.triggeredForTarget = false;
      return { target, progress: 0, triggered: false };
    }

    if (this.triggeredForTarget) {
      return { target, progress: 1, triggered: false };
    }

    const elapsed = Math.max(0, nowMs - this.enterMs);
    const progress = Math.min(1, elapsed / this.dwellMs);
    if (elapsed >= this.dwellMs) {
      this.triggeredForTarget = true;
      target.click();
      return { target, progress: 1, triggered: true };
    }

    return { target, progress, triggered: false };
  }

  reset(): void {
    this.currentTarget = null;
    this.enterMs = 0;
    this.triggeredForTarget = false;
  }
}
