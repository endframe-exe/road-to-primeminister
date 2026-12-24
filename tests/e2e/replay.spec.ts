import { expect, test } from '@playwright/test';

test.describe('ReplayInput-driven E2E flows', () => {
  test('navigates pause, levels menu, and main menu via ReplayInput hover selection', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?input=replay');

    const canvasBox = (await page.locator('#game-canvas').boundingBox())!;
    const pauseBox = (await page.getByTestId('pause-toggle').boundingBox())!;

    const toLogical = (bx: number, by: number) => ({
      x: ((bx - canvasBox.x) / canvasBox.width) * 1600,
      y: ((by - canvasBox.y) / canvasBox.height) * 900,
    });

    const pausePt = toLogical(pauseBox.x + pauseBox.width / 2, pauseBox.y + pauseBox.height / 2);

    // 1. Hover Pause button for > 1s via ReplayInput -> Pause modal opens
    await page.evaluate((pt) => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: pt.x, y: pt.y, pinching: false, confidence: 1, t: 0 },
        { x: pt.x, y: pt.y, pinching: false, confidence: 1, t: 1300 },
      ]);
    }, pausePt);

    await expect(page.getByTestId('pause-modal')).toBeVisible({ timeout: 4000 });
    const pausedState = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
    expect(pausedState?.state.paused).toBe(true);

    // 2. Hover Levels button inside Pause modal for > 1s -> Level Select opens
    const levelsBox = (await page.getByRole('button', { name: 'Levels' }).boundingBox())!;
    const levelsPt = toLogical(levelsBox.x + levelsBox.width / 2, levelsBox.y + levelsBox.height / 2);
    await page.evaluate((pt) => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: pt.x, y: pt.y, pinching: false, confidence: 1, t: 0 },
        { x: pt.x, y: pt.y, pinching: false, confidence: 1, t: 1300 },
      ]);
    }, levelsPt);

    await expect(page.getByTestId('level-select-modal')).toBeVisible({ timeout: 4000 });

    // 3. Hover Back button inside Level Select -> Main Menu opens
    await page.waitForTimeout(260);
    const backBox = (await page.getByRole('button', { name: 'Back', exact: true }).boundingBox())!;
    const backPt = toLogical(backBox.x + backBox.width / 2, backBox.y + backBox.height / 2);
    await page.evaluate((pt) => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: pt.x, y: pt.y, pinching: false, confidence: 1, t: 0 },
        { x: pt.x, y: pt.y, pinching: false, confidence: 1, t: 1300 },
      ]);
    }, backPt);

    await expect(page.getByTestId('main-menu-modal')).toBeVisible({ timeout: 4000 });

    // 4. Hover Play button on Main Menu -> resumes gameplay
    const playBox = (await page.getByTestId('menu-play').boundingBox())!;
    const playPt = toLogical(playBox.x + playBox.width / 2, playBox.y + playBox.height / 2);
    await page.evaluate((pt) => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: pt.x, y: pt.y, pinching: false, confidence: 1, t: 0 },
        { x: pt.x, y: pt.y, pinching: false, confidence: 1, t: 1300 },
      ]);
    }, playPt);

    await expect(page.getByTestId('main-menu-modal')).toBeHidden({ timeout: 4000 });
    expect(errors).toEqual([]);
  });

  test('plays and wins one full level via ReplayInput', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?input=replay');

    // Default Right-Handed anchor is (1248, 468): relative pull (+135, +22) => (1383, 490) shoots left into First Pinch tower
    await page.evaluate(() => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 50 },
        { x: 1383, y: 490, pinching: true, confidence: 1, t: 160 },
        { x: 1383, y: 490, pinching: true, confidence: 1, t: 300 },
        { x: 1383, y: 490, pinching: false, confidence: 1, t: 360 },
        // Wait for shot 1 to settle, then fire shot 2 directly at Gloop
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 4500 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 4600 },
        { x: 1386, y: 492, pinching: true, confidence: 1, t: 4720 },
        { x: 1386, y: 492, pinching: true, confidence: 1, t: 4860 },
        { x: 1386, y: 492, pinching: false, confidence: 1, t: 4920 },
      ]);
    });

    await expect(page.getByTestId('result-modal')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('result-modal')).toContainText('Level Cleared!');

    expect(errors).toEqual([]);
  });

  test('serves PWA manifest, service worker, icon, WASM, and local model offline assets', async ({
    page,
  }) => {
    const resManifest = await page.request.get('/manifest.webmanifest');
    expect(resManifest.ok()).toBe(true);
    const manifest = (await resManifest.json()) as { name: string; display: string };
    expect(manifest.name).toBe('Pinch Siege');
    expect(manifest.display).toBe('standalone');

    const resSw = await page.request.get('/sw.js');
    expect(resSw.ok()).toBe(true);

    const resIcon = await page.request.get('/icons/icon.svg');
    expect(resIcon.ok()).toBe(true);

    const resModel = await page.request.head('/models/hand_landmarker.task');
    expect(resModel.ok()).toBe(true);

    const resWasm = await page.request.head('/wasm/vision_wasm_internal.wasm');
    expect(resWasm.ok()).toBe(true);
  });
});
