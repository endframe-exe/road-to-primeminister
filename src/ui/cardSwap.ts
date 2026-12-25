import gsap from 'gsap';
import { MotionScope, isReducedMotionPreferred, type MotionWidgetController } from './gsapMotion.ts';

export const CARD_SWAP_CSS = `
  .ps-cardswap-stage {
    position: relative;
    width: min(440px, 86vw);
    height: 290px;
    margin: 28px auto 14px auto;
    perspective: 1200px;
    cursor: pointer;
  }
  .ps-cardswap-stack {
    position: absolute;
    inset: 0;
    transform-style: preserve-3d;
  }
  .ps-swap-card {
    position: absolute;
    top: 50%;
    left: 50%;
    width: min(390px, 80vw);
    height: 260px;
    border-radius: 20px;
    border: 1px solid rgba(186, 230, 253, 0.34);
    background: linear-gradient(160deg, rgba(15, 23, 42, 0.94), rgba(22, 42, 74, 0.94));
    box-shadow: 0 22px 46px rgba(2, 6, 23, 0.62);
    transform-style: preserve-3d;
    backface-visibility: hidden;
    will-change: transform;
    overflow: hidden;
    text-align: left;
  }
  .ps-swap-card-art {
    width: 100%;
    height: 146px;
    object-fit: cover;
    display: block;
    border-bottom: 1px solid rgba(186, 230, 253, 0.22);
  }
  .ps-swap-card-body {
    padding: 12px 16px;
  }
  .ps-swap-chip {
    font-size: 11px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #7dd3fc;
  }
  .ps-swap-title {
    margin: 4px 0 4px 0;
    font-size: 18px;
    font-weight: 800;
    color: #f8fafc;
  }
  .ps-swap-summary {
    margin: 0;
    font-size: 13px;
    line-height: 1.4;
    color: #cbd5e1;
  }
  @media (max-height: 520px) {
    .ps-cardswap-stage {
      height: 220px;
      margin: 16px auto 8px auto;
    }
    .ps-swap-card {
      height: 210px;
    }
    .ps-swap-card-art {
      height: 108px;
    }
  }
`;

export interface CardSwapOptions {
  cardDistance?: number;
  verticalDistance?: number;
  skewAmount?: number;
  onAdvance?: (frontCardIndex: number) => void;
}

interface SlotPose {
  x: number;
  y: number;
  z: number;
  zIndex: number;
}

function makeSlot(i: number, distX: number, distY: number, total: number): SlotPose {
  return {
    x: i * distX,
    y: -i * distY,
    z: -i * distX * 1.4,
    zIndex: total - i,
  };
}

/**
 * Port of CardSwap to vanilla TS + GSAP for Chapter Recaps.
 * Never spawns an endless setInterval timer; advances solely on user tap/click.
 */
export class CardSwapController implements MotionWidgetController {
  private readonly scope = new MotionScope();
  private readonly cards: HTMLElement[];
  private readonly cardDistance: number;
  private readonly verticalDistance: number;
  private readonly skewAmount: number;
  private readonly reducedMotion: boolean;
  private readonly onAdvance?: (frontCardIndex: number) => void;

  private order: number[];
  private activeTimeline: gsap.core.Timeline | null = null;

  constructor(stageEl: HTMLElement, options?: CardSwapOptions) {
    this.cardDistance = options?.cardDistance ?? 28;
    this.verticalDistance = options?.verticalDistance ?? 22;
    this.skewAmount = options?.skewAmount ?? 4;
    this.reducedMotion = isReducedMotionPreferred();
    this.onAdvance = options?.onAdvance;

    this.cards = Array.from(stageEl.querySelectorAll<HTMLElement>('.ps-swap-card'));
    this.order = this.cards.map((_, i) => i);

    for (const card of this.cards) {
      this.scope.trackTarget(card);
    }

    this.layoutImmediate();

    this.scope.on(stageEl, 'click', () => {
      this.advance();
    });
  }

  getFrontCardIndex(): number {
    return this.order[0] ?? 0;
  }

  private layoutImmediate(): void {
    const total = this.cards.length;
    this.order.forEach((cardIdx, slotIdx) => {
      const el = this.cards[cardIdx];
      if (!el) return;
      const slot = makeSlot(slotIdx, this.cardDistance, this.verticalDistance, total);
      gsap.set(el, {
        x: slot.x,
        y: slot.y,
        z: slot.z,
        xPercent: -50,
        yPercent: -50,
        skewY: this.skewAmount,
        transformOrigin: 'center center',
        zIndex: slot.zIndex,
        force3D: true,
      });
    });
  }

  advance(): number {
    if (this.scope.isDisposed || this.order.length < 2) {
      return this.getFrontCardIndex();
    }

    // Complete any in-flight swap before starting the next tap transition cleanly.
    if (this.activeTimeline && this.activeTimeline.isActive()) {
      this.activeTimeline.progress(1);
    }

    const [front, ...rest] = this.order;
    if (front === undefined) return 0;

    this.order = [...rest, front];
    const elFront = this.cards[front];
    const total = this.cards.length;

    if (this.reducedMotion || !elFront) {
      this.layoutImmediate();
      const nextFront = this.getFrontCardIndex();
      this.onAdvance?.(nextFront);
      return nextFront;
    }

    const tl = gsap.timeline();
    this.activeTimeline = this.scope.trackTimeline(tl);

    tl.to(elFront, {
      y: '+=240',
      opacity: 0.72,
      duration: 0.34,
      ease: 'power2.in',
    });

    tl.addLabel('promote', '-=0.2');
    rest.forEach((idx, slotIdx) => {
      const el = this.cards[idx];
      if (!el) return;
      const slot = makeSlot(slotIdx, this.cardDistance, this.verticalDistance, total);
      tl.set(el, { zIndex: slot.zIndex }, 'promote');
      tl.to(
        el,
        {
          x: slot.x,
          y: slot.y,
          z: slot.z,
          duration: 0.45,
          ease: 'elastic.out(0.7, 0.85)',
        },
        `promote+=${slotIdx * 0.05}`,
      );
    });

    const backSlot = makeSlot(total - 1, this.cardDistance, this.verticalDistance, total);
    tl.addLabel('return', 'promote+=0.08');
    tl.set(elFront, { zIndex: backSlot.zIndex }, 'return');
    tl.to(
      elFront,
      {
        x: backSlot.x,
        y: backSlot.y,
        z: backSlot.z,
        opacity: 1,
        duration: 0.45,
        ease: 'elastic.out(0.7, 0.85)',
      },
      'return',
    );

    const nextFront = this.getFrontCardIndex();
    this.onAdvance?.(nextFront);
    return nextFront;
  }

  destroy(): void {
    this.activeTimeline = null;
    this.scope.destroy();
  }
}
