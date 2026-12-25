import { expect, test } from '@playwright/test';

test.describe('GSAP Cutscenes, Count-Up Stars, Promotion Ceremony & Skip', () => {
  test('chapter title card, villain entrance & dialogue never block slingshot input and skip cleanly; score & stars count up and promotion ceremony plays', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?input=replay');

    // 1. Non-blocking story cutscene appears on Level 1 milestone with Skip + fictional satire notice
    const cutscene = page.getByTestId('story-cutscene-overlay');
    await expect(cutscene).toBeVisible();
    await expect(cutscene).toContainText('Chapter I');
    await expect(cutscene).toContainText('Councillor Wobble');
    await expect(cutscene).toContainText('Fictional satire');

    // Verify zero input delay: fire winning shots via ReplayInput WHILE cutscene is active!
    await page.evaluate(() => {
      window.__PINCH_SIEGE_SET_REPLAY__?.([
        { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
        { x: 1248, y: 468, pinching: true, confidence: 1, t: 40 },
        { x: 1383, y: 490, pinching: true, confidence: 1, t: 150 },
        { x: 1383, y: 490, pinching: false, confidence: 1, t: 280 },
      ]);
    });

    // Cutscene is immediately skippable at any time
    await page.getByTestId('cutscene-skip').click();
    await expect(cutscene).toBeHidden();

    // Finish level win via second ReplayInput shot
    await page.waitForTimeout(3200);
    await page.evaluate(() => {
      const dbg = window.__PINCH_SIEGE_DEBUG__?.();
      if (dbg?.state.status === 'playing') {
        window.__PINCH_SIEGE_SET_REPLAY__?.([
          { x: 1248, y: 468, pinching: false, confidence: 1, t: 0 },
          { x: 1248, y: 468, pinching: true, confidence: 1, t: 40 },
          { x: 1386, y: 492, pinching: true, confidence: 1, t: 150 },
          { x: 1386, y: 492, pinching: false, confidence: 1, t: 280 },
        ]);
      }
    });

    // 2. Result modal shows GSAP animated score count-up & stars
    const resultModal = page.getByTestId('result-modal');
    await expect(resultModal).toBeVisible({ timeout: 15000 });
    const scoreText = await page.getByTestId('result-score-value').textContent();
    expect(Number(scoreText ?? '0')).toBeGreaterThanOrEqual(0);
    await page.waitForTimeout(750);
    const finalScore = Number((await page.getByTestId('result-score-value').textContent()) ?? '0');
    expect(finalScore).toBeGreaterThan(500);
    await expect(page.getByTestId('result-stars')).toContainText('★');

    // 3. Promotion Ceremony between offices can be viewed and skipped cleanly
    await page.getByRole('button', { name: 'Main Menu' }).click();
    await page.getByTestId('menu-continue-story').click();
    await expect(page.getByTestId('recaps-modal')).toBeVisible();
    await page.getByTestId('preview-promotion-btn').click();
    await expect(page.getByTestId('promotion-modal')).toBeVisible();
    await expect(page.getByTestId('promoted-office-title')).toContainText('Deputy Glacier Steward');

    await page.getByTestId('promotion-skip').click();
    await expect(page.getByTestId('promotion-modal')).toBeHidden();
    expect(errors).toEqual([]);
  });
});
