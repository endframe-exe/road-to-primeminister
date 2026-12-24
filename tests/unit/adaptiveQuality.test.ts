import { describe, expect, it } from 'vitest';
import { AdaptiveQualityGovernor } from '../../src/game/adaptiveQuality.ts';

describe('AdaptiveQualityGovernor (45 fps floor)', () => {
  it('automatically steps down quality high -> medium -> low when sustained frames drop below 45 fps', () => {
    const gov = new AdaptiveQualityGovernor();
    expect(gov.getSettings().tier).toBe('high');
    expect(gov.getSettings().snowScale).toBe(1);

    // Simulate 18 slow frames (> 22.22 ms budget with heavy CPU work) -> steps down to medium
    for (let i = 0; i < 18; i++) {
      gov.recordFrame(28, 19);
    }
    const med = gov.getSettings();
    expect(med.tier).toBe('medium');
    expect(med.snowScale).toBeLessThan(1);
    expect(med.handSparkles).toBe(false);
    expect(med.segmentationTargetFps).toBeLessThan(12);

    // Still slow -> steps down to low
    for (let i = 0; i < 18; i++) {
      gov.recordFrame(32, 24);
    }
    const low = gov.getSettings();
    expect(low.tier).toBe('low');
    expect(low.snowScale).toBeLessThanOrEqual(0.25);
    expect(low.faceTargetFps).toBeLessThan(6);

    // Sustained fast frames -> recovers back up cleanly
    for (let i = 0; i < 185; i++) {
      gov.recordFrame(16.0, 4.0);
    }
    expect(gov.getSettings().tier).toBe('high');
  });

  it('does not downgrade on passive rAF throttling when CPU work is light', () => {
    const gov = new AdaptiveQualityGovernor();
    for (let i = 0; i < 40; i++) {
      gov.recordFrame(50, 1.4);
    }
    expect(gov.getSettings().tier).toBe('high');
  });
});
