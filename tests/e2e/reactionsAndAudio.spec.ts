import { expect, test } from '@playwright/test';

test.describe('Meme Reactions, Separate Volumes, Subtitles & Freeze-Frame Zoom', () => {
  test('adjusts Music, Voice, Effects volumes independently and toggles Subtitles in Settings', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?input=mouse');
    await page.getByTestId('menu-settings').click();
    await expect(page.getByTestId('settings-modal')).toBeVisible();

    await page.getByTestId('music-volume-slider').fill('15');
    await page.getByTestId('voice-volume-slider').fill('95');
    await page.getByTestId('effects-volume-slider').fill('40');

    await expect(page.getByTestId('music-volume-value')).toHaveText('15%');
    await expect(page.getByTestId('voice-volume-value')).toHaveText('95%');
    await expect(page.getByTestId('effects-volume-value')).toHaveText('40%');

    const subToggle = page.getByTestId('subtitles-toggle');
    await expect(subToggle).toHaveText('Subtitles: ON');

    const dbg = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
    expect(dbg?.volumes.musicVolume).toBeCloseTo(0.15, 2);
    expect(dbg?.volumes.voiceVolume).toBeCloseTo(0.95, 2);
    expect(dbg?.volumes.effectsVolume).toBeCloseTo(0.4, 2);
    expect(dbg?.subtitlesEnabled).toBe(true);

    // Toggle subtitles OFF and check live status
    await subToggle.click();
    await expect(subToggle).toHaveText('Subtitles: OFF');
    const dbgAfter = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
    expect(dbgAfter?.subtitlesEnabled).toBe(false);
    expect(errors).toEqual([]);
  });

  test('fires meme reaction subtitle & freeze-frame zoom on live miss without blocking slingshot', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?input=mouse');
    await page.getByTestId('menu-continue-story').click();
    await page.getByTestId('story-level-ch1-01').click();

    // Shoot cleanly into the sky so the shot resolves as a miss -> sad_sting / villain_laugh + subtitle + freeze-frame
    const box = await page.locator('#game-canvas').boundingBox();
    expect(box).not.toBeNull();
    const startX = box!.x + (1248 / 1600) * box!.width;
    const startY = box!.y + (468 / 900) * box!.height;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 35, startY - 135, { steps: 6 });
    await page.mouse.up();

    // Wait for the miss shot to complete and emit its meme reaction
    await expect
      .poll(
        async () => (await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.()))?.state.shotsCompleted ?? 0,
        { timeout: 12000 },
      )
      .toBeGreaterThanOrEqual(1);

    // Subtitle bar appears cleanly on the event without blocking gameplay
    const subtitleBar = page.getByTestId('subtitle-bar');
    await expect(subtitleBar).toBeVisible({ timeout: 4000 });
    const subText = (await page.getByTestId('subtitle-text').textContent()) ?? '';
    expect(subText.trim().length).toBeGreaterThan(5);

    // Verify next slingshot aim responds immediately and yields any active freeze-frame
    await expect
      .poll(
        async () => (await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.()))?.state.shotPhase,
        { timeout: 4000 },
      )
      .toBe('ready');

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 60, startY + 20, { steps: 4 });
    await expect
      .poll(
        async () => (await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.()))?.state.slingshot.aiming,
        { timeout: 2000 },
      )
      .toBe(true);
    const dbg = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
    expect(dbg?.freezeFrameActive).toBe(false);
    await page.mouse.up();

    expect(errors).toEqual([]);
  });
});
