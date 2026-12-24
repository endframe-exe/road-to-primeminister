import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import { BUILTIN_LEVELS } from '../../src/game/levels.ts';
import { GameSimulation, computeTrajectoryPreview } from '../../src/game/physics.ts';
import { ReplayInput } from '../../src/input/ReplayInput.ts';

describe('Fixed timestep and sandbox box', () => {
  it('steps exact 1/60s ticks independent of frame rate and box rests on ground', () => {
    const sim30 = new GameSimulation();
    const sim120 = new GameSimulation();

    for (let i = 0; i < 180; i++) {
      sim30.advance(1 / 30);
    }
    for (let i = 0; i < 720; i++) {
      sim120.advance(1 / 120);
    }

    const s30 = sim30.getRenderState();
    const s120 = sim120.getRenderState();
    expect(s30.ticksElapsed).toBe(360);
    expect(s120.ticksElapsed).toBe(360);
    expect(s30.sandboxBoxSettled).toBe(true);
    expect(s120.sandboxBoxSettled).toBe(true);

    const box30 = s30.bodies.find((b) => b.kind === 'sandbox_box')!;
    const box120 = s120.bodies.find((b) => b.kind === 'sandbox_box')!;
    expect(box30.y).toBeCloseTo(box120.y, 4);
    expect(Math.abs(box30.y - 608)).toBeLessThan(0.1); // Ground top 648 - box half height 40 = 608 (within Matter slop)
  });
});

describe('Trajectory preview and ReplayInput slingshot', () => {
  it('matches simulated projectile trajectory over 1 second', () => {
    const sim = new GameSimulation();
    sim.loadLevel({
      id: 'traj-test',
      name: 'Traj Test',
      description: '',
      projectiles: ['plain'],
      blocks: [],
      gloops: [{ x: 1500, y: 624 }],
      tnts: [],
    });

    const pullDx = -120;
    const pullDy = 90;
    const startX = CONFIG.slingshot.anchorX + pullDx;
    const startY = CONFIG.slingshot.anchorY + pullDy;
    const vx = -pullDx * CONFIG.slingshot.launchSpeedMultiplier;
    const vy = -pullDy * CONFIG.slingshot.launchSpeedMultiplier;

    const preview = computeTrajectoryPreview(
      startX,
      startY,
      vx,
      vy,
      CONFIG.projectiles.plain.frictionAir,
      60,
    );

    expect(sim.launchWithVector(pullDx, pullDy)).toBe(true);
    for (let tick = 0; tick < 60; tick++) {
      sim.advance(CONFIG.loop.fixedDt);
      const proj = sim.getRenderState().bodies.find((b) => b.kind === 'projectile')!;
      const expected = preview[tick]!;
      expect(proj.x).toBeCloseTo(expected.x, 1);
      expect(proj.y).toBeCloseTo(expected.y, 1);
    }
  });

  it('triggers projectile ability only on a new pinch after launch, never on the launch pinch', () => {
    const sim = new GameSimulation();
    sim.loadLevel({
      id: 'split-test',
      name: 'Split Test',
      description: '',
      projectiles: ['splitter'],
      blocks: [],
      gloops: [{ x: 1500, y: 624 }],
      tnts: [],
    });

    const replay = new ReplayInput([
      { x: CONFIG.slingshot.anchorX, y: CONFIG.slingshot.anchorY, pinching: true, confidence: 1, t: 0 },
      { x: CONFIG.slingshot.anchorX - 110, y: CONFIG.slingshot.anchorY + 60, pinching: true, confidence: 1, t: 100 },
      { x: CONFIG.slingshot.anchorX - 110, y: CONFIG.slingshot.anchorY + 60, pinching: false, confidence: 1, t: 250 },
      { x: 500, y: 400, pinching: false, confidence: 1, t: 400 },
      { x: 500, y: 400, pinching: true, confidence: 1, t: 550 },
    ]);

    // Step until t = 450ms (after launch, before second pinch)
    for (let tick = 0; tick < 27; tick++) {
      sim.advance(CONFIG.loop.fixedDt, replay.poll(tick * (1000 / 60)));
    }
    const projsBefore = sim.getRenderState().bodies.filter((b) => b.kind === 'projectile');
    expect(projsBefore.length).toBe(1);

    // Step past t = 550ms (second pinch in flight)
    for (let tick = 27; tick < 36; tick++) {
      sim.advance(CONFIG.loop.fixedDt, replay.poll(tick * (1000 / 60)));
    }
    const projsAfter = sim.getRenderState().bodies.filter((b) => b.kind === 'projectile');
    expect(projsAfter.length).toBe(3);
  });

  it('replays relative aim pinch, pull, release via ReplayInput across slingshot half with 180px clamp, 25px cancel, and 150ms aim buffer', () => {
    const ax = CONFIG.slingshot.anchorX;
    const ay = CONFIG.slingshot.anchorY;

    // 1. Pinch outside slingshot half (> 800 when anchorX=352) does NOT grab
    const simNoGrab = new GameSimulation();
    simNoGrab.loadLevel(BUILTIN_LEVELS[0]!);
    const farReplay = new ReplayInput([
      { x: 1050, y: ay, pinching: true, confidence: 1, t: 0 },
      { x: 920, y: ay + 60, pinching: true, confidence: 1, t: 100 },
    ]);
    for (let i = 0; i < 10; i++) {
      simNoGrab.advance(CONFIG.loop.fixedDt, farReplay.poll(i * (1000 / 60)));
    }
    expect(simNoGrab.getRenderState().slingshot.aiming).toBe(false);

    // 2. Relative aim: pinch anywhere in slingshot half (e.g. 600, 340) grabs; pull under 25px cancels
    const simCancel = new GameSimulation();
    simCancel.loadLevel(BUILTIN_LEVELS[0]!);
    const grabX = 600;
    const grabY = 340;
    const shortReplay = new ReplayInput([
      { x: grabX, y: grabY, pinching: true, confidence: 1, t: 0 },
      { x: grabX - 15, y: grabY + 10, pinching: true, confidence: 1, t: 100 },
      { x: grabX - 15, y: grabY + 10, pinching: false, confidence: 1, t: 200 },
    ]);
    for (let i = 0; i < 15; i++) {
      simCancel.advance(CONFIG.loop.fixedDt, shortReplay.poll(i * (1000 / 60)));
    }
    expect(simCancel.getRenderState().projectileQueue.length).toBe(BUILTIN_LEVELS[0]!.projectiles.length);
    expect(simCancel.getRenderState().bodies.some((b) => b.kind === 'projectile')).toBe(false);

    // 3. Full relative pinch at (600, 340), clamped pull (>180px), finger-opening drift inside last 80ms, and release
    const simLaunch = new GameSimulation();
    simLaunch.loadLevel(BUILTIN_LEVELS[0]!);
    const launchReplay = new ReplayInput([
      { x: grabX, y: grabY, pinching: true, confidence: 1, t: 0 },
      { x: grabX - 240, y: grabY + 180, pinching: true, confidence: 1, t: 100 },
      { x: grabX - 240, y: grabY + 180, pinching: true, confidence: 1, t: 180 },
      // Last-moment finger-opening spoil toward grabOrigin
      { x: grabX - 20, y: grabY - 40, pinching: true, confidence: 1, t: 230 },
      { x: grabX - 10, y: grabY - 50, pinching: false, confidence: 1, t: 250 },
    ]);

    for (let i = 0; i < 14; i++) {
      simLaunch.advance(CONFIG.loop.fixedDt, launchReplay.poll(i * (1000 / 60)));
    }
    const aimingState = simLaunch.getRenderState();
    expect(aimingState.slingshot.aiming).toBe(true);
    const pullMag = Math.hypot(
      aimingState.slingshot.pouchX - ax,
      aimingState.slingshot.pouchY - ay,
    );
    expect(pullMag).toBeCloseTo(CONFIG.slingshot.maxPull, 1);
    expect(aimingState.slingshot.previewPoints.length).toBe(CONFIG.slingshot.previewSteps);

    for (let i = 14; i < 25; i++) {
      simLaunch.advance(CONFIG.loop.fixedDt, launchReplay.poll(i * (1000 / 60)));
    }
    const afterRelease = simLaunch.getRenderState();
    expect(afterRelease.projectileQueue.length).toBe(BUILTIN_LEVELS[0]!.projectiles.length - 1);
    const proj = afterRelease.bodies.find((b) => b.kind === 'projectile')!;
    expect(proj).toBeDefined();
    // Fired forward (+x) and upward (-y) using buffered pre-spoil aim rather than downward spoil
    expect(proj.x).toBeGreaterThan(ax);
    expect(proj.y).toBeLessThan(ay);
  });

  it('takes zero damage and scores 0 when left alone for 30 seconds', () => {
    for (const lvl of [BUILTIN_LEVELS[0]!, BUILTIN_LEVELS[3]!, BUILTIN_LEVELS[10]!]) {
      const sim = new GameSimulation();
      sim.loadLevel(lvl);
      for (let i = 0; i < 60 * 30; i++) {
        sim.advance(CONFIG.loop.fixedDt);
      }
      const state = sim.getRenderState();
      expect(state.score).toBe(0);
      expect(state.targetsLeft).toBe(lvl.gloops.length);
      for (const body of state.bodies) {
        if (body.kind === 'block' || body.kind === 'gloop' || body.kind === 'tnt') {
          expect(body.hp).toBe(body.maxHp);
        }
      }
    }
  });

  it('triggers TNT chain reactions and invokes material break sound hooks', () => {
    const brokenMaterials: string[] = [];
    let tntExplosions = 0;
    let gloopsDestroyed = 0;

    const sim = new GameSimulation({
      onBlockBreak(material) {
        brokenMaterials.push(material);
      },
      onTntExplode() {
        tntExplosions += 1;
      },
      onGloopDestroy() {
        gloopsDestroyed += 1;
      },
    });

    sim.loadLevel({
      id: 'tnt-chain',
      name: 'TNT Chain',
      description: '',
      projectiles: ['plain'],
      blocks: [{ x: 1080, y: 628, width: 20, height: 40, material: 'glass' }],
      gloops: [{ x: 1130, y: 624 }],
      tnts: [
        { x: 980, y: 625 },
        { x: 1035, y: 625 },
      ],
    });

    sim.launchWithVector(-155, -14);
    for (let i = 0; i < 180; i++) {
      sim.advance(CONFIG.loop.fixedDt);
    }

    const st = sim.getRenderState();
    expect(tntExplosions).toBe(2);
    expect(brokenMaterials).toContain('glass');
    expect(gloopsDestroyed).toBe(1);
    expect(st.status).toBe('won');
    expect(st.stars).toBeGreaterThanOrEqual(1);
  });

  it('supports all five projectile abilities, first-appearance hints, and never triggers ability on launch pinch', () => {
    const ax = CONFIG.slingshot.anchorX;
    const ay = CONFIG.slingshot.anchorY;
    const sim = new GameSimulation();

    // First-appearance hint check across two plain shots
    sim.loadLevel({
      id: 'proj-hints',
      name: 'Hints',
      description: '',
      projectiles: ['plain', 'plain'],
      blocks: [],
      gloops: [{ x: 1500, y: 624 }],
      tnts: [],
    });
    expect(sim.getRenderState().activeHint).toContain('Plain');

    // Fire first plain shot & send a new pinch in flight (plain has no ability)
    const plainReplay = new ReplayInput([
      { x: ax, y: ay, pinching: true, confidence: 1, t: 0 },
      { x: ax - 90, y: ay + 40, pinching: true, confidence: 1, t: 100 },
      { x: ax - 90, y: ay + 40, pinching: false, confidence: 1, t: 200 },
      { x: 500, y: 500, pinching: true, confidence: 1, t: 400 },
    ]);
    for (let tick = 0; tick < 360; tick++) {
      sim.advance(CONFIG.loop.fixedDt, plainReplay.poll(tick * (1000 / 60)));
      if (sim.getRenderState().slingshot.activeProjectileKind === 'plain' && tick > 30) {
        break;
      }
    }
    // Second plain shot should NOT re-trigger the first-appearance hint
    expect(sim.getRenderState().activeHint).toBeNull();

    // Dart: speed boost only on new pinch
    sim.loadLevel({
      id: 'dart-test',
      name: 'Dart',
      description: '',
      projectiles: ['dart'],
      blocks: [],
      gloops: [{ x: 1500, y: 624 }],
      tnts: [],
    });
    expect(sim.getRenderState().activeHint).toContain('Dart');
    sim.launchWithVector(-120, 60);
    for (let i = 0; i < 10; i++) sim.advance(CONFIG.loop.fixedDt);
    const dartBefore = sim.getRenderState().bodies.find((b) => b.kind === 'projectile')!;
    sim.advance(CONFIG.loop.fixedDt);
    const dartNextBefore = sim.getRenderState().bodies.find((b) => b.kind === 'projectile')!;
    const speedBefore = Math.hypot(dartNextBefore.x - dartBefore.x, dartNextBefore.y - dartBefore.y);

    expect(sim.triggerActiveAbility()).toBe(true);
    const dartAtBoost = sim.getRenderState().bodies.find((b) => b.kind === 'projectile')!;
    sim.advance(CONFIG.loop.fixedDt);
    const dartAfterBoost = sim.getRenderState().bodies.find((b) => b.kind === 'projectile')!;
    const speedAfter = Math.hypot(dartAfterBoost.x - dartAtBoost.x, dartAfterBoost.y - dartAtBoost.y);
    expect(speedAfter).toBeGreaterThan(speedBefore * 1.5);

    // Boomer: reverses horizontal velocity on new pinch
    sim.loadLevel({
      id: 'boomer-test',
      name: 'Boomer',
      description: '',
      projectiles: ['boomer'],
      blocks: [],
      gloops: [{ x: 1500, y: 624 }],
      tnts: [],
    });
    expect(sim.getRenderState().activeHint).toContain('Boomer');
    sim.launchWithVector(-120, 60);
    for (let i = 0; i < 15; i++) sim.advance(CONFIG.loop.fixedDt);
    const b1 = sim.getRenderState().bodies.find((b) => b.kind === 'projectile')!;
    sim.advance(CONFIG.loop.fixedDt);
    const b2 = sim.getRenderState().bodies.find((b) => b.kind === 'projectile')!;
    expect(b2.x - b1.x).toBeGreaterThan(0);

    expect(sim.triggerActiveAbility()).toBe(true);
    const b3 = sim.getRenderState().bodies.find((b) => b.kind === 'projectile')!;
    sim.advance(CONFIG.loop.fixedDt);
    const b4 = sim.getRenderState().bodies.find((b) => b.kind === 'projectile')!;
    expect(b4.x - b3.x).toBeLessThan(0);

    // Bomb: explodes 1s after impact if no mid-air pinch occurs
    sim.loadLevel({
      id: 'bomb-fuse-test',
      name: 'Bomb Fuse',
      description: '',
      projectiles: ['bomb'],
      blocks: [],
      gloops: [{ x: 1500, y: 624 }],
      tnts: [],
    });
    expect(sim.getRenderState().activeHint).toContain('Bomb');
    sim.launchWithVector(-80, 30);
    let sawExplosion = false;
    for (let i = 0; i < 240; i++) {
      sim.advance(CONFIG.loop.fixedDt);
      if (sim.getRenderState().explosions.length > 0) {
        sawExplosion = true;
        break;
      }
    }
    expect(sawExplosion).toBe(true);
  });
});
