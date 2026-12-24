import { CONFIG } from '../config.ts';

export interface LetterboxRect {
  left: number;
  top: number;
  width: number;
  height: number;
  scale: number;
}

export function computeLetterboxRect(
  viewportWidth: number,
  viewportHeight: number,
  logicalWidth = CONFIG.display.logicalWidth,
  logicalHeight = CONFIG.display.logicalHeight,
): LetterboxRect {
  if (viewportWidth <= 0 || viewportHeight <= 0) {
    return { left: 0, top: 0, width: logicalWidth, height: logicalHeight, scale: 1 };
  }

  const targetAspect = logicalWidth / logicalHeight;
  const viewportAspect = viewportWidth / viewportHeight;

  let width: number;
  let height: number;

  if (viewportAspect > targetAspect) {
    height = viewportHeight;
    width = height * targetAspect;
  } else {
    width = viewportWidth;
    height = width / targetAspect;
  }

  const left = (viewportWidth - width) / 2;
  const top = (viewportHeight - height) / 2;
  const scale = width / logicalWidth;

  return { left, top, width, height, scale };
}

export function clientToLogical(
  clientX: number,
  clientY: number,
  rect: Pick<LetterboxRect, 'left' | 'top' | 'width' | 'height'>,
  logicalWidth = CONFIG.display.logicalWidth,
  logicalHeight = CONFIG.display.logicalHeight,
): { x: number; y: number } {
  if (rect.width <= 0 || rect.height <= 0) {
    return { x: logicalWidth / 2, y: logicalHeight / 2 };
  }
  const nx = (clientX - rect.left) / rect.width;
  const ny = (clientY - rect.top) / rect.height;
  return {
    x: Math.max(0, Math.min(logicalWidth, nx * logicalWidth)),
    y: Math.max(0, Math.min(logicalHeight, ny * logicalHeight)),
  };
}
