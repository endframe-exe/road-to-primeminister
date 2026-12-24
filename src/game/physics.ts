import { Bodies, Body, Composite, Engine, Events, type IEventCollision } from 'matter-js';
import { CONFIG, type ProjectileKind } from '../config.ts';
import type { InputFrame } from '../input/InputSource.ts';
import { computeDefaultStarThresholds } from './levelSchema.ts';
import { ParticlePool, type ParticleKind } from './particles.ts';
import { SnowPileSystem, SnowfallPool, type BlockSnowTarget } from './winter.ts';
import type {
  BodyMeta,
  ExplosionEffect,
  FloatingPopup,
  GameMode,
  GameRenderState,
  GameSoundHooks,
  LevelDefinition,
  PlayStatus,
  RenderBodySnapshot,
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
  private snowEnabled: boolean = CONFIG.winter.snowEnabledDefault;
  private shakeMagnitude = 0;
  private shakePhase = 0;
  private slowMoRemaining = 0;
  private slowMoTriggeredThisShot = false;
  private lastCreakPullDist = 0;
  private reducedMotion = false;
  private paused = false;
  private shotsCompleted = 0;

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
  }

  isSnowEnabled(): boolean {
    return this.snowEnabled;
  }

  spawnSnowPuff(x: number, y: number, count: number = CONFIG.winter.puffCountButton): void {
    if (!this.snowEnabled) return;
    const safeCount = this.reducedMotion ? Math.max(2, Math.ceil(count / 3)) : count;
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
    this.snowfall.step(clampedDt, this.reducedMotion, (x) => {
      this.snowPiles.accumulateGroundAt(x, 0.25);
    });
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

  loadLevel(level: LevelDefinition): void {
    this.resetWorld();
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
      const mat = CONFIG.materials[block.material];
      const body = Bodies.rectangle(block.x, block.y, block.width, block.height, {
        angle: block.angle ?? 0,
        density: mat.density,
        restitution: mat.restitution,
        friction: mat.friction,
        frictionStatic: mat.frictionStatic,
      });
      const blockId = block.id ?? `block-${this.nextEntityId++}`;
      attachMeta(body, {
        id: blockId,
        kind: 'block',
        material: block.material,
        hp: mat.maxHealth,
        maxHp: mat.maxHealth,
        scoreValue: mat.scoreValue,
        width: block.width,
        height: block.height,
      });
      Composite.add(this.engine.world, body);
      this.snowPiles.ensureBlock(blockId);
    }

    for (const gloop of level.gloops) {
      const radius = gloop.radius ?? CONFIG.gloop.radius;
      const body = Bodies.circle(gloop.x, gloop.y, radius, {
        density: CONFIG.gloop.density,
        restitution: CONFIG.gloop.restitution,
        friction: CONFIG.gloop.friction,
      });
      attachMeta(body, {
        id: gloop.id ?? `gloop-${this.nextEntityId++}`,
        kind: 'gloop',
        hp: CONFIG.gloop.maxHealth,
        maxHp: CONFIG.gloop.maxHealth,
        scoreValue: CONFIG.gloop.scoreValue,
        radius,
      });
      Composite.add(this.engine.world, body);
    }

    for (const tnt of level.tnts) {
      const size = tnt.size ?? CONFIG.tnt.size;
      const body = Bodies.rectangle(tnt.x, tnt.y, size, size, {
        density: CONFIG.tnt.density,
        restitution: CONFIG.tnt.restitution,
        friction: CONFIG.tnt.friction,
      });
      attachMeta(body, {
        id: tnt.id ?? `tnt-${this.nextEntityId++}`,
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

  private resetWorld(): void {
    this.engine = this.createEngine();
    this.accumulatorSeconds = 0;
    this.ticksElapsed = 0;
    this.score = 0;
    this.totalTargets = 0;
    this.projectileQueue = [];
    this.activeProjectiles = [];
    this.shotPhase = 'ready';
    this.shotElapsedSeconds = 0;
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

    const activeTimeScale =
      this.slowMoRemaining > 0 && !this.reducedMotion ? CONFIG.effects.slowMoScale : 1;

    // Step visual-only particles and screen shake at real frame rate
    this.particles.step(clampedRealDt * activeTimeScale);
    if (this.shakeMagnitude > 0) {
      this.shakePhase += clampedRealDt * 55;
      this.shakeMagnitude = Math.max(
        0,
        this.shakeMagnitude - CONFIG.effects.shakeDecayPerSecond * clampedRealDt,
      );
    }

    this.accumulatorSeconds += clampedRealDt * activeTimeScale;

    if (input && this.mode === 'level') {
      this.processInput(input);
    }

    let steps = 0;
    const fixedDt = CONFIG.loop.fixedDt;
    const fixedMs = fixedDt * 1000;

    while (
      this.accumulatorSeconds >= fixedDt - 1e-9 &&
      steps < CONFIG.loop.maxPhysicsStepsPerFrame
    ) {
      this.accumulatorSeconds = Math.max(0, this.accumulatorSeconds - fixedDt);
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
    if (this.mode !== 'level' || this.status !== 'playing' || this.shotPhase !== 'ready') {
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

  triggerActiveAbility(): boolean {
    if (this.mode !== 'level' || this.shotPhase !== 'flying') {
      return false;
    }
    let triggered = false;
    for (const proj of [...this.activeProjectiles]) {
      const meta = getMeta(proj);
      if (!meta || meta.abilityUsed) {
        continue;
      }
      if (this.activateProjectileAbility(proj, meta)) {
        triggered = true;
      }
    }
    return triggered;
  }

  private processInput(input: InputFrame): void {
    if (this.status !== 'playing') {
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
    this.settleSeconds = 0;
    this.slowMoTriggeredThisShot = false;
    this.lastCreakPullDist = 0;
    this.activeHint = null;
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
    if (this.mode !== 'level') {
      return;
    }

    for (const pair of event.pairs) {
      const bodyA = pair.bodyA;
      const bodyB = pair.bodyB;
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
        if (!this.reducedMotion) {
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
    if (meta.kind === 'ground' || meta.kind === 'wall' || meta.kind === 'projectile') {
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
    const sparkCount = this.reducedMotion
      ? Math.ceil(CONFIG.effects.particleBurstExplosion / 3)
      : CONFIG.effects.particleBurstExplosion;
    this.particles.spawnBurst('spark', cx, cy, sparkCount, 120, 460);
    this.particles.spawnBurst('smoke', cx, cy, Math.ceil(sparkCount / 2), 40, 160);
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

    if (this.mode !== 'level' || this.status !== 'playing') {
      return;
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

    const targetsLeft = gloopCount;
    if (targetsLeft === 0) {
      // Wait briefly if TNT/explosions are still resolving, then win cleanly.
      this.settleSeconds += fixedDt;
      if (this.settleSeconds >= 0.4 || this.shotPhase === 'ready') {
        const bonus = this.projectileQueue.length * CONFIG.scoring.unusedProjectileBonus;
        if (bonus > 0) {
          this.awardScore(this.anchorX, this.anchorY - 80, bonus, '#4ade80');
        }
        if (this.shotPhase === 'flying') {
          this.shotsCompleted += 1;
        }
        this.status = 'won';
        this.shotPhase = 'ready';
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
        this.settleSeconds = 0;
        this.shotsCompleted += 1;

        if (this.countTargetsLeft() === 0) {
          const bonus = this.projectileQueue.length * CONFIG.scoring.unusedProjectileBonus;
          if (bonus > 0) {
            this.awardScore(this.anchorX, this.anchorY - 80, bonus, '#4ade80');
          }
          this.status = 'won';
        } else if (this.projectileQueue.length === 0) {
          this.status = 'lost';
        } else {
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
    const bodies: RenderBodySnapshot[] = [];
    for (const body of Composite.allBodies(this.engine.world)) {
      const meta = getMeta(body);
      if (!meta || meta.kind === 'wall') {
        continue;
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
        squash: meta.squash ?? 0,
        snowDepth: meta.kind === 'block' ? this.snowPiles.getBlockSnow(meta.id) : 0,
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
      timeScale: this.slowMoRemaining > 0 && !this.reducedMotion ? CONFIG.effects.slowMoScale : 1,
      reducedMotion: this.reducedMotion,
      paused: this.paused,
      shotPhase: this.shotPhase,
      shotsCompleted: this.shotsCompleted,
      snowEnabled: this.snowEnabled,
      snowflakes: this.snowfall.flakes,
      groundSnowColumns: this.snowPiles.groundColumns,
    };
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
    if (this.reducedMotion) return;
    this.shakeMagnitude = Math.min(CONFIG.effects.shakeMaxOffset, this.shakeMagnitude + amount);
  }

  private triggerSlowMotion(): void {
    this.slowMoTriggeredThisShot = true;
    if (!this.reducedMotion) {
      this.slowMoRemaining = CONFIG.effects.slowMoDurationSeconds;
    }
  }

  private spawnMaterialParticles(kind: ParticleKind, x: number, y: number): void {
    const baseCount =
      kind === 'glass'
        ? CONFIG.effects.particleBurstGlass
        : kind === 'wood'
          ? CONFIG.effects.particleBurstWood
          : kind === 'stone'
            ? CONFIG.effects.particleBurstStone
            : CONFIG.effects.particleBurstGloop;
    const count = this.reducedMotion ? Math.max(3, Math.ceil(baseCount / 3)) : baseCount;
    this.particles.spawnBurst(kind, x, y, count);
  }
}
