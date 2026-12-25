import { devices, expect, test } from '@playwright/test';

const { defaultBrowserType: _ignored, ...pixel5NoBrowser } = devices['Pixel 5'];

test.describe('Phone Experience (Android Chrome & iPhone Safari style)', () => {
  test.use({
    ...pixel5NoBrowser,
    viewport: { width: 393, height: 851 }, // Portrait first
    hasTouch: true,
    isMobile: true,
  });

  test('defaults to Touch on phone, shows rotate prompt in portrait, unlocks audio on tap, shows Prop Your Phone Up guide for opt-in Hand Cam, and pauses on tab switch', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');

    // 1. Touch is default on phones (main menu visible immediately without blocking webcam error!)
    await expect(page.getByTestId('main-menu-modal')).toBeVisible();
    const initialDebug = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
    expect(initialDebug?.isPhone).toBe(true);
    expect(initialDebug?.inputKind).toBe('pointer');

    // 2. Portrait orientation shows Rotate to Landscape prompt with >= 48px action button
    const rotatePrompt = page.getByTestId('rotate-prompt');
    await expect(rotatePrompt).toBeVisible();
    expect(initialDebug?.showRotatePrompt).toBe(true);
    const dismissBox = (await page.getByTestId('dismiss-rotate-prompt').boundingBox())!;
    expect(dismissBox.height).toBeGreaterThanOrEqual(48);

    // 3. Rotating to landscape hides the rotate prompt cleanly
    await page.setViewportSize({ width: 851, height: 393 });
    await page.waitForTimeout(120);
    await expect(rotatePrompt).toBeHidden();

    // Verify all visible main-menu buttons meet >= 48px touch target in phone landscape
    const btnIds = ['menu-play', 'menu-levels', 'menu-modes', 'menu-create', 'menu-settings', 'menu-phone-hand'];
    for (const id of btnIds) {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(48);
      expect(box.width).toBeGreaterThanOrEqual(48);
    }

    // 4. First tap starts/unlocks WebAudio and enters game cleanly
    await page.getByTestId('menu-play').tap();
    await expect(page.getByTestId('main-menu-modal')).toBeHidden();
    const afterTap = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
    expect(afterTap?.audioState).not.toBe('uninitialized');

    // Verify Pause button target >= 48px
    const pauseBox = (await page.getByTestId('pause-toggle').boundingBox())!;
    expect(pauseBox.height).toBeGreaterThanOrEqual(48);
    expect(pauseBox.width).toBeGreaterThanOrEqual(48);

    // 5. Tab switch / call interruption pauses gameplay cleanly
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.getByTestId('pause-modal')).toBeVisible();
    const pausedDbg = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
    expect(pausedDbg?.state.paused).toBe(true);

    // Restore visibility & return to Settings -> Hand Cam opt-in
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.getByRole('button', { name: 'Settings' }).tap();
    await expect(page.getByTestId('settings-modal')).toBeVisible();

    // Tapping Hand Cam (Front) opens the "Prop Your Phone Up" guide first
    await page.getByTestId('input-toggle').tap();
    await expect(page.getByTestId('phone-hand-guide-modal')).toBeVisible();
    await expect(page.getByTestId('phone-hand-guide-modal')).toContainText('Prop Your Phone Up');
    await expect(page.getByTestId('phone-hand-guide-modal')).toContainText('front camera');

    // Confirming opens camera / fallback with friendly "Play with Touch" button if denied/headless
    await page.getByTestId('confirm-phone-hand').tap();
    const playTouchBtn = page.getByRole('button', { name: 'Play with Touch' });
    await expect(playTouchBtn).toBeVisible({ timeout: 5000 });
    await playTouchBtn.tap();

    const recovered = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
    expect(recovered?.inputKind).toBe('pointer');
    expect(errors).toEqual([]);
  });
});
