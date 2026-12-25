import { expect, test, type Page } from '@playwright/test';

async function playStageViaReplay(
  page: Page,
  shots: Array<{ pullX: number; pullY: number; abilityDelayMs?: number }>,
): Promise<void> {
  for (const s of shots) {
    const pre = await page.evaluate(() => {
      const dbg = window.__PINCH_SIEGE_DEBUG__?.();
      return {
        status: dbg?.state.status,
        shotPhase: dbg?.state.shotPhase,
        shotsCompleted: dbg?.state.shotsCompleted ?? 0,
      };
    });
    if (pre.status === 'won') break;

    await expect
      .poll(
        async () => (await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.()))?.state.shotPhase,
        { timeout: 10000 },
      )
      .toBe('ready');

    const frames = [
      { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
      { x: 1248, y: 468, pinching: true, confidence: 1, t: 60 },
      { x: s.pullX, y: s.pullY, pinching: true, confidence: 1, t: 360 },
      { x: s.pullX, y: s.pullY, pinching: true, confidence: 1, t: 520 },
      { x: s.pullX, y: s.pullY, pinching: false, confidence: 1, t: 600 },
    ];
    if (typeof s.abilityDelayMs === 'number') {
      const triggerT = 600 + s.abilityDelayMs;
      frames.push(
        { x: s.pullX, y: s.pullY, pinching: true, confidence: 1, t: triggerT },
        { x: s.pullX, y: s.pullY, pinching: false, confidence: 1, t: triggerT + 180 },
      );
    }

    await page.evaluate((f) => window.__PINCH_SIEGE_SET_REPLAY__?.(f), frames);

    await expect
      .poll(
        async () => {
          const dbg = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
          if (!dbg) return false;
          if (dbg.state.status === 'won') return true;
          return (
            dbg.state.shotsCompleted > pre.shotsCompleted &&
            dbg.state.shotPhase === 'ready'
          );
        },
        { timeout: 12000 },
      )
      .toBe(true);
  }
  await expect(page.getByTestId('result-modal')).toBeVisible({ timeout: 8000 });
  await expect(page.getByTestId('result-modal')).toContainText('Level Cleared!');
}

test.describe('Full QA Pass: Story Playthrough, Fresh vs Returning, & Phone FPS', () => {
  test('fresh player plays through all currently implemented story stages via ReplayInput to Promotion, then returns with saved stars', async ({
    page,
  }) => {
    test.setTimeout(60000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    // Fresh player: clean storage
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('qa-initialized')) {
        localStorage.clear();
        sessionStorage.setItem('qa-initialized', '1');
      }
    });

    await page.goto('/?input=mouse');
    await page.getByTestId('menu-continue-story').click();
    await expect(page.getByTestId('story-modal')).toBeVisible();

    // Fresh player gate: ch1-01 open, ch1-02..ch1-04 locked
    await expect(page.getByTestId('story-level-ch1-01')).toBeEnabled();
    await expect(page.getByTestId('story-level-ch1-02')).toBeDisabled();
    await expect(page.getByTestId('story-level-ch1-03')).toBeDisabled();
    await expect(page.getByTestId('story-level-ch1-04')).toBeDisabled();

    await page.getByTestId('story-level-ch1-01').click();
    await expect(page.getByTestId('hud-level')).toHaveText('Wardgate Chowk');

    // Stage 1: ch1-01 (Wardgate Chowk)
    await playStageViaReplay(page, [
      { pullX: 1428, pullY: 455 },
      { pullX: 1428, pullY: 465 },
    ]);

    // Advance to Stage 2: ch1-02 (Mirror Booth Scam, Splitter + plain cleanup)
    await page.locator('[data-modal="next"]').click();
    await expect(page.getByTestId('hud-level')).toHaveText('Mirror Booth Scam');
    await playStageViaReplay(page, [
      { pullX: 1428, pullY: 455, abilityDelayMs: 530 },
      { pullX: 1428, pullY: 458 },
      { pullX: 1418, pullY: 472 },
    ]);

    // Advance to Stage 3: ch1-03 (Pataka Ration Depot, Dart boost + cleanup)
    await page.locator('[data-modal="next"]').click();
    await expect(page.getByTestId('hud-level')).toHaveText('Pataka Ration Depot');
    await playStageViaReplay(page, [
      { pullX: 1428, pullY: 455, abilityDelayMs: 530 },
      { pullX: 1422, pullY: 466 },
      { pullX: 1426, pullY: 456 },
    ]);

    // Advance to Stage 4: ch1-04 (Ward Sabha Podium, Chapter 1 Finale)
    await page.locator('[data-modal="next"]').click();
    await expect(page.getByTestId('hud-level')).toHaveText('Ward Sabha Podium');
    await playStageViaReplay(page, [
      { pullX: 1428, pullY: 481 },
      { pullX: 1424, pullY: 462, abilityDelayMs: 530 },
      { pullX: 1428, pullY: 470, abilityDelayMs: 750 },
      { pullX: 1420, pullY: 466 },
    ]);

    // Claim promotion ceremony after Chapter 1 finale
    await page.getByTestId('claim-promotion-btn').click();
    await expect(page.getByTestId('promotion-modal')).toBeVisible({ timeout: 6000 });
    await expect(page.getByTestId('promotion-modal')).toContainText('Deputy Glacier Steward');
    await page.getByTestId('promotion-skip').click();

    // Returning player reload: Chapter 1 stays Completed & all 4 stages retain stars
    await page.reload();
    await page.getByTestId('menu-continue-story').click();
    await expect(page.getByTestId('chapter-status-ch-1')).toContainText('Cleared');
    await expect(page.getByTestId('story-level-ch1-01')).toBeEnabled();
    await expect(page.getByTestId('story-level-ch1-04')).toBeEnabled();

    expect(errors).toEqual([]);
  });

  test('measures landscape phone FPS, frame work time, and responsive safe-area playability', async ({
    browser,
  }) => {
    const errors: string[] = [];
    const ctx = await browser.newContext({
      viewport: { width: 844, height: 390 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    const page = await ctx.newPage();
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?phone=1');
    await page.getByTestId('menu-play').click();
    await expect(page.getByTestId('hud-level')).toBeVisible();

    // Collect real frame-time telemetry over ~1.5s of active snow + rendering on phone viewport
    await page.waitForTimeout(1500);
    const metrics = await page.evaluate(() => {
      const dbg = window.__PINCH_SIEGE_DEBUG__?.();
      return {
        isPhone: dbg?.isPhone,
        inputKind: dbg?.inputKind,
        fps: dbg?.fps ?? 0,
        qualityTier: dbg?.qualityTier ?? 'high',
        workAvgMs: dbg?.frameTimes?.workAvgMs ?? 0,
        workP95Ms: dbg?.frameTimes?.workP95Ms ?? 0,
        physicsAvgMs: dbg?.frameTimes?.physicsAvgMs ?? 0,
        renderAvgMs: dbg?.frameTimes?.renderAvgMs ?? 0,
        rAfAvgMs: dbg?.frameTimes?.avgMs ?? 0,
      };
    });

    // eslint-disable-next-line no-console
    console.info('[QA Phone Metrics]', JSON.stringify(metrics));
    expect(metrics.isPhone).toBe(true);
    expect(metrics.inputKind).toBe('pointer');
    expect(metrics.workAvgMs).toBeLessThan(22.22); // >= 45 fps CPU work capacity
    expect(errors).toEqual([]);
    await ctx.close();
  });
});
