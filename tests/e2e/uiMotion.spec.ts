import { devices, expect, test } from '@playwright/test';

const { defaultBrowserType: _ignored, ...pixel5NoBrowser } = devices['Pixel 5'];

test.describe('Ported GSAP UI Motion Components', () => {
  test('LightBeamButton sits only on Play & Continue Story, MagnificationDock reacts to hand cursor & hides in play, TiltedCard tilts Gallery & Levels, CardSwap advances only on tap, and reduced-motion + cleanup hold', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?input=replay');

    // ReplayInput starts in play -> return to Main Menu first via Escape
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Main Menu' }).click();
    await expect(page.getByTestId('main-menu-modal')).toBeVisible();

    // 1. LightBeamButton: ONLY Play and Continue Story buttons have .ps-lightbeam-btn
    const beamIds = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button.ps-lightbeam-btn')).map((el) =>
        el.getAttribute('data-testid'),
      ),
    );
    expect(beamIds).toEqual(['menu-play', 'menu-continue-story']);

    // 2. MagnificationDock reacts to the Hand / Replay cursor in Main Menu
    const levelsDockBtn = page.getByTestId('menu-levels');
    const initialDockBox = (await levelsDockBtn.boundingBox())!;
    const canvasBox = (await page.locator('#game-canvas').boundingBox())!;
    const levelsLogical = {
      x: ((initialDockBox.x + initialDockBox.width / 2 - canvasBox.x) / canvasBox.width) * 1600,
      y: ((initialDockBox.y + initialDockBox.height / 2 - canvasBox.y) / canvasBox.height) * 900,
    };

    await page.evaluate((pt) => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: pt.x, y: pt.y, pinching: false, confidence: 1, t: 0 },
        { x: pt.x, y: pt.y, pinching: false, confidence: 1, t: 150 },
      ]);
    }, levelsLogical);
    await page.waitForTimeout(320);

    const magnifiedBox = (await levelsDockBtn.boundingBox())!;
    expect(magnifiedBox.width).toBeGreaterThan(initialDockBox.width + 8);

    // 3. Open Winter Cast Gallery (via Dock Gallery button) & verify TiltedCard tilts on mouse/hand
    await page.getByTestId('menu-gallery').click();
    await expect(page.getByTestId('gallery-modal')).toBeVisible();
    const firstCard = page.locator('[data-gallery-id="plain"]');
    const cardBox = (await firstCard.boundingBox())!;
    await page.mouse.move(cardBox.x + cardBox.width * 0.85, cardBox.y + cardBox.height * 0.2);
    await page.waitForTimeout(320);

    const tiltTransform = await firstCard
      .locator('.ps-tilt-inner')
      .evaluate((el) => getComputedStyle(el).transform);
    expect(tiltTransform).not.toBe('none');

    // No external unsplash/scdn art URLs on Gallery
    const galleryImgs = await page
      .locator('[data-testid="gallery-modal"] img')
      .evaluateAll((imgs) => imgs.map((i) => i.getAttribute('src') ?? ''));
    expect(galleryImgs.length).toBeGreaterThanOrEqual(6);
    for (const src of galleryImgs) {
      expect(src.startsWith('data:image/svg+xml')).toBe(true);
    }

    // Open Level Select and check unlocked level cards also use TiltedCard
    await page.getByTestId('gallery-back').click();
    await page.getByTestId('menu-levels').click();
    await expect(page.getByTestId('level-select-modal')).toBeVisible();
    expect(await page.locator('[data-level-id="level-01"].ps-tilt-card').count()).toBe(1);

    // 4. Open Continue Story -> CardSwap Chapter Recaps: NO endless timer, advances only on tap/click
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByTestId('menu-continue-story').click();
    await expect(page.getByTestId('recaps-modal')).toBeVisible();
    await expect(page.getByTestId('satire-notice')).toContainText('Fictional satire');
    await expect(page.getByTestId('recap-counter')).toHaveText('Chapter 1 of 3');

    // Wait 1.2s with zero interaction: CardSwap MUST stay on Chapter 1 (no endless timer)
    await page.waitForTimeout(1200);
    await expect(page.getByTestId('recap-counter')).toHaveText('Chapter 1 of 3');

    // Tap/click deck -> swaps smoothly to Chapter 2 of 3
    await page.getByTestId('cardswap-stage').click();
    await expect(page.getByTestId('recap-counter')).toHaveText('Chapter 2 of 3');
    await page.getByTestId('recap-next').click();
    await expect(page.getByTestId('recap-counter')).toHaveText('Chapter 3 of 3');

    // 5. Launch Play from Recaps -> Dock NEVER shows in play and GSAP widgets clean up cleanly (0 active)
    await page.getByTestId('recap-play-chapter').click();
    await expect(page.getByTestId('recaps-modal')).toBeHidden();
    await expect(page.getByTestId('main-menu-dock')).toBeHidden();
    const playDbg = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
    expect(playDbg?.activeMotionWidgets).toBe(0);

    expect(errors).toEqual([]);
  });

  test('respects prefers-reduced-motion cleanly', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/?input=mouse');

    await expect(page.getByTestId('main-menu-modal')).toBeVisible();
    const beamAnim = await page
      .locator('.ps-lightbeam-ring')
      .first()
      .evaluate((el) => getComputedStyle(el).animationName);
    expect(beamAnim).toBe('none');

    await page.getByTestId('menu-continue-story').click();
    await expect(page.getByTestId('recaps-modal')).toBeVisible();
    await page.getByTestId('cardswap-stage').click();
    await expect(page.getByTestId('recap-counter')).toHaveText('Chapter 2 of 3');
    expect(errors).toEqual([]);
  });
});

test.describe('MagnificationDock on touch phone disables magnification and bounces smoothly', () => {
  test.use({
    ...pixel5NoBrowser,
    viewport: { width: 851, height: 393 },
    hasTouch: true,
    isMobile: true,
  });

  test('does not magnify dock items on touch and still passes >= 48px targets', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('main-menu-dock')).toBeVisible();
    const levelsBtn = page.getByTestId('menu-levels');
    const before = (await levelsBtn.boundingBox())!;
    expect(before.width).toBeGreaterThanOrEqual(48);
    expect(before.height).toBeGreaterThanOrEqual(48);

    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.waitForTimeout(250);
    const after = (await levelsBtn.boundingBox())!;
    // No proximity magnification on touch phones
    expect(Math.abs(after.width - before.width)).toBeLessThanOrEqual(1);
  });
});
