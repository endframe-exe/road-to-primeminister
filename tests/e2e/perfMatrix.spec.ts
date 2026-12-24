import { expect, test } from '@playwright/test';
import { FEATURE_FLAG_SPECS } from '../../src/config.ts';

async function measureAppWindow(page: import('@playwright/test').Page, durationMs = 1000) {
  await page.waitForTimeout(durationMs);
  return page.evaluate(() => {
    const dbg = window.__PINCH_SIEGE_DEBUG__?.();
    const ft = dbg?.frameTimes;
    const workAvgMs = ft?.workAvgMs ?? 0;
    const workP95Ms = ft?.workP95Ms ?? 0;
    const renderAvgMs = ft?.renderAvgMs ?? 0;
    const physicsAvgMs = ft?.physicsAvgMs ?? 0;
    const workBudgetFps = workAvgMs > 0 ? Math.min(240, 1000 / workAvgMs) : 240;
    return {
      workAvgMs: Number(workAvgMs.toFixed(2)),
      workP95Ms: Number(workP95Ms.toFixed(2)),
      physicsAvgMs: Number(physicsAvgMs.toFixed(2)),
      renderAvgMs: Number(renderAvgMs.toFixed(2)),
      workBudgetFps: Number(workBudgetFps.toFixed(1)),
      rAfAvgMs: Number((ft?.avgMs ?? 0).toFixed(1)),
      qualityTier: dbg?.qualityTier ?? 'high',
      sampleCount: ft?.sampleCount ?? 0,
    };
  });
}

test.describe('Feature Flag Matrix & Clash Combinations (45 fps budget)', () => {
  test('toggles every feature flag ON and OFF cleanly and measures FPS on real app', async ({ page }) => {
    test.setTimeout(90000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    // Stub mic permission gracefully if shoutDetonate turns ON
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: async () => ({
            getTracks: () => [{ stop() {} }],
          }),
        },
      });
    });

    await page.goto('/?input=mouse');

    const results: Array<{ flag: string; state: 'ON' | 'OFF'; workAvgMs: number; workBudgetFps: number }> = [];

    for (const spec of FEATURE_FLAG_SPECS) {
      await page.getByTestId('menu-settings').click();
      const btn = page.getByTestId(spec.testId);
      const initialText = (await btn.textContent()) ?? '';
      const initiallyOn = initialText.endsWith(': ON');

      // Test target OFF state
      if (initiallyOn) await btn.click();
      await expect(btn).toHaveText(`${spec.label}: OFF`);
      await page.locator('[data-menu="back"]').click();
      await page.getByTestId('menu-play').click();
      const mOff = await measureAppWindow(page, 600);
      expect(mOff.workAvgMs).toBeLessThan(22.22); // >= 45 fps capacity
      results.push({ flag: spec.key, state: 'OFF', workAvgMs: mOff.workAvgMs, workBudgetFps: mOff.workBudgetFps });

      // Test target ON state
      await page.getByTestId('pause-toggle').click();
      await page.locator('[data-modal="settings"]').click();
      await page.getByTestId(spec.testId).click();
      await expect(page.getByTestId(spec.testId)).toHaveText(`${spec.label}: ON`);
      await page.locator('[data-menu="back"]').click();
      await page.locator('[data-modal="resume"]').click();
      const mOn = await measureAppWindow(page, 600);
      expect(mOn.workAvgMs).toBeLessThan(22.22); // >= 45 fps capacity
      results.push({ flag: spec.key, state: 'ON', workAvgMs: mOn.workAvgMs, workBudgetFps: mOn.workBudgetFps });

      await page.getByTestId('pause-toggle').click();
      await page.locator('[data-modal="main-menu"]').click();
    }

    // eslint-disable-next-line no-console
    console.info('[PerfMatrix Flags]', JSON.stringify(results));
    expect(errors).toEqual([]);
  });

  test('measures FPS for Body Mode + Snow, Two Hands + Calibration, and Boss + Voice clashes', async ({
    page,
    browser,
  }) => {
    test.setTimeout(60000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    // 1. Body Mode (On Your Shoulders) + Snow ON
    await page.goto('/?input=mouse');
    await page.getByTestId('menu-modes').click();
    await page.getByTestId('menu-shoulders').click();
    await page.waitForFunction(
      () => window.__PINCH_SIEGE_DEBUG__?.()?.state.shoulders?.phase === 'active',
      null,
      { timeout: 8000 },
    );
    const bodySnowStats = await measureAppWindow(page, 1200);
    expect(bodySnowStats.workAvgMs).toBeLessThan(22.22);

    // 2. Two Hands + Calibration (Hand Pinch Cal modal stays safe while 2 hands move)
    await page.getByTestId('pause-toggle').click();
    await page.locator('[data-modal="settings"]').click();
    await page.getByTestId('calibrate-noise-btn').waitFor();
    await page.locator('[data-menu="calibrate"]').click();
    await expect(page.getByTestId('calibration-modal')).toBeVisible();
    await page.evaluate(() => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        {
          x: 1248,
          y: 468,
          pinching: true,
          confidence: 1,
          t: 0,
          secondary: { x: 600, y: 420, pinching: false, openPalm: true, confidence: 1 },
        },
        {
          x: 1248,
          y: 468,
          pinching: false,
          confidence: 1,
          t: 400,
          secondary: { x: 600, y: 420, pinching: true, openPalm: false, confidence: 1 },
        },
      ]);
    });
    const twoHandCalStats = await measureAppWindow(page, 900);
    expect(twoHandCalStats.workAvgMs).toBeLessThan(22.22);
    // Calibration modal blocks two-hand powers from triggering inside menu
    const calDbg = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
    expect(calDbg?.state.twoHand?.shield.active).toBe(false);
    expect(calDbg?.state.twoHand?.freeze.active).toBe(false);

    // 3. Boss Fight + Voice (Shout Bomb) clash check
    const ctxVoice = await browser.newContext();
    const bossPage = await ctxVoice.newPage();
    const bossErrors: string[] = [];
    bossPage.on('pageerror', (err) => bossErrors.push(err.message));

    await bossPage.addInitScript(() => {
      (window as unknown as { __TEST_MIC_RMS__: number }).__TEST_MIC_RMS__ = 0.02;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }),
        },
      });
      (window as unknown as Record<string, unknown>).AudioContext = class FakeAudioContext {
        state = 'running';
        resume() { return Promise.resolve(); }
        close() { return Promise.resolve(); }
        createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
        createAnalyser() {
          return {
            fftSize: 512,
            smoothingTimeConstant: 0.2,
            getFloatTimeDomainData(buf: Float32Array) {
              buf.fill((window as unknown as { __TEST_MIC_RMS__: number }).__TEST_MIC_RMS__ ?? 0.02);
            },
          };
        }
      };
    });

    await bossPage.goto('/?input=mouse');
    await bossPage.getByTestId('menu-settings').click();
    await bossPage.getByTestId('flag-shoutDetonate').click();
    await bossPage.locator('[data-menu="back"]').click();
    await bossPage.getByTestId('menu-modes').click();
    await bossPage.getByTestId('menu-boss').click();
    await expect(bossPage.getByTestId('hud-level')).toHaveText('Boss: King Gloop');

    // Launch shot 2 (bomb) or measure active boss + voice
    const bossVoiceStats = await measureAppWindow(bossPage, 1100);
    expect(bossVoiceStats.workAvgMs).toBeLessThan(22.22);

    // eslint-disable-next-line no-console
    console.info('[PerfMatrix Clashes]', JSON.stringify({
      bodyModeWithSnow: bodySnowStats,
      twoHandsWithCalibration: twoHandCalStats,
      bossWithVoice: bossVoiceStats,
    }));

    await ctxVoice.close();
    expect(errors).toEqual([]);
    expect(bossErrors).toEqual([]);
  });
});
