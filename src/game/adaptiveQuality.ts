export type QualityTier = 'high' | 'medium' | 'low';

export interface AdaptiveQualitySettings {
  tier: QualityTier;
  snowScale: number;
  particleScale: number;
  handSparkles: boolean;
  handTargetFps: number;
  segmentationTargetFps: number;
  faceTargetFps: number;
}

const TIER_PRESETS: Record<QualityTier, AdaptiveQualitySettings> = {
  high: {
    tier: 'high',
    snowScale: 1,
    particleScale: 1,
    handSparkles: true,
    handTargetFps: 30,
    segmentationTargetFps: 12,
    faceTargetFps: 6,
  },
  medium: {
    tier: 'medium',
    snowScale: 0.45,
    particleScale: 0.55,
    handSparkles: false,
    handTargetFps: 20,
    segmentationTargetFps: 8,
    faceTargetFps: 4,
  },
  low: {
    tier: 'low',
    snowScale: 0.15,
    particleScale: 0.25,
    handSparkles: false,
    handTargetFps: 15,
    segmentationTargetFps: 4,
    faceTargetFps: 2,
  },
};

/**
 * Automatically lowers visual & background model quality whenever sustained
 * frame time exceeds the 45 fps budget (22.22 ms) due to active work.
 */
export class AdaptiveQualityGovernor {
  private tier: QualityTier = 'high';
  private floorTier: QualityTier | null = null;
  private slowStreak = 0;
  private fastStreak = 0;
  private resumeIgnoreFrames = 0;

  private readonly minSlowSamples = 18;
  private readonly minRecoverSamples = 90;

  reset(): void {
    this.tier = this.floorTier ?? 'high';
    this.slowStreak = 0;
    this.fastStreak = 0;
    this.resumeIgnoreFrames = 0;
  }

  setLowMemoryCap(capTier: QualityTier | null): void {
    this.floorTier = capTier;
    if (capTier === 'low') {
      this.tier = 'low';
    } else if (capTier === 'medium' && this.tier === 'high') {
      this.tier = 'medium';
    }
  }

  notifyBackgroundTransition(): void {
    this.slowStreak = 0;
    this.fastStreak = 0;
    this.resumeIgnoreFrames = 4;
  }

  forceLowMemoryDrop(): AdaptiveQualitySettings {
    this.slowStreak = 0;
    this.fastStreak = 0;
    this.tier = this.tier === 'high' ? 'medium' : 'low';
    return TIER_PRESETS[this.tier];
  }

  getSettings(): AdaptiveQualitySettings {
    return TIER_PRESETS[this.tier];
  }

  /**
   * Feeds a measured frame interval + CPU work time in ms.
   * Only degrades when the app itself is under load (not passive browser rAF throttling when idle).
   */
  recordFrame(frameIntervalMs: number, workMs: number): AdaptiveQualitySettings {
    if (this.resumeIgnoreFrames > 0) {
      this.resumeIgnoreFrames -= 1;
      return TIER_PRESETS[this.tier];
    }

    const budgetMs = 1000 / 45; // 22.22 ms (45 fps floor)
    const overloaded = workMs > 16.5 || (frameIntervalMs > budgetMs && workMs > 8.5);
    const healthy = workMs < 11 && frameIntervalMs <= 18.5;

    if (overloaded) {
      this.slowStreak += 1;
      this.fastStreak = 0;
      if (this.slowStreak >= this.minSlowSamples) {
        this.slowStreak = 0;
        if (this.tier === 'high') this.tier = 'medium';
        else if (this.tier === 'medium') this.tier = 'low';
      }
    } else if (healthy) {
      this.fastStreak += 1;
      this.slowStreak = Math.max(0, this.slowStreak - 1);
      if (this.fastStreak >= this.minRecoverSamples) {
        this.fastStreak = 0;
        const maxAllowedTier = this.floorTier ?? 'high';
        if (this.tier === 'low' && maxAllowedTier !== 'low') {
          this.tier = 'medium';
        } else if (this.tier === 'medium' && maxAllowedTier === 'high') {
          this.tier = 'high';
        }
      }
    } else {
      this.slowStreak = Math.max(0, this.slowStreak - 1);
    }

    return TIER_PRESETS[this.tier];
  }
}
