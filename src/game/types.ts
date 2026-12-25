import type { FeatureFlags, MaterialKind, ProjectileKind } from '../config.ts';
import type { BossSnapshot } from './bossStateMachine.ts';
import type { ParticleSlot } from './particles.ts';
import type { SilhouetteAnchors, SilhouettePoint } from './silhouetteCollider.ts';
import type { SnowflakeSlot } from './winter.ts';

export type EntityKind =
  | 'ground'
  | 'wall'
  | 'block'
  | 'gloop'
  | 'tnt'
  | 'projectile'
  | 'sandbox_box'
  | 'boss_gloop'
  | 'snowball';

export interface BodyMeta {
  id: string;
  kind: EntityKind;
  material?: MaterialKind;
  projectileKind?: ProjectileKind;
  hp: number;
  maxHp: number;
  scoreValue: number;
  width?: number;
  height?: number;
  radius?: number;
  abilityUsed?: boolean;
  hitSomething?: boolean;
  fuseRemaining?: number;
  exploded?: boolean;
  squash?: number;
  dodgeCandidate?: boolean;
  dodgeRefX?: number;
  dodgeThresholdY?: number;
  hitSilhouette?: boolean;
  dodged?: boolean;
}

export interface LevelBlockDef {
  id?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  material: MaterialKind;
  angle?: number;
}

export interface LevelGloopDef {
  id?: string;
  x: number;
  y: number;
  radius?: number;
}

export interface LevelTntDef {
  id?: string;
  x: number;
  y: number;
  size?: number;
}

export interface LevelDefinition {
  id: string;
  name: string;
  description: string;
  slingshot?: {
    x: number;
    y: number;
  };
  projectiles: ProjectileKind[];
  blocks: LevelBlockDef[];
  gloops: LevelGloopDef[];
  tnts: LevelTntDef[];
  starThresholds?: [number, number, number];
}

export interface FloatingPopup {
  id: number;
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
}

export interface ExplosionEffect {
  x: number;
  y: number;
  radius: number;
  age: number;
  duration: number;
}

export interface TrajectoryPoint {
  x: number;
  y: number;
}

export interface SlingshotSnapshot {
  anchorX: number;
  anchorY: number;
  pouchX: number;
  pouchY: number;
  aiming: boolean;
  activeProjectileKind: ProjectileKind | null;
  previewPoints: TrajectoryPoint[];
}

export type GameMode = 'sandbox' | 'level' | 'shoulders' | 'boss' | 'build';
export type PlayStatus = 'playing' | 'won' | 'lost';

export interface ShouldersRenderState {
  phase: 'countdown' | 'active';
  countdownSeconds: number;
  contour: readonly SilhouettePoint[];
  anchors: SilhouetteAnchors;
  dodgeCount: number;
}

export interface PowerCooldownState {
  active: boolean;
  activeRemaining: number;
  activeDuration: number;
  cooldownRemaining: number;
  cooldownDuration: number;
  ringProgress: number;
}

export interface TwoHandRenderState {
  enabled: boolean;
  secondaryPresent: boolean;
  secondaryX: number;
  secondaryY: number;
  secondaryPinching: boolean;
  secondaryOpenPalm: boolean;
  shield: PowerCooldownState & { x: number; y: number; radius: number };
  wind: PowerCooldownState & { dir: -1 | 0 | 1 };
  freeze: PowerCooldownState & { nudgedBodyId: string | null; holdProgress: number };
}

export interface ChallengeShotRecord {
  dx: number;
  dy: number;
  abilityTick: number | null;
  waitTicks?: number;
  kind?: ProjectileKind;
}

export interface GhostProjectileSample {
  x: number;
  y: number;
  angle: number;
  kind: ProjectileKind;
  radius: number;
}

export interface GhostShotTimeline {
  frames: GhostProjectileSample[][];
}

export interface BuildModeRenderState {
  budgetUsed: number;
  budgetMax: number;
  blocksCount: number;
  maxBlocks: number;
  gloopsCount: number;
  maxGloops: number;
  heldBodyId: string | null;
  snapped: boolean;
  snapY: number | null;
  twoHandRotating: boolean;
  stable: boolean;
  stableTicks: number;
  stableRequiredTicks: number;
  validationErrors: string[];
}

export interface ShotHighlightSummary {
  shotIndex: number;
  destroyedCount: number;
  scoreDelta: number;
}

export interface GhostRenderState {
  targetScore: number;
  activeProjectiles: readonly GhostProjectileSample[];
  trailPoints: readonly TrajectoryPoint[];
}

export type CharacterMood = 'idle' | 'scared' | 'taunt' | 'defeated';

export type StoryEventType =
  | 'level_start'
  | 'miss'
  | 'near_miss'
  | 'combo'
  | 'last_shot'
  | 'win'
  | 'lose';

export interface GameStoryEvent {
  type: StoryEventType;
  levelId: string | null;
  ticksElapsed: number;
}

export interface RenderBodySnapshot {
  id: string;
  kind: EntityKind;
  material?: MaterialKind;
  projectileKind?: ProjectileKind;
  x: number;
  y: number;
  angle: number;
  width?: number;
  height?: number;
  radius?: number;
  hp: number;
  maxHp: number;
  fuseRemaining?: number;
  vx?: number;
  vy?: number;
  squash?: number;
  snowDepth?: number;
  mood?: CharacterMood;
}

export interface GameRenderState {
  mode: GameMode;
  status: PlayStatus;
  levelId: string | null;
  levelName: string;
  score: number;
  stars: number;
  starThresholds: [number, number, number];
  targetsLeft: number;
  totalTargets: number;
  projectileQueue: ProjectileKind[];
  activeHint: string | null;
  slingshot: SlingshotSnapshot;
  bodies: RenderBodySnapshot[];
  popups: readonly FloatingPopup[];
  explosions: readonly ExplosionEffect[];
  sandboxBoxSettled: boolean;
  ticksElapsed: number;
  particles: readonly ParticleSlot[];
  shakeOffsetX: number;
  shakeOffsetY: number;
  timeScale: number;
  reducedMotion: boolean;
  paused: boolean;
  shotPhase: 'ready' | 'flying';
  shotsCompleted: number;
  snowEnabled: boolean;
  features: FeatureFlags;
  snowflakes: readonly SnowflakeSlot[];
  groundSnowColumns: Float32Array;
  shoulders?: ShouldersRenderState;
  boss?: BossSnapshot;
  twoHand?: TwoHandRenderState;
  ghost?: GhostRenderState;
  lastShotSummary?: ShotHighlightSummary;
  build?: BuildModeRenderState;
  defeatedGloops?: ReadonlyArray<{ x: number; y: number; radius: number; age: number; duration: number }>;
  characterMoodSummary?: {
    gloop: CharacterMood;
    boss: CharacterMood;
    projectile: CharacterMood;
  };
}

export interface GameSoundHooks {
  onLaunch?(kind: ProjectileKind): void;
  onBandCreak?(pullRatio: number): void;
  onImpact?(material: MaterialKind | 'gloop' | 'tnt' | 'ground', intensity: number): void;
  onBlockBreak?(material: MaterialKind, x: number, y: number): void;
  onGloopDestroy?(x: number, y: number): void;
  onTntExplode?(x: number, y: number): void;
  onSnowCrunch?(intensity: number): void;
  onWinterBell?(pitchScale?: number): void;
}

export interface LevelProgressEntry {
  stars: number;
  bestScore: number;
  completed: boolean;
}

export type ProgressMap = Record<string, LevelProgressEntry>;
