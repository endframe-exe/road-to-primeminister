import gsap from 'gsap';
import { MotionScope, isReducedMotionPreferred, type MotionWidgetController } from './gsapMotion.ts';

export const LIGHT_BEAM_BUTTON_CSS = `
  @property --ps-beam-angle {
    syntax: "<angle>";
    initial-value: 0deg;
    inherits: false;
  }
  @keyframes psWinterBeamSpin {
    from { --ps-beam-angle: 0deg; }
    to { --ps-beam-angle: 360deg; }
  }
  .ps-lightbeam-btn {
    position: relative;
    isolation: isolate;
    overflow: hidden;
    border-radius: 999px;
    border: 0;
    background: rgba(10, 18, 34, 0.94);
    color: #f8fafc;
    min-width: 140px;
    min-height: 64px;
    padding: 14px 28px;
    font-size: 16px;
    font-weight: 800;
    letter-spacing: 0.01em;
    cursor: pointer;
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    box-shadow: 0 10px 30px -6px rgba(56, 189, 248, 0.45);
    will-change: transform;
  }
  .ps-lightbeam-btn:hover,
  .ps-lightbeam-btn.ps-hover-active {
    box-shadow: 0 14px 36px -4px rgba(125, 211, 252, 0.62);
  }
  .ps-lightbeam-btn-secondary {
    box-shadow: 0 10px 28px -6px rgba(168, 85, 247, 0.42);
  }
  .ps-lightbeam-btn-secondary:hover,
  .ps-lightbeam-btn-secondary.ps-hover-active {
    box-shadow: 0 14px 34px -4px rgba(192, 132, 252, 0.58);
  }
  .ps-lightbeam-ring {
    position: absolute;
    inset: 0;
    z-index: -2;
    border-radius: 999px;
    background: conic-gradient(
      from var(--ps-beam-angle),
      transparent 0%,
      #38bdf8 34%,
      #e0f2fe 48%,
      #a855f7 60%,
      transparent 74%,
      transparent 100%
    );
    animation: psWinterBeamSpin 2.4s linear infinite;
  }
  .ps-lightbeam-btn-secondary .ps-lightbeam-ring {
    background: conic-gradient(
      from var(--ps-beam-angle),
      transparent 0%,
      #818cf8 34%,
      #e0f2fe 48%,
      #38bdf8 62%,
      transparent 76%,
      transparent 100%
    );
  }
  .ps-lightbeam-core {
    position: absolute;
    inset: 2px;
    z-index: -1;
    border-radius: 999px;
    background: linear-gradient(135deg, #0b1324 0%, #152542 100%);
  }
  .ps-lightbeam-shine {
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: 999px;
    background: radial-gradient(circle at 50% 0%, rgba(186, 230, 253, 0.28) 0%, transparent 62%);
    opacity: 0;
    transition: opacity 240ms ease;
  }
  .ps-lightbeam-btn:hover .ps-lightbeam-shine,
  .ps-lightbeam-btn.ps-hover-active .ps-lightbeam-shine {
    opacity: 1;
  }
  .ps-lightbeam-label {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  @media (max-height: 520px) {
    .ps-lightbeam-btn {
      min-height: 48px;
      padding: 10px 22px;
      font-size: 14px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ps-lightbeam-ring {
      animation: none;
      --ps-beam-angle: 45deg;
    }
    .ps-lightbeam-shine {
      transition: none;
    }
  }
`;

export function bindLightBeamButtons(root: HTMLElement): MotionWidgetController {
  const scope = new MotionScope();
  const reduced = isReducedMotionPreferred();
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('button.ps-lightbeam-btn'));

  for (const btn of buttons) {
    scope.trackTarget(btn);
    scope.on(btn, 'pointerenter', () => {
      if (reduced) return;
      gsap.to(btn, { scale: 1.03, duration: 0.2, ease: 'power2.out', overwrite: 'auto' });
    });
    scope.on(btn, 'pointerleave', () => {
      if (reduced) return;
      gsap.to(btn, { scale: 1, duration: 0.22, ease: 'power2.out', overwrite: 'auto' });
    });
    scope.on(btn, 'pointerdown', () => {
      if (reduced) return;
      gsap.to(btn, { scale: 0.96, duration: 0.1, ease: 'power2.out', overwrite: 'auto' });
    });
    scope.on(btn, 'pointerup', () => {
      if (reduced) return;
      gsap.to(btn, { scale: 1.02, duration: 0.28, ease: 'elastic.out(1, 0.5)', overwrite: 'auto' });
    });
  }

  return {
    destroy() {
      scope.destroy();
    },
  };
}
