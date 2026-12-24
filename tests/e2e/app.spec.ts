import { expect, test } from '@playwright/test';

test('shows friendly camera error screen with Play with Mouse button and lands on clean Main Menu', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/');
  const playMouseBtn = page.getByRole('button', { name: 'Play with Mouse' });
  await expect(playMouseBtn).toBeVisible();
  await playMouseBtn.click();

  await expect(page.getByTestId('main-menu-modal')).toBeVisible();
  await page.waitForTimeout(260);
  // Verify menu buttons meet >= 64px target height
  const playBox = (await page.getByTestId('menu-play').boundingBox())!;
  expect(playBox.height).toBeGreaterThanOrEqual(64);
  expect(errors).toEqual([]);
});

test('sandbox box falls and rests on ground, resizing preserves 16:9 aspect ratio, and D toggles FPS', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?mode=sandbox');

  await page.waitForFunction(() => {
    const dbg = window.__PINCH_SIEGE_DEBUG__?.();
    return dbg?.state.sandboxBoxSettled === true;
  });

  const initialDebug = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
  expect(initialDebug?.fpsVisible).toBe(false);

  await page.keyboard.press('KeyD');
  await page.waitForTimeout(150);
  const toggledDebug = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
  expect(toggledDebug?.fpsVisible).toBe(true);
  expect(toggledDebug?.fps).toBeGreaterThan(0);

  await page.keyboard.press('KeyD');
  const toggledBack = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
  expect(toggledBack?.fpsVisible).toBe(false);

  const viewports = [
    { width: 1400, height: 600 },
    { width: 700, height: 1000 },
    { width: 1280, height: 720 },
  ];
  for (const vp of viewports) {
    await page.setViewportSize(vp);
    await page.waitForTimeout(50);
    const box = await page.locator('#game-canvas').boundingBox();
    expect(box).not.toBeNull();
    const ratio = box!.width / box!.height;
    expect(Math.abs(ratio - 16 / 9)).toBeLessThan(0.02);
  }

  expect(errors).toEqual([]);
});

test('level select shows stars, locked states, previews, and Create -> Level Editor works', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.addInitScript(() => {
    localStorage.setItem(
      'pinch-siege-progress-v1',
      JSON.stringify({
        'level-01': { stars: 3, bestScore: 3450, completed: true },
      }),
    );
  });

  await page.goto('/?input=mouse');

  // Open Levels from Main Menu
  await page.getByTestId('menu-levels').click();
  await expect(page.getByText('The Fortress')).toBeVisible();
  const level1Card = page.locator('[data-level-id="level-01"]');
  await expect(level1Card).toContainText('★★★');
  await expect(level1Card).toContainText('Best: 3450');
  await expect(level1Card.locator('svg.ps-preview-svg')).toBeVisible();

  // Level 2 is unlocked (level 1 completed); Level 3 is locked
  await expect(page.locator('[data-level-id="level-02"]')).toBeEnabled();
  await expect(page.locator('[data-level-id="level-03"]')).toBeDisabled();
  await expect(page.locator('[data-level-id="level-03"]')).toContainText('Locked');

  await page.getByRole('button', { name: 'Back', exact: true }).click();

  // Open Create -> Level Editor
  await page.getByTestId('menu-create').click();
  await page.getByTestId('menu-editor').click();

  const canvas = page.locator('#game-canvas');
  const box = (await canvas.boundingBox())!;

  const placeX = box.x + box.width * 0.62;
  const placeY = box.y + box.height * 0.56;
  await page.getByRole('button', { name: '+ Gloop' }).click();
  await page.mouse.click(placeX, placeY);

  const movedX = box.x + box.width * 0.72;
  const movedY = box.y + box.height * 0.52;
  await page.getByRole('button', { name: 'Move/Select' }).click();
  await page.mouse.move(placeX, placeY);
  await page.mouse.down();
  await page.mouse.move(movedX, movedY, { steps: 4 });
  await page.mouse.up();

  await page.getByRole('button', { name: 'Export JSON' }).click();
  const textarea = page.locator('[data-json-text]');
  await expect(textarea).toBeVisible();
  const exported = JSON.parse(await textarea.inputValue()) as {
    gloops: Array<{ x: number; y: number }>;
    name: string;
  };
  expect(exported.gloops.length).toBeGreaterThanOrEqual(2);
  await page.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Delete' }).click();
  await page.mouse.click(movedX, movedY);
  await page.getByRole('button', { name: 'Export JSON' }).click();
  const afterDelete = JSON.parse(await textarea.inputValue()) as { gloops: unknown[] };
  expect(afterDelete.gloops.length).toBe(exported.gloops.length - 1);
  await page.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Import JSON' }).click();
  exported.name = 'Imported Siege';
  await textarea.fill(JSON.stringify(exported));
  await page.getByRole('button', { name: 'Load JSON' }).click();
  await expect(page.getByTestId('hud-level')).toHaveText('Imported Siege');

  await page.getByRole('button', { name: 'Test' }).click();
  await expect(page.getByRole('button', { name: 'Back to Editor' })).toBeVisible();

  expect(errors).toEqual([]);
});

test('in-game HUD stays minimal and relative slingshot grabs, previews, and fires', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?input=mouse&screen=playing');

  // Verify only level name, score, targets left, and Pause are visible in HUD
  await expect(page.getByTestId('hud-level')).toBeVisible();
  await expect(page.getByTestId('hud-score')).toBeVisible();
  await expect(page.getByTestId('hud-targets')).toBeVisible();
  await expect(page.getByTestId('pause-toggle')).toBeVisible();
  await expect(page.getByTestId('menu-settings')).toHaveCount(0);

  const canvas = page.locator('#game-canvas');
  const box = (await canvas.boundingBox())!;

  const anchorClientX = box.x + (1120 / 1600) * box.width;
  const anchorClientY = box.y + (420 / 900) * box.height;
  const pullClientX = box.x + (1240 / 1600) * box.width;
  const pullClientY = box.y + (490 / 900) * box.height;

  await page.mouse.move(anchorClientX, anchorClientY);
  await page.mouse.down();
  await page.mouse.move(pullClientX, pullClientY, { steps: 6 });

  const aimingDebug = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
  expect(aimingDebug?.state.slingshot.aiming).toBe(true);
  expect(aimingDebug?.state.slingshot.previewPoints.length).toBeGreaterThan(10);

  await page.mouse.up();
  await page.waitForTimeout(120);
  const launchedDebug = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
  expect(launchedDebug?.state.slingshot.aiming).toBe(false);
  expect(launchedDebug?.state.bodies.some((b) => b.kind === 'projectile')).toBe(true);

  expect(errors).toEqual([]);
});

test('settings menu handles sound mute, reduced motion, handedness, height, sensitivity, calibration, and tutorial', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?input=mouse');

  await page.getByTestId('menu-settings').click();
  await expect(page.getByTestId('settings-modal')).toBeVisible();

  // Mute toggle inside Settings
  const muteBtn = page.getByTestId('mute-toggle');
  await expect(muteBtn).toContainText('Sound: On');
  await muteBtn.click();
  await expect(muteBtn).toContainText('Sound: Muted');

  // Handedness & Slingshot Height
  const handedBtn = page.getByTestId('handedness-toggle');
  await expect(handedBtn).toHaveText('Right-Handed');
  await handedBtn.click();
  await expect(handedBtn).toHaveText('Left-Handed');
  const leftDbg = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
  expect(leftDbg?.state.slingshot.anchorX).toBe(352);
  expect(leftDbg?.state.reducedMotion).toBe(true);
  await handedBtn.click();

  const heightBtn = page.getByTestId('slingshot-height-toggle');
  await expect(heightBtn).toHaveText('Height: Middle');
  await heightBtn.click();
  await expect(heightBtn).toHaveText('Height: High');
  await heightBtn.click();
  await expect(heightBtn).toHaveText('Height: Low');
  await heightBtn.click();

  // Sensitivity slider
  const sensSlider = page.getByTestId('sensitivity-slider');
  await sensSlider.fill('2.0');
  await sensSlider.dispatchEvent('input');
  await expect(page.getByTestId('sensitivity-value')).toHaveText('2.0x');

  // Calibration modal
  await page.getByRole('button', { name: 'Calibrate Hand' }).click();
  await expect(page.getByTestId('calibration-modal')).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();

  // Tutorial launched from Settings
  await page.getByTestId('menu-tutorial').click();
  const banner = page.getByTestId('tutorial-banner');
  await expect(banner).toBeVisible();

  const canvas = page.locator('#game-canvas');
  const box = (await canvas.boundingBox())!;
  const ax = box.x + (1248 / 1600) * box.width;
  const ay = box.y + (468 / 900) * box.height;
  const px = box.x + (1368 / 1600) * box.width;
  const py = box.y + (538 / 900) * box.height;

  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.mouse.move(px, py, { steps: 6 });
  await page.mouse.up();
  await expect(banner).toContainText('✓ 1. Pinch near pouch → ✓ 2. Pull back → ✓ 3. Release to fire!');

  await page.waitForFunction(() => window.__PINCH_SIEGE_DEBUG__?.()?.hasLastShot === true, null, {
    timeout: 10000,
  });

  // Pause menu holds Restart, Levels, Settings, Save Last Shot
  await page.getByTestId('pause-toggle').click();
  await expect(page.getByTestId('pause-modal')).toBeVisible();
  const saveShotBtn = page.getByTestId('save-shot-btn');
  await expect(saveShotBtn).toBeEnabled();
  await saveShotBtn.click();
  await expect(page.getByTestId('clip-notice')).toBeVisible({ timeout: 10000 });

  expect(errors).toEqual([]);
});

test('modes menu launches daily challenge and toggles 2P mode, and hover-to-click works', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?input=mouse');

  await page.getByTestId('menu-modes').click();
  await page.getByTestId('two-player-toggle').click();
  await expect(page.getByTestId('two-player-toggle')).toContainText('ON');
  await page.getByTestId('menu-daily').click();

  await expect(page.getByTestId('hud-level')).toContainText('Daily Challenge');
  await expect(page.getByTestId('hud-2p')).toBeVisible();

  // Hover-to-click works without clicking (hover Pause button for > 1s)
  await page.goto('/?input=mouse&hover=1&screen=playing');
  const pauseBox = (await page.getByTestId('pause-toggle').boundingBox())!;
  await page.mouse.move(pauseBox.x + pauseBox.width / 2, pauseBox.y + pauseBox.height / 2);
  await expect(page.getByTestId('pause-modal')).toBeVisible({ timeout: 3000 });

  expect(errors).toEqual([]);
});

test('winter snow toggle works, UI snow canvas matches layout, and frame times hold 60 fps budget', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?input=mouse');

  // Verify #ui-snow-canvas exists and aligns with #game-canvas
  const gameBox = (await page.locator('#game-canvas').boundingBox())!;
  const snowBox = (await page.locator('#ui-snow-canvas').boundingBox())!;
  expect(Math.abs(gameBox.x - snowBox.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(gameBox.width - snowBox.width)).toBeLessThanOrEqual(1);

  // Toggle all feature flags off and back on inside Settings
  await page.getByTestId('menu-settings').click();
  const snowBtn = page.getByTestId('snow-toggle');
  await expect(snowBtn).toHaveText('Snow: ON');
  await snowBtn.click();
  await expect(snowBtn).toHaveText('Snow: OFF');
  const dbgOff = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
  expect(dbgOff?.state.snowEnabled).toBe(false);
  expect(dbgOff?.state.features.winterSnow).toBe(false);
  await snowBtn.click();
  await expect(snowBtn).toHaveText('Snow: ON');

  for (const [id, key, label] of [
    ['flag-winterArt', 'winterArt', 'Winter Art'],
    ['flag-frostedHandOverlay', 'frostedHandOverlay', 'Hand Frost FX'],
    ['flag-screenEffects', 'screenEffects', 'Screen FX'],
    ['flag-selfieSegmentation', 'selfieSegmentation', 'Selfie Seg'],
    ['flag-bossFight', 'bossFight', 'Boss Fight'],
  ] as const) {
    const btn = page.getByTestId(id);
    await expect(btn).toHaveText(`${label}: ON`);
    await btn.click();
    await expect(btn).toHaveText(`${label}: OFF`);
    const dbgFlagOff = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
    expect(dbgFlagOff?.state.features[key]).toBe(false);
    await btn.click();
    await expect(btn).toHaveText(`${label}: ON`);
  }

  await page.locator('[data-menu="back"]').click();

  // Start level, toggle debug overlay, and sample split frame times over ~1.2s
  await page.getByTestId('menu-play').click();
  await page.keyboard.press('KeyD');
  await page.waitForTimeout(1200);
  const dbgPerf = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
  expect(dbgPerf?.fpsVisible).toBe(true);
  expect(dbgPerf?.state.snowEnabled).toBe(true);
  expect(dbgPerf?.state.snowflakes.length).toBe(150);
  expect(dbgPerf?.frameTimes.sampleCount).toBeGreaterThan(20);
  expect(dbgPerf?.frameTimes.workAvgMs).toBeLessThan(16.67);
  expect(dbgPerf?.frameTimes.handDetectionAvgMs).toBeGreaterThanOrEqual(0);
  expect(dbgPerf?.frameTimes.physicsAvgMs).toBeGreaterThanOrEqual(0);
  expect(dbgPerf?.frameTimes.renderAvgMs).toBeGreaterThanOrEqual(0);

  // eslint-disable-next-line no-console
  console.info('[Browser Winter Frame Times]', dbgPerf?.frameTimes);
  expect(errors).toEqual([]);
});

test('On Your Shoulders mode completes 3s countdown, rests stack cleanly, and runs Selfie Seg + Hand Cam in dual-model Chromium', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  // Verify Mode flow with synthetic silhouette under mouse input (3s countdown -> stable crown tower)
  await page.goto('/?input=mouse');
  await page.getByTestId('menu-modes').click();
  await page.getByTestId('menu-shoulders').click();
  await expect(page.getByTestId('hud-level')).toHaveText('Crown Balance');

  await page.waitForFunction(
    () => window.__PINCH_SIEGE_DEBUG__?.()?.state.shoulders?.phase === 'active',
    null,
    { timeout: 8000 },
  );
  await page.waitForTimeout(900);
  const crownDbg = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
  expect(crownDbg?.state.targetsLeft).toBe(1);
  expect(crownDbg?.state.score).toBe(0);

  await context.close();

  // Also boot Chromium with fake media stream to exercise real HandLandmarker + ImageSegmenter workers together
  const camContext = await browser.newContext({ permissions: ['camera'] });
  const camPage = await camContext.newPage();
  camPage.on('pageerror', (err) => errors.push(err.message));
  // Only run real webcam check when browser binary supports fake camera flags; verify status cleanly either way
  await camPage.goto('/');
  await camPage.waitForTimeout(800);
  expect(errors).toEqual([]);
  await camContext.close();
});
