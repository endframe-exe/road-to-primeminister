import type { MaterialKind, ProjectileKind } from '../config.ts';

export type SilhouetteMount = 'head' | 'leftShoulder' | 'rightShoulder' | 'overheadDrop';

export interface ShoulderBlockSpec {
  id: string;
  mount: SilhouetteMount;
  offsetX: number;
  offsetY: number; // Distance ABOVE the mount surface (for blocks/gloops) or drop height
  width: number;
  height: number;
  material: MaterialKind;
  hazard?: boolean;
}

export interface ShoulderGloopSpec {
  id: string;
  mount: SilhouetteMount;
  offsetX: number;
  offsetY: number;
  radius?: number;
}

export interface ShoulderTntSpec {
  id: string;
  mount: SilhouetteMount;
  offsetX: number;
  offsetY: number;
  size?: number;
}

export interface ShouldersLevelDef {
  id: string;
  name: string;
  description: string;
  projectiles: ProjectileKind[];
  blocks: ShoulderBlockSpec[];
  gloops: ShoulderGloopSpec[];
  tnts: ShoulderTntSpec[];
  starThresholds: [number, number, number];
}

export const SHOULDERS_LEVELS: readonly ShouldersLevelDef[] = [
  {
    id: 'shoulders-01',
    name: 'Crown Balance',
    description: 'Hold still for 3s to balance a tiny Gloop shrine on your head, then knock it off!',
    projectiles: ['plain', 'plain', 'plain'],
    blocks: [
      { id: 'sh1-b1', mount: 'head', offsetX: -34, offsetY: 22, width: 18, height: 44, material: 'wood' },
      { id: 'sh1-b2', mount: 'head', offsetX: 34, offsetY: 22, width: 18, height: 44, material: 'wood' },
      { id: 'sh1-b3', mount: 'head', offsetX: 0, offsetY: 53, width: 98, height: 16, material: 'glass' },
    ],
    gloops: [
      { id: 'sh1-g1', mount: 'head', offsetX: 0, offsetY: 22, radius: 20 },
    ],
    tnts: [],
    starThresholds: [800, 1400, 2200],
  },
  {
    id: 'shoulders-02',
    name: 'Twin Epaulets',
    description: 'Two miniature towers perch on your shoulders. Knock both down cleanly!',
    projectiles: ['splitter', 'plain', 'plain'],
    blocks: [
      { id: 'sh2-l1', mount: 'leftShoulder', offsetX: -26, offsetY: 22, width: 16, height: 42, material: 'glass' },
      { id: 'sh2-l2', mount: 'leftShoulder', offsetX: 26, offsetY: 22, width: 16, height: 42, material: 'glass' },
      { id: 'sh2-l3', mount: 'leftShoulder', offsetX: 0, offsetY: 51, width: 80, height: 14, material: 'wood' },
      { id: 'sh2-r1', mount: 'rightShoulder', offsetX: -26, offsetY: 22, width: 16, height: 42, material: 'glass' },
      { id: 'sh2-r2', mount: 'rightShoulder', offsetX: 26, offsetY: 22, width: 16, height: 42, material: 'glass' },
      { id: 'sh2-r3', mount: 'rightShoulder', offsetX: 0, offsetY: 51, width: 80, height: 14, material: 'wood' },
    ],
    gloops: [
      { id: 'sh2-g1', mount: 'leftShoulder', offsetX: 0, offsetY: 21, radius: 18 },
      { id: 'sh2-g2', mount: 'rightShoulder', offsetX: 0, offsetY: 21, radius: 18 },
    ],
    tnts: [],
    starThresholds: [1400, 2400, 3400],
  },
  {
    id: 'shoulders-03',
    name: 'Falling Rubble',
    description: 'Lean away to dodge falling sky blocks for +250 bonus points while clearing Gloops!',
    projectiles: ['plain', 'dart', 'plain'],
    blocks: [
      { id: 'sh3-h1', mount: 'head', offsetX: 0, offsetY: 12, width: 92, height: 18, material: 'wood' },
      { id: 'sh3-d1', mount: 'overheadDrop', offsetX: -125, offsetY: 165, width: 38, height: 38, material: 'stone', hazard: true },
      { id: 'sh3-d2', mount: 'overheadDrop', offsetX: 125, offsetY: 195, width: 38, height: 38, material: 'stone', hazard: true },
    ],
    gloops: [
      { id: 'sh3-g1', mount: 'head', offsetX: 0, offsetY: 42, radius: 20 },
      { id: 'sh3-g2', mount: 'leftShoulder', offsetX: 0, offsetY: 22, radius: 18 },
    ],
    tnts: [],
    starThresholds: [1500, 2600, 3600],
  },
  {
    id: 'shoulders-04',
    name: 'Gift on the Shoulder',
    description: 'Handle the festive TNT crate carefully or detonate it safely away from your crown!',
    projectiles: ['dart', 'plain', 'plain'],
    blocks: [
      { id: 'sh4-h1', mount: 'head', offsetX: -28, offsetY: 22, width: 16, height: 42, material: 'stone' },
      { id: 'sh4-h2', mount: 'head', offsetX: 28, offsetY: 22, width: 16, height: 42, material: 'stone' },
      { id: 'sh4-h3', mount: 'head', offsetX: 0, offsetY: 50, width: 84, height: 14, material: 'glass' },
      { id: 'sh4-d1', mount: 'overheadDrop', offsetX: 130, offsetY: 185, width: 36, height: 36, material: 'wood', hazard: true },
    ],
    gloops: [
      { id: 'sh4-g1', mount: 'head', offsetX: 0, offsetY: 20, radius: 18 },
      { id: 'sh4-g2', mount: 'rightShoulder', offsetX: 0, offsetY: 22, radius: 18 },
    ],
    tnts: [
      { id: 'sh4-t1', mount: 'leftShoulder', offsetX: 0, offsetY: 22, size: 38 },
    ],
    starThresholds: [1800, 2900, 4000],
  },
  {
    id: 'shoulders-05',
    name: 'Grand Shoulder Siege',
    description: 'Crown & both shoulders hold stacked targets under falling ice—balance, dodge, and strike!',
    projectiles: ['splitter', 'bomb', 'boomer', 'plain'],
    blocks: [
      { id: 'sh5-h1', mount: 'head', offsetX: 0, offsetY: 10, width: 96, height: 16, material: 'wood' },
      { id: 'sh5-l1', mount: 'leftShoulder', offsetX: -24, offsetY: 20, width: 14, height: 38, material: 'wood' },
      { id: 'sh5-l2', mount: 'leftShoulder', offsetX: 24, offsetY: 20, width: 14, height: 38, material: 'wood' },
      { id: 'sh5-l3', mount: 'leftShoulder', offsetX: 0, offsetY: 46, width: 72, height: 14, material: 'glass' },
      { id: 'sh5-r1', mount: 'rightShoulder', offsetX: 0, offsetY: 10, width: 74, height: 16, material: 'stone' },
      { id: 'sh5-d1', mount: 'overheadDrop', offsetX: -135, offsetY: 170, width: 36, height: 36, material: 'glass', hazard: true },
      { id: 'sh5-d2', mount: 'overheadDrop', offsetX: 135, offsetY: 205, width: 36, height: 36, material: 'stone', hazard: true },
    ],
    gloops: [
      { id: 'sh5-g1', mount: 'head', offsetX: 0, offsetY: 40, radius: 19 },
      { id: 'sh5-g2', mount: 'leftShoulder', offsetX: 0, offsetY: 19, radius: 17 },
      { id: 'sh5-g3', mount: 'rightShoulder', offsetX: 0, offsetY: 36, radius: 18 },
    ],
    tnts: [
      { id: 'sh5-t1', mount: 'head', offsetX: 0, offsetY: 72, size: 36 },
    ],
    starThresholds: [2400, 3800, 5200],
  },
];
