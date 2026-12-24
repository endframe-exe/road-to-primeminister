import { CONFIG, type MaterialKind, type ProjectileKind } from '../config.ts';
import { validateLevelDefinition } from './levelSchema.ts';
import type { LevelBlockDef, LevelDefinition, LevelGloopDef, LevelTntDef } from './types.ts';

export function formatLocalDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function hashDateSeed(dateKey: string): number {
  let hash = 2166136261;
  for (let i = 0; i < dateKey.length; i++) {
    hash ^= dateKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = seed || 1;
  }

  next(): number {
    this.state = (1664525 * this.state + 1013904223) >>> 0;
    return this.state / 0xffffffff;
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length) % items.length]!;
  }
}

export function generateDailyChallengeLevel(dateKey = formatLocalDateKey()): LevelDefinition {
  const rng = new SeededRng(hashDateSeed(dateKey));
  const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;

  const materials: MaterialKind[] = ['wood', 'glass', 'stone'];
  const projectilesPool: ProjectileKind[] = ['plain', 'splitter', 'dart', 'bomb', 'boomer'];

  const blocks: LevelBlockDef[] = [];
  const gloops: LevelGloopDef[] = [];
  const tnts: LevelTntDef[] = [];

  const towerCount = 2 + Math.floor(rng.next() * 2); // 2 or 3 towers
  const baseX = 950;
  const towerSpacing = towerCount === 2 ? 240 : 185;

  for (let t = 0; t < towerCount; t++) {
    const cx = baseX + t * towerSpacing;
    const pillarMat = rng.pick(materials);
    const roofMat = rng.pick(['wood', 'glass'] as const);
    const pillarH = 105 + Math.floor(rng.next() * 30);
    const halfSpan = 56;

    blocks.push(
      { x: cx - halfSpan, y: groundTopY - pillarH / 2, width: 24, height: pillarH, material: pillarMat, angle: 0 },
      { x: cx + halfSpan, y: groundTopY - pillarH / 2, width: 24, height: pillarH, material: pillarMat, angle: 0 },
      { x: cx, y: groundTopY - pillarH - 11, width: halfSpan * 2 + 30, height: 22, material: roofMat, angle: 0 },
    );

    gloops.push({
      x: cx,
      y: groundTopY - CONFIG.gloop.radius,
      radius: CONFIG.gloop.radius,
    });

    if (rng.next() > 0.45) {
      tnts.push({
        x: cx,
        y: groundTopY - pillarH - 22 - CONFIG.tnt.size / 2,
        size: CONFIG.tnt.size,
      });
    } else if (t === 1) {
      gloops.push({
        x: cx,
        y: groundTopY - pillarH - 22 - CONFIG.gloop.radius,
        radius: CONFIG.gloop.radius,
      });
    }
  }

  const projectiles: ProjectileKind[] = [
    rng.pick(projectilesPool),
    rng.pick(['splitter', 'dart', 'bomb', 'boomer'] as const),
    rng.pick(projectilesPool),
    'plain',
  ];

  const raw: LevelDefinition = {
    id: `daily-${dateKey}`,
    name: `Daily Challenge (${dateKey})`,
    description: `Seeded daily puzzle for ${dateKey}.`,
    projectiles,
    blocks,
    gloops,
    tnts,
  };

  const validated = validateLevelDefinition(raw);
  if (!validated.valid || !validated.level) {
    throw new Error(`Generated invalid daily level: ${validated.errors.join('; ')}`);
  }
  return validated.level;
}
