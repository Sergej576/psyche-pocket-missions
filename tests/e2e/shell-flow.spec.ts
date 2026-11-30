/**
 * The player's whole journey through the app with real taps, in every engine
 * (use cases UC-001 to UC-010):
 *
 * menu -> mission card -> briefing (a deck of cards, tapped through) -> Start mission
 * -> play (HUD with objective, progress %, clock) -> Pause -> taps on the
 * playfield change nothing -> Settings and back -> How to play and back ->
 * Resume (same progress and clock) -> win -> outcome (result, mission time,
 * score) -> Play again (fresh session) -> lose -> outcome with a tip -> Missions.
 *
 * The bots of the games only finish the sessions quickly; every screen change
 * is made by tapping the real buttons.
 */

import { expect, test } from '@playwright/test';
import { CONTENT } from '../../src/content';
import { sessionStrings } from '../../src/content/ui/session';
import { advance, autoplay, openApp, session, stateName, watchProblems } from './helpers';

const S = sessionStrings;

test('a mission from the menu to the outcome and back, with real taps', async ({ page }) => {
  const problems = watchProblems(page);
  await openApp(page, '?seed=21');
  await page.evaluate(() => window.__PSYCHE_TEST__!.resetSave());
  const game = CONTENT.games['orbit-ops'];

  // UC-001: start a new session from the mission card.
  await page
    .getByRole('button', { name: new RegExp(game.title, 'i') })
    .first()
    .click();
  await expect.poll(() => stateName(page)).toBe('INSTRUCTIONS');

  // UC-004: the briefing, a deck of cards. Next leads card by card to "Start mission".
  const start = page.getByRole('button', { name: S.briefing.start });
  for (let i = 0; i < 8 && !(await start.isVisible()); i++) {
    await page.getByRole('button', { name: S.briefing.next, exact: true }).click();
  }
  await expect(start).toBeEnabled({ timeout: 10_000 });
  await start.click();
  await expect.poll(() => stateName(page)).toBe('PLAYING');

  // UC-003: the HUD shows the objective, the progress in percent and the clock.
  const hud = page.locator('.pm-hud');
  await expect(hud).toBeVisible();
  await expect(hud).toContainText('%');
  await expect(hud).toContainText(/\d:\d\d/);

  await advance(page, 6);
  const before = await session(page);

  // UC-010: pause; the playfield ignores taps while paused.
  await page.getByRole('button', { name: S.hud.pause }).click();
  await expect.poll(() => stateName(page)).toBe('PAUSED');
  const box = await page.locator('canvas.pm-game__canvas').boundingBox();
  if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
  expect((await session(page))?.progress).toBe(before?.progress);

  // UC-008 from the pause menu, then back to the pause menu.
  await page.getByRole('button', { name: S.pause.settings }).click();
  await expect.poll(() => stateName(page)).toBe('SETTINGS');
  await page.keyboard.press('Escape');
  await expect.poll(() => stateName(page)).toBe('PAUSED');

  // UC-004 again: how to play, opened from the pause menu (review mode), and back.
  await page.getByRole('button', { name: S.pause.howTo }).click();
  await expect.poll(() => stateName(page)).toBe('INSTRUCTIONS');
  await page.getByRole('button', { name: S.briefing.done, exact: true }).click();
  await expect.poll(() => stateName(page)).toBe('PAUSED');

  // Resume: the same progress and clock as before the pause (SFR-10).
  await page.getByRole('button', { name: S.pause.resume }).click();
  await expect.poll(() => stateName(page)).toBe('PLAYING');
  const after = await session(page);
  expect(after?.progress).toBe(before?.progress);
  expect(after?.elapsed).toBeCloseTo(before?.elapsed ?? 0, 0);

  // UC-002 / UC-006: play to a win; the outcome shows the result, the time and the score.
  await autoplay(page, 'win');
  for (let i = 0; i < 12 && (await stateName(page)) === 'PLAYING'; i++) await advance(page, 30);
  await expect.poll(() => stateName(page)).toBe('OUTCOME');
  const outcome = page.locator('.pm-outcome');
  await expect(outcome).toContainText(S.outcome.success, {
    ignoreCase: true,
  });
  await expect(outcome).toContainText(/\d:\d\d/);

  // UC-007: play again -> a fresh session (SFR-09).
  await page.getByRole('button', { name: S.outcome.playAgain }).click();
  await expect.poll(() => stateName(page)).toBe('INSTRUCTIONS');
  await page.waitForFunction(() => window.__PSYCHE_TEST__!.session() !== null);
  expect((await session(page))?.progress).toBe(0);
  // A returning player gets the same deck and skips it: "Skip" starts the mission at once.
  await page.getByRole('button', { name: S.briefing.skip }).click();
  // Still loading: Skip went to the last card instead, where "Start mission" waits for the game.
  if ((await stateName(page)) !== 'PLAYING') {
    await expect(start).toBeEnabled({ timeout: 10_000 });
    await start.click();
  }
  await expect.poll(() => stateName(page)).toBe('PLAYING');

  // A lost session: the outcome explains the failure and gives a tip.
  await autoplay(page, 'lose');
  for (let i = 0; i < 12 && (await stateName(page)) === 'PLAYING'; i++) await advance(page, 30);
  await expect.poll(() => stateName(page)).toBe('OUTCOME');
  await expect(outcome).toContainText(S.outcome.tip, { ignoreCase: true });

  // UC-009: back to the missions.
  await page.getByRole('button', { name: S.outcome.missions }).click();
  await expect.poll(() => stateName(page)).toBe('MAIN_MENU');
  await expect(page.locator('[data-screen="main-menu"]')).toBeVisible();
  expect(problems.errors).toEqual([]);
});

test('exit from the pause menu asks first and returns to the missions', async ({ page }) => {
  const problems = watchProblems(page);
  await openApp(page);
  await page.evaluate(() =>
    window.__PSYCHE_TEST__!.startGame('gravity-assist', { seed: 2, skipBriefing: true }),
  );
  await page.getByRole('button', { name: S.hud.pause }).click();
  await page.getByRole('button', { name: S.pause.exit }).click();
  // The button turns into a confirmation in place.
  await page.getByRole('button', { name: S.pause.yes }).click();
  await expect.poll(() => stateName(page)).toBe('MAIN_MENU');
  expect(problems.errors).toEqual([]);
});
