import gsap from 'gsap';
import { MotionScope, isReducedMotionPreferred, type MotionWidgetController } from './gsapMotion.ts';

export const MAGNIFICATION_DOCK_CSS = `
  .ps-dock-shell {
    display: flex;
    align-items: flex-end;
    justify-content: center;
    min-height: 82px;
    padding-top: 18px;
  }
  .ps-dock-panel {
    display: inline-flex;
    align-items: flex-end;
    justify-content: center;
    flex-wrap: wrap;
    gap: 10px;
    padding: 8px 14px;
    border-radius: 26px;
    background: rgba(15, 23, 42, 0.72);
    border: 1px solid rgba(186, 230, 253, 0.26);
    backdrop-filter: blur(18px) saturate(150%);
    box-shadow: 0 16px 36px rgba(2, 6, 23, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.14);
  }
  .ps-dock-item {
    position: relative;
    width: 56px;
    height: 56px;
    min-width: 48px;
    min-height: 48px;
    padding: 0;
    border-radius: 999px;
    background: linear-gradient(145deg, rgba(30, 41, 59, 0.9), rgba(15, 23, 42, 0.95));
    border: 1px solid rgba(186, 230, 253, 0.28);
    color: #e0f2fe;
    cursor: pointer;
    pointer-events: auto;
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    box-shadow: 0 8px 18px rgba(2, 6, 23, 0.45);
    will-change: width, height, transform;
    flex-shrink: 0;
  }
  .ps-dock-item.ps-dock-active,
  .ps-dock-item.ps-hover-active,
  .ps-dock-item:focus-visible {
    border-color: rgba(125, 211, 252, 0.92);
    color: #ffffff;
    box-shadow: 0 10px 26px rgba(56, 189, 248, 0.42);
  }
  .ps-dock-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }
  .ps-dock-tooltip {
    position: absolute;
    top: -32px;
    left: 50%;
    transform: translateX(-50%);
    white-space: nowrap;
    padding: 4px 10px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.94);
    border: 1px solid rgba(125, 211, 252, 0.45);
    color: #e0f2fe;
    font-size: 12px;
    font-weight: 700;
    pointer-events: none;
    opacity: 0;
    box-shadow: 0 6px 16px rgba(2, 6, 23, 0.45);
  }
  @media (max-height: 520px) {
    .ps-dock-shell {
      min-height: 64px;
      padding-top: 8px;
    }
    .ps-dock-panel {
      gap: 8px;
      padding: 6px 10px;
      border-radius: 20px;
    }
    .ps-dock-item {
      width: 50px;
      height: 50px;
    }
  }
`;

export interface DockOptions {
  baseSize?: number;
  magnification?: number;
  distance?: number;
  isTouchDevice?: boolean;
}

/**
 * Port of MagnificationDock to vanilla TS + GSAP.
 * - Desktop & Hand cursor: fluid proximity magnification + floating frost tooltip.
 * - Touch phones: keeps fixed >=48px target sizes with crisp spring press bounce (no magnification).
 */
export class MagnificationDockController implements MotionWidgetController {
  private readonly scope = new MotionScope();
  private readonly panelEl: HTMLElement;
  private readonly items: Array<{ el: HTMLButtonElement; tooltip: HTMLElement | null }>;
  private readonly baseSize: number;
  private readonly magnification: number;
  private readonly distance: number;
  private readonly isTouchDevice: boolean;
  private readonly reducedMotion: boolean;
  private mouseControlling = false;

  constructor(panelEl: HTMLElement, options?: DockOptions) {
    this.panelEl = panelEl;
    this.isTouchDevice = Boolean(options?.isTouchDevice);
    this.reducedMotion = isReducedMotionPreferred();
    this.baseSize = options?.baseSize ?? (this.isTouchDevice ? 50 : 56);
    this.magnification = options?.magnification ?? 78;
    this.distance = options?.distance ?? 170;

    const btnEls = Array.from(panelEl.querySelectorAll<HTMLButtonElement>('button.ps-dock-item'));
    this.items = btnEls.map((el) => {
      const tooltip = el.querySelector<HTMLElement>('.ps-dock-tooltip');
      this.scope.trackTarget(el);
      if (tooltip) this.scope.trackTarget(tooltip);
      return { el, tooltip };
    });

    this.bindEvents();
  }

  private bindEvents(): void {
    if (!this.isTouchDevice && !this.reducedMotion) {
      this.scope.on(this.panelEl, 'mousemove', (ev) => {
        const me = ev as MouseEvent;
        this.mouseControlling = true;
        this.applyCursorMagnification(me.clientX, me.clientY);
      });
      this.scope.on(this.panelEl, 'mouseleave', () => {
        this.mouseControlling = false;
        this.resetMagnification();
      });
    }

    for (const item of this.items) {
      this.scope.on(item.el, 'pointerdown', (ev) => {
        const pe = ev as PointerEvent;
        if (this.reducedMotion) return;
        // Always provide tactile press bounce on touch (and subtle tap bounce on click).
        gsap.to(item.el, {
          scale: pe.pointerType === 'touch' || this.isTouchDevice ? 0.86 : 0.92,
          duration: 0.1,
          ease: 'power2.out',
          overwrite: 'auto',
        });
      });

      const bounceBack = () => {
        if (this.reducedMotion) return;
        gsap.to(item.el, {
          scale: 1,
          duration: 0.36,
          ease: 'elastic.out(1, 0.45)',
          overwrite: 'auto',
        });
      };
      this.scope.on(item.el, 'pointerup', bounceBack);
      this.scope.on(item.el, 'pointercancel', bounceBack);

      this.scope.on(item.el, 'focus', () => this.showTooltip(item.tooltip, true));
      this.scope.on(item.el, 'blur', () => this.showTooltip(item.tooltip, false));
    }
  }

  updateCursor(clientX: number | null, clientY: number | null, isHandCursor = false): void {
    if (this.scope.isDisposed || this.isTouchDevice || this.reducedMotion) {
      return;
    }
    if (this.mouseControlling && !isHandCursor) {
      return;
    }
    if (clientX === null || clientY === null) {
      if (!this.mouseControlling) {
        this.resetMagnification();
      }
      return;
    }

    const panelRect = this.panelEl.getBoundingClientRect();
    const withinVertical =
      clientY >= panelRect.top - 70 && clientY <= panelRect.bottom + 70;
    const withinHorizontal =
      clientX >= panelRect.left - this.distance && clientX <= panelRect.right + this.distance;

    if (!withinVertical || !withinHorizontal) {
      this.resetMagnification();
      return;
    }

    this.applyCursorMagnification(clientX, clientY);
  }

  private applyCursorMagnification(clientX: number, clientY: number): void {
    let closestIndex = -1;
    let closestDist = Infinity;

    this.items.forEach((item, idx) => {
      const rect = item.el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const dist = Math.hypot(dx, dy);

      if (dist < closestDist) {
        closestDist = dist;
        closestIndex = idx;
      }

      const t = Math.max(0, 1 - dist / this.distance);
      const smooth = Math.sin((t * Math.PI) / 2);
      const size = this.baseSize + (this.magnification - this.baseSize) * smooth;

      gsap.to(item.el, {
        width: size,
        height: size,
        duration: 0.22,
        ease: 'power3.out',
        overwrite: 'auto',
      });
    });

    this.items.forEach((item, idx) => {
      const active = idx === closestIndex && closestDist < this.distance * 0.55;
      this.showTooltip(item.tooltip, active);
    });
  }

  private resetMagnification(): void {
    for (const item of this.items) {
      gsap.to(item.el, {
        width: this.baseSize,
        height: this.baseSize,
        duration: 0.28,
        ease: 'power3.out',
        overwrite: 'auto',
      });
      this.showTooltip(item.tooltip, false);
    }
  }

  private showTooltip(tooltip: HTMLElement | null, visible: boolean): void {
    if (!tooltip) return;
    if (this.reducedMotion) {
      tooltip.style.opacity = visible ? '1' : '0';
      return;
    }
    gsap.to(tooltip, {
      opacity: visible ? 1 : 0,
      y: visible ? -6 : 0,
      duration: 0.16,
      ease: 'power2.out',
      overwrite: 'auto',
    });
  }

  destroy(): void {
    this.scope.destroy();
  }
}
