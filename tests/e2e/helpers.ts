/**
 * Shared helpers for the end-to-end tests of the real app.
 *
 * The app exposes window.__PSYCHE_TEST__ (TestHooks in src/logic/api.ts) in dev
 * builds only. The tests use it to start games with a fixed seed, fast-forward
 * the simulation and read the state, so they do not depend on timing.
 */

import { expect, type Page } from '@playwright/test';
import type { GameId } from '../../src/content/model';
import type { GameStateSnapshot, TestHooks } from '../../src/logic/api';

declare global {
  interface Window {
    __PSYCHE_TEST__?: TestHooks;
  }
}

export const GAMES: readonly GameId[] = [
  'cruise-control',
  'gravity-assist',
  'laser-link',
  'orbit-ops',
];

/** Console errors, page errors and failed requests seen by a page. */
export interface Problems {
  readonly errors: string[];
}

/** Starts recording problems on `page`. Call before the first navigation. */
export function watchProblems(page: Page): Problems {
  const problems: Problems = { errors: [] };
  page.on('console', (message) => {
    if (message.type() === 'error') problems.errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.errors.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => {
    // Aborted media/prefetch requests on navigation are normal; real failures are not.
    const failure = request.failure()?.errorText ?? '';
    if (!/ERR_ABORTED|NS_BINDING_ABORTED|cancelled/i.test(failure)) {
      problems.errors.push(`request failed: ${request.url()} ${failure}`);
    }
  });
  return problems;
}

/** Opens the app (optionally with a query string) and waits until the test hooks exist. */
export async function openApp(page: Page, query = ''): Promise<void> {
  await page.goto(`/${query}`);
  await page.waitForFunction(() => window.__PSYCHE_TEST__ !== undefined);
  await expect(page.locator('[data-screen="main-menu"]')).toBeVisible();
}

export async function snapshot(page: Page): Promise<GameStateSnapshot> {
  return page.evaluate(() => window.__PSYCHE_TEST__!.state());
}

export async function stateName(page: Page): Promise<string> {
  return (await snapshot(page)).state;
}

/** Starts a game through the hooks; with skipBriefing the session is PLAYING when this returns. */
export async function startGame(
  page: Page,
  gameId: GameId,
  options: { seed?: number; skipBriefing?: boolean } = {},
): Promise<void> {
  await page.evaluate(([id, opts]) => window.__PSYCHE_TEST__!.startGame(id as GameId, opts), [
    gameId,
    options,
  ] as const);
}

/** Runs the simulation forward synchronously (only while PLAYING). */
export async function advance(page: Page, seconds: number): Promise<void> {
  await page.evaluate((s) => window.__PSYCHE_TEST__!.advance(s), seconds);
}

export async function autoplay(page: Page, policy: 'win' | 'lose'): Promise<void> {
  await page.evaluate((p) => window.__PSYCHE_TEST__!.autoplay(p), policy);
}

export async function session(page: Page): Promise<ReturnType<TestHooks['session']>> {
  return page.evaluate(() => window.__PSYCHE_TEST__!.session());
}

export async function dispatch(
  page: Page,
  type:
    | 'PAUSE'
    | 'RESUME'
    | 'RESTART'
    | 'EXIT_TO_MENU'
    | 'BACK'
    | 'OPEN_SETTINGS'
    | 'OPEN_INSTRUCTIONS'
    | 'BEGIN_PLAY',
): Promise<boolean> {
  return page.evaluate((t) => window.__PSYCHE_TEST__!.dispatch({ type: t } as never), type);
}

/** Plays a whole session to its outcome with the game's own bot and waits for the outcome screen. */
export async function playToOutcome(
  page: Page,
  gameId: GameId,
  policy: 'win' | 'lose',
  seed: number,
): Promise<GameStateSnapshot> {
  await startGame(page, gameId, { seed, skipBriefing: true });
  await autoplay(page, policy);
  // advance() covers the outro; loop in slices so a slow game still finishes.
  for (let i = 0; i < 12 && (await stateName(page)) === 'PLAYING'; i++) await advance(page, 30);
  await expect.poll(() => stateName(page), { timeout: 10_000 }).toBe('OUTCOME');
  return snapshot(page);
}

/** Every visible element that a player can operate (buttons, links, inputs, custom controls). */
export const INTERACTIVE =
  'button, a[href], input, select, textarea, [role="button"], [role="switch"], [role="tab"], [role="radio"], [role="slider"], [tabindex]:not([tabindex="-1"])';
