/**
 * Settings (UFR-05, SFR-12, UC-008): every setting changes what it should, refused
 * values keep the old one, settings survive a reload and a restart (SFR-09), and
 * progress survives a reload.
 */

import { expect, test } from '@playwright/test';
import { dispatch, openApp, playToOutcome, snapshot, stateName, watchProblems } from './helpers';

test('each display setting takes effect at once', async ({ page }) => {
  const problems = watchProblems(page);
  await openApp(page);
  const set = (key: string, value: unknown) =>
    page.evaluate(([k, v]) => window.__PSYCHE_TEST__!.setSetting(k as never, v as never), [
      key,
      value,
    ] as const);

  expect(await set('brightness', 80)).toEqual({ ok: true });
  await expect(page.locator('.pm-stage')).toHaveCSS('filter', 'brightness(0.8)');

  expect(await set('largeText', true)).toEqual({ ok: true });
  const rootSize = await page.evaluate(() =>
    Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
  );
  expect(rootSize).toBeGreaterThan(17);

  expect(await set('highContrast', true)).toEqual({ ok: true });
  await expect(page.locator('.pm-app')).toHaveAttribute('data-contrast', 'high');

  expect(await set('reducedMotion', 'on')).toEqual({ ok: true });
  await expect(page.locator('.pm-app')).toHaveAttribute('data-motion', 'reduced');

  // Unsupported values are refused and the previous value is kept (UC-008 extension 4a).
  const refused = await set('brightness', 300);
  expect(refused).toMatchObject({ ok: false });
  expect(await page.evaluate(() => window.__PSYCHE_TEST__!.settings().brightness)).toBe(80);
  expect(await set('masterVolume', 33)).toMatchObject({ ok: false });

  // Settings survive a reload.
  await page.reload();
  await page.waitForFunction(() => window.__PSYCHE_TEST__ !== undefined);
  const after = await page.evaluate(() => window.__PSYCHE_TEST__!.settings());
  expect(after).toMatchObject({
    brightness: 80,
    largeText: true,
    highContrast: true,
    reducedMotion: 'on',
  });
  expect(problems.errors).toEqual([]);
});

test('the frame-rate read-out appears while playing when turned on', async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => window.__PSYCHE_TEST__!.setSetting('showFps', true));
  await page.evaluate(() =>
    window.__PSYCHE_TEST__!.startGame('laser-link', { seed: 1, skipBriefing: true }),
  );
  await expect(page.getByText(/fps/i).first()).toBeVisible({ timeout: 5000 });
});

test('restarting resets the session but keeps settings; progress survives a reload (SFR-09)', async ({
  page,
}) => {
  const problems = watchProblems(page);
  await openApp(page);
  await page.evaluate(() => window.__PSYCHE_TEST__!.resetSave());
  await page.evaluate(() => window.__PSYCHE_TEST__!.setSetting('relaxedPace', true));

  const won = await playToOutcome(page, 'gravity-assist', 'win', 3);
  expect(won.outcome?.result).toBe('success');
  expect(won.outcome?.medal).not.toBeNull();

  // Play again: a fresh session at 0 % with the setting unchanged.
  expect(await dispatch(page, 'RESTART')).toBe(true);
  await expect.poll(() => stateName(page)).toBe('INSTRUCTIONS');
  await page.waitForFunction(() => window.__PSYCHE_TEST__!.session() !== null);
  const fresh = await page.evaluate(() => window.__PSYCHE_TEST__!.session());
  expect(fresh?.progress).toBe(0);
  expect(fresh?.ended).toBe(false);
  expect(await page.evaluate(() => window.__PSYCHE_TEST__!.settings().relaxedPace)).toBe(true);
  await dispatch(page, 'BACK');

  // The medal is shown on the mission card and survives a reload.
  await page.reload();
  await page.waitForFunction(() => window.__PSYCHE_TEST__ !== undefined);
  expect((await snapshot(page)).state).toBe('MAIN_MENU');
  const tally = await page.locator('[data-screen="main-menu"]').textContent();
  expect(tally).toMatch(/1 of 4/i);
  expect(problems.errors).toEqual([]);
});
