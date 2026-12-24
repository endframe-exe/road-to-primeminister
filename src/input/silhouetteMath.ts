import { CONFIG } from '../config.ts';
import { mirrorLandmarkX, type CoverCrop } from './pinchMath.ts';

/**
 * Samples a raw MediaPipe ImageSegmenter confidence mask into a logical
 * `gridCols x gridRows` Float32Array using the exact same mirror + cover-crop
 * transform used when drawing the webcam and mapping hand landmarks.
 */
export function sampleConfidenceMaskToGrid(
  floats: Float32Array,
  maskWidth: number,
  maskHeight: number,
  crop: CoverCrop,
  gridCols: number = CONFIG.segmentation.gridCols,
  gridRows: number = CONFIG.segmentation.gridRows,
  mirror: boolean = CONFIG.hand.mirrorVideo,
  outGrid: Float32Array = new Float32Array(gridCols * gridRows),
): Float32Array {
  if (maskWidth <= 0 || maskHeight <= 0 || floats.length < maskWidth * maskHeight) {
    outGrid.fill(0);
    return outGrid;
  }

  for (let row = 0; row < gridRows; row++) {
    const ny = (row + 0.5) / gridRows;
    const rawNormY = crop.srcY + ny * crop.srcH;
    const sy = Math.max(0, Math.min(maskHeight - 1, Math.floor(rawNormY * maskHeight)));
    const rowOffset = sy * maskWidth;
    const outRow = row * gridCols;

    for (let col = 0; col < gridCols; col++) {
      const nx = (col + 0.5) / gridCols;
      const croppedNormX = crop.srcX + nx * crop.srcW;
      const rawNormX = mirrorLandmarkX(croppedNormX, mirror);
      const sx = Math.max(0, Math.min(maskWidth - 1, Math.floor(rawNormX * maskWidth)));
      outGrid[outRow + col] = floats[rowOffset + sx] ?? 0;
    }
  }

  return outGrid;
}

/**
 * Generates a realistic synthetic person silhouette mask (head, neck, shoulders,
 * and torso) centered around logical `(centerX, centerY)` for headless/no-camera play.
 */
export function generateSyntheticSilhouetteMask(
  centerX: number,
  centerY: number,
  gridCols: number = CONFIG.segmentation.gridCols,
  gridRows: number = CONFIG.segmentation.gridRows,
  outGrid: Float32Array = new Float32Array(gridCols * gridRows),
): Float32Array {
  const w = CONFIG.display.logicalWidth;
  const h = CONFIG.display.logicalHeight;
  const headY = centerY - 125;
  const headRx = 62;
  const headRy = 76;
  const shoulderY = centerY - 12;
  const shoulderHalfW = 205;

  for (let row = 0; row < gridRows; row++) {
    const y = ((row + 0.5) / gridRows) * h;
    const outRow = row * gridCols;

    for (let col = 0; col < gridCols; col++) {
      const x = ((col + 0.5) / gridCols) * w;
      const dx = x - centerX;

      // Head ellipse
      const headDist = (dx * dx) / (headRx * headRx) + ((y - headY) * (y - headY)) / (headRy * headRy);
      // Neck bridge
      const inNeck = Math.abs(dx) <= 44 && y >= headY + 40 && y <= shoulderY + 24;
      // Shoulders + torso arch (broad flat-ish plateaus to balance small towers)
      const relShY = (y - shoulderY) / 195;
      const shoulderProfileY = shoulderY + Math.pow(Math.min(1, Math.abs(dx) / shoulderHalfW), 2.6) * 58;
      const inShoulders = Math.abs(dx) <= shoulderHalfW && y >= shoulderProfileY && relShY <= 1.9;

      outGrid[outRow + col] = headDist <= 1 || inNeck || inShoulders ? 0.92 : 0.02;
    }
  }

  return outGrid;
}
