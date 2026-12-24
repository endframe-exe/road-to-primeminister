import type { InputFrame, InputSource } from './InputSource.ts';

export class ReplayInput implements InputSource {
  readonly kind = 'replay' as const;

  private readonly frames: readonly InputFrame[];
  private readonly relativeToFirstPoll: boolean;
  private startWallMs: number | null = null;
  private cursor = 0;

  constructor(frames: readonly InputFrame[], relativeToFirstPoll = false) {
    this.frames = [...frames].sort((a, b) => a.t - b.t);
    this.relativeToFirstPoll = relativeToFirstPoll;
  }

  poll(nowMs = 0): InputFrame {
    if (this.frames.length === 0) {
      return { x: 0, y: 0, pinching: false, confidence: 0, t: nowMs };
    }

    let elapsedMs = nowMs;
    if (this.relativeToFirstPoll) {
      if (this.startWallMs === null) {
        this.startWallMs = nowMs;
      }
      elapsedMs = Math.max(0, nowMs - this.startWallMs);
    }

    while (
      this.cursor + 1 < this.frames.length &&
      (this.frames[this.cursor + 1]?.t ?? Infinity) <= elapsedMs
    ) {
      this.cursor += 1;
    }

    if (elapsedMs < (this.frames[this.cursor]?.t ?? 0) && this.cursor > 0) {
      this.cursor = 0;
      while (
        this.cursor + 1 < this.frames.length &&
        (this.frames[this.cursor + 1]?.t ?? Infinity) <= elapsedMs
      ) {
        this.cursor += 1;
      }
    }

    const frame = this.frames[this.cursor]!;
    return { ...frame, t: nowMs };
  }

  reset(): void {
    this.cursor = 0;
    this.startWallMs = null;
  }

  dispose(): void {
    // No external resources.
  }
}
