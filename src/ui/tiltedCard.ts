import gsap from 'gsap';
import { MotionScope, isReducedMotionPreferred, type MotionWidgetController } from './gsapMotion.ts';

export const TILTED_CARD_CSS = `
  .ps-tilt-card {
    perspective: 800px;
    transform-style: preserve-3d;
    position: relative;
  }
  .ps-tilt-inner {
    transform-style: preserve-3d;
    will-change: transform;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: 5px;
    position: relative;
  }
  .ps-tilt-overlay {
    transform: translateZ(26px);
    transform-style: preserve-3d;
  }
  .ps-tilt-glare {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    pointer-events: none;
    background: radial-gradient(circle at var(--gx, 50%) var(--gy, 50%), rgba(186, 230, 253, 0.24), transparent 62%);
    opacity: 0;
    transition: opacity 180ms ease;
    z-index: 2;
  }
  .ps-tilt-card:hover .ps-tilt-glare,
  .ps-tilt-card.ps-hover-active .ps-tilt-glare,
  .ps-tilt-card.ps-tilt-active .ps-tilt-glare {
    opacity: 1;
  }
  .ps-tilt-tooltip {
    pointer-events: none;
    position: absolute;
    left: 0;
    top: 0;
    z-index: 5;
    padding: 4px 10px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.94);
    border: 1px solid rgba(125, 211, 252, 0.5);
    color: #e0f2fe;
    font-size: 11px;
    font-weight: 700;
    white-space: nowrap;
    opacity: 0;
    box-shadow: 0 8px 18px rgba(2, 6, 23, 0.45);
  }
  .ps-gallery-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 14px;
    margin: 12px 0 6px 0;
  }
  @media (max-width: 780px) {
    .ps-gallery-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .ps-gallery-card {
    background: linear-gradient(155deg, rgba(15, 23, 42, 0.86), rgba(30, 58, 95, 0.72));
    border: 1px solid rgba(186, 230, 253, 0.25);
    border-radius: 18px;
    padding: 10px;
    color: #f8fafc;
    min-height: 215px;
    text-align: left;
    cursor: pointer;
    overflow: visible;
    box-shadow: 0 12px 28px rgba(2, 6, 23, 0.45);
  }
  .ps-gallery-art {
    width: 100%;
    height: 112px;
    object-fit: cover;
    border-radius: 12px;
    border: 1px solid rgba(186, 230, 253, 0.28);
    display: block;
    background: #0f172a;
  }
  .ps-gallery-badge {
    display: inline-block;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 800;
    background: rgba(15, 23, 42, 0.72);
    border: 1px solid rgba(186, 230, 253, 0.35);
    color: #e0f2fe;
  }
  @media (prefers-reduced-motion: reduce) {
    .ps-tilt-glare {
      transition: none;
    }
  }
`;

export interface TiltedCardOptions {
  rotateAmplitude?: number;
  scaleOnHover?: number;
  isTouchDevice?: boolean;
}

interface CardSlot {
  card: HTMLElement;
  inner: HTMLElement;
  tooltip: HTMLElement | null;
  lastY: number;
  active: boolean;
}

/**
 * Port of TiltedCard to vanilla TS + GSAP.
 * Tilts smoothly from mouse hover or hand cursor coordinates and resets cleanly on leave/destroy.
 */
export class TiltedCardGroupController implements MotionWidgetController {
  private readonly scope = new MotionScope();
  private readonly cards: CardSlot[] = [];
  private readonly rotateAmplitude: number;
  private readonly scaleOnHover: number;
  private readonly isTouchDevice: boolean;
  private readonly reducedMotion: boolean;
  private mouseActiveCard: CardSlot | null = null;

  constructor(containerEl: HTMLElement, options?: TiltedCardOptions) {
    this.rotateAmplitude = options?.rotateAmplitude ?? 13;
    this.scaleOnHover = options?.scaleOnHover ?? 1.06;
    this.isTouchDevice = Boolean(options?.isTouchDevice);
    this.reducedMotion = isReducedMotionPreferred();

    const els = Array.from(containerEl.querySelectorAll<HTMLElement>('.ps-tilt-card'));
    for (const card of els) {
      if ((card as HTMLButtonElement).disabled) continue;
      const inner = card.querySelector<HTMLElement>('.ps-tilt-inner') ?? card;
      const tooltip = card.querySelector<HTMLElement>('.ps-tilt-tooltip');
      this.scope.trackTarget(inner);
      if (tooltip) this.scope.trackTarget(tooltip);
      const slot: CardSlot = { card, inner, tooltip, lastY: 0, active: false };
      this.cards.push(slot);
      this.bindCard(slot);
    }
  }

  private bindCard(slot: CardSlot): void {
    if (this.isTouchDevice || this.reducedMotion) {
      return;
    }

    this.scope.on(slot.card, 'pointerenter', (ev) => {
      if ((ev as PointerEvent).pointerType === 'touch') return;
      this.mouseActiveCard = slot;
      this.setSlotTilt(slot, (ev as PointerEvent).clientX, (ev as PointerEvent).clientY);
    });

    this.scope.on(slot.card, 'pointermove', (ev) => {
      if ((ev as PointerEvent).pointerType === 'touch') return;
      this.mouseActiveCard = slot;
      this.setSlotTilt(slot, (ev as PointerEvent).clientX, (ev as PointerEvent).clientY);
    });

    this.scope.on(slot.card, 'pointerleave', () => {
      if (this.mouseActiveCard === slot) {
        this.mouseActiveCard = null;
      }
      this.resetSlot(slot);
    });
  }

  updateCursor(clientX: number | null, clientY: number | null, isHandCursor = false): void {
    if (this.scope.isDisposed || this.isTouchDevice || this.reducedMotion) return;
    if (this.mouseActiveCard && !isHandCursor) return;

    for (const slot of this.cards) {
      if (clientX === null || clientY === null) {
        if (slot.active) this.resetSlot(slot);
        continue;
      }
      const rect = slot.card.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const inside =
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom;
      if (inside) {
        this.setSlotTilt(slot, clientX, clientY);
      } else if (slot.active) {
        this.resetSlot(slot);
      }
    }
  }

  private setSlotTilt(slot: CardSlot, clientX: number, clientY: number): void {
    const rect = slot.card.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    const offsetX = relX - rect.width / 2;
    const offsetY = relY - rect.height / 2;

    const rotateX = (offsetY / (rect.height / 2)) * -this.rotateAmplitude;
    const rotateY = (offsetX / (rect.width / 2)) * this.rotateAmplitude;
    const gx = Math.max(0, Math.min(100, (relX / rect.width) * 100));
    const gy = Math.max(0, Math.min(100, (relY / rect.height) * 100));

    slot.active = true;
    slot.card.classList.add('ps-tilt-active');
    slot.card.style.setProperty('--gx', `${gx.toFixed(1)}%`);
    slot.card.style.setProperty('--gy', `${gy.toFixed(1)}%`);

    gsap.to(slot.inner, {
      rotateX,
      rotateY,
      scale: this.scaleOnHover,
      duration: 0.28,
      ease: 'power3.out',
      transformPerspective: 800,
      overwrite: 'auto',
    });

    if (slot.tooltip) {
      const velocityY = offsetY - slot.lastY;
      slot.lastY = offsetY;
      gsap.to(slot.tooltip, {
        x: relX + 10,
        y: relY - 26,
        rotate: Math.max(-14, Math.min(14, -velocityY * 0.5)),
        opacity: 1,
        duration: 0.16,
        ease: 'power2.out',
        overwrite: 'auto',
      });
    }
  }

  private resetSlot(slot: CardSlot): void {
    slot.active = false;
    slot.lastY = 0;
    slot.card.classList.remove('ps-tilt-active');
    gsap.to(slot.inner, {
      rotateX: 0,
      rotateY: 0,
      scale: 1,
      duration: 0.35,
      ease: 'power3.out',
      overwrite: 'auto',
    });
    if (slot.tooltip) {
      gsap.to(slot.tooltip, {
        opacity: 0,
        rotate: 0,
        duration: 0.16,
        ease: 'power2.out',
        overwrite: 'auto',
      });
    }
  }

  destroy(): void {
    for (const slot of this.cards) {
      slot.card.classList.remove('ps-tilt-active');
    }
    this.scope.destroy();
  }
}
