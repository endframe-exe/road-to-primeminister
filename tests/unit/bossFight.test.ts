import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import { KingGloopStateMachine } from '../../src/game/bossStateMachine.ts';
import { GameSimulation } from '../../src/game/physics.ts';
import { ReplayInput } from '../../src/input/ReplayInput.ts';

describe('KingGloopStateMachine & Boss Fight', () => {
  it('reacts to preview line after a 300ms delay so quick flicks fool him, and tracks face gaze', () => {
    const boss = new KingGloopStateMachine(350, 592, -1);
    boss.reset(350, 592, -1);
    const dt = 1 / 60;

    // Aim high for 180ms (< 300ms delay): King Gloop stays idle
    for (let i = 0; i < 11; i++) {
      boss.step(dt, true, 560, { x: 1100, y: 200 });
    }
    expect(boss.getSnapshot().pose).toBe('idle');
    expect(boss.getSnapshot().eyeLookX).toBeGreaterThan(0.5);

    // Continue holding steady aim past 300ms -> ducks
    for (let i = 0; i < 18; i++) {
      boss.step(dt, true, 560, { x: 1100, y: 200 });
    }
    const duckSnap = boss.getSnapshot();
    expect(duckSnap.pose).toBe('duck');
    expect(duckSnap.y).toBeGreaterThan(duckSnap.baseY + 25);

    // Hold low aim past 300ms -> leans back
    for (let i = 0; i < 30; i++) {
      boss.step(dt, true, 630, { x: 200, y: 200 });
    }
    const leanSnap = boss.getSnapshot();
    expect(leanSnap.pose).toBe('lean');
    expect(leanSnap.x).toBeLessThan(leanSnap.baseX - 20);
    // Eyes follow face moving to left side
    expect(leanSnap.eyeLookX).toBeLessThan(0);
  });

  it('cycles through exposed, ice shield, snowballs, miss speech bubbles, and slow-mo defeat', () => {
    const boss = new KingGloopStateMachine(350, 592, -1);
    boss.reset(350, 592, -1);

    const taunt = boss.onShotMissed();
    expect(taunt.length).toBeGreaterThan(0);
    expect(boss.getSnapshot().speechBubble).toBe(taunt);

    // Phase 1 -> Phase 2 (Ice Shield)
    const r1 = boss.onHit(100);
    expect(r1).toBe('boss_hit');
    expect(boss.getSnapshot().phase).toBe('shielded');
    expect(boss.getSnapshot().shieldHp).toBe(CONFIG.boss.iceShieldMaxHp);

    // Break shield
    expect(boss.onHit(30)).toBe('shield_hit');
    expect(boss.onHit(45)).toBe('shield_break');
    expect(boss.getSnapshot().phase).toBe('exposed');

    // Push into Phase 3 (snowballs)
    boss.onHit(70);
    expect(boss.getSnapshot().phase).toBe('snowballs');

    // Step until snowball is thrown, then block
    let spawned = false;
    for (let i = 0; i < 160; i++) {
      if (boss.step(1 / 60, false, null, null).spawnSnowball) {
        spawned = true;
      }
    }
    expect(spawned).toBe(true);
    boss.onSnowballBlocked();
    expect(boss.getSnapshot().pose).toBe('stunned');
    expect(boss.getSnapshot().snowballsBlocked).toBe(1);

    // Final blow triggers defeat + slow-motion timer
    expect(boss.onHit(120)).toBe('defeated');
    expect(boss.getSnapshot().phase).toBe('defeated');
    expect(boss.stepDefeat(0.5)).toBe(false);
    expect(boss.stepDefeat(CONFIG.boss.defeatSlowMoDurationSeconds)).toBe(true);
  });

  it('can be beaten cleanly with ReplayInput from start to win across all 3 phases', () => {
    const sim = new GameSimulation();
    sim.loadBossLevel({ anchorX: 1248, anchorY: 468, bossBaseX: 350 });

    // Quick-flick shot sequences that release within ~140 ms (beating the 300 ms boss reaction delay)
    // Shot 1 (plain): hits Phase 1 -> triggers Ice Shield
    // Shot 2 (bomb, mid-air ability detonate at +560ms): shatters Ice Shield
    // Shot 3 (dart, speed boost at +320ms): drops King Gloop into Phase 3 (snowballs)
    // Shot 4 (splitter, split at +350ms): finishes King Gloop -> slow-mo defeat -> won!
    const frames = [
      // Shot 1 (plain): 0ms..170ms -> Phase 1 -> Phase 2 (Ice Shield)
      { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
      { x: 1248, y: 468, pinching: true, confidence: 1, t: 20 },
      { x: 1412, y: 478, pinching: true, confidence: 1, t: 100 },
      { x: 1412, y: 478, pinching: true, confidence: 1, t: 150 },
      { x: 1412, y: 478, pinching: false, confidence: 1, t: 170 },

      // Shot 2 (bomb): 9000ms..9160ms, detonate on Ice Shield at 9680ms -> shield break!
      { x: 1248, y: 468, pinching: false, confidence: 1, t: 9000 },
      { x: 1248, y: 468, pinching: true, confidence: 1, t: 9020 },
      { x: 1412, y: 478, pinching: true, confidence: 1, t: 9100 },
      { x: 1412, y: 478, pinching: true, confidence: 1, t: 9140 },
      { x: 1412, y: 478, pinching: false, confidence: 1, t: 9160 },
      { x: 1412, y: 478, pinching: true, confidence: 1, t: 9660 },
      { x: 1412, y: 478, pinching: false, confidence: 1, t: 9700 },

      // Shot 3 (dart): 14000ms..14160ms -> hits exposed King Gloop -> Phase 3 (Snowballs)
      { x: 1248, y: 468, pinching: false, confidence: 1, t: 14000 },
      { x: 1248, y: 468, pinching: true, confidence: 1, t: 14020 },
      { x: 1412, y: 474, pinching: true, confidence: 1, t: 14100 },
      { x: 1412, y: 474, pinching: true, confidence: 1, t: 14140 },
      { x: 1412, y: 474, pinching: false, confidence: 1, t: 14160 },

      // Shot 4 (splitter): 23000ms..23160ms -> hits Phase 3 King Gloop -> slow-mo defeat!
      { x: 1248, y: 468, pinching: false, confidence: 1, t: 23000 },
      { x: 1248, y: 468, pinching: true, confidence: 1, t: 23020 },
      { x: 1412, y: 478, pinching: true, confidence: 1, t: 23100 },
      { x: 1412, y: 478, pinching: true, confidence: 1, t: 23140 },
      { x: 1412, y: 478, pinching: false, confidence: 1, t: 23160 },

      // Shot 5 (plain backup): 32000ms..32160ms
      { x: 1248, y: 468, pinching: false, confidence: 1, t: 32000 },
      { x: 1248, y: 468, pinching: true, confidence: 1, t: 32020 },
      { x: 1412, y: 478, pinching: true, confidence: 1, t: 32100 },
      { x: 1412, y: 478, pinching: true, confidence: 1, t: 32140 },
      { x: 1412, y: 478, pinching: false, confidence: 1, t: 32160 },
    ];

    const replay = new ReplayInput(frames, false);
    const dt = 1 / 60;
    let sawShield = false;
    let sawSnowballs = false;
    let sawDefeatSlowMo = false;

    for (let tick = 0; tick < 2500; tick++) {
      const tMs = tick * (1000 / 60);
      const input = replay.poll(tMs);
      sim.advance(dt, input);
      const st = sim.getRenderState();
      if (st.boss?.phase === 'shielded') sawShield = true;
      if (st.boss?.phase === 'snowballs') sawSnowballs = true;
      if (st.boss?.phase === 'defeated' && st.timeScale === CONFIG.boss.defeatSlowMoScale) {
        sawDefeatSlowMo = true;
      }
      if (st.status === 'won') break;
    }

    const finalState = sim.getRenderState();
    expect(sawShield).toBe(true);
    expect(sawSnowballs).toBe(true);
    expect(sawDefeatSlowMo).toBe(true);
    expect(finalState.status).toBe('won');
    expect(finalState.boss?.hp).toBe(0);
  });
});
