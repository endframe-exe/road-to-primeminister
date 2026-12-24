import { CONFIG } from '../config.ts';
import type { InputFrame, InputSource } from './InputSource.ts';

export interface PointerLikeEvent {
  clientX: number;
  clientY: number;
  pointerId: number;
  button?: number;
  pointerType?: string;
}

export interface PointerEventTargetLike {
  addEventListener(type: string, listener: (event: PointerLikeEvent) => void): void;
  removeEventListener(type: string, listener: (event: PointerLikeEvent) => void): void;
  setPointerCapture?(pointerId: number): void;
  releasePointerCapture?(pointerId: number): void;
}

export type ClientToLogicalFn = (clientX: number, clientY: number) => { x: number; y: number };

export class PointerInput implements InputSource {
  readonly kind = 'pointer' as const;

  private readonly target: PointerEventTargetLike;
  private readonly toLogical: ClientToLogicalFn;
  private readonly nowFn: () => number;

  private activePointerId: number | null = null;
  private x = CONFIG.display.logicalWidth / 2;
  private y = CONFIG.display.logicalHeight / 2;
  private pinching = false;
  private hasSeenPointer = false;
  private lastTimestampMs = 0;

  constructor(
    target: PointerEventTargetLike,
    toLogical: ClientToLogicalFn,
    nowFn: () => number = () => performance.now(),
  ) {
    this.target = target;
    this.toLogical = toLogical;
    this.nowFn = nowFn;

    this.target.addEventListener('pointerdown', this.handlePointerDown);
    this.target.addEventListener('pointermove', this.handlePointerMove);
    this.target.addEventListener('pointerup', this.handlePointerUp);
    this.target.addEventListener('pointercancel', this.handlePointerUp);
  }

  poll(nowMs = this.nowFn()): InputFrame {
    return {
      x: this.x,
      y: this.y,
      pinching: this.pinching,
      confidence: this.hasSeenPointer ? 1 : 0,
      t: this.lastTimestampMs || nowMs,
    };
  }

  dispose(): void {
    this.target.removeEventListener('pointerdown', this.handlePointerDown);
    this.target.removeEventListener('pointermove', this.handlePointerMove);
    this.target.removeEventListener('pointerup', this.handlePointerUp);
    this.target.removeEventListener('pointercancel', this.handlePointerUp);
  }

  private updatePosition(event: PointerLikeEvent): void {
    const pos = this.toLogical(event.clientX, event.clientY);
    this.x = pos.x;
    this.y = pos.y;
    this.hasSeenPointer = true;
    this.lastTimestampMs = this.nowFn();
  }

  private readonly handlePointerDown = (event: PointerLikeEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== undefined && event.button !== 0) {
      return;
    }
    this.activePointerId = event.pointerId;
    this.updatePosition(event);
    this.pinching = true;
    try {
      this.target.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic or detached targets may throw on capture.
    }
  };

  private readonly handlePointerMove = (event: PointerLikeEvent): void => {
    if (this.activePointerId !== null && event.pointerId !== this.activePointerId) {
      return;
    }
    this.updatePosition(event);
  };

  private readonly handlePointerUp = (event: PointerLikeEvent): void => {
    if (this.activePointerId !== null && event.pointerId !== this.activePointerId) {
      return;
    }
    this.updatePosition(event);
    this.pinching = false;
    try {
      this.target.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore if pointer was not captured.
    }
    this.activePointerId = null;
  };
}
