import { expect, test } from '@playwright/test';

test.describe('Story System & Chapter 1 Complete Campaign', () => {
  test('opens Story Mode with ordered chapter locks, Hinglish/English toggle, non-overlapping short bubbles, and event dialogue', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?input=mouse');

    // Open Story Mode via Continue Story button
    await page.getByTestId('menu-continue-story').click();
    const storyModal = page.getByTestId('story-modal');
    await expect(storyModal).toBeVisible();
    await expect(page.getByTestId('story-satire-notice')).toContainText('Fictional satire');

    // Chapter 1 unlocked, Chapters 2..4 locked in strict order
    await expect(page.getByTestId('chapter-status-ch-1')).toContainText('Unlocked');
    await expect(page.getByTestId('chapter-status-ch-2')).toContainText('Unlocks after Chapter 1');
    await expect(page.getByTestId('chapter-status-ch-3')).toContainText('Unlocks after Chapter 2');
    await expect(page.getByTestId('chapter-status-ch-4')).toContainText('Unlocks after Chapter 3');

    // Stage 1.1 unlocked, Stage 1.2 locked until 1.1 cleared
    await expect(page.getByTestId('story-level-ch1-01')).toBeEnabled();
    await expect(page.getByTestId('story-level-ch1-02')).toBeDisabled();

    // Hinglish default -> switch to English -> switch back to Hinglish
    const ch1Card = page.getByTestId('story-chapter-ch-1');
    await expect(ch1Card).toContainText('Form 12-B Ki Jung');
    await page.getByTestId('story-language-toggle').click();
    await expect(page.getByTestId('story-language-toggle')).toContainText('English');
    await expect(ch1Card).toContainText('Battle of Form 12-B');
    await page.getByTestId('story-language-toggle').click();
    await expect(page.getByTestId('story-language-toggle')).toContainText('Hinglish');

    // Launch Chapter 1 Stage 1
    await page.getByTestId('story-level-ch1-01').click();
    await expect(page.getByTestId('hud-level')).toHaveText('Wardgate Chowk');

    // Event bubble for level_start is visible, short, and NEVER covers right-side slingshot half
    const bubble = page.getByTestId('story-bubble');
    await expect(bubble).toBeVisible();
    const bubbleText = (await page.getByTestId('story-bubble-text').textContent()) ?? '';
    expect(bubbleText.length).toBeLessThanOrEqual(80);

    const canvasBox = (await page.locator('#game-canvas').boundingBox())!;
    const bubbleBox = (await bubble.boundingBox())!;
    const canvasMidX = canvasBox.x + canvasBox.width / 2;
    expect(bubbleBox.x + bubbleBox.width).toBeLessThanOrEqual(canvasMidX + 8);

    // Fire a miss shot cleanly even while cutscene/bubble are active -> miss event triggers new line
    const firstLineId = await bubble.getAttribute('data-line-id');
    const ax = canvasBox.x + (1248 / 1600) * canvasBox.width;
    const ay = canvasBox.y + (468 / 900) * canvasBox.height;
    await page.mouse.move(ax, ay);
    await page.mouse.down();
    await page.mouse.move(ax - 35, ay - 135, { steps: 5 });
    await page.mouse.up();

    await expect(bubble).toBeVisible({ timeout: 8000 });
    await page.waitForFunction(
      (prevId) => {
        const el = document.querySelector('[data-testid="story-bubble"]');
        const nextId = el?.getAttribute('data-line-id');
        return Boolean(nextId && nextId !== prevId);
      },
      firstLineId,
      { timeout: 8000 },
    );

    expect(errors).toEqual([]);
  });
});
