import { CONFIG } from '../config.ts';
import type { LetterboxRect } from './viewport.ts';

const UI_SNOW_COLS = 16;

export interface UiSnowSwipeEvent {
  x: number;
  y: number;
  cleared: number;
}

/**
 * Renders accumulated snow caps along visible buttons and panels onto the
 * dedicated `#ui-snow-canvas` overlay without mutating DOM layout. Supports
 * swiping away snow with the cursor and puffing snow off when a button is pressed.
 */
export class UiSnowOverlay {
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly depths = new WeakMap<HTMLElement, Float32Array>();

  constructor(canvas: HTMLCanvasElement | null) {
    this.ctx = canvas ? canvas.getContext('2d') : null;
  }

  puffElement(el: Element | null, rect: LetterboxRect): { x: number; y: number } | null {
    if (!(el instanceof HTMLElement)) return null;
    const cols = this.depths.get(el);
    if (cols) {
      cols.fill(0);
    }
    if (rect.width <= 0 || rect.height <= 0) return null;
    const box = el.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return null;
    return {
      x: ((box.left + box.width / 2 - rect.left) / rect.width) * CONFIG.display.logicalWidth,
      y: ((box.top - rect.top) / rect.height) * CONFIG.display.logicalHeight,
    };
  }

  update(params: {
    uiLayer: HTMLElement;
    rect: LetterboxRect;
    dtSeconds: number;
    snowEnabled: boolean;
    reducedMotion: boolean;
    cursorX: number;
    cursorY: number;
    cursorSpeed: number;
  }): UiSnowSwipeEvent | null {
    const ctx = this.ctx;
    if (!ctx) return null;

    const w = CONFIG.display.logicalWidth;
    const h = CONFIG.display.logicalHeight;
    ctx.clearRect(0, 0, w, h);

    if (!params.snowEnabled || params.rect.width <= 0 || params.rect.height <= 0) {
      return null;
    }

    const targets = params.uiLayer.querySelectorAll<HTMLElement>(
      '.ps-panel, button.ps-btn:not(.ps-btn-compact), button.ps-level-card',
    );
    const scaleX = w / params.rect.width;
    const scaleY = h / params.rect.height;
    const canBrush = params.cursorSpeed >= CONFIG.winter.brushMinSpeed;
    const brushR = CONFIG.winter.brushRadius;

    let swipeCleared = 0;

    ctx.save();
    for (const el of targets) {
      const box = el.getBoundingClientRect();
      if (box.width <= 12 || box.height <= 12 || el.offsetParent === null) continue;

      const isPanel = el.classList.contains('ps-panel');
      let cols = this.depths.get(el);
      if (!cols) {
        cols = new Float32Array(UI_SNOW_COLS);
        const initBase = params.reducedMotion ? 5 : 4;
        for (let i = 0; i < UI_SNOW_COLS; i++) {
          const mound = Math.sin((i / (UI_SNOW_COLS - 1)) * Math.PI);
          cols[i] = initBase * (0.25 + 0.75 * mound);
        }
        this.depths.set(el, cols);
      }

      const cornerInset = isPanel ? 22 : 16;
      const left = (box.left - params.rect.left) * scaleX + cornerInset;
      const right = (box.right - params.rect.left) * scaleX - cornerInset;
      const top = (box.top - params.rect.top) * scaleY + 1;
      const span = right - left;
      if (span <= 8 || top < 0 || top > h) continue;

      const colStep = span / (UI_SNOW_COLS - 1);
      const maxDepth = Math.min(
        CONFIG.winter.maxUiSnowDepth,
        isPanel ? CONFIG.winter.maxUiSnowDepth : CONFIG.winter.maxUiSnowDepth * 0.75,
      );

      for (let i = 0; i < UI_SNOW_COLS; i++) {
        if (!params.reducedMotion) {
          // Slightly thicker toward the center, gentle taper at corners
          const edgeFactor = Math.sin((i / (UI_SNOW_COLS - 1)) * Math.PI);
          const localMax = maxDepth * (0.2 + 0.8 * edgeFactor);
          cols[i] = Math.min(localMax, cols[i]! + CONFIG.winter.uiSnowAccumulationRate * params.dtSeconds);
        }

        if (canBrush) {
          const cx = left + i * colStep;
          const dist = Math.hypot(cx - params.cursorX, top - params.cursorY);
          if (dist <= brushR) {
            const removed = cols[i]! * 0.85;
            if (removed > 1) {
              swipeCleared += removed;
              cols[i] = Math.max(0, cols[i]! - removed);
            }
          }
        }
      }

      // Skip drawing if completely brushed away
      let peak = 0;
      for (let i = 0; i < UI_SNOW_COLS; i++) {
        if (cols[i]! > peak) peak = cols[i]!;
      }
      if (peak <= 0.6) continue;

      ctx.beginPath();
      ctx.moveTo(left, top + 2);
      for (let i = 0; i < UI_SNOW_COLS; i++) {
        const cx = left + i * colStep;
        ctx.lineTo(cx, top - cols[i]!);
      }
      ctx.lineTo(right, top + 2);
      ctx.closePath();
      ctx.fillStyle = 'rgba(248, 250, 252, 0.94)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.85)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    ctx.restore();

    return swipeCleared > 2.5
      ? { x: params.cursorX, y: params.cursorY, cleared: swipeCleared }
      : null;
  }
}
