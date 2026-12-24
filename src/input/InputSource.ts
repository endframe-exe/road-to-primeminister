export interface InputFrame {
  x: number;
  y: number;
  pinching: boolean;
  confidence: number;
  t: number;
  /** True when tracking loss exceeded the hold threshold and active drag must cancel without firing. */
  cancelled?: boolean;
}

export interface InputSource {
  readonly kind: 'pointer' | 'hand' | 'replay';
  poll(nowMs?: number): InputFrame;
  dispose(): void;
}
