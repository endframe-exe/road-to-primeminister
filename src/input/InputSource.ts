export interface SecondaryHandFrame {
  x: number;
  y: number;
  pinching: boolean;
  openPalm: boolean;
  confidence: number;
}

export interface InputFrame {
  x: number;
  y: number;
  pinching: boolean;
  confidence: number;
  t: number;
  /** True when tracking loss exceeded the hold threshold and active drag must cancel without firing. */
  cancelled?: boolean;
  /** Optional second hand telemetry when two hands are tracked (absent in 1-hand/mouse play). */
  secondary?: SecondaryHandFrame;
}

export interface InputSource {
  readonly kind: 'pointer' | 'hand' | 'replay';
  poll(nowMs?: number): InputFrame;
  dispose(): void;
}
