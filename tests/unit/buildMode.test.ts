import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import {
  BUILD_PIECE_SPECS,
  canAddBuildPiece,
  computeRotatedHalfExtents,
  computeSnapToSurface,
} from '../../src/game/buildMode.ts';
import { encodeBuildLevelHash, parseBuildLevelHash } from '../../src/game/challengeLink.ts';
import { validateLevelDefinition } from '../../src/game/levelSchema.ts';
import { GameSimulation } from '../../src/game/physics.ts';

describe('Build & Stack Mode + Fortress Share Link', () => {
  it('snaps held blocks and beams cleanly to ground and block tops (including rotated blocks)', () => {
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2; // 648
    const beam = BUILD_PIECE_SPECS['wood-beam']; // 150x22

    // Snap near ground
    const gSnap = computeSnapToSurface(
      { x: 1100, y: groundTopY - 4, width: beam.width, height: beam.height, angle: 0 },
      [],
      groundTopY,
    );
    expect(gSnap.snapped).toBe(true);
    expect(gSnap.surfaceY).toBe(groundTopY);
    expect(gSnap.y).toBe(groundTopY - beam.height / 2);

    // Rotated 90 deg pillar resting on another block top
    const pillarBase = { x: 1080, y: groundTopY - 60, width: 24, height: 120, angle: 0 };
    const topExt = computeRotatedHalfExtents(beam.width, beam.height, Math.PI / 2);
    expect(topExt.halfH).toBeCloseTo(75, 2);

    const bSnap = computeSnapToSurface(
      { x: 1084, y: groundTopY - 120 - beam.height / 2 + 6, width: beam.width, height: beam.height, angle: 0 },
      [pillarBase],
      groundTopY,
    );
    expect(bSnap.snapped).toBe(true);
    expect(bSnap.surfaceY).toBe(groundTopY - 120);
    expect(bSnap.x).toBe(1080); // center-aligned within alignSnapPx
    expect(bSnap.y).toBe(groundTopY - 120 - beam.height / 2);
  });

  it('enforces budget, block count, and gloop limits cleanly', () => {
    const overCredits = canAddBuildPiece(
      {
        budgetUsed: CONFIG.build.totalBudget - 5,
        budgetMax: CONFIG.build.totalBudget,
        blocksCount: 3,
        maxBlocks: CONFIG.build.maxBlocks,
        gloopsCount: 1,
        maxGloops: CONFIG.build.maxGloops,
      },
      BUILD_PIECE_SPECS.stone,
    );
    expect(overCredits.allowed).toBe(false);

    const overGloops = canAddBuildPiece(
      {
        budgetUsed: 60,
        budgetMax: CONFIG.build.totalBudget,
        blocksCount: 2,
        maxBlocks: CONFIG.build.maxBlocks,
        gloopsCount: CONFIG.build.maxGloops,
        maxGloops: CONFIG.build.maxGloops,
      },
      BUILD_PIECE_SPECS.gloop,
    );
    expect(overGloops.allowed).toBe(false);

    const sim = new GameSimulation();
    sim.loadBuildMode(); // starts with 2 wood pillars + 1 gloop (39 / 120 budget)
    let added = 0;
    for (let i = 0; i < 12; i++) {
      if (sim.spawnBuildPiece('stone').ok) added += 1;
    }
    // 120 - 39 = 81 remaining; stone costs 18 -> max 4 stones (72 <= 81)
    expect(added).toBe(4);
    expect(sim.getRenderState().build!.budgetUsed).toBeLessThanOrEqual(CONFIG.build.totalBudget);
  });

  it('supports pinch pickup, move, two-hand rotate, release stack, stability check, and level share link reuse', () => {
    const sim = new GameSimulation();
    sim.loadBuildMode();

    // Spawn a beam on the ground at (960, 637)
    const spawned = sim.spawnBuildPiece('wood-beam', 960, 637);
    expect(spawned.ok).toBe(true);
    const beamId = spawned.id!;

    // Pick up beam with pinch
    sim.advance(CONFIG.loop.fixedDt, { x: 960, y: 637, pinching: false, confidence: 1, t: 0 });
    sim.advance(CONFIG.loop.fixedDt, { x: 960, y: 637, pinching: true, confidence: 1, t: 16 });
    expect(sim.getRenderState().build?.heldBodyId).toBe(beamId);

    // Move over pillars + rotate with secondary hand (~45 deg steering delta)
    sim.advance(CONFIG.loop.fixedDt, {
      x: 1140,
      y: 520,
      pinching: true,
      confidence: 1,
      t: 33,
      secondary: { x: 900, y: 520, pinching: false, openPalm: false, confidence: 1 },
    });
    sim.advance(CONFIG.loop.fixedDt, {
      x: 1140,
      y: 520,
      pinching: true,
      confidence: 1,
      t: 50,
      secondary: { x: 900, y: 280, pinching: false, openPalm: false, confidence: 1 },
    });

    const midState = sim.getRenderState();
    const heldBeam = midState.bodies.find((b) => b.id === beamId)!;
    expect(midState.build?.twoHandRotating).toBe(true);
    expect(Math.abs(heldBeam.angle)).toBeGreaterThan(0.3);

    // Rotate cleanly back flat (0 deg) across both wood pillars & snap onto pillar top (y = 528 -> 517)
    sim.advance(CONFIG.loop.fixedDt, {
      x: 1140,
      y: 520,
      pinching: true,
      confidence: 1,
      t: 66,
      secondary: { x: 900, y: 520, pinching: false, openPalm: false, confidence: 1 },
    });
    expect(sim.getRenderState().build?.snapped).toBe(true);

    // Release and settle until stable
    sim.advance(CONFIG.loop.fixedDt, { x: 1140, y: 520, pinching: false, confidence: 1, t: 83 });
    for (let i = 0; i < 120; i++) {
      sim.advance(CONFIG.loop.fixedDt);
    }

    const settled = sim.getRenderState();
    expect(settled.build?.stable).toBe(true);
    expect(settled.build?.validationErrors).toEqual([]);

    // Export reuses validateLevelDefinition & #fortress= URL hash
    const exported = sim.exportBuiltLevel('My Rotated Tower');
    expect(exported.valid).toBe(true);
    expect(validateLevelDefinition(exported.level).valid).toBe(true);

    const encoded = encodeBuildLevelHash(exported.level!);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;

    const parsed = parseBuildLevelHash(`https://example.test/${encoded.hash}`);
    expect(parsed?.ok).toBe(true);
    if (parsed && parsed.ok) {
      expect(parsed.level.blocks.length).toBeGreaterThanOrEqual(3);
      expect(parsed.level.gloops.length).toBeGreaterThanOrEqual(1);
    }

    // Old version rejected cleanly
    const oldToken = btoa(JSON.stringify({ v: 1, level: exported.level }))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/g, '');
    const oldParsed = parseBuildLevelHash(`#fortress=${oldToken}`);
    expect(oldParsed?.ok).toBe(false);
    if (oldParsed && !oldParsed.ok) {
      expect(oldParsed.reason).toBe('outdated_version');
    }
  });
});
