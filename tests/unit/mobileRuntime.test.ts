import { describe, expect, it, vi } from 'vitest';
import { BUILTIN_LEVELS } from '../../src/game/levels.ts';
import { GameSimulation } from '../../src/game/physics.ts';
import {
  detectPhoneDevice,
  isLowMemoryDevice,
  shouldShowRotatePrompt,
} from '../../src/ui/mobileRuntime.ts';
import { SoundEngine } from '../../src/ui/soundEngine.ts';

describe('Mobile runtime helpers, audio unlock, and lifecycle guards', () => {
  it('detects Android Chrome / iPhone Safari phones vs desktop browsers accurately', () => {
    expect(
      detectPhoneDevice({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
        coarsePointer: true,
        maxTouchPoints: 5,
        viewportWidth: 390,
        viewportHeight: 844,
      }),
    ).toBe(true);

    expect(
      detectPhoneDevice({
        userAgent:
          'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
        coarsePointer: true,
        maxTouchPoints: 5,
        viewportWidth: 800,
        viewportHeight: 360,
      }),
    ).toBe(true);

    expect(
      detectPhoneDevice({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0',
        coarsePointer: false,
        maxTouchPoints: 0,
        viewportWidth: 1280,
        viewportHeight: 720,
      }),
    ).toBe(false);
  });

  it('shows rotate prompt only on phones in portrait until dismissed or rotated', () => {
    expect(shouldShowRotatePrompt(390, 844, true, false)).toBe(true);
    expect(shouldShowRotatePrompt(844, 390, true, false)).toBe(false);
    expect(shouldShowRotatePrompt(390, 844, true, true)).toBe(false);
    expect(shouldShowRotatePrompt(700, 1000, false, false)).toBe(false);
  });

  it('flags low-memory environments conservatively', () => {
    expect(isLowMemoryDevice({ deviceMemory: 2, hardwareConcurrency: 4 })).toBe(true);
    expect(isLowMemoryDevice({ deviceMemory: 4, hardwareConcurrency: 2 })).toBe(true);
    expect(isLowMemoryDevice({ deviceMemory: 8, hardwareConcurrency: 8 })).toBe(false);
  });

  it('unlocks WebAudio on first tap including iOS interrupted state recovery', () => {
    const resumeSpy = vi.fn().mockResolvedValue(undefined);
    const startSpy = vi.fn();
    const origWindow = globalThis.window;

    const fakeCtx = {
      state: 'interrupted',
      currentTime: 0,
      destination: {},
      resume: resumeSpy,
      createGain: () => ({ gain: { setValueAtTime: vi.fn() }, connect: vi.fn() }),
      createBuffer: () => ({ getChannelData: () => new Float32Array(1) }),
      createBufferSource: () => ({ buffer: null, connect: vi.fn(), start: startSpy }),
    };

    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      AudioContext: function MockAudioCtx() {
        return fakeCtx;
      },
    };

    try {
      const sound = new SoundEngine();
      expect(sound.getContextState()).toBe('uninitialized');
      sound.unlock();
      expect(resumeSpy).toHaveBeenCalledTimes(1);
      expect(startSpy).toHaveBeenCalledTimes(1);
      expect(sound.getContextState()).toBe('interrupted');
      fakeCtx.state = 'running';
      expect(sound.isAudioReady()).toBe(true);
    } finally {
      (globalThis as unknown as { window: typeof origWindow }).window = origWindow;
    }
  });

  it('scales burst particles by quality tier and cancels slingshot drag cleanly on background switch', () => {
    const sim = new GameSimulation();
    sim.loadLevel(BUILTIN_LEVELS[0]!);
    sim.setParticleScale(0.25);

    sim.spawnSnowPuff(400, 400, 20);
    const activeLow = sim.getRenderState().particles.filter((p) => p.active).length;
    expect(activeLow).toBeLessThanOrEqual(6);
    expect(activeLow).toBeGreaterThanOrEqual(2);

    // Pull back slingshot, then cancel cleanly without launching projectile
    const anchor = sim.getRenderState().slingshot;
    sim.advance(1 / 60, { x: anchor.anchorX, y: anchor.anchorY, pinching: true, confidence: 1, t: 16 });
    sim.advance(1 / 60, {
      x: anchor.anchorX + 110,
      y: anchor.anchorY + 25,
      pinching: true,
      confidence: 1,
      t: 32,
    });
    expect(sim.getRenderState().slingshot.aiming).toBe(true);

    sim.cancelAimDrag();
    sim.setPaused(true);
    sim.advance(1 / 60, {
      x: anchor.anchorX + 110,
      y: anchor.anchorY + 25,
      pinching: false,
      confidence: 1,
      t: 48,
    });
    const afterCancel = sim.getRenderState();
    expect(afterCancel.slingshot.aiming).toBe(false);
    expect(afterCancel.shotPhase).toBe('ready');
    expect(afterCancel.shotsCompleted).toBe(0);
  });
});
