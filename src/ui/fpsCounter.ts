export class FpsCounter {
  private timestamps: number[] = [];
  private visible = false;

  isVisible(): boolean {
    return this.visible;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
  }

  toggle(): boolean {
    this.visible = !this.visible;
    return this.visible;
  }

  recordFrame(nowMs: number): number {
    this.timestamps.push(nowMs);
    const cutoff = nowMs - 1000;
    while (this.timestamps.length > 0 && (this.timestamps[0] ?? 0) < cutoff) {
      this.timestamps.shift();
    }
    return this.timestamps.length;
  }

  getFps(nowMs?: number): number {
    if (nowMs !== undefined) {
      const cutoff = nowMs - 1000;
      while (this.timestamps.length > 0 && (this.timestamps[0] ?? 0) < cutoff) {
        this.timestamps.shift();
      }
    }
    return this.timestamps.length;
  }
}
