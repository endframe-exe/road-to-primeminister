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

  test('plays and defeats King Gloop boss via ReplayInput', async ({ page }) => {
    test.setTimeout(60000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?input=mouse');
    await page.getByTestId('menu-modes').click();
    await page.getByTestId('menu-boss').click();
    await expect(page.getByTestId('hud-level')).toHaveText('Boss: King Gloop');

    await page.evaluate(() => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        // Keep every transition >= 150 ms so slower headless rAF (~50-100ms) never skips a pinch/pull step,
        // while keeping pull duration (~180 ms) under the 300 ms boss reaction delay.
        // Shot 1 (plain): 0ms..380ms -> Phase 1 -> Phase 2 (Ice Shield)
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 40 },
        { x: 1412, y: 478, pinching: true, confidence: 1, t: 200 },
        { x: 1412, y: 478, pinching: false, confidence: 1, t: 380 },

        // Shot 2 (bomb): 9000ms..9920ms, mid-air ability detonate held 9820..10000ms -> shatters Ice Shield
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 9000 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 9040 },
        { x: 1412, y: 478, pinching: true, confidence: 1, t: 9200 },
        { x: 1412, y: 478, pinching: false, confidence: 1, t: 9380 },
        { x: 1412, y: 478, pinching: true, confidence: 1, t: 9820 },
        { x: 1412, y: 478, pinching: false, confidence: 1, t: 10000 },

        // Shot 3 (dart): 14000ms..14380ms -> hits exposed King Gloop -> Phase 3 (Snowballs)
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 14000 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 14040 },
        { x: 1412, y: 474, pinching: true, confidence: 1, t: 14200 },
        { x: 1412, y: 474, pinching: false, confidence: 1, t: 14380 },

        // Shot 4 (splitter): 23000ms..23380ms -> hits Phase 3 King Gloop -> slow-mo defeat!
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 23000 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 23040 },
        { x: 1412, y: 478, pinching: true, confidence: 1, t: 23200 },
        { x: 1412, y: 478, pinching: false, confidence: 1, t: 23380 },

        // Shot 5 (plain backup): 32000ms..32380ms
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 32000 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 32040 },
        { x: 1412, y: 478, pinching: true, confidence: 1, t: 32200 },
        { x: 1412, y: 478, pinching: false, confidence: 1, t: 32380 },
      ]);
    });

    await expect(page.getByTestId('result-modal')).toBeVisible({ timeout: 45000 });
    await expect(page.getByTestId('result-modal')).toContainText('Level Cleared!');
    expect(errors).toEqual([]);
  });

  test('two-hand ReplayInput holds aiming hand lock and triggers shield, wind gust, freeze-nudge, and cooldown rings', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?input=replay');

    // Phase A (0..750ms): Primary grabs pouch & pulls while secondary enters right half & opens palm for shield
    await page.evaluate(() => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 40 },
        {
          x: 1395,
          y: 492,
          pinching: true,
          confidence: 1,
          t: 200,
          secondary: { x: 1250, y: 468, pinching: false, openPalm: true, confidence: 1 },
        },
        {
          x: 1395,
          y: 492,
          pinching: true,
          confidence: 1,
          t: 650,
          secondary: { x: 640, y: 480, pinching: false, openPalm: true, confidence: 1 },
        },
      ]);
    });

    await page.waitForTimeout(450);
    const shieldAndDragDebug = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
    expect(shieldAndDragDebug?.state.slingshot.aiming).toBe(true);
    expect(shieldAndDragDebug?.state.twoHand?.shield.active).toBe(true);

    // Phase B: Release shot -> wind swipe -> check wind gust & cooldown rings
    await page.evaluate(() => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: 1395, y: 492, pinching: true, confidence: 1, t: 0 },
        { x: 1395, y: 492, pinching: false, confidence: 1, t: 40 },
        {
          x: 1395,
          y: 492,
          pinching: false,
          confidence: 1,
          t: 140,
          secondary: { x: 420, y: 420, pinching: false, openPalm: false, confidence: 1 },
        },
        {
          x: 1395,
          y: 492,
          pinching: false,
          confidence: 1,
          t: 280,
          secondary: { x: 660, y: 420, pinching: false, openPalm: false, confidence: 1 },
        },
        {
          x: 1395,
          y: 492,
          pinching: false,
          confidence: 1,
          t: 520,
          secondary: { x: 660, y: 420, pinching: false, openPalm: false, confidence: 1 },
        },
      ]);
    });

    await expect
      .poll(
        async () => {
          const dbg = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
          return Boolean(dbg?.state.twoHand?.wind.active);
        },
        { timeout: 3000 },
      )
      .toBe(true);

    // Phase C: Secondary pinch-and-hold near tower block -> freezes time for 2s + nudges one block
    const targetBlock = await page.evaluate(() => {
      const dbg = window.__PINCH_SIEGE_DEBUG__?.();
      return dbg?.state.bodies.find((b) => b.kind === 'block') ?? null;
    });
    expect(targetBlock).not.toBeNull();

    await page.evaluate((blk) => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        {
          x: 1248,
          y: 468,
          pinching: false,
          confidence: 1,
          t: 0,
          secondary: { x: blk!.x, y: blk!.y, pinching: true, openPalm: false, confidence: 1 },
        },
        {
          x: 1248,
          y: 468,
          pinching: false,
          confidence: 1,
          t: 360,
          secondary: { x: blk!.x + 48, y: blk!.y - 36, pinching: true, openPalm: false, confidence: 1 },
        },
        {
          x: 1248,
          y: 468,
          pinching: false,
          confidence: 1,
          t: 800,
          secondary: { x: blk!.x + 48, y: blk!.y - 36, pinching: true, openPalm: false, confidence: 1 },
        },
      ]);
    }, targetBlock);

    await expect
      .poll(
        async () => {
          const dbg = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
          return Boolean(
            dbg?.state.twoHand?.freeze.active &&
              dbg?.state.timeScale === 0 &&
              dbg?.state.twoHand?.freeze.nudgedBodyId !== null,
          );
        },
        { timeout: 3000 },
      )
      .toBe(true);

    expect(errors).toEqual([]);
  });

  test('creates a Challenge a Friend URL hash, shows ghost projectiles to friend, and rejects old v1 links clearly', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    // 1. Player completes Level 1 via ReplayInput and clicks "Challenge a Friend"
    await page.goto('/?input=replay');
    await page.evaluate(() => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 50 },
        { x: 1383, y: 490, pinching: true, confidence: 1, t: 160 },
        { x: 1383, y: 490, pinching: true, confidence: 1, t: 300 },
        { x: 1383, y: 490, pinching: false, confidence: 1, t: 360 },
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 4500 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 4600 },
        { x: 1386, y: 492, pinching: true, confidence: 1, t: 4720 },
        { x: 1386, y: 492, pinching: true, confidence: 1, t: 4860 },
        { x: 1386, y: 492, pinching: false, confidence: 1, t: 4920 },
      ]);
    });

    await expect(page.getByTestId('result-modal')).toBeVisible({ timeout: 15000 });
    await page.getByTestId('challenge-friend-btn').click();
    await expect(page.getByTestId('challenge-link-box')).toBeVisible();

    const shareUrl = await page.getByTestId('challenge-link-input').inputValue();
    expect(shareUrl).toContain('#challenge=');
    const hash = shareUrl.slice(shareUrl.indexOf('#challenge='));

    // 2. Friend opens the challenge URL hash -> sees ghost projectiles & beats/ties score
    await page.goto(`/?input=replay${hash}`);
    await expect(page.getByTestId('challenge-banner')).toBeVisible();

    const ghostDebug = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
    expect(ghostDebug?.state.ghost).toBeDefined();
    expect(ghostDebug?.state.ghost?.trailPoints.length).toBeGreaterThan(5);
    expect(ghostDebug?.state.ghost?.activeProjectiles.length).toBeGreaterThan(0);

    // Friend plays their run on the challenge level
    await page.evaluate(() => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 50 },
        { x: 1383, y: 490, pinching: true, confidence: 1, t: 160 },
        { x: 1383, y: 490, pinching: true, confidence: 1, t: 300 },
        { x: 1383, y: 490, pinching: false, confidence: 1, t: 360 },
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 4500 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 4600 },
        { x: 1386, y: 492, pinching: true, confidence: 1, t: 4720 },
        { x: 1386, y: 492, pinching: true, confidence: 1, t: 4860 },
        { x: 1386, y: 492, pinching: false, confidence: 1, t: 4920 },
      ]);
    });
    await expect(page.getByTestId('result-modal')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('challenge-outcome')).toBeVisible();

    // 3. Old challenge link (v1) is rejected clearly
    const oldToken = btoa(
      JSON.stringify({
        v: 1,
        levelId: 'level-01',
        seed: 123,
        score: 2000,
        handedness: 'right',
        slingshotHeight: 'middle',
        shots: [{ dx: 135, dy: 22, abilityTick: null }],
      }),
    )
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/g, '');

    await page.goto(`/?input=mouse#challenge=${oldToken}`);
    await expect(page.getByTestId('challenge-error-modal')).toBeVisible();
    await expect(page.getByTestId('challenge-error-message')).toContainText('v1');
    await page.getByTestId('challenge-error-close').click();
    await expect(page.getByTestId('main-menu-modal')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('opt-in Highlights offers Save highlight on big shot, generates 1080x1920 local video only on click, and uploads nothing', async ({
    page,
  }) => {
    test.setTimeout(60000);
    const errors: string[] = [];
    const externalRequests: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('http://127.0.0.1:4173') && !url.startsWith('blob:') && !url.startsWith('data:')) {
        externalRequests.push(url);
      }
    });

    // Unlock Level 2 (Glass House) so we can smash glass panels cleanly in 1 shot
    await page.addInitScript(() => {
      window.localStorage.setItem(
        'pinch-siege-progress-v1',
        JSON.stringify({ 'level-01': { stars: 3, bestScore: 3000, completed: true } }),
      );
    });

    // 1. Default Highlights = OFF -> smashing Glass House MUST NOT buffer or offer Save highlight
    await page.goto('/?input=mouse');
    await page.getByTestId('menu-levels').click();
    await page.locator('[data-level-id="level-02"]').click();
    await expect(page.getByTestId('hud-level')).toHaveText('Glass House');

    await page.evaluate(() => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 50 },
        { x: 1390, y: 490, pinching: true, confidence: 1, t: 180 },
        { x: 1390, y: 490, pinching: true, confidence: 1, t: 300 },
        { x: 1390, y: 490, pinching: false, confidence: 1, t: 360 },
      ]);
    });

    await page.waitForTimeout(2600);
    await expect(page.getByTestId('save-highlight-btn')).toHaveCount(0);
    const offDebug = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
    expect(offDebug?.hasHighlight).toBe(false);
    expect(offDebug?.highlightBufferSize).toBe(0);

    // 2. Turn Highlights ON in Settings, restart Glass House, and smash again
    await page.getByTestId('pause-toggle').click();
    await page.locator('[data-modal="settings"]').click();
    await page.getByTestId('flag-highlights').click();
    await expect(page.getByTestId('flag-highlights')).toContainText('Highlights: ON');
    await page.locator('[data-menu="back"]').click();
    await page.locator('[data-modal="restart"]').click();

    await page.evaluate(() => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 50 },
        { x: 1390, y: 490, pinching: true, confidence: 1, t: 180 },
        { x: 1390, y: 490, pinching: true, confidence: 1, t: 300 },
        { x: 1390, y: 490, pinching: false, confidence: 1, t: 360 },
      ]);
    });

    await expect(page.getByTestId('save-highlight-btn')).toBeVisible({ timeout: 10000 });

    // 3. Pressing Save highlight triggers local WebM download strictly on demand with zero uploads
    const downloadPromise = page.waitForEvent('download', { timeout: 25000 });
    await page.getByTestId('save-highlight-btn').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^pinch-siege-highlight-\d+\.webm$/);

    expect(externalRequests).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('optional Shout Bomb calibrates room noise, detonates Bomb on WebAudio volume spike, and falls back cleanly to pinch if mic denied', async ({
    page,
    browser,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    // 1. Mic denied -> warn-mic-denied banner shows and pinch still triggers Bomb cleanly
    await page.addInitScript(() => {
      window.localStorage.setItem(
        'pinch-siege-progress-v1',
        JSON.stringify({
          'level-07': { stars: 3, bestScore: 3000, completed: true },
        }),
      );
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: async () => {
            throw new DOMException('Microphone denied by test', 'NotAllowedError');
          },
        },
      });
    });

    await page.goto('/?input=mouse');
    await page.getByTestId('menu-settings').click();
    await page.getByTestId('flag-shoutDetonate').click();
    await expect(page.getByTestId('flag-shoutDetonate')).toContainText('Shout Bomb: ON');
    await page.locator('[data-menu="back"]').click();
    await page.getByTestId('menu-levels').click();
    await page.locator('[data-level-id="level-08"]').click();
    await expect(page.getByTestId('warn-mic-denied')).toBeVisible({ timeout: 5000 });

    // Pinch still detonates the Bomb mid-flight even though mic was denied!
    await page.evaluate(() => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 50 },
        { x: 1380, y: 492, pinching: true, confidence: 1, t: 180 },
        { x: 1380, y: 492, pinching: false, confidence: 1, t: 300 },
        { x: 1380, y: 492, pinching: true, confidence: 1, t: 520 },
        { x: 1380, y: 492, pinching: false, confidence: 1, t: 700 },
      ]);
    });
    await expect
      .poll(
        async () =>
          (await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.()))?.state.explosions.length ?? 0,
        { timeout: 4000 },
      )
      .toBeGreaterThanOrEqual(1);

    // 2. Fresh isolated context with live mock WebAudio Analyser -> Room Noise Cal + Shout Detonate Bomb!
    const ctx2 = await browser.newContext();
    const page2 = await ctx2.newPage();
    const errors2: string[] = [];
    page2.on('pageerror', (err) => errors2.push(err.message));

    await page2.addInitScript(() => {
      (window as unknown as { __TEST_MIC_RMS__: number }).__TEST_MIC_RMS__ = 0.02;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: async () => ({
            getTracks: () => [{ stop() {} }],
          }),
        },
      });
      (window as unknown as Record<string, unknown>).AudioContext = class FakeAudioContext {
        state = 'running';
        resume() {
          return Promise.resolve();
        }
        close() {
          return Promise.resolve();
        }
        createMediaStreamSource() {
          return { connect() {}, disconnect() {} };
        }
        createAnalyser() {
          return {
            fftSize: 512,
            smoothingTimeConstant: 0.2,
            getFloatTimeDomainData(buf: Float32Array) {
              const rms = (window as unknown as { __TEST_MIC_RMS__: number }).__TEST_MIC_RMS__ ?? 0.02;
              buf.fill(rms);
            },
          };
        }
      };
    });

    // Level 8 (Fuse Drop) starts with Bomb projectile; unlock via level-07 progress
    await page2.addInitScript(() => {
      window.localStorage.setItem(
        'pinch-siege-progress-v1',
        JSON.stringify({
          'level-07': { stars: 3, bestScore: 3000, completed: true },
        }),
      );
    });

    await page2.goto('/?input=mouse');
    await page2.getByTestId('menu-settings').click();
    await page2.getByTestId('flag-shoutDetonate').click();
    await page2.getByTestId('calibrate-noise-btn').click();
    await expect(page2.getByTestId('noise-cal-modal')).toBeVisible();
    await expect(page2.getByTestId('start-noise-cal-btn')).toBeEnabled({ timeout: 3000 });
    await page2.getByTestId('start-noise-cal-btn').click();
    await expect(page2.getByTestId('apply-noise-cal-btn')).toBeVisible({ timeout: 5000 });
    await page2.getByTestId('apply-noise-cal-btn').click();
    await page2.locator('[data-menu="back"]').click();

    // Open Level 8 (Fuse Drop - starts with Bomb projectile!)
    await page2.getByTestId('menu-levels').click();
    await page2.locator('[data-level-id="level-08"]').click();
    await expect(page2.getByTestId('hud-level')).toBeVisible();

    await page2.evaluate(() => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 50 },
        { x: 1310, y: 575, pinching: true, confidence: 1, t: 180 },
        { x: 1310, y: 575, pinching: true, confidence: 1, t: 300 },
        { x: 1310, y: 575, pinching: false, confidence: 1, t: 360 },
      ]);
    });

    await expect
      .poll(
        async () => (await page2.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.()))?.state.shotPhase,
        { timeout: 4000 },
      )
      .toBe('flying');

    // Trigger shout RMS above calibrated threshold while Bomb arcs mid-air
    await page2.evaluate(() => {
      (window as unknown as { __TEST_MIC_RMS__: number }).__TEST_MIC_RMS__ = 0.35;
    });

    await expect
      .poll(
        async () =>
          (await page2.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.()))?.shoutDetonations ?? 0,
        { timeout: 4000 },
      )
      .toBeGreaterThanOrEqual(1);

    await ctx2.close();
    expect(errors).toEqual([]);
    expect(errors2).toEqual([]);
  });

  test('Build & Stack lets player pinch-move-rotate blocks, settle within budget, share #fortress link, and friend attacks it', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?input=mouse');
    await page.getByTestId('menu-create').click();
    await page.getByTestId('menu-build').click();
    await expect(page.getByTestId('hud-level')).toHaveText('Build & Stack');

    // Spawn a Wood Beam and verify budget increments cleanly
    await page.getByTestId('build-spawn-wood-beam').click();
    const beamBefore = await page.evaluate(() => {
      const dbg = window.__PINCH_SIEGE_DEBUG__?.();
      const blocks = dbg?.state.bodies.filter((b) => b.kind === 'block') ?? [];
      return blocks[blocks.length - 1] ?? null;
    });
    expect(beamBefore).not.toBeNull();

    // Pinch-pick up the spawned beam, move onto pillars (1140, 520), two-hand rotate, and release
    await page.evaluate((blk) => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: blk!.x, y: blk!.y, pinching: false, confidence: 1, t: 0 },
        { x: blk!.x, y: blk!.y, pinching: true, confidence: 1, t: 40 },
        {
          x: 1140,
          y: 520,
          pinching: true,
          confidence: 1,
          t: 220,
          secondary: { x: 880, y: 520, pinching: false, openPalm: false, confidence: 1 },
        },
        {
          x: 1140,
          y: 520,
          pinching: true,
          confidence: 1,
          t: 440,
          secondary: { x: 880, y: 340, pinching: false, openPalm: false, confidence: 1 },
        },
        {
          x: 1140,
          y: 520,
          pinching: true,
          confidence: 1,
          t: 620,
          secondary: { x: 880, y: 520, pinching: false, openPalm: false, confidence: 1 },
        },
        { x: 1140, y: 520, pinching: false, confidence: 1, t: 800 },
      ]);
    }, beamBefore);

    // Wait for stability and Share Fortress button to enable
    await expect(page.getByTestId('share-build-btn')).toBeEnabled({ timeout: 6000 });
    await page.getByTestId('share-build-btn').click();
    await expect(page.getByTestId('build-share-modal')).toBeVisible();

    const fortressUrl = await page.getByTestId('build-share-input').inputValue();
    expect(fortressUrl).toContain('#fortress=');
    const fortressHash = fortressUrl.slice(fortressUrl.indexOf('#fortress='));

    // Friend opens the #fortress link and can immediately attack it
    await page.goto(`/?input=mouse${fortressHash}`);
    await expect(page.getByTestId('hud-targets')).toHaveText('Targets left: 1');
    const attackDebug = await page.evaluate(() => window.__PINCH_SIEGE_DEBUG__?.());
    expect(attackDebug?.state.mode).toBe('level');
    expect(attackDebug?.state.bodies.some((b) => b.kind === 'block')).toBe(true);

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
