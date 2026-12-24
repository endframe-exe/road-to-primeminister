import { describe, expect, it } from 'vitest';
import { PointerInput, type PointerEventTargetLike, type PointerLikeEvent } from '../../src/input/PointerInput.ts';
import { ReplayInput } from '../../src/input/ReplayInput.ts';
import { clientToLogical, computeLetterboxRect } from '../../src/ui/viewport.ts';

class MockPointerTarget implements PointerEventTargetLike {
  private listeners = new Map<string, Set<(ev: PointerLikeEvent) => void>>();

  addEventListener(type: string, listener: (event: PointerLikeEvent) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: (event: PointerLikeEvent) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string, event: PointerLikeEvent): void {
    for (const cb of this.listeners.get(type) ?? []) {
      cb(event);
    }
  }
}

describe('PointerInput', () => {
  it('maps mouse and touch press to pinch and converts coordinates', () => {
    const target = new MockPointerTarget();
    let clock = 100;
    const rect = computeLetterboxRect(800, 600); // 16:9 inside 800x600 -> 800x450 at top=75
    const input = new PointerInput(
      target,
      (cx, cy) => clientToLogical(cx, cy, rect),
      () => clock,
    );

    expect(input.poll().pinching).toBe(false);
    expect(input.poll().confidence).toBe(0);

    clock = 150;
    target.emit('pointerdown', { clientX: 400, clientY: 300, pointerId: 1, pointerType: 'touch' });
    const downFrame = input.poll();
    expect(downFrame.pinching).toBe(true);
    expect(downFrame.confidence).toBe(1);
    expect(downFrame.x).toBeCloseTo(800, 2);
    expect(downFrame.y).toBeCloseTo(450, 2);

    clock = 200;
    target.emit('pointermove', { clientX: 200, clientY: 187.5, pointerId: 1, pointerType: 'touch' });
    const moveFrame = input.poll();
    expect(moveFrame.pinching).toBe(true);
    expect(moveFrame.x).toBeCloseTo(400, 2);
    expect(moveFrame.y).toBeCloseTo(225, 2);

    clock = 250;
    target.emit('pointerup', { clientX: 200, clientY: 187.5, pointerId: 1, pointerType: 'touch' });
    expect(input.poll().pinching).toBe(false);
  });
});

describe('computeLetterboxRect', () => {
  it('preserves 16:9 aspect ratio across wide and tall viewports', () => {
    const wide = computeLetterboxRect(2000, 800);
    expect(wide.width / wide.height).toBeCloseTo(16 / 9, 4);
    expect(wide.height).toBe(800);
    expect(wide.left).toBeGreaterThan(0);

    const tall = computeLetterboxRect(900, 1400);
    expect(tall.width / tall.height).toBeCloseTo(16 / 9, 4);
    expect(tall.width).toBe(900);
    expect(tall.top).toBeGreaterThan(0);
  });
});

describe('ReplayInput', () => {
  it('plays back recorded InputFrame sequence deterministically', () => {
    const replay = new ReplayInput([
      { x: 260, y: 660, pinching: true, confidence: 1, t: 0 },
      { x: 160, y: 720, pinching: true, confidence: 1, t: 100 },
      { x: 160, y: 720, pinching: false, confidence: 1, t: 200 },
    ]);

    expect(replay.poll(50).x).toBe(260);
    expect(replay.poll(150).x).toBe(160);
    expect(replay.poll(150).pinching).toBe(true);
    expect(replay.poll(220).pinching).toBe(false);
  });
});
