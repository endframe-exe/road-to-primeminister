export interface TwoPlayerState {
  enabled: boolean;
  activePlayer: 1 | 2;
  scores: [number, number];
  shotsTaken: [number, number];
}

export class TwoPlayerController {
  private enabled = false;
  private activePlayer: 1 | 2 = 1;
  private scores: [number, number] = [0, 0];
  private shotsTaken: [number, number] = [0, 0];

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.resetMatch();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  resetMatch(): void {
    this.activePlayer = 1;
    this.scores = [0, 0];
    this.shotsTaken = [0, 0];
  }

  recordShotDelta(pointsEarned: number): void {
    if (!this.enabled) return;
    const idx = this.activePlayer === 1 ? 0 : 1;
    this.scores[idx] += Math.max(0, pointsEarned);
    this.shotsTaken[idx] += 1;
    this.activePlayer = this.activePlayer === 1 ? 2 : 1;
  }

  getWinnerText(): string {
    const [p1, p2] = this.scores;
    if (p1 > p2) return `Player 1 Wins (${p1} vs ${p2})!`;
    if (p2 > p1) return `Player 2 Wins (${p2} vs ${p1})!`;
    return `Tie Game (${p1} vs ${p2})!`;
  }

  getState(): TwoPlayerState {
    return {
      enabled: this.enabled,
      activePlayer: this.activePlayer,
      scores: [...this.scores] as [number, number],
      shotsTaken: [...this.shotsTaken] as [number, number],
    };
  }
}
