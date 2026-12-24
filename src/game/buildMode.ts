import { CONFIG, type MaterialKind } from '../config.ts';

export type BuildPieceKind = 'glass' | 'wood-pillar' | 'wood-beam' | 'stone' | 'gloop' | 'tnt';

export interface BuildPieceSpec {
  pieceKind: BuildPieceKind;
  entityKind: 'block' | 'gloop' | 'tnt';
  material?: MaterialKind;
  width: number;
  height: number;
  radius?: number;
  cost: number;
  label: string;
}

export const BUILD_PIECE_SPECS: Record<BuildPieceKind, BuildPieceSpec> = {
  'wood-pillar': {
    pieceKind: 'wood-pillar',
    entityKind: 'block',
    material: 'wood',
    width: 24,
    height: 120,
    cost: CONFIG.build.costs.wood,
    label: 'Wood Pillar',
  },
  'wood-beam': {
    pieceKind: 'wood-beam',
    entityKind: 'block',
    material: 'wood',
    width: 150,
    height: 22,
    cost: CONFIG.build.costs.wood,
    label: 'Wood Beam',
  },
  glass: {
    pieceKind: 'glass',
    entityKind: 'block',
    material: 'glass',
    width: 24,
    height: 110,
    cost: CONFIG.build.costs.glass,
    label: 'Glass Pane',
  },
  stone: {
    pieceKind: 'stone',
    entityKind: 'block',
    material: 'stone',
    width: 64,
    height: 44,
    cost: CONFIG.build.costs.stone,
    label: 'Stone Block',
  },
  gloop: {
    pieceKind: 'gloop',
    entityKind: 'gloop',
    width: CONFIG.gloop.radius * 2,
    height: CONFIG.gloop.radius * 2,
    radius: CONFIG.gloop.radius,
    cost: CONFIG.build.costs.gloop,
    label: 'Gloop Target',
  },
  tnt: {
    pieceKind: 'tnt',
    entityKind: 'tnt',
    width: CONFIG.tnt.size,
    height: CONFIG.tnt.size,
    cost: CONFIG.build.costs.tnt,
    label: 'TNT Crate',
  },
};

export interface BudgetSummary {
  budgetUsed: number;
  budgetMax: number;
  blocksCount: number;
  maxBlocks: number;
  gloopsCount: number;
  maxGloops: number;
}

export function getCostForEntity(kind: 'block' | 'gloop' | 'tnt', material?: MaterialKind): number {
  if (kind === 'gloop') return CONFIG.build.costs.gloop;
  if (kind === 'tnt') return CONFIG.build.costs.tnt;
  return CONFIG.build.costs[material ?? 'wood'];
}

export function canAddBuildPiece(
  current: BudgetSummary,
  spec: BuildPieceSpec,
): { allowed: boolean; reason?: string } {
  if (current.budgetUsed + spec.cost > current.budgetMax) {
    return {
      allowed: false,
      reason: `Over budget (${current.budgetUsed + spec.cost} > ${current.budgetMax}).`,
    };
  }
  if (spec.entityKind === 'gloop') {
    if (current.gloopsCount >= current.maxGloops) {
      return {
        allowed: false,
        reason: `Gloop limit reached (${current.maxGloops} max).`,
      };
    }
  } else if (current.blocksCount >= current.maxBlocks) {
    return {
      allowed: false,
      reason: `Block limit reached (${current.maxBlocks} max).`,
    };
  }
  return { allowed: true };
}

export interface SnapSurface {
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
}

export interface SnapResult {
  x: number;
  y: number;
  snapped: boolean;
  surfaceY: number | null;
}

/** Computes world axis-aligned half-extents for a rotated rectangle or circle. */
export function computeRotatedHalfExtents(
  width: number,
  height: number,
  angleRad: number,
): { halfW: number; halfH: number } {
  const c = Math.abs(Math.cos(angleRad));
  const s = Math.abs(Math.sin(angleRad));
  return {
    halfW: (width * c + height * s) / 2,
    halfH: (width * s + height * c) / 2,
  };
}

/**
 * Snaps a held block or Gloop cleanly onto the ground or topmost overlapping block surface.
 */
export function computeSnapToSurface(
  candidate: {
    x: number;
    y: number;
    width: number;
    height: number;
    angle: number;
  },
  surfaces: readonly SnapSurface[],
  groundTopY: number,
): SnapResult {
  const ext = computeRotatedHalfExtents(candidate.width, candidate.height, candidate.angle);
  const heldBottom = candidate.y + ext.halfH;

  let bestX = Math.max(CONFIG.build.zoneMinX, Math.min(CONFIG.build.zoneMaxX, candidate.x));
  let bestY = candidate.y;
  let bestDist: number = CONFIG.build.snapThresholdPx;
  let snapped = false;
  let bestSurfaceY: number | null = null;

  // 1. Check ground surface (also clamp so piece never sinks under ground)
  const groundDist = Math.abs(heldBottom - groundTopY);
  if (heldBottom >= groundTopY - CONFIG.build.snapThresholdPx) {
    bestY = groundTopY - ext.halfH;
    bestDist = groundDist;
    snapped = true;
    bestSurfaceY = groundTopY;
  }

  // 2. Check top surfaces of existing blocks/tnts
  for (const s of surfaces) {
    const sExt = computeRotatedHalfExtents(s.width, s.height, s.angle);
    const xOverlap = Math.abs(bestX - s.x) <= ext.halfW + sExt.halfW - 4;
    if (!xOverlap) continue;

    const surfaceTop = s.y - sExt.halfH;
    const dist = Math.abs(heldBottom - surfaceTop);
    if (dist <= bestDist) {
      bestDist = dist;
      bestY = surfaceTop - ext.halfH;
      snapped = true;
      bestSurfaceY = surfaceTop;
      if (Math.abs(bestX - s.x) <= CONFIG.build.alignSnapPx) {
        bestX = s.x;
      }
    }
  }

  // Never permit center below ground floor
  bestY = Math.max(48, Math.min(groundTopY - ext.halfH, bestY));
  return {
    x: bestX,
    y: bestY,
    snapped,
    surfaceY: bestSurfaceY,
  };
}

export function normalizeAngleDiff(targetRad: number, baseRad: number): number {
  let diff = targetRad - baseRad;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export function applyBuildAngleSnap(angleRad: number): number {
  const step = (CONFIG.build.angleSnapDeg * Math.PI) / 180;
  const tol = (CONFIG.build.angleSnapToleranceDeg * Math.PI) / 180;
  const nearest = Math.round(angleRad / step) * step;
  return Math.abs(angleRad - nearest) <= tol ? nearest : angleRad;
}
