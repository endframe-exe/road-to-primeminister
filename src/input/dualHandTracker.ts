import { CONFIG } from '../config.ts';
import type { InputFrame, SecondaryHandFrame } from './InputSource.ts';
import { OneEuroFilter2D } from './oneEuroFilter.ts';
import {
  HandLostTracker,
  PinchHysteresis,
  applyCursorSensitivity,
  computeCoverCrop,
  computeCursorMidpoint,
  computeHandSpan,
  computePinchRatio,
  isOpenPalm,
  type NormalizedLandmark,
} from './pinchMath.ts';

interface HandSlotState {
  readonly id: 0 | 1;
  readonly filter: OneEuroFilter2D;
  readonly hysteresis: PinchHysteresis;
  readonly lostTracker: HandLostTracker;
  hasPos: boolean;
  detected: boolean;
  landmarks: NormalizedLandmark[] | null;
  lastFrame: InputFrame;
  openPalm: boolean;
  handTooClose: boolean;
  pinchRatio: number;
  prevPinching: boolean;
}

export interface DualHandSnapshot {
  primaryFrame: InputFrame;
  primarySlot: 0 | 1;
  lockedAimSlot: 0 | 1 | null;
  primaryLandmarks: readonly NormalizedLandmark[] | null;
  secondaryLandmarks: readonly NormalizedLandmark[] | null;
  primaryPinchRatio: number;
  primaryOpenPalm: boolean;
  primaryHandTooClose: boolean;
  primaryDetected: boolean;
  secondaryDetected: boolean;
  pinchThresholds: { onThreshold: number; offThreshold: number };
}

function createSlot(id: 0 | 1): HandSlotState {
  return {
    id,
    filter: new OneEuroFilter2D({
      minCutoff: CONFIG.hand.oneEuroMinCutoff,
      beta: CONFIG.hand.oneEuroBeta,
      dCutoff: CONFIG.hand.oneEuroDCutoff,
    }),
    hysteresis: new PinchHysteresis(CONFIG.hand.pinchOnThreshold, CONFIG.hand.pinchOffThreshold),
    lostTracker: new HandLostTracker(CONFIG.hand.handLostHoldMs),
    hasPos: false,
    detected: false,
    landmarks: null,
    lastFrame: {
      x: CONFIG.display.logicalWidth / 2,
      y: CONFIG.display.logicalHeight / 2,
      pinching: false,
      confidence: 0,
      t: 0,
    },
    openPalm: false,
    handTooClose: false,
    pinchRatio: Number.POSITIVE_INFINITY,
    prevPinching: false,
  };
}

interface ParsedDetection {
  landmarks: NormalizedLandmark[];
  x: number;
  y: number;
  ratio: number;
  span: number;
  openPalm: boolean;
}

/**
 * Pure dual-hand coordinator supporting 1- or 2-hand play:
 * - Assigns MediaPipe hands to persistent physical slots by nearest logical position so
 *   landmark array permutation never swaps hands.
 * - Keeps its own One Euro filter, pinch hysteresis, and 250ms lost-hand hold per slot.
 * - Locks the aiming hand slot when a pinch grabs in the slingshot half until release/cancel,
 *   guaranteeing hands never swap mid-drag.
 */
export class DualHandTracker {
  private readonly slots: [HandSlotState, HandSlotState] = [createSlot(0), createSlot(1)];
  private primarySlot: 0 | 1 = 0;
  private lockedAimSlot: 0 | 1 | null = null;
  private anchorX: number = CONFIG.display.logicalWidth - CONFIG.slingshot.anchorX;
  private sensitivity: number = CONFIG.hand.sensitivityDefault;
  private allowAimLock = true;

  setAnchorX(anchorX: number): void {
    this.anchorX = anchorX;
  }

  setAllowAimLock(allow: boolean): void {
    this.allowAimLock = allow;
    if (!allow) {
      this.lockedAimSlot = null;
    }
  }

  setSensitivity(sensitivity: number): void {
    this.sensitivity = Math.max(
      CONFIG.hand.sensitivityMin,
      Math.min(CONFIG.hand.sensitivityMax, sensitivity),
    );
  }

  getSensitivity(): number {
    return this.sensitivity;
  }

  setPinchThresholds(onThreshold: number, offThreshold: number): void {
    this.slots[0].hysteresis.setThresholds(onThreshold, offThreshold);
    this.slots[1].hysteresis.setThresholds(onThreshold, offThreshold);
  }

  getPinchThresholds(): { onThreshold: number; offThreshold: number } {
    return this.slots[this.primarySlot].hysteresis.getThresholds();
  }

  private inSlingshotHalf(x: number): boolean {
    const halfW = CONFIG.display.logicalWidth / 2;
    return this.anchorX < halfW ? x <= halfW : x >= halfW;
  }

  private resetSlotTracking(slot: HandSlotState): void {
    slot.detected = false;
    slot.hasPos = false;
    slot.landmarks = null;
    slot.openPalm = false;
    slot.handTooClose = false;
    slot.pinchRatio = Number.POSITIVE_INFINITY;
    slot.prevPinching = false;
    slot.filter.reset();
    slot.hysteresis.reset();
    slot.lostTracker.reset();
    slot.lastFrame = {
      x: CONFIG.display.logicalWidth / 2,
      y: CONFIG.display.logicalHeight / 2,
      pinching: false,
      confidence: 0,
      t: 0,
    };
  }

  reset(): void {
    this.resetSlotTracking(this.slots[0]);
    this.resetSlotTracking(this.slots[1]);
    this.primarySlot = 0;
    this.lockedAimSlot = null;
  }

  processDetections(
    rawHands: readonly (readonly NormalizedLandmark[])[],
    videoWidth: number,
    videoHeight: number,
    nowMs: number,
  ): void {
    const vw = videoWidth || CONFIG.display.logicalWidth;
    const vh = videoHeight || CONFIG.display.logicalHeight;
    const crop = computeCoverCrop(vw, vh, CONFIG.display.logicalWidth, CONFIG.display.logicalHeight);
    const aspectRatio = vw / vh;

    const parsed: ParsedDetection[] = [];
    const maxHands = Math.min(2, rawHands.length);
    for (let i = 0; i < maxHands; i++) {
      const lms = rawHands[i];
      if (!lms || lms.length < 21) continue;
      const midpoint = computeCursorMidpoint(lms, crop);
      if (!midpoint) continue;
      const mapped = applyCursorSensitivity(midpoint.x, midpoint.y, this.sensitivity);
      parsed.push({
        landmarks: lms.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z })),
        x: mapped.x,
        y: mapped.y,
        ratio: computePinchRatio(lms, aspectRatio),
        span: computeHandSpan(lms, aspectRatio),
        openPalm: isOpenPalm(lms, aspectRatio),
      });
    }

    const assigned: [ParsedDetection | null, ParsedDetection | null] = [null, null];

    if (parsed.length === 1) {
      const d0 = parsed[0]!;
      const slot = this.pickBestSlotForSingleDetection(d0);
      assigned[slot] = d0;
    } else if (parsed.length === 2) {
      const d0 = parsed[0]!;
      const d1 = parsed[1]!;
      const s0 = this.slots[0];
      const s1 = this.slots[1];
      if (s0.hasPos && s1.hasPos) {
        const costDirect =
          Math.hypot(d0.x - s0.lastFrame.x, d0.y - s0.lastFrame.y) +
          Math.hypot(d1.x - s1.lastFrame.x, d1.y - s1.lastFrame.y);
        const costSwapped =
          Math.hypot(d1.x - s0.lastFrame.x, d1.y - s0.lastFrame.y) +
          Math.hypot(d0.x - s1.lastFrame.x, d0.y - s1.lastFrame.y);
        if (costDirect <= costSwapped) {
          assigned[0] = d0;
          assigned[1] = d1;
        } else {
          assigned[0] = d1;
          assigned[1] = d0;
        }
      } else if (s0.hasPos) {
        const dist0 = Math.hypot(d0.x - s0.lastFrame.x, d0.y - s0.lastFrame.y);
        const dist1 = Math.hypot(d1.x - s0.lastFrame.x, d1.y - s0.lastFrame.y);
        if (dist0 <= dist1) {
          assigned[0] = d0;
          assigned[1] = d1;
        } else {
          assigned[0] = d1;
          assigned[1] = d0;
        }
      } else if (s1.hasPos) {
        const dist0 = Math.hypot(d0.x - s1.lastFrame.x, d0.y - s1.lastFrame.y);
        const dist1 = Math.hypot(d1.x - s1.lastFrame.x, d1.y - s1.lastFrame.y);
        if (dist0 <= dist1) {
          assigned[1] = d0;
          assigned[0] = d1;
        } else {
          assigned[1] = d1;
          assigned[0] = d0;
        }
      } else {
        // Fresh appearance of 2 hands: assign hand closer to slingshot anchor to slot 0.
        const distToAnchor0 = Math.abs(d0.x - this.anchorX);
        const distToAnchor1 = Math.abs(d1.x - this.anchorX);
        if (distToAnchor0 <= distToAnchor1) {
          assigned[0] = d0;
          assigned[1] = d1;
        } else {
          assigned[0] = d1;
          assigned[1] = d0;
        }
      }
    }

    for (const idx of [0, 1] as const) {
      const slot = this.slots[idx];
      const det = assigned[idx];
      slot.prevPinching = slot.lastFrame.pinching;

      if (!det) {
        slot.detected = false;
        slot.landmarks = null;
        slot.openPalm = false;
        slot.handTooClose = false;
        slot.pinchRatio = Number.POSITIVE_INFINITY;
        continue;
      }

      slot.detected = true;
      slot.landmarks = det.landmarks;
      slot.pinchRatio = det.ratio;
      slot.handTooClose = det.span > CONFIG.hand.handTooCloseSpan;
      slot.openPalm = det.openPalm;

      const filtered = slot.filter.filter(det.x, det.y, nowMs);
      const clampedX = Math.max(0, Math.min(CONFIG.display.logicalWidth, filtered.x));
      const clampedY = Math.max(0, Math.min(CONFIG.display.logicalHeight, filtered.y));
      const pinching = slot.hysteresis.update(det.ratio);

      slot.lastFrame = slot.lostTracker.onHandDetected({
        x: clampedX,
        y: clampedY,
        pinching,
        confidence: 1,
        t: nowMs,
      });
      slot.hasPos = true;
    }

    this.updateRolesAndLock();
  }

  private pickBestSlotForSingleDetection(det: ParsedDetection): 0 | 1 {
    const s0 = this.slots[0];
    const s1 = this.slots[1];
    const maxDist = CONFIG.twoHand.slotMatchMaxDistPx;

    if (this.lockedAimSlot !== null) {
      const locked = this.slots[this.lockedAimSlot];
      if (locked.hasPos) {
        const dLocked = Math.hypot(det.x - locked.lastFrame.x, det.y - locked.lastFrame.y);
        const otherId: 0 | 1 = this.lockedAimSlot === 0 ? 1 : 0;
        const other = this.slots[otherId];
        if (other.hasPos && !other.detected) {
          const dOther = Math.hypot(det.x - other.lastFrame.x, det.y - other.lastFrame.y);
          if (dOther + 40 < dLocked && dLocked > maxDist) {
            return otherId;
          }
        }
        if (dLocked <= maxDist * 1.35) {
          return this.lockedAimSlot;
        }
      }
    }

    if (s0.hasPos && s1.hasPos) {
      const d0 = Math.hypot(det.x - s0.lastFrame.x, det.y - s0.lastFrame.y);
      const d1 = Math.hypot(det.x - s1.lastFrame.x, det.y - s1.lastFrame.y);
      return d0 <= d1 ? 0 : 1;
    }
    if (s0.hasPos && Math.hypot(det.x - s0.lastFrame.x, det.y - s0.lastFrame.y) <= maxDist) {
      return 0;
    }
    if (s1.hasPos && Math.hypot(det.x - s1.lastFrame.x, det.y - s1.lastFrame.y) <= maxDist) {
      return 1;
    }
    return this.primarySlot;
  }

  private resolveMissingSlot(slot: HandSlotState, nowMs: number): void {
    if (slot.detected || !slot.hasPos) {
      return;
    }
    const missingFrame = slot.lostTracker.onHandMissing(nowMs);
    slot.lastFrame = missingFrame;
    if (!missingFrame.pinching && missingFrame.confidence === 0) {
      slot.hysteresis.reset();
      slot.filter.reset();
      slot.hasPos = false;
      slot.prevPinching = false;
    }
  }

  private updateRolesAndLock(): void {
    // 1. Maintain existing aim lock until the locked hand opens or cancels via lost-timeout.
    if (this.lockedAimSlot !== null) {
      const locked = this.slots[this.lockedAimSlot];
      this.primarySlot = this.lockedAimSlot;
      if (!locked.lastFrame.pinching || locked.lastFrame.cancelled) {
        this.lockedAimSlot = null;
      } else {
        return;
      }
    }

    const s0 = this.slots[0];
    const s1 = this.slots[1];
    const s0Active = s0.detected || s0.lastFrame.confidence > 0;
    const s1Active = s1.detected || s1.lastFrame.confidence > 0;

    if (s0Active && !s1Active) {
      this.primarySlot = 0;
    } else if (s1Active && !s0Active) {
      this.primarySlot = 1;
    } else if (s0Active && s1Active) {
      const s0JustGrabbed =
        this.allowAimLock && !s0.prevPinching && s0.lastFrame.pinching && this.inSlingshotHalf(s0.lastFrame.x);
      const s1JustGrabbed =
        this.allowAimLock && !s1.prevPinching && s1.lastFrame.pinching && this.inSlingshotHalf(s1.lastFrame.x);

      if (s0JustGrabbed && !s1JustGrabbed) {
        this.primarySlot = 0;
      } else if (s1JustGrabbed && !s0JustGrabbed) {
        this.primarySlot = 1;
      } else {
        const s0InHalf = this.inSlingshotHalf(s0.lastFrame.x);
        const s1InHalf = this.inSlingshotHalf(s1.lastFrame.x);
        if (s0InHalf && !s1InHalf) {
          this.primarySlot = 0;
        } else if (s1InHalf && !s0InHalf) {
          this.primarySlot = 1;
        } else if (!this.slots[this.primarySlot].detected) {
          const d0 = Math.abs(s0.lastFrame.x - this.anchorX);
          const d1 = Math.abs(s1.lastFrame.x - this.anchorX);
          this.primarySlot = d0 <= d1 ? 0 : 1;
        }
      }
    }

    const prim = this.slots[this.primarySlot];
    if (
      this.allowAimLock &&
      prim.detected &&
      !prim.prevPinching &&
      prim.lastFrame.pinching &&
      this.inSlingshotHalf(prim.lastFrame.x)
    ) {
      this.lockedAimSlot = this.primarySlot;
    }
  }

  poll(nowMs: number, ready: boolean): DualHandSnapshot {
    if (!ready) {
      return {
        primaryFrame: {
          x: CONFIG.display.logicalWidth / 2,
          y: CONFIG.display.logicalHeight / 2,
          pinching: false,
          confidence: 0,
          t: nowMs,
        },
        primarySlot: this.primarySlot,
        lockedAimSlot: null,
        primaryLandmarks: null,
        secondaryLandmarks: null,
        primaryPinchRatio: Number.POSITIVE_INFINITY,
        primaryOpenPalm: false,
        primaryHandTooClose: false,
        primaryDetected: false,
        secondaryDetected: false,
        pinchThresholds: this.getPinchThresholds(),
      };
    }

    this.resolveMissingSlot(this.slots[0], nowMs);
    this.resolveMissingSlot(this.slots[1], nowMs);

    // Re-evaluate lock in case a missing locked hand expired into `cancelled` or released.
    if (this.lockedAimSlot !== null) {
      const locked = this.slots[this.lockedAimSlot];
      this.primarySlot = this.lockedAimSlot;
      if (!locked.lastFrame.pinching || locked.lastFrame.cancelled) {
        this.lockedAimSlot = null;
      }
    }

    const primary = this.slots[this.primarySlot];
    const secId: 0 | 1 = this.primarySlot === 0 ? 1 : 0;
    const sec = this.slots[secId];

    const secondaryActive = sec.hasPos && sec.lastFrame.confidence > 0;
    const secondary: SecondaryHandFrame | undefined = secondaryActive
      ? {
          x: sec.lastFrame.x,
          y: sec.lastFrame.y,
          pinching: sec.lastFrame.pinching,
          openPalm: sec.openPalm,
          confidence: sec.lastFrame.confidence,
        }
      : undefined;

    return {
      primaryFrame: {
        ...primary.lastFrame,
        secondary,
      },
      primarySlot: this.primarySlot,
      lockedAimSlot: this.lockedAimSlot,
      primaryLandmarks: primary.landmarks,
      secondaryLandmarks: sec.landmarks,
      primaryPinchRatio: primary.pinchRatio,
      primaryOpenPalm: primary.openPalm,
      primaryHandTooClose: primary.handTooClose,
      primaryDetected: primary.detected,
      secondaryDetected: sec.detected,
      pinchThresholds: primary.hysteresis.getThresholds(),
    };
  }
}
