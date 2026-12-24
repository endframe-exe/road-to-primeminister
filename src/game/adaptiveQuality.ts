export type QualityTier = 'high' | 'medium' | 'low';

export interface AdaptiveQualitySettings {
  tier: QualityTier;
  snowScale: number;
  particleScale: number;
  handSparkles: boolean;
  segmentationTargetFps: number;
  faceTargetFps: number;
}

const TIER_PRESETS: Record<QualityTier, AdaptiveQualitySettings> = {
  high: {
    tier: 'high',
    snowScale: 1,
    particleScale: 1,
    handSparkles: true,
    segmentationTargetFps: 12,
    faceTargetFps: 6,
  },
  medium: {
    tier: 'medium',
    snowScale: 0.5,
    particleScale: 0.6,
    handSparkles: false,
    segmentationTargetFps: 8,
    faceTargetFps: 4,
  },
  low: {
    tier: 'low',
    snowScale: 0.2,
    particleScale: 0.35,
    handSparkles: false,
    segmentationTargetFps: 6,
    faceTargetFps: 3,
  },
};

/**
 * Automatically lowers visual & background model quality whenever sustained
 * frame time exceeds the 45 fps budget (22.22 ms) due to active work.
 */
export class AdaptiveQualityGovernor {
  private tier: QualityTier = 'high';
  private slowStreak = 0;
  private fastStreak = 0;

  private readonly minSlowSamples = 18;
  private readonly minRecoverSamples = 90;

  reset(): void {
    this.tier = 'high';
    this.slowStreak = 0;
    this.fastStreak = 0;
  }

  getSettings(): AdaptiveQualitySettings {
    return TIER_PRESETS[this.tier];
  }

  /**
   * Feeds a measured frame interval + CPU work time in ms.
   * Only degrades when the app itself is under load (not passive browser rAF throttling when idle).
   */
  recordFrame(frameIntervalMs: number, workMs: number): AdaptiveQualitySettings {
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
        if (this.tier === 'low') this.tier = 'medium';
        else if (this.tier === 'medium') this.tier = 'high';
      }
    } else {
      this.slowStreak = Math.max(0, this.slowStreak - 1);
    }

    return TIER_PRESETS[this.tier];
  }
}
