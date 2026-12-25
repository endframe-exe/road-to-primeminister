import { CONFIG } from '../config.ts';
import type { InputFrame } from './InputSource.ts';

export interface NormalizedLandmark {
  x: number;
  y: number;
  z?: number;
}

export interface CoverCrop {
  /** Normalized source x offset in [0, 1) */
  srcX: number;
  /** Normalized source y offset in [0, 1) */
  srcY: number;
  /** Normalized source width in (0, 1] */
  srcW: number;
  /** Normalized source height in (0, 1] */
  srcH: number;
  /** Pixel crop on the raw source image for drawImage */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Single canonical place where landmark x is mirrored for selfie-view webcam display.
 */
export function mirrorLandmarkX(x: number, mirror: boolean = CONFIG.hand.mirrorVideo): number {
  return mirror ? 1 - x : x;
}

/**
 * Computes a center-crop (object-fit: cover) rectangle from source video dimensions
 * into the logical destination canvas dimensions.
 */
export function computeCoverCrop(
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
): CoverCrop {
  if (srcWidth <= 0 || srcHeight <= 0 || dstWidth <= 0 || dstHeight <= 0) {
    return { srcX: 0, srcY: 0, srcW: 1, srcH: 1, sx: 0, sy: 0, sw: Math.max(1, srcWidth), sh: Math.max(1, srcHeight) };
  }

  const srcAspect = srcWidth / srcHeight;
  const dstAspect = dstWidth / dstHeight;

  let sw = srcWidth;
  let sh = srcHeight;
  let sx = 0;
  let sy = 0;

  if (srcAspect > dstAspect) {
    // Source is wider than destination: crop horizontally.
    sw = srcHeight * dstAspect;
    sx = (srcWidth - sw) / 2;
  } else if (srcAspect < dstAspect) {
    // Source is taller than destination: crop vertically.
    sh = srcWidth / dstAspect;
    sy = (srcHeight - sh) / 2;
  }

  return {
    srcX: sx / srcWidth,
    srcY: sy / srcHeight,
    srcW: sw / srcWidth,
    srcH: sh / srcHeight,
    sx,
    sy,
    sw,
    sh,
  };
}

/**
 * Maps a raw MediaPipe normalized landmark into logical canvas coordinates using
 * the exact same mirror + cover-crop transform used when drawing the webcam frame.
 */
export function mapLandmarkToLogical(
  landmark: NormalizedLandmark,
  crop: CoverCrop,
  logicalWidth: number = CONFIG.display.logicalWidth,
  logicalHeight: number = CONFIG.display.logicalHeight,
  mirror: boolean = CONFIG.hand.mirrorVideo,
): { x: number; y: number } {
  const mx = mirrorLandmarkX(landmark.x, mirror);
  const nx = (mx - crop.srcX) / crop.srcW;
  const ny = (landmark.y - crop.srcY) / crop.srcH;
  return {
    x: nx * logicalWidth,
    y: ny * logicalHeight,
  };
}

/**
 * Computes pinch ratio = distance(thumbTip[4], indexTip[8]) / distance(wrist[0], middleMcp[9]).
 * Aspect ratio adjusts normalized coordinates so distances remain isotropic across rectangular frames.
 */
export function computePinchRatio(
  landmarks: readonly NormalizedLandmark[],
  aspectRatio = 1,
): number {
  const wrist = landmarks[0];
  const thumbTip = landmarks[4];
  const indexTip = landmarks[8];
  const middleMcp = landmarks[9];

  if (!wrist || !thumbTip || !indexTip || !middleMcp) {
    return Number.POSITIVE_INFINITY;
  }

  const tipDx = (thumbTip.x - indexTip.x) * aspectRatio;
  const tipDy = thumbTip.y - indexTip.y;
  const tipDist = Math.hypot(tipDx, tipDy);

  const scaleDx = (wrist.x - middleMcp.x) * aspectRatio;
  const scaleDy = wrist.y - middleMcp.y;
  const scaleDist = Math.hypot(scaleDx, scaleDy);

  if (scaleDist <= 1e-6) {
    return Number.POSITIVE_INFINITY;
  }

  return tipDist / scaleDist;
}

export function computeCursorMidpoint(
  landmarks: readonly NormalizedLandmark[],
  crop: CoverCrop,
  logicalWidth: number = CONFIG.display.logicalWidth,
  logicalHeight: number = CONFIG.display.logicalHeight,
  mirror: boolean = CONFIG.hand.mirrorVideo,
): { x: number; y: number } | null {
  const thumbTip = landmarks[4];
  const indexTip = landmarks[8];
  if (!thumbTip || !indexTip) {
    return null;
  }
  const p1 = mapLandmarkToLogical(thumbTip, crop, logicalWidth, logicalHeight, mirror);
  const p2 = mapLandmarkToLogical(indexTip, crop, logicalWidth, logicalHeight, mirror);
  return {
    x: (p1.x + p2.x) / 2,
    y: (p1.y + p2.y) / 2,
  };
}

/**
 * Maps a comfortable central region of the camera frame to the entire logical game area.
 * With sensitivity > 1 (e.g. 1.5), only the central (1 / sensitivity) fraction of the frame
 * is needed to reach all four edges, keeping the player's hand comfortably inside camera view.
 */
export function applyCursorSensitivity(
  logicalX: number,
  logicalY: number,
  sensitivity: number = CONFIG.hand.sensitivityDefault,
  logicalWidth: number = CONFIG.display.logicalWidth,
  logicalHeight: number = CONFIG.display.logicalHeight,
): { x: number; y: number } {
  const halfW = logicalWidth / 2;
  const halfH = logicalHeight / 2;
  const safeSens = Math.max(CONFIG.hand.sensitivityMin, Math.min(CONFIG.hand.sensitivityMax, sensitivity));
  const x = halfW + (logicalX - halfW) * safeSens;
  const y = halfH + (logicalY - halfH) * safeSens;
  return {
    x: Math.max(0, Math.min(logicalWidth, x)),
    y: Math.max(0, Math.min(logicalHeight, y)),
  };
}

export function computeHandSpan(
  landmarks: readonly NormalizedLandmark[],
  aspectRatio = 1,
): number {
  const wrist = landmarks[0];
  const middleMcp = landmarks[9];
  if (!wrist || !middleMcp) {
    return 0;
  }
  return Math.hypot((wrist.x - middleMcp.x) * aspectRatio, wrist.y - middleMcp.y);
}

/**
 * Detects an open palm when all four fingers (index, middle, ring, pinky) are extended
 * further from the wrist than their PIP joints and thumb-index are not pinching.
 */
export function isOpenPalm(
  landmarks: readonly NormalizedLandmark[],
  aspectRatio = 1,
): boolean {
  const wrist = landmarks[0];
  if (!wrist || landmarks.length < 21) {
    return false;
  }

  const distFromWrist = (idx: number): number => {
    const pt = landmarks[idx];
    if (!pt) return 0;
    return Math.hypot((pt.x - wrist.x) * aspectRatio, pt.y - wrist.y);
  };

  const fingerPairs: Array<[number, number]> = [
    [8, 6],   // index tip vs PIP
    [12, 10], // middle tip vs PIP
    [16, 14], // ring tip vs PIP
    [20, 18], // pinky tip vs PIP
  ];

  for (const [tip, pip] of fingerPairs) {
    if (distFromWrist(tip) <= distFromWrist(pip) * 1.08) {
      return false;
    }
  }

  const pinchRatio = computePinchRatio(landmarks, aspectRatio);
  return pinchRatio >= CONFIG.hand.pinchOffThreshold;
}

export class PinchHysteresis {
  private pinching = false;
  private onThreshold: number;
  private offThreshold: number;

  constructor(
    onThreshold = CONFIG.hand.pinchOnThreshold,
    offThreshold = CONFIG.hand.pinchOffThreshold,
  ) {
    this.onThreshold = onThreshold;
    this.offThreshold = offThreshold;
  }

  update(ratio: number): boolean {
    if (!Number.isFinite(ratio)) {
      return this.pinching;
    }
    if (!this.pinching && ratio <= this.onThreshold) {
      this.pinching = true;
    } else if (this.pinching && ratio >= this.offThreshold) {
      this.pinching = false;
    }
    return this.pinching;
  }

  isPinching(): boolean {
    return this.pinching;
  }

  setThresholds(onThreshold: number, offThreshold: number): void {
    this.onThreshold = onThreshold;
    this.offThreshold = Math.max(onThreshold + 0.05, offThreshold);
  }

  getThresholds(): { onThreshold: number; offThreshold: number } {
    return { onThreshold: this.onThreshold, offThreshold: this.offThreshold };
  }

  reset(): void {
    this.pinching = false;
  }
}

export class HandLostTracker {
  private readonly holdMs: number;
  private lastSeenMs: number | null = null;
  private lastValidFrame: InputFrame | null = null;

  constructor(holdMs = CONFIG.hand.handLostHoldMs) {
    this.holdMs = holdMs;
  }

  onHandDetected(frame: InputFrame): InputFrame {
    this.lastSeenMs = frame.t;
    this.lastValidFrame = { ...frame, cancelled: false };
    return this.lastValidFrame;
  }

  onHandMissing(nowMs: number): InputFrame {
    if (this.lastValidFrame === null || this.lastSeenMs === null) {
      return {
        x: CONFIG.display.logicalWidth / 2,
        y: CONFIG.display.logicalHeight / 2,
        pinching: false,
        confidence: 0,
        t: nowMs,
        cancelled: false,
      };
    }

    const lostDuration = nowMs - this.lastSeenMs;
    if (lostDuration < this.holdMs) {
      return {
        ...this.lastValidFrame,
        t: nowMs,
        cancelled: false,
      };
    }

    const cancelledFrame: InputFrame = {
      x: this.lastValidFrame.x,
      y: this.lastValidFrame.y,
      pinching: false,
      confidence: 0,
      t: nowMs,
      cancelled: this.lastValidFrame.pinching,
    };
    this.lastValidFrame = {
      ...cancelledFrame,
      cancelled: false,
    };
    return cancelledFrame;
  }

  reset(): void {
    this.lastSeenMs = null;
    this.lastValidFrame = null;
  }
}

export function extractFaceCenter(
  detection: {
    keypoints?: readonly { x: number; y: number }[];
    boundingBox?: { originX: number; originY: number; width: number; height: number };
  },
  frameWidth: number,
  frameHeight: number,
): NormalizedLandmark | null {
  const kp = detection.keypoints;
  if (kp && kp.length >= 3 && kp[2]) {
    return { x: kp[2].x, y: kp[2].y };
  }
  if (kp && kp.length >= 2 && kp[0] && kp[1]) {
    return { x: (kp[0].x + kp[1].x) * 0.5, y: (kp[0].y + kp[1].y) * 0.5 };
  }
  if (detection.boundingBox && frameWidth > 0 && frameHeight > 0) {
    const bb = detection.boundingBox;
    return {
      x: (bb.originX + bb.width * 0.5) / frameWidth,
      y: (bb.originY + bb.height * 0.45) / frameHeight,
    };
  }
  return null;
}
