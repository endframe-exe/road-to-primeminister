import { Bodies, Body, Common, Composite, Engine, Events, type IEventCollision } from 'matter-js';
import { CONFIG, type FeatureFlags, type ProjectileKind } from '../config.ts';
import type { InputFrame } from '../input/InputSource.ts';
import { computeDefaultStarThresholds, validateLevelDefinition } from './levelSchema.ts';
import {
  BUILD_PIECE_SPECS,
  applyBuildAngleSnap,
  canAddBuildPiece,
  computeRotatedHalfExtents,
  computeSnapToSurface,
  getCostForEntity,
  normalizeAngleDiff,
  type BudgetSummary,
  type BuildPieceKind,
  type SnapSurface,
} from './buildMode.ts';
import { KingGloopStateMachine } from './bossStateMachine.ts';
import { ParticlePool, type ParticleKind } from './particles.ts';
import type { ShouldersLevelDef, SilhouetteMount } from './shouldersLevels.ts';
import { SilhouetteColliderSystem } from './silhouetteCollider.ts';
import { TwoHandPowerController } from './twoHandPowers.ts';
import { SnowPileSystem, SnowfallPool, type BlockSnowTarget } from './winter.ts';
import type {
  BodyMeta,
  ChallengeShotRecord,
  CharacterMood,
  ExplosionEffect,
  FloatingPopup,
  GameMode,
  GameRenderState,
  GameSoundHooks,
  GameStoryEvent,
  GhostProjectileSample,
  GhostShotTimeline,
  LevelDefinition,
  PlayStatus,
  RenderBodySnapshot,
  StoryEventType,
  TrajectoryPoint,
} from './types.ts';

interface AimSample {
  x: number;
  y: number;
  t: number;
}

const BODY_META_KEY = '__pinchSiegeMeta';

function attachMeta(body: Body, meta: BodyMeta): Body {
  (body as unknown as Record<string, unknown>)[BODY_META_KEY] = meta;
  return body;
}

function getMeta(body: Body): BodyMeta | undefined {
  return (body as unknown as Record<string, unknown>)[BODY_META_KEY] as BodyMeta | undefined;
}

export function computeTrajectoryPreview(
  startX: number,
  startY: number,
  vx: number,
  vy: number,
  frictionAir: number,
  steps = CONFIG.slingshot.previewSteps,
): TrajectoryPoint[] {
  const deltaMs = CONFIG.loop.fixedDt * 1000;
  const gravityAccelY = CONFIG.physics.gravityY * 0.001 * deltaMs * deltaMs;
  const damping = 1 - frictionAir;

  let x = startX;
  let y = startY;
  let cvx = vx;
  let cvy = vy;

  const points: TrajectoryPoint[] = [];
  for (let i = 0; i < steps; i++) {
    cvx = cvx * damping;
    cvy = cvy * damping + gravityAccelY;
    x += cvx;
    y += cvy;
    points.push({ x, y });
  }
  return points;
}

export class GameSimulation {
  private engine: Engine;
  private accumulatorSeconds = 0;
  private ticksElapsed = 0;

  private mode: GameMode = 'sandbox';
  private status: PlayStatus = 'playing';
  private levelId: string | null = null;
  private levelName = 'Physics Sandbox';
  private starThresholds: [number, number, number] = [1000, 2000, 3000];

  private score = 0;
  private totalTargets = 0;
  private projectileQueue: ProjectileKind[] = [];
  private activeProjectiles: Body[] = [];
  private shotPhase: 'ready' | 'flying' = 'ready';
  private shotElapsedSeconds = 0;
  private settleSeconds = 0;

  private anchorX: number = CONFIG.slingshot.anchorX;
  private anchorY: number = CONFIG.slingshot.anchorY;
  private aiming = false;
  private grabOriginX: number = CONFIG.slingshot.anchorX;
  private grabOriginY: number = CONFIG.slingshot.anchorY;
  private pouchX: number = CONFIG.slingshot.anchorX;
  private pouchY: number = CONFIG.slingshot.anchorY;
  private prevPinching = false;
  private aimBuffer: AimSample[] = [];
  private seenProjectileHints = new Set<ProjectileKind>();
  private activeHint: string | null = null;

  private popups: FloatingPopup[] = [];
  private explosions: ExplosionEffect[] = [];
  private nextPopupId = 1;
  private nextEntityId = 1;

  private sandboxBox: Body | null = null;
  private sandboxBoxSettleTicks = 0;
  private sandboxBoxSettled = false;

  private pendingDestructionIds = new Set<number>();
  private soundHooks: GameSoundHooks;
  private readonly particles = new ParticlePool(CONFIG.effects.maxParticles);
  private readonly snowfall = new SnowfallPool(CONFIG.winter.snowfallCount);
  private readonly snowPiles = new SnowPileSystem(CONFIG.winter.groundColumns);
  private readonly silhouette = new SilhouetteColliderSystem();
  private readonly bossMachine = new KingGloopStateMachine();
  private readonly twoHandPowers = new TwoHandPowerController();
  private bossBody: Body | null = null;
  private heldBuildBodyId: string | null = null;
  private heldBuildOffsetX = 0;
  private heldBuildOffsetY = 0;
  private buildRotateRefAngle: number | null = null;
  private buildRotateBaseAngle = 0;
  private buildSnapPreview: { snapped: boolean; surfaceY: number | null } = {
    snapped: false,
    surfaceY: null,
  };
  private buildStableTicks = 0;
  private bossSnowballs: Array<{
    id: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
    deflected?: boolean;
  }> = [];
  private nextSnowballId = 1;
  private playerFaceTarget: { x: number; y: number } | null = null;
  private latestInputCursor: { x: number; y: number; confidence: number } = { x: 800, y: 450, confidence: 0 };
  private currentShotHitBoss = false;
  private shouldersPhase: 'countdown' | 'active' = 'countdown';
  private shouldersCountdown: number = CONFIG.segmentation.countdownSeconds;
  private pendingShouldersLevel: ShouldersLevelDef | null = null;
  private dodgeCount = 0;
  private featureFlags: FeatureFlags = { ...CONFIG.features };
  private snowEnabled: boolean = CONFIG.features.winterSnow;
  private shakeMagnitude = 0;
  private shakePhase = 0;
  private slowMoRemaining = 0;
  private slowMoTriggeredThisShot = false;
  private lastCreakPullDist = 0;
  private reducedMotion = false;
  private paused = false;
  private particleScale = 1;
  private snowQualityScale = 1;
  private shotsCompleted = 0;

  private seed = 1;
  private shotTicks = 0;
  private readyTicks = 0;
  private shotDestroyedCount = 0;
  private shotStartScore = 0;
  private lastShotSummary: { shotIndex: number; destroyedCount: number; scoreDelta: number } | null =
    null;
  private tauntTicksRemaining = 0;
  private shotDamagedGloop = false;
  private nearMissThisShot = false;
  private comboEmittedThisShot = false;
  private pendingStoryEvents: GameStoryEvent[] = [];
  private defeatedGloopFlashes: Array<{
    x: number;
    y: number;
    radius: number;
    age: number;
    duration: number;
  }> = [];
  private recordedShots: ChallengeShotRecord[] = [];
  private activeRecordedShotIdx = -1;
  private ghostTargetScore: number | null = null;
  private ghostShots: GhostShotTimeline[] = [];

  constructor(soundHooks: GameSoundHooks = {}) {
    this.soundHooks = soundHooks;
    this.engine = this.createEngine();
    this.loadSandbox();
  }

  setSoundHooks(hooks: GameSoundHooks): void {
    this.soundHooks = hooks;
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    if (reduced) {
      this.shakeMagnitude = 0;
      this.slowMoRemaining = 0;
    }
  }

  isReducedMotion(): boolean {
    return this.reducedMotion;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  isPaused(): boolean {
    return this.paused;
  }

  setSnowEnabled(enabled: boolean): void {
    this.snowEnabled = enabled;
    this.featureFlags = { ...this.featureFlags, winterSnow: enabled };
  }

  setParticleScale(scale: number): void {
    this.particleScale = Math.max(0.1, Math.min(1, Number.isFinite(scale) ? scale : 1));
  }

  setSnowQualityScale(scale: number): void {
    this.snowQualityScale = Math.max(0.1, Math.min(1, Number.isFinite(scale) ? scale : 1));
  }

  cancelAimDrag(): void {
    if (!this.aiming && !this.prevPinching) return;
    this.aiming = false;
    this.pouchX = this.anchorX;
    this.pouchY = this.anchorY;
    this.aimBuffer = [];
    this.prevPinching = false;
  }

  isSnowEnabled(): boolean {
    return this.snowEnabled;
  }

  setFeatureFlags(flags: FeatureFlags): void {
    this.featureFlags = { ...flags };
    this.snowEnabled = flags.winterSnow;
    if (!flags.screenEffects) {
      this.shakeMagnitude = 0;
      this.slowMoRemaining = 0;
    }
  }

  getFeatureFlags(): FeatureFlags {
    return { ...this.featureFlags };
  }

  spawnSnowPuff(x: number, y: number, count: number = CONFIG.winter.puffCountButton): void {
    if (!this.snowEnabled) return;
    const safeCount = this.scaleBurstCount(count, 2);
    this.particles.spawnBurst('snow', x, y, safeCount, 50, 210);
  }

  /**
   * Advances pooled snowfall, snow accumulation, and hand/cursor snow brushing.
   */
  stepSnowEffects(dtSeconds: number, cursorX?: number, cursorY?: number, cursorSpeed = 0): void {
    if (!this.snowEnabled) return;
    const clampedDt = Math.max(0, Math.min(CONFIG.loop.maxFrameDt, dtSeconds));
    if (this.paused) {
      this.particles.step(clampedDt);
    }

    const blocks = this.collectBlockSnowTargets();
    this.snowfall.step(
      clampedDt,
      this.reducedMotion,
      (x) => {
        this.snowPiles.accumulateGroundAt(x, 0.25);
      },
      this.snowQualityScale,
    );
    if (!this.reducedMotion) {
      this.snowPiles.accumulateBlocks(blocks, clampedDt);
    }

    if (cursorX !== undefined && cursorY !== undefined && cursorSpeed >= CONFIG.winter.brushMinSpeed) {
      const removed = this.snowPiles.brushSwipe(
        cursorX,
        cursorY,
        cursorSpeed,
        blocks,
        this.particles,
        this.reducedMotion,
      );
      if (removed > 0.4) {
        this.soundHooks.onSnowCrunch?.(Math.min(1, removed / 8));
      }
    }
  }

  /**
   * Captures the remaining blocks/Gloops/TNT and projectile queue as a LevelDefinition
   * so the last shot can be replayed into MediaRecorder on demand without recording continuously.
   */
  captureCurrentLevelSnapshot(): LevelDefinition {
    const blocks: LevelDefinition['blocks'] = [];
    const gloops: LevelDefinition['gloops'] = [];
    const tnts: LevelDefinition['tnts'] = [];

    for (const body of Composite.allBodies(this.engine.world)) {
      const meta = getMeta(body);
      if (!meta || body.isStatic) continue;
      if (meta.kind === 'block' && meta.material) {
        blocks.push({
          x: body.position.x,
          y: body.position.y,
          width: meta.width ?? 40,
          height: meta.height ?? 40,
          material: meta.material,
          angle: body.angle,
        });
      } else if (meta.kind === 'gloop') {
        gloops.push({
          x: body.position.x,
          y: body.position.y,
          radius: meta.radius ?? CONFIG.gloop.radius,
        });
      } else if (meta.kind === 'tnt') {
        tnts.push({
          x: body.position.x,
          y: body.position.y,
          size: meta.width ?? CONFIG.tnt.size,
        });
      }
    }

    return {
      id: this.levelId ?? 'snapshot',
      name: this.levelName,
      description: '',
      slingshot: { x: this.anchorX, y: this.anchorY },
      projectiles: [...this.projectileQueue],
      blocks,
      gloops,
      tnts,
      starThresholds: this.starThresholds,
    };
  }

  private createEngine(): Engine {
    const engine = Engine.create({
      gravity: {
        x: CONFIG.physics.gravityX,
        y: CONFIG.physics.gravityY,
        scale: 0.001,
      },
      velocityIterations: CONFIG.physics.velocityIterations,
      positionIterations: CONFIG.physics.positionIterations,
    });

    Events.on(engine, 'collisionStart', (event: IEventCollision<Engine>) => {
      this.handleCollisions(event);
    });

    return engine;
  }

  loadSandbox(): void {
    this.resetWorld();
    this.mode = 'sandbox';
    this.status = 'playing';
    this.levelId = 'sandbox';
    this.levelName = 'Physics Sandbox';
    this.projectileQueue = [];

    this.addStaticBoundaries();

    const box = Bodies.rectangle(
      CONFIG.demo.boxX,
      CONFIG.demo.boxY,
      CONFIG.demo.boxWidth,
      CONFIG.demo.boxHeight,
      {
        restitution: CONFIG.demo.boxRestitution,
        friction: CONFIG.demo.boxFriction,
        density: CONFIG.demo.boxDensity,
      },
    );
    attachMeta(box, {
      id: 'sandbox-box',
      kind: 'sandbox_box',
      hp: 999,
      maxHp: 999,
      scoreValue: 0,
      width: CONFIG.demo.boxWidth,
      height: CONFIG.demo.boxHeight,
    });
    Composite.add(this.engine.world, box);
    this.sandboxBox = box;
    this.sandboxBoxSettleTicks = 0;
    this.sandboxBoxSettled = false;
    this.snowPiles.reset();
  }

  loadLevel(level: LevelDefinition, options?: { seed?: number }): void {
    const chosenSeed = options?.seed !== undefined ? options.seed >>> 0 : (Date.now() >>> 0) || 1;
    this.resetWorld(chosenSeed);
    this.mode = 'level';
    this.status = 'playing';
    this.levelId = level.id;
    this.levelName = level.name;
    this.starThresholds = level.starThresholds ?? computeDefaultStarThresholds(level);

    this.anchorX = level.slingshot?.x ?? CONFIG.slingshot.anchorX;
    this.anchorY = level.slingshot?.y ?? CONFIG.slingshot.anchorY;
    this.pouchX = this.anchorX;
    this.pouchY = this.anchorY;

    this.projectileQueue = [...level.projectiles];
    this.totalTargets = level.gloops.length;
    this.updateHintForCurrentProjectile();

    this.addStaticBoundaries();

    for (const block of level.blocks) {
      this.addBlockBody(
        block.x,
        block.y,
        block.width,
        block.height,
        block.material,
        block.angle ?? 0,
        block.id,
      );
    }

    for (const gloop of level.gloops) {
      this.addGloopBody(gloop.x, gloop.y, gloop.radius ?? CONFIG.gloop.radius, gloop.id);
    }

    for (const tnt of level.tnts) {
      this.addTntBody(tnt.x, tnt.y, tnt.size ?? CONFIG.tnt.size, tnt.id);
    }

    this.emitStoryEvent('level_start');
  }

  consumeStoryEvents(): GameStoryEvent[] {
    if (this.pendingStoryEvents.length === 0) return [];
    const copy = this.pendingStoryEvents;
    this.pendingStoryEvents = [];
    return copy;
  }

  private emitStoryEvent(type: StoryEventType): void {
    this.pendingStoryEvents.push({
      type,
      levelId: this.levelId,
      ticksElapsed: this.ticksElapsed,
    });
  }

  loadShouldersLevel(level: ShouldersLevelDef, slingshotPos?: { x: number; y: number }): void {
    this.resetWorld();
    this.mode = 'shoulders';
    this.status = 'playing';
    this.levelId = level.id;
    this.levelName = level.name;
    this.starThresholds = level.starThresholds;
    this.pendingShouldersLevel = level;
    this.shouldersPhase = 'countdown';
    this.shouldersCountdown = CONFIG.segmentation.countdownSeconds;
    this.dodgeCount = 0;

    this.anchorX = slingshotPos?.x ?? CONFIG.slingshot.anchorX;
    this.anchorY = slingshotPos?.y ?? CONFIG.slingshot.anchorY;
    this.pouchX = this.anchorX;
    this.pouchY = this.anchorY;

    this.projectileQueue = [...level.projectiles];
    this.totalTargets = level.gloops.length;
    this.activeHint = 'Stand in camera view & hold still for 3 seconds!';

    this.addStaticBoundaries();
    this.silhouette.mountToWorld(this.engine.world);
  }

  updateSegmentationMask(rawGrid: Float32Array): void {
    this.silhouette.ingestMask(rawGrid);
  }

  setPlayerFaceTarget(x: number | null, y: number | null): void {
    if (x === null || y === null) {
      this.playerFaceTarget = null;
    } else {
      this.playerFaceTarget = { x, y };
    }
  }

  loadBossLevel(options?: { anchorX?: number; anchorY?: number; bossBaseX?: number }): void {
    this.resetWorld();
    this.mode = 'boss';
    this.status = 'playing';
    this.levelId = 'boss-king-gloop';
    this.levelName = 'Boss: King Gloop';
    this.starThresholds = [1800, 3400, 4800];

    this.anchorX = options?.anchorX ?? CONFIG.display.logicalWidth - CONFIG.slingshot.anchorX;
    this.anchorY = options?.anchorY ?? CONFIG.slingshot.anchorY;
    this.pouchX = this.anchorX;
    this.pouchY = this.anchorY;

    const bossX =
      options?.bossBaseX ??
      (this.anchorX >= CONFIG.display.logicalWidth / 2
        ? CONFIG.boss.baseX
        : CONFIG.display.logicalWidth - CONFIG.boss.baseX);
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;
    const bossY = groundTopY - CONFIG.boss.radius;
    const awayDir: -1 | 1 = bossX < this.anchorX ? -1 : 1;

    this.bossMachine.reset(bossX, bossY, awayDir);
    this.projectileQueue = [...CONFIG.boss.projectiles];
    this.totalTargets = 1;
    this.updateHintForCurrentProjectile();

    this.addStaticBoundaries();

    const bossBody = Bodies.circle(bossX, bossY, CONFIG.boss.radius, {
      isStatic: true,
      restitution: 0.35,
      friction: 0.6,
    });
    attachMeta(bossBody, {
      id: 'king-gloop',
      kind: 'boss_gloop',
      hp: CONFIG.boss.maxHp,
      maxHp: CONFIG.boss.maxHp,
      scoreValue: 2500,
      radius: CONFIG.boss.radius,
    });
    Composite.add(this.engine.world, bossBody);
    this.bossBody = bossBody;
  }

  private isPlayableMode(): boolean {
    return this.mode === 'level' || this.mode === 'shoulders' || this.mode === 'boss';
  }

  private resetWorld(seed = 1): void {
    this.seed = seed >>> 0 || 1;
    // Reset Matter.js global counters & LCG seed so identical seeded runs solve identically.
    const matterCommon = Common as unknown as { _nextId: number; _seed: number };
    matterCommon._nextId = 0;
    matterCommon._seed = (this.seed & 0x7fffffff) || 1;
    this.nextEntityId = 1;

    this.engine = this.createEngine();
    this.accumulatorSeconds = 0;
    this.ticksElapsed = 0;
    this.score = 0;
    this.totalTargets = 0;
    this.projectileQueue = [];
    this.activeProjectiles = [];
    this.shotPhase = 'ready';
    this.shotElapsedSeconds = 0;
    this.shotTicks = 0;
    this.readyTicks = 0;
    this.shotDestroyedCount = 0;
    this.shotStartScore = 0;
    this.lastShotSummary = null;
    this.tauntTicksRemaining = 0;
    this.shotDamagedGloop = false;
    this.nearMissThisShot = false;
    this.comboEmittedThisShot = false;
    this.pendingStoryEvents = [];
    this.defeatedGloopFlashes = [];
    this.recordedShots = [];
    this.activeRecordedShotIdx = -1;
    this.ghostTargetScore = null;
    this.ghostShots = [];
    this.settleSeconds = 0;
    this.aiming = false;
    this.prevPinching = false;
    this.aimBuffer = [];
    this.activeHint = null;
    this.popups = [];
    this.explosions = [];
    this.sandboxBox = null;
    this.sandboxBoxSettleTicks = 0;
    this.sandboxBoxSettled = false;
    this.pendingDestructionIds.clear();
    this.particles.clear();
    this.shakeMagnitude = 0;
    this.shakePhase = 0;
    this.slowMoRemaining = 0;
    this.slowMoTriggeredThisShot = false;
    this.lastCreakPullDist = 0;
    this.paused = false;
    this.shotsCompleted = 0;
    this.shouldersPhase = 'countdown';
    this.shouldersCountdown = CONFIG.segmentation.countdownSeconds;
    this.pendingShouldersLevel = null;
    this.dodgeCount = 0;
    this.bossBody = null;
    this.heldBuildBodyId = null;
    this.heldBuildOffsetX = 0;
    this.heldBuildOffsetY = 0;
    this.buildRotateRefAngle = null;
    this.buildRotateBaseAngle = 0;
    this.buildSnapPreview = { snapped: false, surfaceY: null };
    this.buildStableTicks = 0;
    this.bossSnowballs = [];
    this.nextSnowballId = 1;
    this.currentShotHitBoss = false;
    this.twoHandPowers.reset();
    this.silhouette.reset();
    this.snowPiles.reset();
  }

  private addStaticBoundaries(): void {
    const w = CONFIG.display.logicalWidth;
    const h = CONFIG.display.logicalHeight;
    const t = CONFIG.physics.boundaryThickness;

    const ground = Bodies.rectangle(w / 2, CONFIG.physics.groundCenterY, w + t * 2, CONFIG.physics.groundHeight, {
      isStatic: true,
      friction: 0.9,
      restitution: 0.05,
    });
    attachMeta(ground, {
      id: 'ground',
      kind: 'ground',
      hp: Infinity,
      maxHp: Infinity,
      scoreValue: 0,
      width: w + t * 2,
      height: CONFIG.physics.groundHeight,
    });

    const leftWall = Bodies.rectangle(-t / 2 - 80, h / 2, t, h * 3, { isStatic: true });
    attachMeta(leftWall, { id: 'wall-left', kind: 'wall', hp: Infinity, maxHp: Infinity, scoreValue: 0 });

    const rightWall = Bodies.rectangle(w + t / 2 + 80, h / 2, t, h * 3, { isStatic: true });
    attachMeta(rightWall, { id: 'wall-right', kind: 'wall', hp: Infinity, maxHp: Infinity, scoreValue: 0 });

    Composite.add(this.engine.world, [ground, leftWall, rightWall]);
  }

  /**
   * Advances simulation with fixed 1/60s accumulator independent of render FPS.
   * Returns number of physics ticks stepped in this call.
   */
  advance(dtSeconds: number, input?: InputFrame): number {
    if (this.paused) {
      return 0;
    }
    const clampedRealDt = Math.max(0, Math.min(CONFIG.loop.maxFrameDt, dtSeconds));

    if (this.slowMoRemaining > 0 && !this.reducedMotion) {
      this.slowMoRemaining = Math.max(0, this.slowMoRemaining - clampedRealDt);
    }

    const bossDefeating =
      this.mode === 'boss' && this.bossMachine.getSnapshot().phase === 'defeated';
    const twoHandEnabled = this.isPlayableMode() && this.featureFlags.twoHandPowers;

    if (input) {
      this.latestInputCursor = { x: input.x, y: input.y, confidence: input.confidence };
    }

    if (twoHandEnabled && this.status === 'playing') {
      const twoHandEvents = this.twoHandPowers.update(clampedRealDt, input?.secondary, true);
      if (twoHandEvents.shieldActivated) {
        this.soundHooks.onWinterBell?.(0.95);
      }
      if (twoHandEvents.windActivated) {
        this.soundHooks.onBandCreak?.(0.85);
      }
      if (twoHandEvents.freezeActivated) {
        this.soundHooks.onWinterBell?.(1.35);
        this.soundHooks.onSnowCrunch?.(0.7);
      }
    } else if (!twoHandEnabled) {
      this.twoHandPowers.reset();
    }

    const timeFrozen = twoHandEnabled && this.twoHandPowers.isFrozen();
    const activeTimeScale = timeFrozen
      ? 0
      : bossDefeating && !this.reducedMotion && this.featureFlags.screenEffects
        ? CONFIG.boss.defeatSlowMoScale
        : this.slowMoRemaining > 0 && !this.reducedMotion
          ? CONFIG.effects.slowMoScale
          : 1;

    // Step visual-only particles and screen shake at real frame rate (gently slowed when frozen)
    const visualScale = timeFrozen ? 0.1 : activeTimeScale;
    this.particles.step(clampedRealDt * visualScale);
    if (this.shakeMagnitude > 0) {
      this.shakePhase += clampedRealDt * 55;
      this.shakeMagnitude = Math.max(
        0,
        this.shakeMagnitude - CONFIG.effects.shakeDecayPerSecond * clampedRealDt,
      );
    }

    if (bossDefeating && this.status === 'playing') {
      if (this.bossMachine.stepDefeat(clampedRealDt)) {
        this.finishBossVictory();
        return 0;
      }
    }

    if (this.mode === 'build') {
      if (input) {
        this.processBuildInput(input);
      }
    } else if (input && this.isPlayableMode()) {
      this.processInput(input);
    }

    if (timeFrozen) {
      this.accumulatorSeconds = 0;
      this.stepFreezeNudge(input?.secondary);
      return 0;
    }

    this.accumulatorSeconds += clampedRealDt * activeTimeScale;

    let steps = 0;
    const fixedDt = CONFIG.loop.fixedDt;
    const fixedMs = fixedDt * 1000;

    while (
      this.accumulatorSeconds >= fixedDt - 1e-9 &&
      steps < CONFIG.loop.maxPhysicsStepsPerFrame
    ) {
      this.accumulatorSeconds = Math.max(0, this.accumulatorSeconds - fixedDt);
      this.applyActiveTwoHandForces();
      Engine.update(this.engine, fixedMs);
      this.ticksElapsed += 1;
      steps += 1;
      this.stepGameplay(fixedDt);
    }

    return steps;
  }

  /**
   * Programmatic launch helper used by headless solvability tests and scripted play.
   */
  launchWithVector(pullDx: number, pullDy: number): boolean {
    if (!this.isPlayableMode() || this.status !== 'playing' || this.shotPhase !== 'ready') {
      return false;
    }
    if (this.mode === 'shoulders' && this.shouldersPhase === 'countdown') {
      return false;
    }
    const kind = this.projectileQueue[0];
    if (!kind) {
      return false;
    }
    const dist = Math.hypot(pullDx, pullDy);
    if (dist < CONFIG.slingshot.minPull) {
      return false;
    }
    const clampedDist = Math.min(dist, CONFIG.slingshot.maxPull);
    const scale = clampedDist / dist;
    const cx = pullDx * scale;
    const cy = pullDy * scale;

    this.fireProjectile(kind, this.anchorX + cx, this.anchorY + cy, -cx, -cy);
    return true;
  }

  getSeed(): number {
    return this.seed;
  }

  getCurrentShotTicks(): number {
    return this.shotTicks;
  }

  getChallengeRunData(): {
    levelId: string | null;
    seed: number;
    score: number;
    shots: ChallengeShotRecord[];
  } {
    return {
      levelId: this.levelId,
      seed: this.seed,
      score: this.score,
      shots: this.recordedShots.map((s) => ({ ...s })),
    };
  }

  setGhostPlayback(targetScore: number | null, ghostShots: GhostShotTimeline[]): void {
    this.ghostTargetScore = targetScore;
    this.ghostShots = ghostShots;
  }

  sampleActiveProjectiles(): GhostProjectileSample[] {
    const out: GhostProjectileSample[] = [];
    for (const body of this.activeProjectiles) {
      const meta = getMeta(body);
      if (!meta || !meta.projectileKind) continue;
      out.push({
        x: body.position.x,
        y: body.position.y,
        angle: body.angle,
        kind: meta.projectileKind,
        radius: meta.radius ?? CONFIG.projectiles[meta.projectileKind].radius,
      });
    }
    return out;
  }

  triggerActiveAbility(onlyKind?: ProjectileKind): boolean {
    if (!this.isPlayableMode() || this.shotPhase !== 'flying') {
      return false;
    }
    let triggered = false;
    for (const proj of [...this.activeProjectiles]) {
      const meta = getMeta(proj);
      if (!meta || meta.abilityUsed) {
        continue;
      }
      if (onlyKind && meta.projectileKind !== onlyKind) {
        continue;
      }
      if (this.activateProjectileAbility(proj, meta)) {
        triggered = true;
      }
    }
    if (triggered && this.activeRecordedShotIdx >= 0) {
      const rec = this.recordedShots[this.activeRecordedShotIdx];
      if (rec && rec.abilityTick === null) {
        rec.abilityTick = this.shotTicks;
      }
    }
    return triggered;
  }

  /** Detonates only an un-triggered Bomb projectile in flight (used by optional Shout Bomb). */
  triggerBombAbility(): boolean {
    return this.triggerActiveAbility('bomb');
  }

  private processInput(input: InputFrame): void {
    if (this.status !== 'playing' || (this.mode === 'shoulders' && this.shouldersPhase === 'countdown')) {
      this.aiming = false;
      this.prevPinching = input.pinching;
      return;
    }

    const pinchStarted = !this.prevPinching && input.pinching;
    const pinchReleased = this.prevPinching && !input.pinching;

    if (this.shotPhase === 'ready' && this.projectileQueue.length > 0) {
      if (input.cancelled && this.aiming) {
        // Hand lost for >= 250ms: cancel drag cleanly without firing.
        this.aiming = false;
        this.pouchX = this.anchorX;
        this.pouchY = this.anchorY;
        this.aimBuffer = [];
        this.prevPinching = false;
        return;
      }

      if (!this.aiming && pinchStarted) {
        const halfW = CONFIG.display.logicalWidth / 2;
        const inSlingshotHalf = this.anchorX < halfW ? input.x <= halfW : input.x >= halfW;
        if (inSlingshotHalf) {
          this.aiming = true;
          this.grabOriginX = input.x;
          this.grabOriginY = input.y;
          this.aimBuffer = [{ x: input.x, y: input.y, t: input.t }];
        }
      }

      if (this.aiming) {
        if (input.pinching) {
          this.aimBuffer.push({ x: input.x, y: input.y, t: input.t });
          const cutoff = input.t - CONFIG.slingshot.aimBufferMs;
          while (this.aimBuffer.length > 1 && (this.aimBuffer[0]?.t ?? 0) < cutoff) {
            this.aimBuffer.shift();
          }

          const clamped = this.clampPullDelta(input.x - this.grabOriginX, input.y - this.grabOriginY);
          this.pouchX = this.anchorX + clamped.dx;
          this.pouchY = this.anchorY + clamped.dy;

          const pullDist = Math.hypot(clamped.dx, clamped.dy);
          if (Math.abs(pullDist - this.lastCreakPullDist) >= CONFIG.audio.creakMinPullDelta) {
            this.lastCreakPullDist = pullDist;
            this.soundHooks.onBandCreak?.(Math.min(1, pullDist / CONFIG.slingshot.maxPull));
          }
        } else if (pinchReleased) {
          // Use buffered position from just before pinch opened to avoid finger-opening aim drift.
          const buffered = this.pickReleaseSample(input);
          const clamped = this.clampPullDelta(
            buffered.x - this.grabOriginX,
            buffered.y - this.grabOriginY,
          );
          const pullDx = clamped.dx;
          const pullDy = clamped.dy;
          const pullDist = Math.hypot(pullDx, pullDy);

          this.aiming = false;
          this.pouchX = this.anchorX;
          this.pouchY = this.anchorY;
          this.aimBuffer = [];

          if (pullDist >= CONFIG.slingshot.minPull) {
            const kind = this.projectileQueue[0];
            if (kind) {
              this.fireProjectile(
                kind,
                this.anchorX + pullDx,
                this.anchorY + pullDy,
                -pullDx,
                -pullDy,
              );
            }
          }
        }
      }
    } else if (this.shotPhase === 'flying' && pinchStarted) {
      this.triggerActiveAbility();
    }

    this.prevPinching = input.pinching;
  }

  private pickReleaseSample(current: InputFrame): AimSample {
    if (this.aimBuffer.length === 0) {
      return { x: current.x, y: current.y, t: current.t };
    }
    const targetT = current.t - CONFIG.slingshot.aimReleaseLookbackMs;
    let chosen = this.aimBuffer[0]!;
    for (const sample of this.aimBuffer) {
      if (sample.t <= targetT) {
        chosen = sample;
      }
    }
    const chosenPull = Math.hypot(chosen.x - this.grabOriginX, chosen.y - this.grabOriginY);
    if (chosenPull < CONFIG.slingshot.minPull) {
      // Fast flick-pull (< lookbackMs): fall back to the latest pulled sample rather than the initial grab.
      const latest = this.aimBuffer[this.aimBuffer.length - 1]!;
      if (Math.hypot(latest.x - this.grabOriginX, latest.y - this.grabOriginY) >= CONFIG.slingshot.minPull) {
        return latest;
      }
    }
    return chosen;
  }

  private clampPullDelta(dx: number, dy: number): { dx: number; dy: number } {
    const dist = Math.hypot(dx, dy);
    if (dist <= CONFIG.slingshot.maxPull || dist === 0) {
      return { dx, dy };
    }
    const scale = CONFIG.slingshot.maxPull / dist;
    return {
      dx: dx * scale,
      dy: dy * scale,
    };
  }

  private fireProjectile(
    kind: ProjectileKind,
    startX: number,
    startY: number,
    launchDx: number,
    launchDy: number,
  ): void {
    this.projectileQueue.shift();
    this.nearMissThisShot = false;
    this.comboEmittedThisShot = false;
    const spec = CONFIG.projectiles[kind];

    const body = Bodies.circle(startX, startY, spec.radius, {
      density: spec.density,
      frictionAir: spec.frictionAir,
      restitution: spec.restitution,
      friction: spec.friction,
    });
    attachMeta(body, {
      id: `proj-${this.nextEntityId++}`,
      kind: 'projectile',
      projectileKind: kind,
      hp: 999,
      maxHp: 999,
      scoreValue: 0,
      radius: spec.radius,
      abilityUsed: false,
      hitSomething: false,
    });

    const vx = launchDx * CONFIG.slingshot.launchSpeedMultiplier;
    const vy = launchDy * CONFIG.slingshot.launchSpeedMultiplier;
    Body.setVelocity(body, { x: vx, y: vy });

    Composite.add(this.engine.world, body);
    this.activeProjectiles = [body];
    this.shotPhase = 'flying';
    this.shotElapsedSeconds = 0;
    this.shotTicks = 0;
    this.shotDestroyedCount = 0;
    this.shotStartScore = this.score;
    this.recordedShots.push({
      dx: -launchDx,
      dy: -launchDy,
      abilityTick: null,
      waitTicks: this.readyTicks,
      kind,
    });
    this.activeRecordedShotIdx = this.recordedShots.length - 1;
    this.settleSeconds = 0;
    this.slowMoTriggeredThisShot = false;
    this.lastCreakPullDist = 0;
    this.activeHint = null;
    this.currentShotHitBoss = false;
    this.soundHooks.onLaunch?.(kind);
  }

  private activateProjectileAbility(proj: Body, meta: BodyMeta): boolean {
    const kind = meta.projectileKind;
    if (!kind || kind === 'plain') {
      return false;
    }

    meta.abilityUsed = true;

    if (kind === 'dart') {
      const mul = CONFIG.projectiles.dart.boostMultiplier;
      Body.setVelocity(proj, { x: proj.velocity.x * mul, y: proj.velocity.y * mul });
      return true;
    }

    if (kind === 'boomer') {
      const scale = CONFIG.projectiles.boomer.reverseSpeedScale;
      Body.setVelocity(proj, {
        x: -proj.velocity.x * scale,
        y: proj.velocity.y * 0.85 - 2.0,
      });
      return true;
    }

    if (kind === 'bomb') {
      this.detonateAt(
        proj.position.x,
        proj.position.y,
        CONFIG.projectiles.bomb.explosionRadius,
        CONFIG.projectiles.bomb.explosionForce,
        CONFIG.projectiles.bomb.explosionDamage,
      );
      this.markForRemoval(proj);
      return true;
    }

    if (kind === 'splitter') {
      const speed = Math.hypot(proj.velocity.x, proj.velocity.y);
      const baseAngle = Math.atan2(proj.velocity.y, proj.velocity.x);
      const spread = CONFIG.projectiles.splitter.splitSpreadRad;
      const spec = CONFIG.projectiles.splitter;

      for (const offset of [-spread, spread]) {
        const angle = baseAngle + offset;
        const child = Bodies.circle(
          proj.position.x + Math.cos(angle) * 18,
          proj.position.y + Math.sin(angle) * 18,
          spec.splitChildRadius,
          {
            density: spec.density,
            frictionAir: spec.frictionAir,
            restitution: spec.restitution,
            friction: spec.friction,
          },
        );
        attachMeta(child, {
          id: `proj-${this.nextEntityId++}`,
          kind: 'projectile',
          projectileKind: 'splitter',
          hp: 999,
          maxHp: 999,
          scoreValue: 0,
          radius: spec.splitChildRadius,
          abilityUsed: true,
        });
        Body.setVelocity(child, {
          x: Math.cos(angle) * speed * 1.05,
          y: Math.sin(angle) * speed * 1.05,
        });
        Composite.add(this.engine.world, child);
        this.activeProjectiles.push(child);
      }
      return true;
    }

    return false;
  }

  private handleCollisions(event: IEventCollision<Engine>): void {
    if (!this.isPlayableMode()) {
      return;
    }

    for (const pair of event.pairs) {
      const bodyA = pair.bodyA;
      const bodyB = pair.bodyB;
      const silA = this.silhouette.isSilhouetteBody(bodyA);
      const silB = this.silhouette.isSilhouetteBody(bodyB);
      if (silA || silB) {
        const dynamicBody = silA ? bodyB : bodyA;
        const dynMeta = getMeta(dynamicBody);
        if (dynMeta) {
          dynMeta.hitSilhouette = true;
          // Cap any sudden upward launch impulse from static silhouette movement
          if (!dynamicBody.isStatic && dynamicBody.velocity.y < -6.5) {
            Body.setVelocity(dynamicBody, { x: dynamicBody.velocity.x, y: -6.5 });
          }
          const relSpeedSil = Math.hypot(dynamicBody.velocity.x, dynamicBody.velocity.y);
          if (relSpeedSil >= 3.2) {
            this.soundHooks.onImpact?.(dynMeta.material ?? 'ground', Math.min(0.85, relSpeedSil / 14));
          }
        }
        continue;
      }

      const metaA = getMeta(bodyA);
      const metaB = getMeta(bodyB);
      if (!metaA || !metaB) {
        continue;
      }

      if (metaA.kind === 'projectile' && metaB.kind !== 'wall') {
        metaA.hitSomething = true;
        if (metaA.projectileKind === 'bomb' && !metaA.abilityUsed && metaA.fuseRemaining === undefined) {
          metaA.fuseRemaining = CONFIG.projectiles.bomb.fuseSeconds;
        }
      }
      if (metaB.kind === 'projectile' && metaA.kind !== 'wall') {
        metaB.hitSomething = true;
        if (metaB.projectileKind === 'bomb' && !metaB.abilityUsed && metaB.fuseRemaining === undefined) {
          metaB.fuseRemaining = CONFIG.projectiles.bomb.fuseSeconds;
        }
      }

      // Compute relative speed along impact
      const relVx = bodyA.velocity.x - bodyB.velocity.x;
      const relVy = bodyA.velocity.y - bodyB.velocity.y;
      const relSpeed = Math.hypot(relVx, relVy);

      const invMassA = bodyA.isStatic ? 0 : bodyA.inverseMass;
      const invMassB = bodyB.isStatic ? 0 : bodyB.inverseMass;
      const invMassSum = invMassA + invMassB;
      if (invMassSum <= 0) {
        continue;
      }

      // Effective impact scaled by relative mass so heavy projectiles/blocks hit harder than resting jitter.
      const effectiveMass = 1 / invMassSum;
      const impactMagnitude = relSpeed * Math.min(2.2, Math.sqrt(effectiveMass / 2.2));

      if (metaA.kind === 'boss_gloop' || metaB.kind === 'boss_gloop') {
        const hitX = metaA.kind === 'boss_gloop' ? bodyA.position.x : bodyB.position.x;
        const hitY = metaA.kind === 'boss_gloop' ? bodyA.position.y : bodyB.position.y;
        if (impactMagnitude >= 1.2) {
          this.applyBossDamage(Math.max(52, impactMagnitude * 11), hitX, hitY);
        }
        continue;
      }

      if (impactMagnitude >= CONFIG.audio.minImpactSoundMagnitude) {
        const soundMat =
          metaA.kind === 'block' && metaA.material
            ? metaA.material
            : metaB.kind === 'block' && metaB.material
              ? metaB.material
              : metaA.kind === 'gloop' || metaB.kind === 'gloop'
                ? 'gloop'
                : metaA.kind === 'tnt' || metaB.kind === 'tnt'
                  ? 'tnt'
                  : 'ground';
        this.soundHooks.onImpact?.(soundMat, Math.min(1, impactMagnitude / 14));
        if (this.snowEnabled) {
          const hitX = (bodyA.position.x + bodyB.position.x) / 2;
          const hitY = (bodyA.position.y + bodyB.position.y) / 2;
          const puffAmt = this.snowPiles.puffAt(
            hitX,
            hitY,
            64,
            this.collectBlockSnowTargets(),
            this.particles,
            this.reducedMotion,
          );
          if (puffAmt > 0.4) {
            this.soundHooks.onSnowCrunch?.(Math.min(1, impactMagnitude / 12));
          }
        }
        if (this.featureFlags.screenEffects && !this.reducedMotion) {
          this.addShake(Math.min(7, impactMagnitude * 0.45));
          metaA.squash = Math.min(0.42, (metaA.squash ?? 0) + Math.min(0.32, impactMagnitude * 0.04));
          metaB.squash = Math.min(0.42, (metaB.squash ?? 0) + Math.min(0.32, impactMagnitude * 0.04));
        }
      }

      this.applyImpactDamage(bodyA, metaA, impactMagnitude);
      this.applyImpactDamage(bodyB, metaB, impactMagnitude);
    }
  }

  private applyImpactDamage(body: Body, meta: BodyMeta, impactMagnitude: number): void {
    if (this.mode === 'build' || meta.kind === 'ground' || meta.kind === 'wall' || meta.kind === 'projectile') {
      return;
    }

    let threshold = 1.5;
    let scale = 6.0;
    if (meta.kind === 'block' && meta.material) {
      threshold = CONFIG.materials[meta.material].damageThreshold;
      scale = CONFIG.materials[meta.material].damageScale;
    } else if (meta.kind === 'gloop') {
      threshold = CONFIG.gloop.damageThreshold;
      scale = CONFIG.gloop.damageScale;
    } else if (meta.kind === 'tnt') {
      threshold = CONFIG.tnt.damageThreshold;
      scale = CONFIG.tnt.damageScale;
    }

    if (impactMagnitude <= threshold) {
      return;
    }

    const damage = (impactMagnitude - threshold) * scale;
    this.damageBody(body, meta, damage);
  }

  private damageBody(body: Body, meta: BodyMeta, damage: number): void {
    if (this.pendingDestructionIds.has(body.id) || meta.hp <= 0) {
      return;
    }
    meta.hp -= damage;
    if (meta.hp <= 0) {
      meta.hp = 0;
      this.destroyBody(body, meta);
    }
  }

  private destroyBody(body: Body, meta: BodyMeta): void {
    if (this.pendingDestructionIds.has(body.id)) {
      return;
    }
    this.pendingDestructionIds.add(body.id);
    if (meta.kind === 'block' || meta.kind === 'gloop' || meta.kind === 'tnt') {
      this.shotDestroyedCount += 1;
      if (this.shotDestroyedCount >= 3 && !this.comboEmittedThisShot) {
        this.comboEmittedThisShot = true;
        this.emitStoryEvent('combo');
      }
    }

    if (meta.kind === 'gloop') {
      this.shotDamagedGloop = true;
      this.tauntTicksRemaining = 0;
      this.defeatedGloopFlashes.push({
        x: body.position.x,
        y: body.position.y,
        radius: meta.radius ?? CONFIG.gloop.radius,
        age: 0,
        duration: 0.55,
      });
    }

    if (meta.scoreValue > 0) {
      this.awardScore(body.position.x, body.position.y, meta.scoreValue, meta.kind === 'gloop' ? '#e879f9' : '#fde047');
    }

    if (meta.kind === 'block' && meta.material) {
      this.soundHooks.onBlockBreak?.(meta.material, body.position.x, body.position.y);
      this.spawnMaterialParticles(meta.material, body.position.x, body.position.y);
      this.addShake(meta.material === 'stone' ? 7 : 4);
    } else if (meta.kind === 'gloop') {
      this.soundHooks.onGloopDestroy?.(body.position.x, body.position.y);
      this.spawnMaterialParticles('gloop', body.position.x, body.position.y);
      this.addShake(5);
      if (this.countTargetsLeft() <= 1 && !this.slowMoTriggeredThisShot) {
        this.triggerSlowMotion();
      }
    }

    if (meta.kind === 'tnt' && !meta.exploded) {
      meta.exploded = true;
      this.soundHooks.onTntExplode?.(body.position.x, body.position.y);
      this.detonateAt(
        body.position.x,
        body.position.y,
        CONFIG.tnt.explosionRadius,
        CONFIG.tnt.explosionForce,
        CONFIG.tnt.explosionDamage,
      );
    }

    this.markForRemoval(body);
  }

  private detonateAt(
    cx: number,
    cy: number,
    radius: number,
    forceMagnitude: number,
    maxDamage: number,
  ): void {
    this.explosions.push({ x: cx, y: cy, radius, age: 0, duration: 0.45 });
    if (this.featureFlags.screenEffects) {
      const sparkCount = this.scaleBurstCount(CONFIG.effects.particleBurstExplosion, 4);
      this.particles.spawnBurst('spark', cx, cy, sparkCount, 120, 460);
      this.particles.spawnBurst('smoke', cx, cy, Math.max(2, Math.ceil(sparkCount / 2)), 40, 160);
    }
    if (this.snowEnabled) {
      this.snowPiles.puffAt(
        cx,
        cy,
        radius * 0.9,
        this.collectBlockSnowTargets(),
        this.particles,
        this.reducedMotion,
      );
    }
    this.addShake(CONFIG.effects.shakeExplosionMagnitude);

    const bodies = Composite.allBodies(this.engine.world);
    for (const body of bodies) {
      const meta = getMeta(body);
      if (!meta || body.isStatic || this.pendingDestructionIds.has(body.id)) {
        continue;
      }
      const dx = body.position.x - cx;
      const dy = body.position.y - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > radius) {
        continue;
      }
      const falloff = Math.max(0.1, 1 - dist / radius);
      const nx = dist > 1e-4 ? dx / dist : 0;
      const ny = dist > 1e-4 ? dy / dist : -1;

      Body.applyForce(body, body.position, {
        x: nx * forceMagnitude * falloff,
        y: (ny - 0.25) * forceMagnitude * falloff,
      });

      if (meta.kind === 'block' || meta.kind === 'gloop' || meta.kind === 'tnt') {
        this.damageBody(body, meta, maxDamage * falloff);
      }
    }

    if (this.mode === 'boss' && this.bossBody && this.bossMachine.getSnapshot().phase !== 'defeated') {
      const bdx = this.bossBody.position.x - cx;
      const bdy = this.bossBody.position.y - cy;
      const bdist = Math.hypot(bdx, bdy);
      if (bdist <= radius + CONFIG.boss.radius) {
        const bfall = Math.max(0.35, 1 - bdist / (radius + CONFIG.boss.radius));
        this.applyBossDamage(maxDamage * bfall, this.bossBody.position.x, this.bossBody.position.y);
      }
    }
  }

  private markForRemoval(body: Body): void {
    this.pendingDestructionIds.add(body.id);
    Composite.remove(this.engine.world, body);
    this.activeProjectiles = this.activeProjectiles.filter((p) => p.id !== body.id);
  }

  private awardScore(x: number, y: number, amount: number, color: string): void {
    this.score += amount;
    this.popups.push({
      id: this.nextPopupId++,
      x,
      y,
      text: `+${amount}`,
      color,
      age: 0,
    });
  }

  private stepGameplay(fixedDt: number): void {
    // Update popups & explosions
    this.popups = this.popups
      .map((p) => ({ ...p, age: p.age + fixedDt }))
      .filter((p) => p.age < CONFIG.scoring.popupDurationSeconds);

    this.explosions = this.explosions
      .map((e) => ({ ...e, age: e.age + fixedDt }))
      .filter((e) => e.age < e.duration);
    this.defeatedGloopFlashes = this.defeatedGloopFlashes
      .map((fl) => ({ ...fl, age: fl.age + fixedDt }))
      .filter((fl) => fl.age < fl.duration);
    if (this.tauntTicksRemaining > 0) {
      this.tauntTicksRemaining -= 1;
    }

      if (this.mode === 'sandbox' && this.sandboxBox) {
      const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;
      const speed = Math.hypot(this.sandboxBox.velocity.x, this.sandboxBox.velocity.y);
      const angSpeed = Math.abs(this.sandboxBox.angularVelocity);
      if (
        speed < CONFIG.physics.settleSpeedThreshold &&
        angSpeed < CONFIG.physics.settleAngularThreshold &&
        this.sandboxBox.position.y > groundTopY - 100
      ) {
        this.sandboxBoxSettleTicks += 1;
        if (this.sandboxBoxSettleTicks >= CONFIG.physics.settleRequiredTicks) {
          this.sandboxBoxSettled = true;
        }
      } else {
        this.sandboxBoxSettleTicks = 0;
      }
      return;
    }

    if (this.mode === 'build') {
      this.stepBuildMode();
      return;
    }

    if (!this.isPlayableMode() || this.status !== 'playing') {
      return;
    }

    if (this.mode === 'shoulders') {
      this.silhouette.stepColliders();
      const anchors = this.silhouette.getAnchors();

      if (this.shouldersPhase === 'countdown') {
        if (anchors.detected) {
          this.shouldersCountdown = Math.max(0, this.shouldersCountdown - fixedDt);
          if (this.shouldersCountdown <= 0 && this.pendingShouldersLevel) {
            this.spawnShouldersStructures(this.pendingShouldersLevel);
            this.shouldersPhase = 'active';
            this.updateHintForCurrentProjectile();
          }
        } else {
          this.shouldersCountdown = Math.min(
            CONFIG.segmentation.countdownSeconds,
            this.shouldersCountdown + fixedDt * 0.5,
          );
        }
        return;
      }

      // Check lean-away dodge bonus on falling hazard blocks
      for (const body of Composite.allBodies(this.engine.world)) {
        if (body.isStatic) continue;
        const meta = getMeta(body);
        if (!meta?.dodgeCandidate || meta.dodged || meta.hitSilhouette) continue;
        if (meta.dodgeRefX === undefined || meta.dodgeThresholdY === undefined) continue;
        if (
          Math.abs(anchors.centerX - meta.dodgeRefX) >= CONFIG.segmentation.dodgeShiftPx &&
          body.position.y >= meta.dodgeThresholdY + 25
        ) {
          meta.dodged = true;
          this.dodgeCount += 1;
          this.awardScore(
            body.position.x,
            Math.max(120, body.position.y - 28),
            CONFIG.segmentation.dodgeBonusScore,
            '#38bdf8',
          );
          this.soundHooks.onWinterBell?.(1.22);
        }
      }
    }

    if (this.mode === 'boss') {
      this.stepBossGameplay(fixedDt);
    }

    // Remove out-of-bounds gloops or projectiles
    for (const body of [...Composite.allBodies(this.engine.world)]) {
      if (body.isStatic) {
        continue;
      }
      const meta = getMeta(body);
      if (!meta) {
        continue;
      }
      if (body.position.y > CONFIG.display.logicalHeight + 160 || body.position.x < -300 || body.position.x > CONFIG.display.logicalWidth + 350) {
        if (meta.kind === 'gloop') {
          this.destroyBody(body, meta);
        } else {
          this.markForRemoval(body);
        }
        continue;
      }

      if (meta.kind === 'projectile' && meta.projectileKind === 'bomb' && meta.fuseRemaining !== undefined && !meta.abilityUsed) {
        meta.fuseRemaining -= fixedDt;
        if (meta.fuseRemaining <= 0) {
          meta.abilityUsed = true;
          this.detonateAt(
            body.position.x,
            body.position.y,
            CONFIG.projectiles.bomb.explosionRadius,
            CONFIG.projectiles.bomb.explosionForce,
            CONFIG.projectiles.bomb.explosionDamage,
          );
          this.markForRemoval(body);
        }
      }
    }

    // Decay squash & stretch across bodies and check final-target slow motion trigger
    let lastGloop: Body | null = null;
    let gloopCount = 0;
    for (const body of Composite.allBodies(this.engine.world)) {
      if (body.isStatic) continue;
      const meta = getMeta(body);
      if (!meta) continue;
      if (meta.squash && meta.squash > 0) {
        meta.squash = Math.max(0, meta.squash - CONFIG.effects.squashImpactDecayPerSecond * fixedDt);
      }
      if (meta.kind === 'gloop') {
        gloopCount += 1;
        lastGloop = body;
      }
    }

    if (
      gloopCount === 1 &&
      lastGloop &&
      this.shotPhase === 'flying' &&
      !this.slowMoTriggeredThisShot
    ) {
      for (const proj of this.activeProjectiles) {
        const dx = lastGloop.position.x - proj.position.x;
        const dy = lastGloop.position.y - proj.position.y;
        const dist = Math.hypot(dx, dy);
        const speed = Math.hypot(proj.velocity.x, proj.velocity.y);
        if (dist <= CONFIG.effects.slowMoTriggerDistance && speed > 4) {
          const closingDot = (dx * proj.velocity.x + dy * proj.velocity.y) / (dist * speed);
          if (closingDot > 0.35) {
            this.triggerSlowMotion();
            break;
          }
        }
      }
    }

    if (this.shotPhase === 'flying') {
      this.shotTicks += 1;
      if (!this.nearMissThisShot && !this.shotDamagedGloop && !this.currentShotHitBoss) {
        for (const body of Composite.allBodies(this.engine.world)) {
          const bMeta = getMeta(body);
          if (!bMeta || (bMeta.kind !== 'gloop' && bMeta.kind !== 'boss_gloop')) continue;
          const targetRadius = bMeta.radius ?? CONFIG.gloop.radius;
          for (const proj of this.activeProjectiles) {
            const dist = Math.hypot(body.position.x - proj.position.x, body.position.y - proj.position.y);
            if (dist <= targetRadius + 72) {
              this.nearMissThisShot = true;
              break;
            }
          }
          if (this.nearMissThisShot) break;
        }
      }
    } else if (this.shotPhase === 'ready') {
      this.readyTicks += 1;
    }

    const targetsLeft = this.countTargetsLeft();
    if (targetsLeft === 0) {
      if (this.mode === 'boss') {
        // Big slow-motion defeat finishes cleanly via finishBossVictory() in advance()
        return;
      }
      // Wait briefly if TNT/explosions are still resolving, then win cleanly.
      this.settleSeconds += fixedDt;
      if (this.settleSeconds >= 0.4 || this.shotPhase === 'ready') {
        const bonus = this.projectileQueue.length * CONFIG.scoring.unusedProjectileBonus;
        if (bonus > 0) {
          this.awardScore(this.anchorX, this.anchorY - 80, bonus, '#4ade80');
        }
        if (this.shotPhase === 'flying') {
          this.shotsCompleted += 1;
          this.lastShotSummary = {
            shotIndex: this.shotsCompleted,
            destroyedCount: this.shotDestroyedCount,
            scoreDelta: this.score - this.shotStartScore,
          };
        }
        this.status = 'won';
        this.shotPhase = 'ready';
        this.emitStoryEvent('win');
      }
      return;
    }

    if (this.shotPhase === 'flying') {
      this.shotElapsedSeconds += fixedDt;
      const worldQuiet = this.isWorldSettled();
      if (worldQuiet) {
        this.settleSeconds += fixedDt;
      } else {
        this.settleSeconds = 0;
      }

      if (
        this.settleSeconds >= CONFIG.scoring.postShotSettleSeconds ||
        this.shotElapsedSeconds >= CONFIG.scoring.maxShotDurationSeconds
      ) {
        // Clear spent projectiles
        for (const p of [...this.activeProjectiles]) {
          this.markForRemoval(p);
        }
        this.activeProjectiles = [];
        this.shotPhase = 'ready';
        this.shotElapsedSeconds = 0;
        this.shotTicks = 0;
        this.readyTicks = 0;
        this.activeRecordedShotIdx = -1;
        this.settleSeconds = 0;
        this.shotsCompleted += 1;
        this.lastShotSummary = {
          shotIndex: this.shotsCompleted,
          destroyedCount: this.shotDestroyedCount,
          scoreDelta: this.score - this.shotStartScore,
        };

        if (this.mode === 'boss' && !this.currentShotHitBoss) {
          this.bossMachine.onShotMissed();
        }
        const missedShot = !this.shotDamagedGloop && !this.currentShotHitBoss;
        if (this.countTargetsLeft() > 0 && !this.shotDamagedGloop) {
          this.tauntTicksRemaining = 90;
        }
        this.shotDamagedGloop = false;
        this.currentShotHitBoss = false;
        if (this.countTargetsLeft() === 0) {
          const bonus = this.projectileQueue.length * CONFIG.scoring.unusedProjectileBonus;
          if (bonus > 0) {
            this.awardScore(this.anchorX, this.anchorY - 80, bonus, '#4ade80');
          }
          this.status = 'won';
          this.emitStoryEvent('win');
        } else if (this.projectileQueue.length === 0) {
          this.status = 'lost';
          this.emitStoryEvent('lose');
        } else {
          if (missedShot) {
            this.emitStoryEvent(this.nearMissThisShot ? 'near_miss' : 'miss');
          }
          if (this.projectileQueue.length === 1) {
            this.emitStoryEvent('last_shot');
          }
          this.updateHintForCurrentProjectile();
        }
      }
    }
  }

  private updateHintForCurrentProjectile(): void {
    const next = this.projectileQueue[0];
    if (!next || this.seenProjectileHints.has(next)) {
      this.activeHint = null;
      return;
    }
    this.seenProjectileHints.add(next);
    this.activeHint = CONFIG.projectiles[next].hint;
  }

  countTargetsLeft(): number {
    if (this.mode === 'boss') {
      return this.bossMachine.getSnapshot().phase === 'defeated' ? 0 : 1;
    }
    let count = 0;
    for (const body of Composite.allBodies(this.engine.world)) {
      if (getMeta(body)?.kind === 'gloop') {
        count += 1;
      }
    }
    return count;
  }

  isWorldSettled(): boolean {
    for (const body of Composite.allBodies(this.engine.world)) {
      if (body.isStatic) {
        continue;
      }
      const speed = Math.hypot(body.velocity.x, body.velocity.y);
      const ang = Math.abs(body.angularVelocity);
      if (speed > CONFIG.physics.settleSpeedThreshold || ang > CONFIG.physics.settleAngularThreshold) {
        return false;
      }
    }
    return true;
  }

  getMaxBodySpeed(): number {
    let maxSpeed = 0;
    for (const body of Composite.allBodies(this.engine.world)) {
      if (body.isStatic) {
        continue;
      }
      const speed = Math.hypot(body.velocity.x, body.velocity.y);
      if (speed > maxSpeed) {
        maxSpeed = speed;
      }
    }
    return maxSpeed;
  }

  computeStars(): number {
    if (this.status !== 'won') {
      return 0;
    }
    const [one, two, three] = this.starThresholds;
    if (this.score >= three) return 3;
    if (this.score >= two) return 2;
    if (this.score >= one || this.score > 0) return 1;
    return 1;
  }

  getRenderState(): GameRenderState {
    const activeProjPositions = this.activeProjectiles.map((p) => ({
      x: p.position.x,
      y: p.position.y,
    }));
    let gloopMoodSummary: CharacterMood =
      this.status === 'won' || this.defeatedGloopFlashes.length > 0
        ? 'defeated'
        : this.status === 'lost' || this.tauntTicksRemaining > 0
          ? 'taunt'
          : 'idle';
    let projectileMoodSummary: CharacterMood =
      this.status === 'lost'
        ? 'defeated'
        : this.aiming || this.shotPhase === 'flying'
          ? 'taunt'
          : 'idle';

    const bodies: RenderBodySnapshot[] = [];
    for (const body of Composite.allBodies(this.engine.world)) {
      const meta = getMeta(body);
      if (!meta || meta.kind === 'wall') {
        continue;
      }
      if (meta.kind === 'boss_gloop') {
        const bs = this.bossMachine.getSnapshot();
        const bossMood: CharacterMood = this.status === 'lost' ? 'taunt' : bs.mood;
        bodies.push({
          id: meta.id,
          kind: 'boss_gloop',
          x: bs.x,
          y: bs.y,
          angle: 0,
          radius: bs.radius,
          hp: bs.hp,
          maxHp: bs.maxHp,
          mood: bossMood,
        });
        continue;
      }
      let mood: CharacterMood = 'idle';
      if (meta.kind === 'gloop') {
        const threatened =
          this.aiming ||
          meta.hp < meta.maxHp ||
          activeProjPositions.some((p) => Math.hypot(p.x - body.position.x, p.y - body.position.y) < 280);
        if (meta.hp <= 0 || this.status === 'won') {
          mood = 'defeated';
        } else if (threatened) {
          mood = 'scared';
        } else if (this.status === 'lost' || this.tauntTicksRemaining > 0) {
          mood = 'taunt';
        }
        if (mood === 'scared' && gloopMoodSummary !== 'defeated') {
          gloopMoodSummary = 'scared';
        }
      } else if (meta.kind === 'projectile') {
        const speed = Math.hypot(body.velocity.x, body.velocity.y);
        if (this.status === 'lost' || (meta.hitSomething && speed < 1.2)) {
          mood = 'defeated';
        } else if (
          meta.projectileKind === 'bomb' &&
          meta.fuseRemaining !== undefined &&
          meta.fuseRemaining <= 0.45
        ) {
          mood = 'scared';
          projectileMoodSummary = 'scared';
        } else if (!meta.hitSomething && (this.aiming || this.shotPhase === 'flying')) {
          mood = 'taunt';
        }
      }
      bodies.push({
        id: meta.id,
        kind: meta.kind,
        material: meta.material,
        projectileKind: meta.projectileKind,
        x: body.position.x,
        y: body.position.y,
        angle: body.angle,
        width: meta.width,
        height: meta.height,
        radius: meta.radius,
        hp: meta.hp,
        maxHp: meta.maxHp,
        fuseRemaining: meta.fuseRemaining,
        vx: body.velocity.x,
        vy: body.velocity.y,
        squash: this.featureFlags.screenEffects ? (meta.squash ?? 0) : 0,
        snowDepth: meta.kind === 'block' ? this.snowPiles.getBlockSnow(meta.id) : 0,
        mood,
      });
    }

    for (const sb of this.bossSnowballs) {
      bodies.push({
        id: `snowball-${sb.id}`,
        kind: 'snowball',
        x: sb.x,
        y: sb.y,
        angle: 0,
        radius: CONFIG.boss.snowballRadius,
        hp: 1,
        maxHp: 1,
        vx: sb.vx,
        vy: sb.vy,
      });
    }

    const activeKind = this.shotPhase === 'ready' ? (this.projectileQueue[0] ?? null) : null;
    let previewPoints: TrajectoryPoint[] = [];
    if (this.aiming && activeKind) {
      const pullDx = this.pouchX - this.anchorX;
      const pullDy = this.pouchY - this.anchorY;
      if (Math.hypot(pullDx, pullDy) >= CONFIG.slingshot.minPull) {
        const vx = -pullDx * CONFIG.slingshot.launchSpeedMultiplier;
        const vy = -pullDy * CONFIG.slingshot.launchSpeedMultiplier;
        previewPoints = computeTrajectoryPreview(
          this.pouchX,
          this.pouchY,
          vx,
          vy,
          CONFIG.projectiles[activeKind].frictionAir,
        );
      }
    }

    return {
      mode: this.mode,
      status: this.status,
      levelId: this.levelId,
      levelName: this.levelName,
      score: this.score,
      stars: this.computeStars(),
      starThresholds: this.starThresholds,
      targetsLeft: this.countTargetsLeft(),
      totalTargets: this.totalTargets,
      projectileQueue: [...this.projectileQueue],
      activeHint: this.activeHint,
      slingshot: {
        anchorX: this.anchorX,
        anchorY: this.anchorY,
        pouchX: this.pouchX,
        pouchY: this.pouchY,
        aiming: this.aiming,
        activeProjectileKind: activeKind,
        previewPoints,
      },
      bodies,
      popups: this.popups,
      explosions: this.explosions,
      sandboxBoxSettled: this.sandboxBoxSettled,
      ticksElapsed: this.ticksElapsed,
      particles: this.particles.slots,
      shakeOffsetX:
        this.reducedMotion || this.shakeMagnitude <= 0.1
          ? 0
          : Math.sin(this.shakePhase * 1.7) * this.shakeMagnitude,
      shakeOffsetY:
        this.reducedMotion || this.shakeMagnitude <= 0.1
          ? 0
          : Math.cos(this.shakePhase * 2.3) * this.shakeMagnitude * 0.75,
      timeScale:
        this.isPlayableMode() && this.featureFlags.twoHandPowers && this.twoHandPowers.isFrozen()
          ? 0
          : this.mode === 'boss' &&
              this.bossMachine.getSnapshot().phase === 'defeated' &&
              !this.reducedMotion &&
              this.featureFlags.screenEffects
            ? CONFIG.boss.defeatSlowMoScale
            : this.slowMoRemaining > 0 && !this.reducedMotion && this.featureFlags.screenEffects
              ? CONFIG.effects.slowMoScale
              : 1,
      reducedMotion: this.reducedMotion,
      paused: this.paused,
      shotPhase: this.shotPhase,
      shotsCompleted: this.shotsCompleted,
      snowEnabled: this.snowEnabled,
      features: { ...this.featureFlags },
      snowflakes: this.snowfall.flakes,
      groundSnowColumns: this.snowPiles.groundColumns,
      shoulders:
        this.mode === 'shoulders'
          ? {
              phase: this.shouldersPhase,
              countdownSeconds: this.shouldersCountdown,
              contour: this.silhouette.getContourPoints(),
              anchors: this.silhouette.getAnchors(),
              dodgeCount: this.dodgeCount,
            }
          : undefined,
      boss: this.mode === 'boss' ? this.bossMachine.getSnapshot() : undefined,
      twoHand: this.twoHandPowers.getRenderState(
        this.isPlayableMode() && this.featureFlags.twoHandPowers,
      ),
      ghost: this.buildGhostRenderState(),
      lastShotSummary: this.lastShotSummary ?? undefined,
      build: this.mode === 'build' ? this.getBuildRenderState() : undefined,
      defeatedGloops: this.defeatedGloopFlashes.map((fl) => ({ ...fl })),
      characterMoodSummary: {
        gloop: gloopMoodSummary,
        boss: this.mode === 'boss' ? (this.status === 'lost' ? 'taunt' : this.bossMachine.getSnapshot().mood) : 'idle',
        projectile: projectileMoodSummary,
      },
    };
  }

  loadBuildMode(initial?: Partial<LevelDefinition>): void {
    this.resetWorld(1);
    this.mode = 'build';
    this.status = 'playing';
    this.levelId = 'build-fortress';
    this.levelName = initial?.name ?? 'Build & Stack';
    this.anchorX = CONFIG.slingshot.anchorX;
    this.anchorY = CONFIG.slingshot.anchorY;
    this.pouchX = this.anchorX;
    this.pouchY = this.anchorY;
    this.addStaticBoundaries();

    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;
    const starterBlocks = initial?.blocks ?? [
      { x: 1080, y: groundTopY - 60, width: 24, height: 120, material: 'wood' as const, angle: 0 },
      { x: 1200, y: groundTopY - 60, width: 24, height: 120, material: 'wood' as const, angle: 0 },
    ];
    const starterGloops = initial?.gloops ?? [
      { x: 1140, y: groundTopY - CONFIG.gloop.radius, radius: CONFIG.gloop.radius },
    ];

    for (const b of starterBlocks) {
      this.addBlockBody(b.x, b.y, b.width, b.height, b.material, b.angle ?? 0, b.id);
    }
    for (const g of starterGloops) {
      this.addGloopBody(g.x, g.y, g.radius ?? CONFIG.gloop.radius, g.id);
    }
    for (const t of initial?.tnts ?? []) {
      this.addTntBody(t.x, t.y, t.size ?? CONFIG.tnt.size, t.id);
    }
    this.buildStableTicks = CONFIG.build.stableRequiredTicks;
  }

  private addBlockBody(
    x: number,
    y: number,
    width: number,
    height: number,
    material: 'glass' | 'wood' | 'stone',
    angle = 0,
    explicitId?: string,
  ): Body {
    const mat = CONFIG.materials[material];
    const body = Bodies.rectangle(x, y, width, height, {
      angle,
      density: mat.density,
      restitution: mat.restitution,
      friction: mat.friction,
      frictionStatic: mat.frictionStatic,
    });
    const blockId = explicitId ?? `block-${this.nextEntityId++}`;
    attachMeta(body, {
      id: blockId,
      kind: 'block',
      material,
      hp: mat.maxHealth,
      maxHp: mat.maxHealth,
      scoreValue: mat.scoreValue,
      width,
      height,
    });
    Composite.add(this.engine.world, body);
    this.snowPiles.ensureBlock(blockId);
    return body;
  }

  private addGloopBody(x: number, y: number, radius: number, explicitId?: string): Body {
    const body = Bodies.circle(x, y, radius, {
      density: CONFIG.gloop.density,
      restitution: CONFIG.gloop.restitution,
      friction: CONFIG.gloop.friction,
    });
    attachMeta(body, {
      id: explicitId ?? `gloop-${this.nextEntityId++}`,
      kind: 'gloop',
      hp: CONFIG.gloop.maxHealth,
      maxHp: CONFIG.gloop.maxHealth,
      scoreValue: CONFIG.gloop.scoreValue,
      radius,
    });
    Composite.add(this.engine.world, body);
    return body;
  }

  private addTntBody(x: number, y: number, size: number, explicitId?: string): Body {
    const body = Bodies.rectangle(x, y, size, size, {
      density: CONFIG.tnt.density,
      restitution: CONFIG.tnt.restitution,
      friction: CONFIG.tnt.friction,
    });
    attachMeta(body, {
      id: explicitId ?? `tnt-${this.nextEntityId++}`,
      kind: 'tnt',
      hp: CONFIG.tnt.maxHealth,
      maxHp: CONFIG.tnt.maxHealth,
      scoreValue: CONFIG.tnt.scoreValue,
      width: size,
      height: size,
      exploded: false,
    });
    Composite.add(this.engine.world, body);
    return body;
  }

  computeBuildBudget(): BudgetSummary {
    let budgetUsed = 0;
    let blocksCount = 0;
    let gloopsCount = 0;
    for (const body of Composite.allBodies(this.engine.world)) {
      if (body.isStatic) continue;
      const meta = getMeta(body);
      if (!meta || (meta.kind !== 'block' && meta.kind !== 'gloop' && meta.kind !== 'tnt')) {
        continue;
      }
      budgetUsed += getCostForEntity(meta.kind, meta.material);
      if (meta.kind === 'gloop') {
        gloopsCount += 1;
      } else {
        blocksCount += 1;
      }
    }
    return {
      budgetUsed,
      budgetMax: CONFIG.build.totalBudget,
      blocksCount,
      maxBlocks: CONFIG.build.maxBlocks,
      gloopsCount,
      maxGloops: CONFIG.build.maxGloops,
    };
  }

  spawnBuildPiece(
    pieceKind: BuildPieceKind,
    x?: number,
    y?: number,
  ): { ok: boolean; id?: string; reason?: string } {
    if (this.mode !== 'build') {
      return { ok: false, reason: 'Not in build mode.' };
    }
    const spec = BUILD_PIECE_SPECS[pieceKind];
    const check = canAddBuildPiece(this.computeBuildBudget(), spec);
    if (!check.allowed) {
      return { ok: false, reason: check.reason };
    }

    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;
    const rawX = x ?? 960 + ((this.nextEntityId * 53) % 360);
    const rawY = y ?? groundTopY - spec.height / 2 - 2;
    const surfaces = this.collectBuildSurfaces(null);
    const snapped = computeSnapToSurface(
      { x: rawX, y: rawY, width: spec.width, height: spec.height, angle: 0 },
      surfaces,
      groundTopY,
    );

    let created: Body;
    if (spec.entityKind === 'gloop') {
      created = this.addGloopBody(snapped.x, snapped.y, spec.radius ?? CONFIG.gloop.radius);
    } else if (spec.entityKind === 'tnt') {
      created = this.addTntBody(snapped.x, snapped.y, spec.width);
    } else {
      created = this.addBlockBody(
        snapped.x,
        snapped.y,
        spec.width,
        spec.height,
        spec.material ?? 'wood',
        0,
      );
    }

    this.buildStableTicks = 0;
    return { ok: true, id: getMeta(created)?.id };
  }

  removeLastBuildPiece(): boolean {
    if (this.mode !== 'build') return false;
    const bodies = Composite.allBodies(this.engine.world).filter((b) => {
      const k = getMeta(b)?.kind;
      return !b.isStatic && (k === 'block' || k === 'gloop' || k === 'tnt');
    });
    const target = bodies[bodies.length - 1];
    if (!target) return false;
    if (getMeta(target)?.id === this.heldBuildBodyId) {
      this.heldBuildBodyId = null;
    }
    this.markForRemoval(target);
    this.buildStableTicks = 0;
    return true;
  }

  rotateHeldBuildPiece(deltaRad: number): boolean {
    if (this.mode !== 'build' || !this.heldBuildBodyId) return false;
    const body = this.findBodyByMetaId(this.heldBuildBodyId);
    const meta = body ? getMeta(body) : undefined;
    if (!body || !meta || meta.kind === 'gloop') return false;
    Body.setAngle(body, applyBuildAngleSnap(body.angle + deltaRad));
    this.buildStableTicks = 0;
    return true;
  }

  private findBodyByMetaId(id: string): Body | null {
    for (const body of Composite.allBodies(this.engine.world)) {
      if (!body.isStatic && getMeta(body)?.id === id) {
        return body;
      }
    }
    return null;
  }

  private collectBuildSurfaces(excludeId: string | null): SnapSurface[] {
    const out: SnapSurface[] = [];
    for (const body of Composite.allBodies(this.engine.world)) {
      if (body.isStatic) continue;
      const meta = getMeta(body);
      if (!meta || meta.id === excludeId) continue;
      if (meta.kind !== 'block' && meta.kind !== 'tnt') continue;
      out.push({
        x: body.position.x,
        y: body.position.y,
        width: meta.width ?? CONFIG.tnt.size,
        height: meta.height ?? CONFIG.tnt.size,
        angle: body.angle,
      });
    }
    return out;
  }

  private processBuildInput(input: InputFrame): void {
    const pinchStarted = !this.prevPinching && input.pinching;
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;

    if (this.heldBuildBodyId === null && pinchStarted && input.confidence > 0) {
      let best: { body: Body; id: string; dist: number } | null = null;
      for (const body of Composite.allBodies(this.engine.world)) {
        if (body.isStatic) continue;
        const meta = getMeta(body);
        if (!meta || (meta.kind !== 'block' && meta.kind !== 'gloop' && meta.kind !== 'tnt')) {
          continue;
        }
        const w = meta.width ?? (meta.radius ?? 24) * 2;
        const h = meta.height ?? (meta.radius ?? 24) * 2;
        const ext = computeRotatedHalfExtents(w, h, body.angle);
        const dx = Math.abs(input.x - body.position.x);
        const dy = Math.abs(input.y - body.position.y);
        if (dx <= ext.halfW + CONFIG.build.grabPaddingPx && dy <= ext.halfH + CONFIG.build.grabPaddingPx) {
          const dist = Math.hypot(dx, dy);
          if (!best || dist < best.dist) {
            best = { body, id: meta.id, dist };
          }
        }
      }
      if (best) {
        this.heldBuildBodyId = best.id;
        this.heldBuildOffsetX = best.body.position.x - input.x;
        this.heldBuildOffsetY = best.body.position.y - input.y;
        best.body.collisionFilter.mask = 0;
        this.buildRotateRefAngle = null;
        this.buildStableTicks = 0;
      }
    } else if (this.heldBuildBodyId !== null) {
      const held = this.findBodyByMetaId(this.heldBuildBodyId);
      if (!held || !input.pinching || input.cancelled) {
        if (held) {
          held.collisionFilter.mask = 0xffffffff;
          Body.setVelocity(held, { x: 0, y: 0 });
          Body.setAngularVelocity(held, 0);
        }
        this.heldBuildBodyId = null;
        this.buildRotateRefAngle = null;
        this.buildSnapPreview = { snapped: false, surfaceY: null };
        this.buildStableTicks = 0;
      } else {
        const meta = getMeta(held)!;
        const w = meta.width ?? (meta.radius ?? 24) * 2;
        const h = meta.height ?? (meta.radius ?? 24) * 2;

        // Two-hand rotate while primary holds block and secondary hand moves relative to primary
        if (input.secondary && input.secondary.confidence > 0 && meta.kind !== 'gloop') {
          const curAngle = Math.atan2(input.secondary.y - input.y, input.secondary.x - input.x);
          if (this.buildRotateRefAngle === null) {
            this.buildRotateRefAngle = curAngle;
            this.buildRotateBaseAngle = held.angle;
          } else {
            const delta = normalizeAngleDiff(curAngle, this.buildRotateRefAngle);
            Body.setAngle(held, applyBuildAngleSnap(this.buildRotateBaseAngle + delta));
          }
        } else {
          this.buildRotateRefAngle = null;
        }

        const surfaces = this.collectBuildSurfaces(meta.id);
        const snap = computeSnapToSurface(
          {
            x: input.x + this.heldBuildOffsetX,
            y: input.y + this.heldBuildOffsetY,
            width: w,
            height: h,
            angle: held.angle,
          },
          surfaces,
          groundTopY,
        );
        Body.setPosition(held, { x: snap.x, y: snap.y });
        Body.setVelocity(held, { x: 0, y: 0 });
        Body.setAngularVelocity(held, 0);
        this.buildSnapPreview = { snapped: snap.snapped, surfaceY: snap.surfaceY };
        this.buildStableTicks = 0;
      }
    }

    this.prevPinching = input.pinching;
  }

  private stepBuildMode(): void {
    for (const body of [...Composite.allBodies(this.engine.world)]) {
      if (body.isStatic) continue;
      if (body.position.y > CONFIG.display.logicalHeight + 120 || body.position.x < -120 || body.position.x > CONFIG.display.logicalWidth + 120) {
        this.markForRemoval(body);
        this.buildStableTicks = 0;
      }
    }
    if (this.heldBuildBodyId === null && this.isWorldSettled()) {
      this.buildStableTicks += 1;
    } else {
      this.buildStableTicks = 0;
    }
  }

  exportBuiltLevel(name = 'Player Fortress'): {
    valid: boolean;
    errors: string[];
    level?: LevelDefinition;
  } {
    const snap = this.captureCurrentLevelSnapshot();
    const raw: LevelDefinition = {
      ...snap,
      id: `fortress-${Date.now()}`,
      name: name.trim() || 'Player Fortress',
      description: 'Built by hand in Pinch Siege Build & Stack.',
      slingshot: { x: CONFIG.slingshot.anchorX, y: CONFIG.slingshot.anchorY },
      projectiles: [...CONFIG.build.projectiles],
    };
    return validateLevelDefinition(raw);
  }

  private getBuildRenderState() {
    const budget = this.computeBuildBudget();
    const check = this.exportBuiltLevel(this.levelName);
    const errors = [...check.errors];
    if (budget.budgetUsed > budget.budgetMax) {
      errors.push(`Budget exceeded (${budget.budgetUsed}/${budget.budgetMax}).`);
    }
    if (budget.blocksCount > budget.maxBlocks) {
      errors.push(`Too many blocks (${budget.blocksCount}/${budget.maxBlocks}).`);
    }
    if (budget.gloopsCount > budget.maxGloops) {
      errors.push(`Too many Gloops (${budget.gloopsCount}/${budget.maxGloops}).`);
    }

    const stable =
      this.heldBuildBodyId === null &&
      this.buildStableTicks >= CONFIG.build.stableRequiredTicks &&
      errors.length === 0;

    return {
      ...budget,
      heldBodyId: this.heldBuildBodyId,
      snapped: this.buildSnapPreview.snapped,
      snapY: this.buildSnapPreview.surfaceY,
      twoHandRotating: this.heldBuildBodyId !== null && this.buildRotateRefAngle !== null,
      stable,
      stableTicks: this.buildStableTicks,
      stableRequiredTicks: CONFIG.build.stableRequiredTicks,
      validationErrors: errors,
    };
  }

  private buildGhostRenderState() {
    if (this.ghostTargetScore === null || this.ghostShots.length === 0) {
      return undefined;
    }
    const ghostShot = this.ghostShots[this.shotsCompleted];
    if (!ghostShot || ghostShot.frames.length === 0) {
      return {
        targetScore: this.ghostTargetScore,
        activeProjectiles: [],
        trailPoints: [],
      };
    }

    const trailPoints: TrajectoryPoint[] = [];
    for (let i = 0; i < ghostShot.frames.length; i += 3) {
      const sample = ghostShot.frames[i]?.[0];
      if (sample) {
        trailPoints.push({ x: sample.x, y: sample.y });
      }
    }

    let activeProjectiles: readonly GhostProjectileSample[] = [];
    if (this.shotPhase === 'flying') {
      if (this.shotTicks < ghostShot.frames.length) {
        activeProjectiles = ghostShot.frames[this.shotTicks] ?? [];
      }
    } else if (this.shotPhase === 'ready') {
      const previewTick = Math.floor(this.readyTicks * 0.75) % ghostShot.frames.length;
      activeProjectiles = ghostShot.frames[previewTick] ?? [];
    }

    return {
      targetScore: this.ghostTargetScore,
      activeProjectiles,
      trailPoints,
    };
  }

  private stepFreezeNudge(secondary: InputFrame['secondary']): void {
    if (!secondary || secondary.confidence <= 0 || !secondary.pinching) {
      return;
    }

    const nudge = this.twoHandPowers.getNudgeState();
    let targetBody: Body | null = null;

    if (nudge.nudgedBodyId !== null) {
      for (const body of Composite.allBodies(this.engine.world)) {
        if (!body.isStatic && getMeta(body)?.id === nudge.nudgedBodyId) {
          targetBody = body;
          break;
        }
      }
    } else {
      let bestDist: number = CONFIG.twoHand.nudgeGrabRadiusPx;
      for (const body of Composite.allBodies(this.engine.world)) {
        if (body.isStatic) continue;
        const meta = getMeta(body);
        if (!meta || (meta.kind !== 'block' && meta.kind !== 'tnt' && meta.kind !== 'sandbox_box')) {
          continue;
        }
        const d = Math.hypot(body.position.x - secondary.x, body.position.y - secondary.y);
        if (d <= bestDist) {
          bestDist = d;
          targetBody = body;
        }
      }
      if (targetBody) {
        const meta = getMeta(targetBody)!;
        this.twoHandPowers.assignNudgedBody(
          meta.id,
          targetBody.position.x,
          targetBody.position.y,
          secondary.x,
          secondary.y,
        );
      }
    }

    if (!targetBody) {
      return;
    }

    const updatedNudge = this.twoHandPowers.getNudgeState();
    const rawX = secondary.x + updatedNudge.grabOffsetX;
    const rawY = secondary.y + updatedNudge.grabOffsetY;
    let dx = rawX - updatedNudge.originX;
    let dy = rawY - updatedNudge.originY;
    const dist = Math.hypot(dx, dy);
    if (dist > CONFIG.twoHand.nudgeMaxDisplacementPx && dist > 0) {
      const scale = CONFIG.twoHand.nudgeMaxDisplacementPx / dist;
      dx *= scale;
      dy *= scale;
    }

    const meta = getMeta(targetBody);
    const halfH = (meta?.height ?? meta?.width ?? 40) / 2;
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;
    const clampedX = Math.max(40, Math.min(CONFIG.display.logicalWidth - 40, updatedNudge.originX + dx));
    const clampedY = Math.max(40, Math.min(groundTopY - halfH, updatedNudge.originY + dy));

    Body.setPosition(targetBody, { x: clampedX, y: clampedY });
    Body.setVelocity(targetBody, { x: 0, y: 0 });
    Body.setAngularVelocity(targetBody, 0);
  }

  private applyActiveTwoHandForces(): void {
    if (!this.isPlayableMode() || !this.featureFlags.twoHandPowers) {
      return;
    }
    const two = this.twoHandPowers.getRenderState(true);

    // 1. Wind gust bends flying projectiles horizontally
    if (two.wind.active && two.wind.dir !== 0 && this.shotPhase === 'flying') {
      const dir = two.wind.dir;
      for (const proj of this.activeProjectiles) {
        Body.applyForce(proj, proj.position, {
          x: dir * proj.mass * CONFIG.twoHand.windForceScale,
          y: 0,
        });
      }
    }

    // 2. Open-palm shield deflects falling or flying debris (blocks / tnts / boxes)
    if (two.shield.active) {
      const sx = two.shield.x;
      const sy = two.shield.y;
      const sr = two.shield.radius;
      const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;

      for (const body of Composite.allBodies(this.engine.world)) {
        if (body.isStatic) continue;
        const meta = getMeta(body);
        if (!meta || (meta.kind !== 'block' && meta.kind !== 'tnt' && meta.kind !== 'sandbox_box')) {
          continue;
        }
        const approxR = Math.max(14, Math.min(48, Math.max(meta.width ?? 36, meta.height ?? 36) * 0.45));
        const dx = body.position.x - sx;
        const dy = body.position.y - sy;
        const dist = Math.hypot(dx, dy);
        const minDist = sr + approxR;
        if (dist >= minDist) {
          continue;
        }

        const speed = Math.hypot(body.velocity.x, body.velocity.y);
        // Only actively deflect moving/falling debris (don't explode completely quiet distant stacks)
        if (speed < 0.7 && dist > sr * 0.85) {
          continue;
        }

        const nx = dist > 1e-4 ? dx / dist : 0;
        const ny = dist > 1e-4 ? dy / dist : -1;
        const outwardDot = body.velocity.x * nx + body.velocity.y * ny;

        // Reposition just outside the shield rim and reflect outward velocity cleanly
        const pushX = Math.max(30, Math.min(CONFIG.display.logicalWidth - 30, sx + nx * (minDist + 2)));
        const pushY = Math.max(30, Math.min(groundTopY - approxR, sy + ny * (minDist + 2)));
        Body.setPosition(body, { x: pushX, y: pushY });

        if (outwardDot < CONFIG.twoHand.shieldDeflectMinSpeed) {
          const reflectSpeed = Math.max(
            CONFIG.twoHand.shieldDeflectMinSpeed,
            Math.min(CONFIG.twoHand.shieldDeflectMaxSpeed, speed * 1.15 + 4.5),
          );
          Body.setVelocity(body, {
            x: nx * reflectSpeed,
            y: Math.min(ny * reflectSpeed, -2.5),
          });
          this.spawnSnowPuff(sx + nx * sr, sy + ny * sr, 5);
          this.soundHooks.onImpact?.('glass', 0.45);
        }
      }
    }
  }

  private applyBossDamage(damage: number, hitX: number, hitY: number): void {
    this.currentShotHitBoss = true;
    const outcome = this.bossMachine.onHit(damage);
    if (outcome === 'shield_hit') {
      this.spawnMaterialParticles('glass', hitX, hitY);
      this.soundHooks.onImpact?.('glass', 0.8);
    } else if (outcome === 'shield_break') {
      this.spawnMaterialParticles('glass', hitX, hitY);
      this.spawnSnowPuff(hitX, hitY, 12);
      this.addShake(11);
      this.soundHooks.onBlockBreak?.('glass', hitX, hitY);
      this.awardScore(hitX, hitY - 40, 500, '#7dd3fc');
    } else if (outcome === 'boss_hit') {
      this.spawnMaterialParticles('gloop', hitX, hitY);
      this.addShake(7);
      this.soundHooks.onImpact?.('gloop', 0.9);
      this.awardScore(hitX, hitY - 40, 400, '#e879f9');
    } else if (outcome === 'defeated') {
      this.spawnMaterialParticles('gloop', hitX, hitY);
      this.spawnSnowPuff(hitX, hitY, 16);
      this.particles.spawnBurst('spark', hitX, hitY, this.scaleBurstCount(24, 4), 100, 380);
      this.addShake(16);
      this.soundHooks.onGloopDestroy?.(hitX, hitY);
      this.awardScore(hitX, hitY - 60, 2500, '#facc15');
    }
  }

  private finishBossVictory(): void {
    if (this.status !== 'playing') return;
    const bonus = this.projectileQueue.length * CONFIG.scoring.unusedProjectileBonus;
    if (bonus > 0) {
      this.awardScore(this.anchorX, this.anchorY - 80, bonus, '#4ade80');
    }
    this.status = 'won';
    this.shotPhase = 'ready';
    this.bossSnowballs = [];
    this.emitStoryEvent('win');
  }

  private stepBossGameplay(fixedDt: number): void {
    const preSnap = this.bossMachine.getSnapshot();
    let predictedYAtBoss: number | null = null;
    const activeKind = this.shotPhase === 'ready' ? (this.projectileQueue[0] ?? null) : null;
    if (this.aiming && activeKind) {
      const pullDx = this.pouchX - this.anchorX;
      const pullDy = this.pouchY - this.anchorY;
      if (Math.hypot(pullDx, pullDy) >= CONFIG.slingshot.minPull) {
        const vx = -pullDx * CONFIG.slingshot.launchSpeedMultiplier;
        const vy = -pullDy * CONFIG.slingshot.launchSpeedMultiplier;
        const pts = computeTrajectoryPreview(
          this.pouchX,
          this.pouchY,
          vx,
          vy,
          CONFIG.projectiles[activeKind].frictionAir,
        );
        for (let i = 1; i < pts.length; i++) {
          const p0 = pts[i - 1]!;
          const p1 = pts[i]!;
          const crossed =
            (p0.x >= preSnap.baseX && p1.x <= preSnap.baseX) ||
            (p0.x <= preSnap.baseX && p1.x >= preSnap.baseX);
          if (crossed) {
            const frac =
              Math.abs(p1.x - p0.x) > 1e-4 ? (preSnap.baseX - p0.x) / (p1.x - p0.x) : 0;
            predictedYAtBoss = p0.y + (p1.y - p0.y) * frac;
            break;
          }
        }
      }
    }

    const faceTarget =
      this.playerFaceTarget ??
      (this.latestInputCursor.confidence > 0
        ? { x: this.latestInputCursor.x, y: this.latestInputCursor.y }
        : { x: this.anchorX, y: this.anchorY - 80 });

    const { spawnSnowball } = this.bossMachine.step(fixedDt, this.aiming, predictedYAtBoss, faceTarget);
    const snap = this.bossMachine.getSnapshot();

    if (this.bossBody) {
      Body.setPosition(this.bossBody, { x: snap.x, y: snap.y });
      Body.setVelocity(this.bossBody, { x: 0, y: 0 });
    }

    if (spawnSnowball) {
      const dir = this.anchorX >= snap.baseX ? 1 : -1;
      this.bossSnowballs.push({
        id: this.nextSnowballId++,
        x: snap.x + dir * (snap.radius * 0.65),
        y: snap.y - snap.radius * 0.35,
        vx: dir * CONFIG.boss.snowballSpeed,
        vy: -5.2,
      });
    }

    // Advance boss snowballs & allow hand/cursor/shield blocking
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;
    const two = this.twoHandPowers.getRenderState(
      this.isPlayableMode() && this.featureFlags.twoHandPowers,
    );
    const nextBalls: typeof this.bossSnowballs = [];
    for (const sb of this.bossSnowballs) {
      sb.x += sb.vx;
      sb.y += sb.vy;
      sb.vy += 0.14;

      if (
        !sb.deflected &&
        two.shield.active &&
        Math.hypot(sb.x - two.shield.x, sb.y - two.shield.y) <=
          two.shield.radius + CONFIG.boss.snowballRadius
      ) {
        sb.deflected = true;
        const bossDir = snap.baseX >= two.shield.x ? 1 : -1;
        sb.vx = bossDir * Math.max(CONFIG.boss.snowballSpeed * 1.15, Math.abs(sb.vx) * 1.15);
        sb.vy = -Math.max(3.0, Math.abs(sb.vy) * 0.55) - 1.5;
        this.spawnSnowPuff(sb.x, sb.y, 12);
        this.soundHooks.onImpact?.('glass', 0.75);
        this.soundHooks.onWinterBell?.(1.24);
        this.awardScore(sb.x, sb.y, CONFIG.boss.blockBonusScore, '#38bdf8');
        this.bossMachine.onSnowballBlocked();
        nextBalls.push(sb);
        continue;
      }

      if (
        sb.deflected &&
        Math.hypot(sb.x - snap.x, sb.y - snap.y) <= snap.radius + CONFIG.boss.snowballRadius
      ) {
        this.spawnSnowPuff(sb.x, sb.y, 12);
        this.applyBossDamage(CONFIG.twoHand.shieldSnowballReturnDamage, sb.x, sb.y);
        continue;
      }

      if (
        !sb.deflected &&
        this.latestInputCursor.confidence > 0 &&
        Math.hypot(sb.x - this.latestInputCursor.x, sb.y - this.latestInputCursor.y) <=
          CONFIG.boss.handBlockRadius
      ) {
        this.spawnSnowPuff(sb.x, sb.y, 10);
        this.soundHooks.onSnowCrunch?.(0.75);
        this.soundHooks.onWinterBell?.(1.18);
        this.awardScore(sb.x, sb.y, CONFIG.boss.blockBonusScore, '#4ade80');
        this.bossMachine.onSnowballBlocked();
        continue;
      }

      const reachedPlayerHalf =
        !sb.deflected &&
        (this.anchorX >= snap.baseX ? sb.x >= this.anchorX - 15 : sb.x <= this.anchorX + 15);
      if (reachedPlayerHalf) {
        this.spawnSnowPuff(sb.x, sb.y, 8);
        this.bossMachine.onSnowballHitPlayer();
        continue;
      }
      if (sb.y >= groundTopY || sb.x < -60 || sb.x > CONFIG.display.logicalWidth + 60) {
        continue;
      }
      nextBalls.push(sb);
    }
    this.bossSnowballs = nextBalls;
  }

  private resolveShoulderMount(mount: SilhouetteMount): { x: number; y: number } {
    const anchors = this.silhouette.getAnchors();
    const head = anchors.head ?? { x: anchors.centerX, y: 270 };
    const leftSh = anchors.leftShoulder ?? { x: head.x - 135, y: head.y + 105 };
    const rightSh = anchors.rightShoulder ?? { x: head.x + 135, y: head.y + 105 };
    if (mount === 'head') return head;
    if (mount === 'leftShoulder') return leftSh;
    if (mount === 'rightShoulder') return rightSh;
    return { x: head.x, y: Math.max(45, head.y) };
  }

  private spawnShouldersStructures(level: ShouldersLevelDef): void {
    const anchors = this.silhouette.getAnchors();
    const shoulderFloorY = Math.max(
      anchors.leftShoulder?.y ?? 420,
      anchors.rightShoulder?.y ?? 420,
    );

    for (const b of level.blocks) {
      const m = this.resolveShoulderMount(b.mount);
      const x = m.x + b.offsetX;
      const y = b.mount === 'overheadDrop' ? Math.max(36, m.y - b.offsetY) : m.y - b.offsetY;
      const mat = CONFIG.materials[b.material];
      const body = Bodies.rectangle(x, y, b.width, b.height, {
        density: mat.density,
        restitution: mat.restitution,
        friction: mat.friction,
        frictionStatic: mat.frictionStatic,
      });
      attachMeta(body, {
        id: b.id,
        kind: 'block',
        material: b.material,
        hp: mat.maxHealth,
        maxHp: mat.maxHealth,
        scoreValue: mat.scoreValue,
        width: b.width,
        height: b.height,
        dodgeCandidate: b.hazard,
        dodgeRefX: b.hazard ? anchors.centerX : undefined,
        dodgeThresholdY: b.hazard ? shoulderFloorY : undefined,
        hitSilhouette: false,
        dodged: false,
      });
      Composite.add(this.engine.world, body);
      this.snowPiles.ensureBlock(b.id);
    }

    for (const g of level.gloops) {
      const m = this.resolveShoulderMount(g.mount);
      const radius = g.radius ?? CONFIG.gloop.radius;
      const body = Bodies.circle(m.x + g.offsetX, m.y - g.offsetY, radius, {
        density: CONFIG.gloop.density,
        restitution: CONFIG.gloop.restitution,
        friction: CONFIG.gloop.friction,
      });
      attachMeta(body, {
        id: g.id,
        kind: 'gloop',
        hp: CONFIG.gloop.maxHealth,
        maxHp: CONFIG.gloop.maxHealth,
        scoreValue: CONFIG.gloop.scoreValue,
        radius,
      });
      Composite.add(this.engine.world, body);
    }

    for (const t of level.tnts) {
      const m = this.resolveShoulderMount(t.mount);
      const size = t.size ?? CONFIG.tnt.size;
      const body = Bodies.rectangle(m.x + t.offsetX, m.y - t.offsetY, size, size, {
        density: CONFIG.tnt.density,
        restitution: CONFIG.tnt.restitution,
        friction: CONFIG.tnt.friction,
      });
      attachMeta(body, {
        id: t.id,
        kind: 'tnt',
        hp: CONFIG.tnt.maxHealth,
        maxHp: CONFIG.tnt.maxHealth,
        scoreValue: CONFIG.tnt.scoreValue,
        width: size,
        height: size,
        exploded: false,
      });
      Composite.add(this.engine.world, body);
    }
  }

  private collectBlockSnowTargets(): BlockSnowTarget[] {
    const out: BlockSnowTarget[] = [];
    for (const body of Composite.allBodies(this.engine.world)) {
      const meta = getMeta(body);
      if (!meta || meta.kind !== 'block') continue;
      out.push({
        id: meta.id,
        x: body.position.x,
        y: body.position.y,
        width: meta.width ?? 40,
        height: meta.height ?? 40,
        angle: body.angle,
      });
    }
    return out;
  }

  private addShake(amount: number): void {
    if (this.reducedMotion || !this.featureFlags.screenEffects) return;
    this.shakeMagnitude = Math.min(CONFIG.effects.shakeMaxOffset, this.shakeMagnitude + amount);
  }

  private triggerSlowMotion(): void {
    this.slowMoTriggeredThisShot = true;
    if (!this.reducedMotion && this.featureFlags.screenEffects) {
      this.slowMoRemaining = CONFIG.effects.slowMoDurationSeconds;
    }
  }

  private scaleBurstCount(baseCount: number, minCount = 1): number {
    const motionFactor = this.reducedMotion ? 1 / 3 : 1;
    return Math.max(minCount, Math.round(baseCount * motionFactor * this.particleScale));
  }

  private spawnMaterialParticles(kind: ParticleKind, x: number, y: number): void {
    if (!this.featureFlags.screenEffects) return;
    const baseCount =
      kind === 'glass'
        ? CONFIG.effects.particleBurstGlass
        : kind === 'wood'
          ? CONFIG.effects.particleBurstWood
          : kind === 'stone'
            ? CONFIG.effects.particleBurstStone
            : CONFIG.effects.particleBurstGloop;
    const count = this.scaleBurstCount(baseCount, 2);
    this.particles.spawnBurst(kind, x, y, count);
  }
}
