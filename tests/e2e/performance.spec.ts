/**
 * Performance requirements, measured on a production-like build (Vite build
 * with test hooks, served by `vite preview`; see the "perf" project in
 * playwright.config.ts) in Chromium with a slowed-down CPU and network:
 *
 *  - SNFR-06 / UNFR-07: from opening the page to the main menu, and from
 *    choosing a mission to its briefing, within 6 seconds on slow 4G.
 *  - SNFR-04 / UNFR-05: at least 30 frames per second on average while a game is
 *    being played, with the CPU slowed down four times (a low-end phone).
 *  - SNFR-05: a tap on a spacecraft part shows its highlight within 200 ms.
 */

import { expect, test } from '@playwright/test';
import { GAMES, startGame, stateName } from './helpers';

/** Lighthouse's "slow 4G" profile: 1.6 Mbps down, 750 kbps up, 150 ms round trip. */
const SLOW_4G = {
  offline: false,
  latency: 150,
  downloadThroughput: (1.6 * 1024 * 1024) / 8,
  uploadThroughput: (750 * 1024) / 8,
};

test('the menu and each mission briefing appear within 6 s on slow 4G (SNFR-06)', async ({
  page,
}) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', SLOW_4G);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  const t0 = Date.now();
  await page.goto('/');
  await expect(page.locator('[data-screen="main-menu"]')).toBeVisible({ timeout: 6000 });
  const menuMs = Date.now() - t0;
  test.info().annotations.push({ type: 'menu ms', description: String(menuMs) });
  expect(menuMs).toBeLessThan(6000);

  await page.waitForFunction(() => window.__PSYCHE_TEST__ !== undefined);
  for (const game of GAMES) {
    const t1 = Date.now();
    await startGame(page, game, { seed: 2 });
    await expect.poll(() => stateName(page), { timeout: 6000 }).toBe('INSTRUCTIONS');
    await page.waitForFunction(() => window.__PSYCHE_TEST__!.session() !== null, null, {
      timeout: 6000,
    });
    const briefingMs = Date.now() - t1;
    test.info().annotations.push({ type: `${game} briefing ms`, description: String(briefingMs) });
    expect(briefingMs).toBeLessThan(6000);
    await page.evaluate(() => window.__PSYCHE_TEST__!.dispatch({ type: 'BACK' }));
  }
});

for (const game of GAMES) {
  test(`${game} averages at least 30 fps on a 4x slower CPU (SNFR-04)`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto('/');
    await page.waitForFunction(() => window.__PSYCHE_TEST__ !== undefined);
    const cdp = await page.context().newCDPSession(page);
    await startGame(page, game, { seed: 9, skipBriefing: true });
    await page.evaluate(() => window.__PSYCHE_TEST__!.autoplay('win'));
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.waitForTimeout(2000); // warm-up, then measure a fresh window
    const fps = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          let frames = 0;
          const start = performance.now();
          const tick = (): void => {
            frames++;
            if (performance.now() - start < 12_000) requestAnimationFrame(tick);
            else resolve((frames * 1000) / (performance.now() - start));
          };
          requestAnimationFrame(tick);
        }),
    );
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    test.info().annotations.push({ type: 'fps', description: fps.toFixed(1) });
    expect(fps).toBeGreaterThanOrEqual(30);
  });
}

test('selecting a spacecraft part highlights it within 200 ms (SNFR-05)', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__PSYCHE_TEST__ !== undefined);
  await page.evaluate(() =>
    window.__PSYCHE_TEST__!.dispatch({ type: 'OPEN_LIBRARY', tab: 'spacecraft' }),
  );
  const chip = page
    .locator('[aria-pressed], [role="radio"], [role="tab"][aria-selected]')
    .filter({ hasText: /antenna/i })
    .first();
  await expect(chip).toBeVisible();
  const ms = await chip.evaluate(
    (el) =>
      new Promise<number>((resolve) => {
        const start = performance.now();
        const before =
          el.getAttribute('aria-pressed') ??
          el.getAttribute('aria-checked') ??
          el.getAttribute('aria-selected');
        (el as HTMLElement).click();
        const check = (): void => {
          const now =
            el.getAttribute('aria-pressed') ??
            el.getAttribute('aria-checked') ??
            el.getAttribute('aria-selected');
          if (now !== before) {
            // The highlight is drawn on the next frame.
            requestAnimationFrame(() => resolve(performance.now() - start));
          } else if (performance.now() - start > 1000) resolve(9999);
          else requestAnimationFrame(check);
        };
        check();
      }),
  );
  test.info().annotations.push({ type: 'selection ms', description: ms.toFixed(0) });
  expect(ms).toBeLessThan(200);
});
