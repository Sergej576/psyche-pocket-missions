/**
 * SNFR-16: 20 consecutive sessions without crashes or interruptions, and
 * SNFR-08: identical seeds and actions give identical results.
 *
 * Each session is played to its outcome by the game's own bot (through the test
 * hooks), alternating games and wins/losses, with a pause and resume in the
 * middle. Memory must not keep growing from session to session.
 */

import { expect, test } from '@playwright/test';
import {
  advance,
  autoplay,
  dispatch,
  GAMES,
  openApp,
  playToOutcome,
  startGame,
  stateName,
  watchProblems,
} from './helpers';

test('20 consecutive sessions run without errors or memory growth', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'heap measurement needs Chromium');
  test.setTimeout(240_000);
  const problems = watchProblems(page);
  await openApp(page);
  const cdp = await page.context().newCDPSession(page);
  const heap = async (): Promise<number> => {
    await cdp.send('HeapProfiler.collectGarbage');
    const { usedSize } = await cdp.send('Runtime.getHeapUsage');
    return usedSize;
  };

  let afterThird = 0;
  for (let i = 0; i < 20; i++) {
    const game = GAMES[i % GAMES.length]!;
    const policy = i % 3 === 2 ? 'lose' : 'win';
    await startGame(page, game, { seed: 100 + i, skipBriefing: true });
    await autoplay(page, policy);
    await advance(page, 10);
    if ((await stateName(page)) === 'PLAYING') {
      expect(await dispatch(page, 'PAUSE')).toBe(true);
      expect(await stateName(page)).toBe('PAUSED');
      expect(await dispatch(page, 'RESUME')).toBe(true);
    }
    for (let k = 0; k < 12 && (await stateName(page)) === 'PLAYING'; k++) await advance(page, 30);
    await expect.poll(() => stateName(page)).toBe('OUTCOME');
    expect(await dispatch(page, 'EXIT_TO_MENU')).toBe(true);
    await expect.poll(() => stateName(page)).toBe('MAIN_MENU');
    if (i === 2) afterThird = await heap();
  }
  const afterLast = await heap();
  expect(afterLast).toBeLessThan(afterThird * 1.3);
  expect(problems.errors).toEqual([]);
});

test('the same seed and the same play give the same result (SNFR-08)', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = watchProblems(page);
  await openApp(page);
  for (const game of GAMES) {
    const first = await playToOutcome(page, game, 'win', 7);
    await dispatch(page, 'EXIT_TO_MENU');
    const second = await playToOutcome(page, game, 'win', 7);
    await dispatch(page, 'EXIT_TO_MENU');
    expect(first.outcome?.result).toBe('success');
    expect(second.outcome?.score).toBe(first.outcome?.score);
    expect(second.outcome?.reasonId).toBe(first.outcome?.reasonId);
    expect(second.outcome?.stats).toEqual(first.outcome?.stats);
  }
  expect(problems.errors).toEqual([]);
});

test('every game can be won and lost by its bots', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = watchProblems(page);
  await openApp(page);
  for (const game of GAMES) {
    for (const seed of [1, 2, 3]) {
      const won = await playToOutcome(page, game, 'win', seed);
      expect(won.outcome?.result, `${game} seed ${seed} win`).toBe('success');
      await dispatch(page, 'EXIT_TO_MENU');
    }
    const lost = await playToOutcome(page, game, 'lose', 4);
    expect(lost.outcome?.result, `${game} lose`).toBe('failure');
    await dispatch(page, 'EXIT_TO_MENU');
  }
  expect(problems.errors).toEqual([]);
});
