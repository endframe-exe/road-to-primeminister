import { CONFIG } from '../config.ts';

export interface CalibrationResult {
  onThreshold: number;
  offThreshold: number;
  closedAverage: number;
  openAverage: number;
}

export interface CalibrationSnapshot {
  completedCycles: number;
  targetCycles: number;
  phase: 'pinch' | 'open' | 'done';
  result: CalibrationResult | null;
}

/**
 * Guides the player through 3 pinch-and-open cycles and computes personal
 * hysteresis thresholds between their closed and open pinch ratios.
 */
export class PinchCalibrator {
  private readonly targetCycles: number;
  private phase: 'pinch' | 'open' | 'done' = 'pinch';
  private completedCycles = 0;

  private currentMinClosed = Number.POSITIVE_INFINITY;
  private currentMaxOpen = 0;
  private closedSamples: number[] = [];
  private openSamples: number[] = [];
  private result: CalibrationResult | null = null;

  constructor(targetCycles = CONFIG.hand.calibrationCycles) {
    this.targetCycles = targetCycles;
  }

  reset(): void {
    this.phase = 'pinch';
    this.completedCycles = 0;
    this.currentMinClosed = Number.POSITIVE_INFINITY;
    this.currentMaxOpen = 0;
    this.closedSamples = [];
    this.openSamples = [];
    this.result = null;
  }

  update(pinchRatio: number): CalibrationSnapshot {
    if (!Number.isFinite(pinchRatio) || this.phase === 'done') {
      return this.getSnapshot();
    }

    if (this.phase === 'pinch') {
      this.currentMinClosed = Math.min(this.currentMinClosed, pinchRatio);
      // Detect a firm pinch
      if (pinchRatio <= 0.42) {
        this.closedSamples.push(this.currentMinClosed);
        this.currentMaxOpen = pinchRatio;
        this.phase = 'open';
      }
    } else if (this.phase === 'open') {
      this.currentMaxOpen = Math.max(this.currentMaxOpen, pinchRatio);
      // Detect opening back up
      if (pinchRatio >= 0.62) {
        this.openSamples.push(this.currentMaxOpen);
        this.completedCycles += 1;
        this.currentMinClosed = Number.POSITIVE_INFINITY;

        if (this.completedCycles >= this.targetCycles) {
          this.phase = 'done';
          this.result = this.computeThresholds();
        } else {
          this.phase = 'pinch';
        }
      }
    }

    return this.getSnapshot();
  }

  getSnapshot(): CalibrationSnapshot {
    return {
      completedCycles: this.completedCycles,
      targetCycles: this.targetCycles,
      phase: this.phase,
      result: this.result,
    };
  }

  private computeThresholds(): CalibrationResult {
    const closedAvg =
      this.closedSamples.reduce((a, b) => a + b, 0) / Math.max(1, this.closedSamples.length);
    const openAvg =
      this.openSamples.reduce((a, b) => a + b, 0) / Math.max(1, this.openSamples.length);

    const span = Math.max(0.18, openAvg - closedAvg);
    const onThreshold = Math.max(0.2, Math.min(0.55, Number((closedAvg + span * 0.32).toFixed(3))));
    const offThreshold = Math.max(
      onThreshold + 0.08,
      Math.min(0.85, Number((closedAvg + span * 0.62).toFixed(3))),
    );

    return {
      onThreshold,
      offThreshold,
      closedAverage: Number(closedAvg.toFixed(3)),
      openAverage: Number(openAvg.toFixed(3)),
    };
  }
}
