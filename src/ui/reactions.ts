import gsap from 'gsap';
import { CONFIG } from '../config.ts';
import { isReducedMotionPreferred } from './gsapMotion.ts';

export interface FreezeFrameRenderState {
  active: boolean;
  focusX: number;
  focusY: number;
  zoomScale: number;
  stamp: string;
  subline: string;
  accent: string;
  progress: number;
}

export class FreezeFrameController {
  private active = false;
  private focusX = CONFIG.display.logicalWidth * 0.6;
  private focusY = CONFIG.display.logicalHeight * 0.45;
  private stamp = '';
  private subline = '';
  private accent = '#facc15';
  private elapsed = 0;
  private duration = CONFIG.effects.freezeFrameDurationSeconds;
  private lastTriggerMs = -10_000;

  trigger(opts: {
    focusX: number;
    focusY: number;
    stamp: string;
    subline: string;
    accent: string;
    nowMs: number;
    enabled: boolean;
    reducedMotion: boolean;
  }): boolean {
    if (!opts.enabled || opts.reducedMotion) return false;
    if (opts.nowMs - this.lastTriggerMs < CONFIG.effects.freezeFrameCooldownMs) {
      return false;
    }
    this.lastTriggerMs = opts.nowMs;
    this.active = true;
    this.focusX = Math.max(240, Math.min(CONFIG.display.logicalWidth - 240, opts.focusX));
    this.focusY = Math.max(160, Math.min(CONFIG.display.logicalHeight - 180, opts.focusY));
    this.stamp = opts.stamp;
    this.subline = opts.subline;
    this.accent = opts.accent;
    this.elapsed = 0;
    this.duration = CONFIG.effects.freezeFrameDurationSeconds;
    return true;
  }

  cancel(): void {
    this.active = false;
    this.elapsed = 0;
  }

  update(dtSeconds: number, yieldNow = false): FreezeFrameRenderState | null {
    if (!this.active) return null;
    if (yieldNow) {
      this.cancel();
      return null;
    }
    this.elapsed += Math.max(0, dtSeconds);
    if (this.elapsed >= this.duration) {
      this.cancel();
      return null;
    }
    const progress = this.elapsed / this.duration;
    // Fast pop-in zoom peaking cleanly and easing out smoothly
    const curve =
      progress < 0.22
        ? progress / 0.22
        : progress > 0.78
          ? (1 - progress) / 0.22
          : 1;
    const zoomScale = 1 + (CONFIG.effects.freezeFrameZoomScale - 1) * Math.max(0, Math.min(1, curve));
    return {
      active: true,
      focusX: this.focusX,
      focusY: this.focusY,
      zoomScale,
      stamp: this.stamp,
      subline: this.subline,
      accent: this.accent,
      progress,
    };
  }
}

export const REACTION_UI_CSS = `
  .ps-subtitle-bar {
    position: absolute;
    left: 50%;
    bottom: calc(16px + env(safe-area-inset-bottom));
    transform: translateX(-50%);
    max-width: min(680px, calc(100vw - 32px));
    padding: 8px 16px;
    border-radius: 999px;
    background: rgba(2, 6, 23, 0.88);
    border: 1px solid rgba(148, 163, 184, 0.38);
    color: #f8fafc;
    font-size: 13px;
    font-weight: 600;
    line-height: 1.3;
    text-align: center;
    box-shadow: 0 10px 26px rgba(2, 6, 23, 0.55);
    backdrop-filter: blur(12px);
    pointer-events: none;
    z-index: 25;
  }
  .ps-subtitle-speaker {
    color: #facc15;
    font-weight: 800;
    margin-right: 6px;
  }
  @media (max-height: 520px) {
    .ps-subtitle-bar {
      bottom: calc(10px + env(safe-area-inset-bottom));
      padding: 6px 12px;
      font-size: 12px;
    }
  }
`;

export class SubtitleBarController {
  private readonly el: HTMLElement;
  private enabled = true;
  private activeTimeline: gsap.core.Timeline | null = null;
  private currentText = '';

  constructor(root: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'ps-subtitle-bar';
    this.el.dataset.testid = 'subtitle-bar';
    this.el.setAttribute('aria-live', 'polite');
    this.el.style.display = 'none';
    root.appendChild(this.el);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.hide();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getCurrentText(): string {
    return this.currentText;
  }

  show(speaker: string, text: string, durationSec = 2.9): void {
    if (!this.enabled || !text.trim()) return;
    this.activeTimeline?.kill();
    this.currentText = `${speaker}: ${text}`;
    this.el.style.display = 'block';
    this.el.innerHTML = `<span class="ps-subtitle-speaker">${escapeHtml(speaker)}:</span><span data-testid="subtitle-text">${escapeHtml(text)}</span>`;

    const tl = gsap.timeline({
      onComplete: () => {
        this.hide();
      },
    });
    this.activeTimeline = tl;

    if (isReducedMotionPreferred()) {
      gsap.set(this.el, { opacity: 1 });
      tl.to({}, { duration: durationSec });
      return;
    }

    tl.fromTo(
      this.el,
      { opacity: 0, y: 8 },
      { opacity: 1, y: 0, duration: 0.16, ease: 'power2.out' },
    )
      .to({}, { duration: Math.max(1.2, durationSec - 0.36) })
      .to(this.el, { opacity: 0, y: 4, duration: 0.2, ease: 'power2.in' });
  }

  hide(): void {
    this.activeTimeline?.kill();
    this.activeTimeline = null;
    this.currentText = '';
    this.el.style.display = 'none';
  }
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
