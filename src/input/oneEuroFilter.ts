class LowPassFilter {
  private initialized = false;
  private prevRaw = 0;
  private prevFiltered = 0;

  filter(value: number, alpha: number): number {
    if (!this.initialized) {
      this.initialized = true;
      this.prevRaw = value;
      this.prevFiltered = value;
      return value;
    }
    const clampedAlpha = Math.max(0, Math.min(1, alpha));
    const result = clampedAlpha * value + (1 - clampedAlpha) * this.prevFiltered;
    this.prevRaw = value;
    this.prevFiltered = result;
    return result;
  }

  lastRaw(): number {
    return this.prevRaw;
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  reset(): void {
    this.initialized = false;
    this.prevRaw = 0;
    this.prevFiltered = 0;
  }
}

function smoothingAlpha(cutoffHz: number, dtSeconds: number): number {
  const safeCutoff = Math.max(0.0001, cutoffHz);
  const tau = 1 / (2 * Math.PI * safeCutoff);
  return 1 / (1 + tau / Math.max(1e-6, dtSeconds));
}

export interface OneEuroOptions {
  minCutoff: number;
  beta: number;
  dCutoff: number;
}

export class OneEuroFilter {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private readonly xFilter = new LowPassFilter();
  private readonly dxFilter = new LowPassFilter();
  private lastTimestampMs: number | null = null;

  constructor(options: OneEuroOptions) {
    this.minCutoff = options.minCutoff;
    this.beta = options.beta;
    this.dCutoff = options.dCutoff;
  }

  filter(value: number, timestampMs: number): number {
    if (this.lastTimestampMs === null || !this.xFilter.isInitialized()) {
      this.lastTimestampMs = timestampMs;
      this.dxFilter.filter(0, 1);
      return this.xFilter.filter(value, 1);
    }

    const dtSeconds = Math.max(1e-4, (timestampMs - this.lastTimestampMs) / 1000);
    this.lastTimestampMs = timestampMs;

    const dValue = (value - this.xFilter.lastRaw()) / dtSeconds;
    const edValue = this.dxFilter.filter(dValue, smoothingAlpha(this.dCutoff, dtSeconds));
    const cutoff = this.minCutoff + this.beta * Math.abs(edValue);
    return this.xFilter.filter(value, smoothingAlpha(cutoff, dtSeconds));
  }

  reset(): void {
    this.xFilter.reset();
    this.dxFilter.reset();
    this.lastTimestampMs = null;
  }
}

export class OneEuroFilter2D {
  private readonly filterX: OneEuroFilter;
  private readonly filterY: OneEuroFilter;

  constructor(options: OneEuroOptions) {
    this.filterX = new OneEuroFilter(options);
    this.filterY = new OneEuroFilter(options);
  }

  filter(x: number, y: number, timestampMs: number): { x: number; y: number } {
    return {
      x: this.filterX.filter(x, timestampMs),
      y: this.filterY.filter(y, timestampMs),
    };
  }

  reset(): void {
    this.filterX.reset();
    this.filterY.reset();
  }
}
