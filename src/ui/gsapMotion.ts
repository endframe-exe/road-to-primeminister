import gsap from 'gsap';

export interface MotionWidgetController {
  updateCursor?(clientX: number | null, clientY: number | null, isHandCursor?: boolean): void;
  destroy(): void;
}

export function isReducedMotionPreferred(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Tracks GSAP tweens, timelines, contexts, and DOM listeners created by a UI widget
 * so screen close/re-render always cleans up synchronously with zero leaks.
 */
export class MotionScope {
  private readonly targets = new Set<object>();
  private readonly timelines = new Set<gsap.core.Timeline>();
  private readonly cleanups: Array<() => void> = [];
  private disposed = false;

  get isDisposed(): boolean {
    return this.disposed;
  }

  trackTarget(el: object): void {
    if (!this.disposed) {
      this.targets.add(el);
    }
  }

  trackTimeline(tl: gsap.core.Timeline): gsap.core.Timeline {
    if (this.disposed) {
      tl.kill();
    } else {
      this.timelines.add(tl);
    }
    return tl;
  }

  on<K extends keyof HTMLElementEventMap>(
    el: EventTarget,
    type: K | string,
    handler: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void {
    if (this.disposed) return;
    el.addEventListener(type, handler, options);
    this.cleanups.push(() => {
      el.removeEventListener(type, handler, options);
    });
  }

  addCleanup(fn: () => void): void {
    if (this.disposed) {
      fn();
      return;
    }
    this.cleanups.push(fn);
  }

  destroy(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const tl of this.timelines) {
      tl.kill();
    }
    this.timelines.clear();

    for (const target of this.targets) {
      gsap.killTweensOf(target);
    }
    this.targets.clear();

    while (this.cleanups.length > 0) {
      const fn = this.cleanups.pop();
      try {
        fn?.();
      } catch {
        // Ignore DOM teardown errors on already-detached elements.
      }
    }
  }
}
