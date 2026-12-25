import { describe, expect, it, vi } from 'vitest';
import { MotionScope } from '../../src/ui/gsapMotion.ts';
import { CHAPTER_RECAP_CARDS, WINTER_GALLERY_CARDS } from '../../src/ui/winterArt.ts';

describe('GSAP motion primitives, cleanup, and original winter art', () => {
  it('tracks DOM listeners and destroys cleanly without leaving lingering handlers', () => {
    const btn = new EventTarget();
    const spy = vi.fn();

    const scope = new MotionScope();
    scope.trackTarget(btn);
    scope.on(btn, 'click', spy);

    btn.dispatchEvent(new Event('click'));
    expect(spy).toHaveBeenCalledTimes(1);

    scope.destroy();
    btn.dispatchEvent(new Event('click'));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(scope.isDisposed).toBe(true);
  });

  it('uses only self-contained original SVG artwork and satirical winter copy with zero external URLs', () => {
    for (const card of WINTER_GALLERY_CARDS) {
      expect(card.imageSrc.startsWith('data:image/svg+xml')).toBe(true);
      expect(card.imageSrc).not.toContain('http://');
      expect(card.imageSrc).not.toContain('https://');
      expect(card.name.length).toBeGreaterThan(0);
    }

    expect(CHAPTER_RECAP_CARDS.length).toBe(3);
    for (const recap of CHAPTER_RECAP_CARDS) {
      expect(recap.imageSrc.startsWith('data:image/svg+xml')).toBe(true);
      expect(recap.imageSrc).not.toContain('http://');
      expect(recap.imageSrc).not.toContain('https://');
    }
  });
});
