/**
 * End-to-end tests of the engine layer (src/engine), in Chromium, WebKit and Firefox.
 *
 * They drive tests/e2e/fixtures/engine-demo: one small scene that uses the Surface,
 * the fixed-step loop, pointer and keyboard input, particles, the starfield, screen
 * shake, tweens, timers, audio, haptics and the seeded Rng together, the way a game
 * will. The page exposes window.__demo (see EngineDemoApi in the fixture).
 *
 * Two ways of opening the demo are used:
 * - live:   the loop runs on real frames, as it does for a player;
 * - manual: "?autostart=0", the loop never runs and the test steps it with
 *           __demo.advance(n). Nothing moves in between, so numbers can be exact.
 *
 * Set ENGINE_DEMO_SHOTS to a folder to collect the review screenshots there.
 */

import { expect, type Page, test } from '@playwright/test';
import type { BallSnapshot } from './fixtures/engine-demo/demo';

const LIVE = '/tests/e2e/fixtures/engine-demo/index.html';
const MANUAL = `${LIVE}?autostart=0`;

/** The Surface's default cap on the pixel density. */
const MAX_DPR = 2;

/**
 * stateHash() after 600 steps at 390 x 844 with the default seed. Every engine
 * must produce exactly this number: that is the cross-browser determinism check
 * (SNFR-08). If the demo's ball rules change on purpose, run the test once and
 * copy the new value from the failure message.
 */
const HASH_AFTER_600_STEPS = 3209662531;

interface Problems {
  /** console.error calls and uncaught exceptions. */
  errors: string[];
  /** console.warn calls: the engine reports audio and storage trouble this way. */
  warnings: string[];
}

function watchProblems(page: Page): Problems {
  const problems: Problems = { errors: [], warnings: [] };
  page.on('console', (message) => {
    if (message.type() === 'error') problems.errors.push(`console.error: ${message.text()}`);
    if (message.type() === 'warning') problems.warnings.push(`console.warn: ${message.text()}`);
  });
  page.on('pageerror', (error) => {
    problems.errors.push(`uncaught: ${error.message}`);
  });
  return problems;
}

async function openDemo(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => window.__demo?.ready === true);
}

/** Errors that update() or render() threw inside the demo's loop. */
function loopErrors(page: Page): Promise<readonly string[]> {
  return page.evaluate(() => [...window.__demo!.errors]);
}

function stepsDone(page: Page): Promise<number> {
  return page.evaluate(() => window.__demo!.steps);
}

interface Played {
  hash: number;
  ball: BallSnapshot;
}

/** Steps the (manual) demo and returns the resulting state in one round trip. */
function play(page: Page, ...stepCounts: number[]): Promise<Played> {
  return page.evaluate((counts) => {
    const demo = window.__demo!;
    for (const count of counts) demo.advance(count);
    return { hash: demo.stateHash(), ball: demo.snapshot() };
  }, stepCounts);
}

// ---------------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------------

test('boots and runs without console errors or page errors', async ({ page }) => {
  const problems = watchProblems(page);
  await openDemo(page, LIVE);

  // A second and a half of real frames: the intro tweens, the first kick of the
  // ball and the first full window of frame statistics all happen in that time.
  await expect.poll(() => stepsDone(page), { timeout: 15_000 }).toBeGreaterThan(90);

  const state = await page.evaluate(() => {
    const demo = window.__demo!;
    return { running: demo.running, fps: demo.stats.fps, averageFps: demo.stats.averageFps };
  });
  expect(state.running).toBe(true);
  expect(state.averageFps).toBeGreaterThan(0);
  expect(await loopErrors(page)).toEqual([]);
  expect(problems.errors).toEqual([]);
  expect(problems.warnings).toEqual([]);
});

// ---------------------------------------------------------------------------
// Surface
// ---------------------------------------------------------------------------

function measureCanvas(page: Page) {
  return page.evaluate(() => {
    const canvas = document.getElementById('stage') as HTMLCanvasElement;
    const view = window.__demo!.viewport;
    return {
      backing: { width: canvas.width, height: canvas.height },
      css: { width: canvas.clientWidth, height: canvas.clientHeight },
      devicePixelRatio: window.devicePixelRatio,
      viewport: { width: view.width, height: view.height, dpr: view.dpr },
    };
  });
}

test('the canvas has its CSS size times the pixel ratio in real pixels', async ({ page }) => {
  await openDemo(page, LIVE);
  const canvas = await measureCanvas(page);

  expect(canvas.css).toEqual({ width: 390, height: 844 });
  expect(canvas.devicePixelRatio).toBe(3);
  // A 3x phone is rendered at 2x: the Surface's default cap.
  expect(canvas.viewport).toEqual({ width: 390, height: 844, dpr: MAX_DPR });
  expect(canvas.backing).toEqual({ width: 390 * MAX_DPR, height: 844 * MAX_DPR });
});

for (const dpr of [1, 1.5, 2, 2.625]) {
  test(`the canvas matches a screen with pixel ratio ${dpr}`, async ({ browser }) => {
    const context = await browser.newContext({ deviceScaleFactor: dpr });
    try {
      const page = await context.newPage();
      const problems = watchProblems(page);
      await openDemo(page, LIVE);
      const canvas = await measureCanvas(page);
      const scale = Math.min(dpr, MAX_DPR);

      expect(canvas.devicePixelRatio).toBe(dpr);
      expect(canvas.viewport).toEqual({ width: 390, height: 844, dpr: scale });
      expect(canvas.backing).toEqual({
        width: Math.round(390 * scale),
        height: Math.round(844 * scale),
      });
      expect(problems.errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

// ---------------------------------------------------------------------------
// Input and effects
// ---------------------------------------------------------------------------

test('a tap makes a burst and a shake, a drag leaves a trail', async ({ page }) => {
  const problems = watchProblems(page);
  await openDemo(page, MANUAL);
  expect(await page.evaluate(() => window.__demo!.particleCount)).toBe(0);

  // A real touch, through the browser's own input pipeline.
  await page.touchscreen.tap(195, 420);
  const tapped = await page.evaluate(() => {
    const demo = window.__demo!;
    return {
      particles: demo.particleCount,
      trauma: demo.shakeTrauma,
      downs: demo.input.downs,
      ups: demo.input.ups,
      cancels: demo.input.cancels,
      held: demo.activePointers,
      taps: demo.taps,
    };
  });
  expect(tapped.downs).toBe(1);
  expect(tapped.ups).toBe(1);
  expect(tapped.cancels).toBe(0);
  expect(tapped.held).toBe(0);
  expect(tapped.taps).toBe(1);
  // 28 sparks and a shockwave ring; a "low" device tier emits 40% of that.
  expect(tapped.particles).toBeGreaterThanOrEqual(8);
  expect(tapped.trauma).toBeCloseTo(0.35, 5);

  // The shake only moves the picture once a step has run.
  const shaken = await page.evaluate(() => {
    const demo = window.__demo!;
    const before = demo.shakeOffset;
    demo.advance(1);
    return { before, after: demo.shakeOffset };
  });
  expect(shaken.before).toBe(0);
  expect(shaken.after).toBeGreaterThan(0);

  // A drag with the mouse: every move adds trail particles while the button is held.
  const beforeDrag = await page.evaluate(() => window.__demo!.particleCount);
  await page.mouse.move(80, 300);
  await page.mouse.down();
  await page.mouse.move(300, 560, { steps: 12 });
  const dragging = await page.evaluate(() => {
    const demo = window.__demo!;
    return { particles: demo.particleCount, moves: demo.input.moves, held: demo.activePointers };
  });
  expect(dragging.held).toBe(1);
  expect(dragging.moves).toBeGreaterThanOrEqual(10);
  expect(dragging.particles).toBeGreaterThan(beforeDrag + 10);
  await page.mouse.up();

  const released = await page.evaluate(() => {
    const demo = window.__demo!;
    return { held: demo.activePointers, downs: demo.input.downs, ups: demo.input.ups };
  });
  expect(released).toEqual({ held: 0, downs: 2, ups: 2 });

  expect(await loopErrors(page)).toEqual([]);
  expect(problems.errors).toEqual([]);
});

test('two fingers are tracked on their own and every press ends exactly once', async ({ page }) => {
  await openDemo(page, MANUAL);

  // Two touches cannot be produced with Playwright's touchscreen in all three
  // engines, so these are hand-made pointer events sent to the canvas.
  const result = await page.evaluate(() => {
    const demo = window.__demo!;
    const canvas = document.getElementById('stage') as HTMLCanvasElement;
    const send = (type: string, pointerId: number, x: number, y: number): void => {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          pointerId,
          pointerType: 'touch',
          isPrimary: pointerId === 21,
          clientX: x,
          clientY: y,
          button: type === 'pointermove' ? -1 : 0,
          buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
          bubbles: true,
          cancelable: true,
        }),
      );
    };

    send('pointerdown', 21, 100, 300);
    send('pointerdown', 22, 290, 520);
    const bothHeld = demo.activePointers;
    for (let i = 1; i <= 8; i++) {
      send('pointermove', 21, 100 + i * 12, 300 + i * 6);
      send('pointermove', 22, 290 - i * 12, 520 - i * 6);
    }
    const moves = demo.input.moves;
    const particlesWhileDragging = demo.particleCount;

    // One finger is taken away by the system, the other is lifted normally.
    send('pointercancel', 21, 0, 0);
    const oneHeld = demo.activePointers;
    send('pointerup', 22, 194, 472);
    // Late or repeated events for pointers that are already gone must do nothing.
    send('pointerup', 21, 0, 0);
    send('pointermove', 22, 10, 10);
    send('pointercancel', 22, 0, 0);

    // A third finger is held while the window loses focus.
    send('pointerdown', 23, 200, 400);
    window.dispatchEvent(new Event('blur'));
    send('pointerup', 23, 200, 400);

    return {
      bothHeld,
      moves,
      particlesWhileDragging,
      oneHeld,
      held: demo.activePointers,
      input: { ...demo.input },
    };
  });

  expect(result.bothHeld).toBe(2);
  expect(result.moves).toBe(16);
  expect(result.particlesWhileDragging).toBeGreaterThan(16);
  expect(result.oneHeld).toBe(1);
  expect(result.held).toBe(0);
  expect(result.input.downs).toBe(3);
  expect(result.input.ups).toBe(3);
  // The cancelled finger and the one that was held across the blur.
  expect(result.input.cancels).toBe(2);
});

test('keys burst, pause and resume', async ({ page }) => {
  const problems = watchProblems(page);
  await openDemo(page, LIVE);
  await expect.poll(() => stepsDone(page)).toBeGreaterThan(5);

  await page.keyboard.press('Space');
  expect(await page.evaluate(() => window.__demo!.taps)).toBe(1);

  await page.keyboard.press('KeyP');
  const paused = await page.evaluate(() => {
    const demo = window.__demo!;
    return { running: demo.running, paused: demo.paused, steps: demo.steps };
  });
  expect(paused.running).toBe(false);
  expect(paused.paused).toBe(true);
  // Nothing advances while paused, however much real time passes.
  await page.waitForTimeout(300);
  expect(await stepsDone(page)).toBe(paused.steps);

  await page.keyboard.press('KeyP');
  expect(await page.evaluate(() => window.__demo!.running)).toBe(true);
  await expect.poll(() => stepsDone(page)).toBeGreaterThan(paused.steps);
  // Resuming after 300 ms must not replay the missed time in one go.
  const resumed = await stepsDone(page);
  expect(resumed - paused.steps).toBeLessThan(60);

  expect(await loopErrors(page)).toEqual([]);
  expect(problems.errors).toEqual([]);
});

test('the game stops while the page is hidden and continues afterwards', async ({ page }) => {
  const problems = watchProblems(page);
  await openDemo(page, LIVE);
  await expect.poll(() => stepsDone(page)).toBeGreaterThan(5);

  const setHidden = (hidden: boolean): Promise<void> =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (value ? 'hidden' : 'visible'),
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);

  await setHidden(true);
  const hidden = await page.evaluate(() => {
    const demo = window.__demo!;
    return { running: demo.running, steps: demo.steps };
  });
  expect(hidden.running).toBe(false);
  await page.waitForTimeout(200);
  expect(await stepsDone(page)).toBe(hidden.steps);

  await setHidden(false);
  expect(await page.evaluate(() => window.__demo!.running)).toBe(true);
  await expect.poll(() => stepsDone(page)).toBeGreaterThan(hidden.steps);

  expect(await loopErrors(page)).toEqual([]);
  expect(problems.errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// Determinism (SNFR-08)
// ---------------------------------------------------------------------------

test('600 steps give the same ball on every load and in every browser', async ({ page }) => {
  await openDemo(page, MANUAL);
  const first = await play(page, 600);
  expect(first.ball.steps).toBe(600);
  // The ball must really have been through all of it: bounces, kicks and tweens.
  expect(first.ball.bounces).toBeGreaterThan(3);
  expect(first.ball.kicks).toBe(6);

  await page.reload();
  await page.waitForFunction(() => window.__demo?.ready === true);
  const second = await play(page, 600);
  expect(second).toEqual(first);

  // The same 600 steps taken in uneven portions.
  await page.reload();
  await page.waitForFunction(() => window.__demo?.ready === true);
  const portions = await play(page, 1, 249, 350);
  expect(portions).toEqual(first);

  // The same in every engine. On a mismatch the message shows the ball.
  expect(first.hash, `ball after 600 steps: ${JSON.stringify(first.ball)}`).toBe(
    HASH_AFTER_600_STEPS,
  );
});

test('the running loop plays the same game as stepping by hand', async ({ page }) => {
  await openDemo(page, LIVE);
  // Real frames with their uneven timing; no input.
  await expect.poll(() => stepsDone(page), { timeout: 15_000 }).toBeGreaterThan(150);
  const live = await page.evaluate(() => {
    const demo = window.__demo!;
    return { hash: demo.stateHash(), ball: demo.snapshot() };
  });

  await openDemo(page, MANUAL);
  const manual = await play(page, live.ball.steps);
  expect(manual).toEqual(live);
});

// ---------------------------------------------------------------------------
// Resizing
// ---------------------------------------------------------------------------

const SIZES = [
  { width: 360, height: 800 },
  { width: 414, height: 896 },
  { width: 800, height: 360 },
] as const;

function ballInSafeArea(page: Page) {
  return page.evaluate(() => {
    const demo = window.__demo!;
    const { x, y, radius } = demo.ball;
    const safe = demo.viewport.safe;
    const inside =
      x - radius >= safe.x &&
      x + radius <= safe.x + safe.width &&
      y - radius >= safe.y &&
      y + radius <= safe.y + safe.height;
    return { inside, ball: { x, y, radius }, safe: { ...safe } };
  });
}

for (const mode of ['live', 'manual'] as const) {
  test(`resizing keeps the ball in the safe area and the canvas sharp (${mode})`, async ({
    page,
  }) => {
    const problems = watchProblems(page);
    await openDemo(page, mode === 'live' ? LIVE : MANUAL);
    if (mode === 'manual') await play(page, 90);

    for (const size of SIZES) {
      await page.setViewportSize(size);
      await expect
        .poll(() =>
          page.evaluate(() => {
            const view = window.__demo!.viewport;
            return `${view.width}x${view.height}`;
          }),
        )
        .toBe(`${size.width}x${size.height}`);

      // The safe area is what is left between the HUD bar and the bottom panel.
      const first = await ballInSafeArea(page);
      expect(first.safe.width).toBe(size.width);
      expect(first.safe.height).toBeLessThan(size.height);
      expect(first.safe.height).toBeGreaterThan(100);

      for (let sample = 0; sample < 12; sample++) {
        if (mode === 'manual') await play(page, 30);
        else await page.waitForTimeout(40);
        const check = await ballInSafeArea(page);
        expect(check.inside, JSON.stringify(check)).toBe(true);
      }

      // The pixel grid follows with the next frame that is drawn.
      await expect
        .poll(() =>
          page.evaluate(() => {
            const canvas = document.getElementById('stage') as HTMLCanvasElement;
            return `${canvas.width}x${canvas.height}`;
          }),
        )
        .toBe(`${size.width * MAX_DPR}x${size.height * MAX_DPR}`);
    }

    if (mode === 'live') expect(await page.evaluate(() => window.__demo!.running)).toBe(true);
    expect(await loopErrors(page)).toEqual([]);
    expect(problems.errors).toEqual([]);
  });
}

// ---------------------------------------------------------------------------
// Frame rate (SNFR-04)
// ---------------------------------------------------------------------------

test('holds 40 fps for five seconds with the CPU slowed down four times', async ({
  page,
  browserName,
}, testInfo) => {
  test.skip(browserName !== 'chromium', 'CPU throttling needs the Chrome DevTools protocol.');
  test.setTimeout(60_000);
  const problems = watchProblems(page);
  await openDemo(page, LIVE);
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });

  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  // Let the throttle take hold and the intro finish before measuring.
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.__demo!.resetStats());

  // Five seconds with the scene kept busy: a burst (sparks, ring, shake, sound)
  // roughly twice a second on top of the stars, the ball and the HUD.
  const startedAt = Date.now();
  let taps = 0;
  while (Date.now() - startedAt < 5000) {
    await page.touchscreen.tap(60 + ((taps * 67) % 270), 200 + ((taps * 131) % 420));
    taps += 1;
    await page.waitForTimeout(450);
  }

  const stats = await page.evaluate(() => {
    const demo = window.__demo!;
    return {
      fps: demo.stats.fps,
      averageFps: demo.stats.averageFps,
      worstFrameMs: demo.stats.worstFrameMs,
      taps: demo.taps,
    };
  });
  await devtools.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  testInfo.annotations.push({
    type: 'frame rate at 4x CPU throttle',
    description: `average ${stats.averageFps.toFixed(1)} fps, last second ${stats.fps.toFixed(1)} fps, worst frame ${stats.worstFrameMs.toFixed(1)} ms, ${stats.taps} bursts`,
  });

  expect(stats.taps).toBeGreaterThan(5);
  // The demo is a stress scene (continuous particle bursts and trails). The requirement
  // is 30 fps (SNFR-04); the real games measure 57-60 fps under the same slowdown.
  expect(stats.averageFps).toBeGreaterThanOrEqual(40);
  expect(await loopErrors(page)).toEqual([]);
  expect(problems.errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// Screenshots for visual review
// ---------------------------------------------------------------------------

test('screenshots for visual review', async ({ page }, testInfo) => {
  const folder = process.env.ENGINE_DEMO_SHOTS ?? testInfo.outputPath('shots');
  const shot = (name: string): Promise<Buffer> =>
    page.screenshot({ path: `${folder}/demo-${testInfo.project.name}-${name}.png` });

  // Manual mode: the same picture on every run.
  await openDemo(page, MANUAL);
  await play(page, 200);
  await shot('1-idle');

  // A burst, a second one and a dragged trail, then a few steps so the sparks spread.
  await page.touchscreen.tap(120, 300);
  await page.touchscreen.tap(290, 520);
  await page.mouse.move(70, 620);
  await page.mouse.down();
  await page.mouse.move(320, 380, { steps: 24 });
  await play(page, 6);
  await shot('2-burst-and-trail');
  await page.mouse.up();

  await page.keyboard.press('KeyP');
  await shot('3-paused');
  await page.keyboard.press('KeyP');

  await page.setViewportSize({ width: 800, height: 360 });
  await expect.poll(() => page.evaluate(() => window.__demo!.viewport.width)).toBe(800);
  await play(page, 30);
  await shot('4-landscape');

  expect(await loopErrors(page)).toEqual([]);
});
