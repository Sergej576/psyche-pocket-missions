/**
 * The game inside the Psyche Capstone portal (UNFR-11 / SNFR-11).
 *
 * tests/e2e/fixtures/portal-embed replicates the portal's game page: a
 * cross-origin <iframe allowfullscreen> that is only about 366 x 220 px on a
 * phone, with the portal's own 44 px full-screen button over its top-right
 * corner. The page is opened from 127.0.0.1 and the game from localhost, so the
 * frame is cross-origin as on the real portal.
 */

import { expect, test } from '@playwright/test';
import { menuStrings } from '../../src/content/ui/menu';
import { watchProblems } from './helpers';

test.describe('embedded in the portal', () => {
  test('shows the compact card in the small frame and the game in full screen', async ({
    page,
    baseURL,
  }) => {
    const problems = watchProblems(page);
    const port = new URL(baseURL ?? 'http://localhost:5192').port;
    await page.goto(
      `http://127.0.0.1:${port}/tests/e2e/fixtures/portal-embed/index.html?game=http://localhost:${port}/`,
    );
    const frame = page.frameLocator('#game-iframe');

    // Small frame: a friendly card instead of a squashed game.
    await expect(frame.getByText(menuStrings.compact.embedded)).toBeVisible({ timeout: 15_000 });
    const box = await page.locator('#game-iframe').boundingBox();
    expect(box?.height).toBeLessThan(430);

    // The portal's button makes the frame fill the window: the menu appears.
    await page.locator('#fullscreen-button').click();
    await expect(frame.locator('[data-screen="main-menu"]')).toBeVisible();
    await expect(frame.getByText(menuStrings.compact.embedded)).toBeHidden();

    // Nothing the player can operate sits under the portal's button (top-right 60 x 60 px).
    const covered = await frame.locator('body').evaluate((body) => {
      const width = body.ownerDocument.documentElement.clientWidth;
      const out: string[] = [];
      for (const el of Array.from(
        body.querySelectorAll<HTMLElement>('button, a[href], input, [role="button"]'),
      )) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right > width - 60 && r.top < 60) out.push(el.outerHTML.slice(0, 80));
      }
      return out;
    });
    expect(covered).toEqual([]);

    // Back to the small frame: the card returns.
    await page.locator('#fullscreen-button').click();
    await expect(frame.getByText(menuStrings.compact.embedded)).toBeVisible();
    expect(problems.errors).toEqual([]);
  });
});
