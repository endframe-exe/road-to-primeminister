import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import { GameSimulation } from '../../src/game/physics.ts';
import { DualHandTracker } from '../../src/input/dualHandTracker.ts';
import type { InputFrame } from '../../src/input/InputSource.ts';
import type { NormalizedLandmark } from '../../src/input/pinchMath.ts';
import { ReplayInput } from '../../src/input/ReplayInput.ts';

function makeHandLandmarks(
  logicalX: number,
  logicalY: number,
  opts: { pinching: boolean; openPalm: boolean },
): NormalizedLandmark[] {
  // mirrorLandmarkX: mirrorX = 1 - rawX -> rawX = 1 - logicalX / 1600
  const rawX = 1 - logicalX / CONFIG.display.logicalWidth;
  const rawY = logicalY / CONFIG.display.logicalHeight;
  const lms: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: rawX, y: rawY, z: 0 }));

  // Wrist [0] below center, middle MCP [9] above wrist (span ~0.12)
  lms[0] = { x: rawX, y: rawY + 0.12, z: 0 };
  lms[9] = { x: rawX, y: rawY, z: 0 };

  const tipDelta = opts.pinching ? 0.008 : 0.075;
  lms[4] = { x: rawX - tipDelta * 0.5, y: rawY, z: 0 };
  lms[8] = { x: rawX + tipDelta * 0.5, y: rawY, z: 0 };

  if (opts.openPalm) {
    // Tips strictly farther from wrist than PIP joints [6,10,14,18]
    lms[6] = { x: rawX + 0.03, y: rawY + 0.03, z: 0 };
    lms[8] = { x: rawX + tipDelta * 0.5, y: rawY - 0.08, z: 0 };
    lms[10] = { x: rawX, y: rawY + 0.02, z: 0 };
    lms[12] = { x: rawX, y: rawY - 0.09, z: 0 };
    lms[14] = { x: rawX - 0.02, y: rawY + 0.03, z: 0 };
    lms[16] = { x: rawX - 0.02, y: rawY - 0.08, z: 0 };
    lms[18] = { x: rawX - 0.04, y: rawY + 0.04, z: 0 };
    lms[20] = { x: rawX - 0.04, y: rawY - 0.07, z: 0 };
    // Adjust midpoint back roughly to (rawX, rawY)
    lms[4] = { x: rawX - 0.07, y: rawY + 0.08, z: 0 };
    lms[8] = { x: rawX + 0.07, y: rawY - 0.08, z: 0 };
  }

  return lms;
}

describe('DualHandTracker & Two-Hand Powers', () => {
  it('locks aiming hand until release even when MediaPipe swaps array indices or secondary crosses mid-drag', () => {
    const tracker = new DualHandTracker();
    tracker.setSensitivity(1.0);
    tracker.setAnchorX(1248);

    // Frame 1: Right hand (1248, 468) open; Left hand (420, 420) open
    tracker.processDetections(
      [
        makeHandLandmarks(420, 420, { pinching: false, openPalm: true }),
        makeHandLandmarks(1248, 468, { pinching: false, openPalm: true }),
      ],
      1600,
      900,
      100,
    );
    const snap1 = tracker.poll(100, true);
    expect(snap1.primaryFrame.x).toBeGreaterThan(900);
    expect(snap1.primaryFrame.secondary?.openPalm).toBe(true);
    const aimSlot = snap1.primarySlot;

    // Frame 2: Right hand pinches & pulls out to (1390, 485) -> grabs & locks!
    tracker.processDetections(
      [
        makeHandLandmarks(420, 420, { pinching: false, openPalm: true }),
        makeHandLandmarks(1248, 468, { pinching: true, openPalm: false }),
      ],
      1600,
      900,
      133,
    );
    const snap2 = tracker.poll(133, true);
    expect(snap2.lockedAimSlot).toBe(aimSlot);
    expect(snap2.primaryFrame.pinching).toBe(true);

    // Pull aiming hand cleanly while MediaPipe detects both hands
    tracker.processDetections(
      [
        makeHandLandmarks(600, 430, { pinching: false, openPalm: true }),
        makeHandLandmarks(1390, 485, { pinching: true, openPalm: false }),
      ],
      1600,
      900,
      166,
    );

    // Frame 4: MediaPipe swaps array indices + secondary enters slingshot zone & pinches!
    // Primary aiming hand MUST remain locked without swapping!
    tracker.processDetections(
      [
        makeHandLandmarks(1395, 485, { pinching: true, openPalm: false }), // aim hand pulled (now index 0)
        makeHandLandmarks(1248, 468, { pinching: true, openPalm: false }), // secondary inside pouch zone (index 1)
      ],
      1600,
      900,
      200,
    );
    const snap3 = tracker.poll(200, true);
    expect(snap3.lockedAimSlot).toBe(aimSlot);
    expect(snap3.primarySlot).toBe(aimSlot);
    expect(snap3.primaryFrame.x).toBeGreaterThan(1300);
    expect(snap3.primaryFrame.secondary?.pinching).toBe(true);

    // Release unlocks cleanly
    tracker.processDetections(
      [
        makeHandLandmarks(1395, 485, { pinching: false, openPalm: false }),
        makeHandLandmarks(500, 420, { pinching: false, openPalm: true }),
      ],
      1600,
      900,
      233,
    );
    const snap4 = tracker.poll(233, true);
    expect(snap4.lockedAimSlot).toBeNull();
    expect(snap4.primaryFrame.pinching).toBe(false);
  });

  it('keeps single-hand play cleanly without secondary hand interference', () => {
    const tracker = new DualHandTracker();
    tracker.setSensitivity(1.0);
    tracker.setAnchorX(1248);

    tracker.processDetections(
      [makeHandLandmarks(1248, 468, { pinching: true, openPalm: false })],
      1600,
      900,
      100,
    );
    const snap = tracker.poll(100, true);
    expect(snap.primaryFrame.confidence).toBe(1);
    expect(snap.primaryFrame.pinching).toBe(true);
    expect(snap.primaryFrame.secondary).toBeUndefined();
  });

  it('activates open-palm shield to deflect boss snowballs and falling debris with cooldown ring', () => {
    const sim = new GameSimulation();
    sim.loadBossLevel({ anchorX: 1248, anchorY: 468, bossBaseX: 350 });

    // Force Phase 3 (snowballs) cleanly using timed shots (avoiding 300ms boss dodge)
    const settleShot = () => {
      for (let t = 0; t < 240 && sim.getRenderState().shotPhase === 'flying'; t++) {
        sim.advance(1 / 60);
      }
    };
    sim.launchWithVector(164, 10); // Shot 1 (plain) -> Phase 2 (Ice Shield)
    settleShot();
    sim.launchWithVector(164, 10); // Shot 2 (bomb) -> impact + 1s fuse breaks shield
    settleShot();
    sim.launchWithVector(164, 10); // Shot 3 (dart) -> Phase 3 (snowballs)
    settleShot();

    expect(sim.getRenderState().boss?.phase).toBe('snowballs');

    // Hold open palm up on secondary hand in snowball arc to deflect thrown snowballs
    let shieldActivated = false;
    let blockedAtLeastOne = false;
    for (let i = 0; i < 240; i++) {
      const frame: InputFrame = {
        x: 1248,
        y: 468,
        pinching: false,
        confidence: 1,
        t: i * (1000 / 60),
        secondary: {
          x: 740,
          y: 480,
          pinching: false,
          openPalm: true,
          confidence: 1,
        },
      };
      sim.advance(1 / 60, frame);
      const st = sim.getRenderState();
      if (st.twoHand?.shield.active) shieldActivated = true;
      if ((st.boss?.snowballsBlocked ?? 0) > 0) blockedAtLeastOne = true;
    }

    expect(shieldActivated).toBe(true);
    expect(blockedAtLeastOne).toBe(true);

    // Verify shield enters cooldown and cooldown ring progresses after max duration expires
    const afterExp = sim.getRenderState().twoHand!;
    expect(afterExp.shield.active).toBe(false);
    expect(afterExp.shield.cooldownRemaining).toBeGreaterThan(0);
    expect(afterExp.shield.ringProgress).toBeLessThan(1);

    // Also verify debris deflection on a sandbox/level falling block
    const debrisSim = new GameSimulation();
    debrisSim.loadSandbox();
    // Place block in custom level and test shield deflection
    debrisSim.loadLevel({
      id: 'shield-debris-test',
      name: 'Shield Debris',
      description: 'Test',
      slingshot: { x: 1248, y: 468 },
      projectiles: ['plain'],
      blocks: [{ x: 600, y: 120, width: 44, height: 44, material: 'wood' }],
      gloops: [{ x: 300, y: 615 }],
      tnts: [],
    });
    for (let i = 0; i < 45; i++) {
      debrisSim.advance(1 / 60, {
        x: 1248,
        y: 468,
        pinching: false,
        confidence: 1,
        t: i * (1000 / 60),
        secondary: { x: 600, y: 380, pinching: false, openPalm: true, confidence: 1 },
      });
    }
    const blockBody = debrisSim.getRenderState().bodies.find((b) => b.kind === 'block');
    expect(blockBody).toBeDefined();
    // Block bounced upward/away from shield around y=380 rather than crashing straight down onto y=615
    expect(blockBody!.y).toBeLessThan(430);
  });

  it('triggers sideways swipe wind gust that visibly bends the shot in flight + cooldown ring', () => {
    const runShot = (withSwipe: boolean) => {
      const sim = new GameSimulation();
      sim.loadLevel({
        id: 'wind-test',
        name: 'Wind Test',
        description: 'Test',
        slingshot: { x: 1248, y: 468 },
        projectiles: ['plain', 'plain'],
        blocks: [{ x: 400, y: 610, width: 40, height: 40, material: 'wood' }],
        gloops: [{ x: 300, y: 615 }],
        tnts: [],
      });

      const frames: InputFrame[] = [
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 40 },
        { x: 1380, y: 520, pinching: true, confidence: 1, t: 160 },
        { x: 1380, y: 520, pinching: false, confidence: 1, t: 280 },
      ];
      if (withSwipe) {
        // Fast rightward swipe (~180 px over 80 ms => 2250 px/s) pushes shot back toward right
        frames.push(
          {
            x: 1380,
            y: 520,
            pinching: false,
            confidence: 1,
            t: 320,
            secondary: { x: 450, y: 400, pinching: false, openPalm: false, confidence: 1 },
          },
          {
            x: 1380,
            y: 520,
            pinching: false,
            confidence: 1,
            t: 400,
            secondary: { x: 640, y: 400, pinching: false, openPalm: false, confidence: 1 },
          },
        );
      }

      const replay = new ReplayInput(frames, false);
      let sawWindActive = false;
      let projXAtHalfSec = 0;

      for (let tick = 0; tick < 55; tick++) {
        sim.advance(1 / 60, replay.poll(tick * (1000 / 60)));
        const st = sim.getRenderState();
        if (st.twoHand?.wind.active) sawWindActive = true;
        if (tick === 50) {
          projXAtHalfSec = st.bodies.find((b) => b.kind === 'projectile')?.x ?? 0;
        }
      }
      return { sawWindActive, projXAtHalfSec, twoHand: sim.getRenderState().twoHand! };
    };

    const calm = runShot(false);
    const windy = runShot(true);

    expect(calm.sawWindActive).toBe(false);
    expect(windy.sawWindActive).toBe(true);
    expect(windy.twoHand.wind.dir).toBe(1);
    // Rightward gust slows/bends the leftward projectile significantly toward +X
    expect(windy.projXAtHalfSec).toBeGreaterThan(calm.projXAtHalfSec + 30);
  });

  it('freezes time for 2 seconds on secondary pinch-and-hold and nudges strictly one block', () => {
    const sim = new GameSimulation();
    sim.loadLevel({
      id: 'freeze-test',
      name: 'Freeze Test',
      description: 'Test',
      slingshot: { x: 1248, y: 468 },
      projectiles: ['plain'],
      blocks: [
        { id: 'block-a', x: 520, y: 624, width: 48, height: 48, material: 'wood' },
        { id: 'block-b', x: 760, y: 624, width: 48, height: 48, material: 'wood' },
      ],
      gloops: [{ x: 140, y: 615 }],
      tnts: [],
    });

    // Launch shot so a projectile is mid-flight before freeze
    sim.launchWithVector(140, 20);
    for (let i = 0; i < 8; i++) sim.advance(1 / 60);

    const beforeFreezeState = sim.getRenderState();
    const beforeProj = beforeFreezeState.bodies.find((b) => b.kind === 'projectile')!;
    const beforeBlockA = beforeFreezeState.bodies.find((b) => b.id === 'block-a')!;
    const beforeBlockB = beforeFreezeState.bodies.find((b) => b.id === 'block-b')!;
    const frozenTicksStart = beforeFreezeState.ticksElapsed;

    // Step 1: Secondary pinches near block-a and holds past freezeHoldTriggerMs (220ms -> ~15 ticks)
    for (let i = 0; i < 20; i++) {
      sim.advance(1 / 60, {
        x: 1248,
        y: 468,
        pinching: false,
        confidence: 1,
        t: i * (1000 / 60),
        secondary: { x: 520, y: 600, pinching: true, openPalm: false, confidence: 1 },
      });
    }

    const midFreeze = sim.getRenderState();
    expect(midFreeze.twoHand?.freeze.active).toBe(true);
    expect(midFreeze.timeScale).toBe(0);

    // Step 2: Nudge block-a upward/right cleanly within 115px cap, then sweep to block-b
    let nudgedMidPos = { x: 0, y: 0 };
    for (let i = 20; i < 35; i++) {
      sim.advance(1 / 60, {
        x: 1248,
        y: 468,
        pinching: false,
        confidence: 1,
        t: i * (1000 / 60),
        secondary: { x: 570, y: 550, pinching: true, openPalm: false, confidence: 1 },
      });
    }
    const midBlockA = sim.getRenderState().bodies.find((b) => b.id === 'block-a')!;
    nudgedMidPos = { x: midBlockA.x, y: midBlockA.y };

    for (let i = 35; i < 50; i++) {
      sim.advance(1 / 60, {
        x: 1248,
        y: 468,
        pinching: false,
        confidence: 1,
        t: i * (1000 / 60),
        secondary: { x: 760, y: 560, pinching: true, openPalm: false, confidence: 1 },
      });
    }

    const afterNudge = sim.getRenderState();
    const afterProj = afterNudge.bodies.find((b) => b.kind === 'projectile')!;
    const afterBlockB = afterNudge.bodies.find((b) => b.id === 'block-b')!;

    expect(afterNudge.twoHand?.freeze.nudgedBodyId).toBe('block-a');
    expect(nudgedMidPos.x).toBeGreaterThan(beforeBlockA.x + 25);
    expect(nudgedMidPos.y).toBeLessThan(beforeBlockA.y - 20);
    // Block B was NOT nudged (strictly one block per freeze)
    expect(Math.hypot(afterBlockB.x - beforeBlockB.x, afterBlockB.y - beforeBlockB.y)).toBeLessThan(5);
    // Projectile remained frozen once freeze engaged (~14 ticks pre-trigger)
    expect(afterNudge.ticksElapsed - frozenTicksStart).toBeLessThan(16);
    expect(afterProj.x).toBeLessThan(beforeProj.x);

    // Step 3: Advance remaining freeze duration (~2.0s total) -> unfreezes & enters cooldown
    for (let i = 0; i < 110; i++) {
      sim.advance(1 / 60, {
        x: 1248,
        y: 468,
        pinching: false,
        confidence: 1,
        t: (50 + i) * (1000 / 60),
      });
    }

    const resumed = sim.getRenderState();
    expect(resumed.twoHand?.freeze.active).toBe(false);
    expect(resumed.twoHand?.freeze.cooldownRemaining).toBeGreaterThan(0);
    expect(resumed.timeScale).toBe(1);
    expect(resumed.ticksElapsed).toBeGreaterThan(afterNudge.ticksElapsed + 5);
  });

  it('replay verifies mid-drag lock resists secondary pinch inside slingshot half', () => {
    const sim = new GameSimulation();
    sim.loadLevel({
      id: 'drag-lock-test',
      name: 'Drag Lock',
      description: 'Test',
      slingshot: { x: 1248, y: 468 },
      projectiles: ['plain'],
      blocks: [],
      gloops: [{ x: 300, y: 615 }],
      tnts: [],
    });

    const frames: InputFrame[] = [
      { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
      { x: 1248, y: 468, pinching: true, confidence: 1, t: 30 },
      {
        x: 1390,
        y: 495,
        pinching: true,
        confidence: 1,
        t: 120,
        // Secondary hand pinches right on anchor while primary is aiming!
        secondary: { x: 1248, y: 468, pinching: true, openPalm: false, confidence: 1 },
      },
      {
        x: 1390,
        y: 495,
        pinching: true,
        confidence: 1,
        t: 220,
        secondary: { x: 1248, y: 468, pinching: false, openPalm: false, confidence: 1 },
      },
      { x: 1390, y: 495, pinching: false, confidence: 1, t: 260 },
    ];
    const replay = new ReplayInput(frames, false);
    for (let i = 0; i < 20; i++) {
      sim.advance(1 / 60, replay.poll(i * (1000 / 60)));
    }
    const st = sim.getRenderState();
    expect(st.shotPhase).toBe('flying');
    expect(st.bodies.some((b) => b.kind === 'projectile')).toBe(true);
  });
});
