import { CONFIG, type MaterialKind, type ProjectileKind } from '../config.ts';
import type { LevelBlockDef, LevelDefinition, LevelGloopDef, LevelTntDef } from './types.ts';

const VALID_MATERIALS = new Set<MaterialKind>(['glass', 'wood', 'stone']);
const VALID_PROJECTILES = new Set<ProjectileKind>(['plain', 'splitter', 'dart', 'bomb', 'boomer']);

export interface LevelValidationResult {
  valid: boolean;
  errors: string[];
  level?: LevelDefinition;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function computeDefaultStarThresholds(level: LevelDefinition): [number, number, number] {
  const blockScore = level.blocks.reduce(
    (sum, block) => sum + CONFIG.materials[block.material].scoreValue,
    0,
  );
  const tntScore = level.tnts.length * CONFIG.tnt.scoreValue;
  const gloopScore = level.gloops.length * CONFIG.gloop.scoreValue;
  const unusedBonusMax = Math.max(0, level.projectiles.length - 1) * CONFIG.scoring.unusedProjectileBonus;

  const minOneStar = Math.max(500, Math.round(gloopScore * 0.8));
  const achievableMax = gloopScore + Math.round((blockScore + tntScore) * 0.75) + unusedBonusMax;
  const twoStar = Math.max(minOneStar + 300, Math.round(achievableMax * CONFIG.scoring.twoStarScoreRatio));
  const threeStar = Math.max(twoStar + 400, Math.round(achievableMax * CONFIG.scoring.threeStarScoreRatio));
  return [minOneStar, twoStar, threeStar];
}

export function validateLevelDefinition(raw: unknown): LevelValidationResult {
  const errors: string[] = [];

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { valid: false, errors: ['Level JSON must be an object.'] };
  }

  const obj = raw as Record<string, unknown>;
  const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;

  if (!isNonEmptyString(obj.id)) {
    errors.push('Missing or empty string field: id.');
  }
  if (!isNonEmptyString(obj.name)) {
    errors.push('Missing or empty string field: name.');
  }
  if (obj.description !== undefined && typeof obj.description !== 'string') {
    errors.push('Field description must be a string when provided.');
  }

  let slingshot: { x: number; y: number } | undefined;
  if (obj.slingshot !== undefined) {
    if (typeof obj.slingshot !== 'object' || obj.slingshot === null) {
      errors.push('Field slingshot must be an object with numeric x and y.');
    } else {
      const s = obj.slingshot as Record<string, unknown>;
      if (!isFiniteNumber(s.x) || !isFiniteNumber(s.y)) {
        errors.push('slingshot.x and slingshot.y must be finite numbers.');
      } else if (
        s.x < 80 ||
        s.x > CONFIG.display.logicalWidth - 200 ||
        s.y < 120 ||
        s.y > groundTopY - 40
      ) {
        errors.push('slingshot position is out of playable bounds.');
      } else {
        slingshot = { x: s.x, y: s.y };
      }
    }
  }

  const projectiles: ProjectileKind[] = [];
  if (!Array.isArray(obj.projectiles) || obj.projectiles.length === 0) {
    errors.push('projectiles must be a non-empty array.');
  } else {
    obj.projectiles.forEach((p, idx) => {
      if (typeof p !== 'string' || !VALID_PROJECTILES.has(p as ProjectileKind)) {
        errors.push(`projectiles[${idx}] has invalid projectile type: ${String(p)}.`);
      } else {
        projectiles.push(p as ProjectileKind);
      }
    });
  }

  const blocks: LevelBlockDef[] = [];
  if (!Array.isArray(obj.blocks)) {
    errors.push('blocks must be an array.');
  } else {
    obj.blocks.forEach((item, idx) => {
      if (typeof item !== 'object' || item === null) {
        errors.push(`blocks[${idx}] must be an object.`);
        return;
      }
      const b = item as Record<string, unknown>;
      if (!isFiniteNumber(b.x) || !isFiniteNumber(b.y)) {
        errors.push(`blocks[${idx}] must have finite x and y.`);
        return;
      }
      if (!isFiniteNumber(b.width) || b.width <= 4 || b.width > 600) {
        errors.push(`blocks[${idx}].width must be between 4 and 600.`);
        return;
      }
      if (!isFiniteNumber(b.height) || b.height <= 4 || b.height > 600) {
        errors.push(`blocks[${idx}].height must be between 4 and 600.`);
        return;
      }
      if (typeof b.material !== 'string' || !VALID_MATERIALS.has(b.material as MaterialKind)) {
        errors.push(`blocks[${idx}].material must be glass, wood, or stone.`);
        return;
      }
      if (b.angle !== undefined && !isFiniteNumber(b.angle)) {
        errors.push(`blocks[${idx}].angle must be a finite number.`);
        return;
      }
      if (b.x < 0 || b.x > CONFIG.display.logicalWidth || b.y < 0 || b.y > groundTopY) {
        errors.push(`blocks[${idx}] center (${b.x}, ${b.y}) is outside world bounds.`);
        return;
      }
      blocks.push({
        id: typeof b.id === 'string' ? b.id : undefined,
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        material: b.material as MaterialKind,
        angle: isFiniteNumber(b.angle) ? b.angle : 0,
      });
    });
  }

  const gloops: LevelGloopDef[] = [];
  if (!Array.isArray(obj.gloops) || obj.gloops.length === 0) {
    errors.push('gloops must be a non-empty array.');
  } else {
    obj.gloops.forEach((item, idx) => {
      if (typeof item !== 'object' || item === null) {
        errors.push(`gloops[${idx}] must be an object.`);
        return;
      }
      const g = item as Record<string, unknown>;
      if (!isFiniteNumber(g.x) || !isFiniteNumber(g.y)) {
        errors.push(`gloops[${idx}] must have finite x and y.`);
        return;
      }
      if (g.radius !== undefined && (!isFiniteNumber(g.radius) || g.radius < 10 || g.radius > 60)) {
        errors.push(`gloops[${idx}].radius must be between 10 and 60.`);
        return;
      }
      if (g.x < 0 || g.x > CONFIG.display.logicalWidth || g.y < 0 || g.y > groundTopY) {
        errors.push(`gloops[${idx}] (${g.x}, ${g.y}) is outside world bounds.`);
        return;
      }
      gloops.push({
        id: typeof g.id === 'string' ? g.id : undefined,
        x: g.x,
        y: g.y,
        radius: isFiniteNumber(g.radius) ? g.radius : CONFIG.gloop.radius,
      });
    });
  }

  const tnts: LevelTntDef[] = [];
  if (obj.tnts !== undefined) {
    if (!Array.isArray(obj.tnts)) {
      errors.push('tnts must be an array when provided.');
    } else {
      obj.tnts.forEach((item, idx) => {
        if (typeof item !== 'object' || item === null) {
          errors.push(`tnts[${idx}] must be an object.`);
          return;
        }
        const t = item as Record<string, unknown>;
        if (!isFiniteNumber(t.x) || !isFiniteNumber(t.y)) {
          errors.push(`tnts[${idx}] must have finite x and y.`);
          return;
        }
        if (t.size !== undefined && (!isFiniteNumber(t.size) || t.size < 20 || t.size > 100)) {
          errors.push(`tnts[${idx}].size must be between 20 and 100.`);
          return;
        }
        if (t.x < 0 || t.x > CONFIG.display.logicalWidth || t.y < 0 || t.y > groundTopY) {
          errors.push(`tnts[${idx}] (${t.x}, ${t.y}) is outside world bounds.`);
          return;
        }
        tnts.push({
          id: typeof t.id === 'string' ? t.id : undefined,
          x: t.x,
          y: t.y,
          size: isFiniteNumber(t.size) ? t.size : CONFIG.tnt.size,
        });
      });
    }
  }

  let starThresholds: [number, number, number] | undefined;
  if (obj.starThresholds !== undefined) {
    if (
      !Array.isArray(obj.starThresholds) ||
      obj.starThresholds.length !== 3 ||
      !obj.starThresholds.every(isFiniteNumber) ||
      obj.starThresholds[0]! > obj.starThresholds[1]! ||
      obj.starThresholds[1]! > obj.starThresholds[2]!
    ) {
      errors.push('starThresholds must be an ascending 3-number tuple.');
    } else {
      starThresholds = [obj.starThresholds[0]!, obj.starThresholds[1]!, obj.starThresholds[2]!];
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const level: LevelDefinition = {
    id: (obj.id as string).trim(),
    name: (obj.name as string).trim(),
    description: typeof obj.description === 'string' ? obj.description : '',
    slingshot,
    projectiles,
    blocks,
    gloops,
    tnts,
    starThresholds,
  };

  if (!level.starThresholds) {
    level.starThresholds = computeDefaultStarThresholds(level);
  }

  return { valid: true, errors: [], level };
}

export type Handedness = 'right' | 'left';
export type SlingshotHeight = 'low' | 'middle' | 'high';

/**
 * Applies handedness layout and slingshot height preset.
 * Right-handed mirrors the level so the slingshot sits on the right (matching the player's
 * right hand in mirrored webcam view) and structures sit on the left.
 */
export function mirrorLevelForHandedness(
  level: LevelDefinition,
  handedness: Handedness,
  slingshotHeight: SlingshotHeight = 'middle',
): LevelDefinition {
  const heightY = CONFIG.slingshot.heightPresets[slingshotHeight];
  const baseAnchorX = level.slingshot?.x ?? CONFIG.slingshot.anchorX;

  if (handedness === 'left') {
    return {
      ...level,
      slingshot: { x: baseAnchorX, y: heightY },
    };
  }

  const w = CONFIG.display.logicalWidth;
  return {
    ...level,
    slingshot: { x: w - baseAnchorX, y: heightY },
    blocks: level.blocks.map((b) => ({
      ...b,
      x: w - b.x,
      angle: b.angle ? -b.angle : 0,
    })),
    gloops: level.gloops.map((g) => ({
      ...g,
      x: w - g.x,
    })),
    tnts: level.tnts.map((t) => ({
      ...t,
      x: w - t.x,
    })),
  };
}
