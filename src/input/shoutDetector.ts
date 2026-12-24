import { CONFIG } from '../config.ts';

export interface NoiseCalibrationResult {
  noiseFloor: number;
  threshold: number;
  sampleCount: number;
}

export interface NoiseCalibrationSnapshot {
  phase: 'idle' | 'sampling' | 'done';
  progress: number;
  latestRms: number;
  sampleCount: number;
  result: NoiseCalibrationResult | null;
}

export interface ShoutUpdateResult {
  triggered: boolean;
  rms: number;
  effectiveThreshold: number;
  ducked: boolean;
}

/** Computes RMS volume [0, 1] from a WebAudio float time-domain buffer. */
export function computeTimeDomainRms(samples: Float32Array): number {
  if (samples.length === 0) {
    return 0;
  }
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i]!;
    sumSq += v * v;
  }
  return Math.min(1, Math.sqrt(sumSq / samples.length));
}

/** Computes RMS volume [0, 1] from a WebAudio 8-bit unsigned time-domain buffer (fallback). */
export function computeByteTimeDomainRms(bytes: Uint8Array): number {
  if (bytes.length === 0) {
    return 0;
  }
  let sumSq = 0;
  for (let i = 0; i < bytes.length; i++) {
    const centered = ((bytes[i] ?? 128) - 128) / 128;
    sumSq += centered * centered;
  }
  return Math.min(1, Math.sqrt(sumSq / bytes.length));
}

/**
 * Measures ambient room noise over ~2 seconds and computes a safe shout threshold.
 */
export class RoomNoiseCalibrator {
  private readonly durationMs: number;
  private phase: 'idle' | 'sampling' | 'done' = 'idle';
  private startMs = 0;
  private latestRms = 0;
  private samples: number[] = [];
  private result: NoiseCalibrationResult | null = null;

  constructor(durationMs: number = CONFIG.shout.calibrationDurationMs) {
    this.durationMs = Math.max(250, durationMs);
  }

  start(nowMs: number): void {
    this.phase = 'sampling';
    this.startMs = nowMs;
    this.latestRms = 0;
    this.samples = [];
    this.result = null;
  }

  reset(): void {
    this.phase = 'idle';
    this.startMs = 0;
    this.latestRms = 0;
    this.samples = [];
    this.result = null;
  }

  update(rms: number, nowMs: number): NoiseCalibrationSnapshot {
    if (this.phase !== 'sampling') {
      return this.getSnapshot(nowMs);
    }
    const cleanRms = Number.isFinite(rms) ? Math.max(0, Math.min(1, rms)) : 0;
    this.latestRms = cleanRms;
    this.samples.push(cleanRms);

    const elapsed = Math.max(0, nowMs - this.startMs);
    if (elapsed >= this.durationMs && this.samples.length >= 4) {
      const sorted = [...this.samples].sort((a, b) => a - b);
      const p90Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9));
      const noiseFloor = sorted[p90Idx]!;
      const rawThreshold = Math.max(
        noiseFloor * CONFIG.shout.noiseFloorMultiplier,
        noiseFloor + CONFIG.shout.noiseAdditiveMargin,
      );
      const threshold = Math.max(
        CONFIG.shout.minThresholdRms,
        Math.min(CONFIG.shout.maxThresholdRms, rawThreshold),
      );
      this.result = {
        noiseFloor: Number(noiseFloor.toFixed(4)),
        threshold: Number(threshold.toFixed(4)),
        sampleCount: this.samples.length,
      };
      this.phase = 'done';
    }

    return this.getSnapshot(nowMs);
  }

  getSnapshot(nowMs = this.startMs): NoiseCalibrationSnapshot {
    const progress =
      this.phase === 'done'
        ? 1
        : this.phase === 'sampling'
          ? Math.max(0, Math.min(0.99, (nowMs - this.startMs) / this.durationMs))
          : 0;
    return {
      phase: this.phase,
      progress,
      latestRms: this.latestRms,
      sampleCount: this.samples.length,
      result: this.result,
    };
  }
}

/**
 * Pure threshold + hold + self-sound-ducking detector for Bomb shout detonation.
 */
export class ShoutDetector {
  private noiseFloor: number = CONFIG.shout.defaultNoiseFloorRms;
  private threshold: number = CONFIG.shout.defaultThresholdRms;
  private gameSoundDuckUntilMs = -Infinity;
  private cooldownUntilMs = -Infinity;
  private consecutiveHigh = 0;

  setThresholds(noiseFloor: number, threshold: number): void {
    this.noiseFloor = Math.max(0, Math.min(0.5, noiseFloor));
    this.threshold = Math.max(
      CONFIG.shout.minThresholdRms,
      Math.min(CONFIG.shout.maxThresholdRms, threshold),
    );
  }

  getThresholds(): { noiseFloor: number; threshold: number } {
    return { noiseFloor: this.noiseFloor, threshold: this.threshold };
  }

  /** Elevates the threshold while/shortly after game WebAudio sounds play so game audio is ignored. */
  notifyGameSound(durationMs: number, nowMs: number): void {
    const until = nowMs + Math.max(0, durationMs) + CONFIG.shout.selfDuckWindowMs;
    if (until > this.gameSoundDuckUntilMs) {
      this.gameSoundDuckUntilMs = until;
    }
    this.consecutiveHigh = 0;
  }

  reset(): void {
    this.consecutiveHigh = 0;
    this.gameSoundDuckUntilMs = -Infinity;
    this.cooldownUntilMs = -Infinity;
  }

  update(rms: number, nowMs: number): ShoutUpdateResult {
    const cleanRms = Number.isFinite(rms) ? Math.max(0, Math.min(1, rms)) : 0;
    const ducked = nowMs <= this.gameSoundDuckUntilMs;
    const effectiveThreshold = ducked
      ? Math.min(0.95, this.threshold * CONFIG.shout.selfDuckMultiplier)
      : this.threshold;

    if (nowMs < this.cooldownUntilMs) {
      this.consecutiveHigh = 0;
      return { triggered: false, rms: cleanRms, effectiveThreshold, ducked };
    }

    if (cleanRms >= effectiveThreshold) {
      this.consecutiveHigh += 1;
      if (this.consecutiveHigh >= CONFIG.shout.holdFramesRequired) {
        this.consecutiveHigh = 0;
        this.cooldownUntilMs = nowMs + CONFIG.shout.cooldownMs;
        return { triggered: true, rms: cleanRms, effectiveThreshold, ducked };
      }
    } else {
      this.consecutiveHigh = 0;
    }

    return { triggered: false, rms: cleanRms, effectiveThreshold, ducked };
  }
}
