import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests: real browsers against the game.
 *
 * - Three engines, because the game must run in Chrome, Safari and Firefox
 *   (UNFR-10 / SNFR-12). Every project is a phone-sized, touch-enabled page.
 * - The dev server serves the whole project folder, so a test can open the app
 *   ("/") as well as a fixture page ("/tests/e2e/fixtures/<name>/index.html").
 * - The "perf" project measures the timing requirements on a production-like
 *   build (`vite build --mode e2e`: minified and split like the real thing, but
 *   with the test hooks), served by `vite preview`.
 *
 * Run:  npx playwright test                    everything
 *       npx playwright test --project=webkit    one engine
 *       npx playwright test --project=perf      only the performance checks
 */

const DEV_PORT = 5192;
const PREVIEW_PORT = 5193;

/** A phone in portrait: the size of an iPhone 14 (390 x 844 CSS px at 3x). */
const PHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  hasTouch: true,
} as const;

const PERF_SPEC = /performance\.spec\.ts/;

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  timeout: 60_000,
  use: {
    baseURL: `http://localhost:${DEV_PORT}`,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: `npx vite --port ${DEV_PORT} --strictPort`,
      url: `http://localhost:${DEV_PORT}`,
      reuseExistingServer: true,
      timeout: 60_000,
    },
    {
      command: `npx vite build --mode e2e && npx vite preview --mode e2e --port ${PREVIEW_PORT} --strictPort`,
      url: `http://localhost:${PREVIEW_PORT}`,
      reuseExistingServer: true,
      timeout: 180_000,
    },
  ],
  projects: [
    {
      name: 'chromium',
      testIgnore: PERF_SPEC,
      use: { browserName: 'chromium', ...PHONE, isMobile: true },
    },
    {
      name: 'webkit',
      testIgnore: PERF_SPEC,
      use: { browserName: 'webkit', ...PHONE, isMobile: true },
    },
    // Firefox has no "isMobile" emulation; it still gets the phone size and touch.
    { name: 'firefox', testIgnore: PERF_SPEC, use: { browserName: 'firefox', ...PHONE } },
    {
      name: 'perf',
      testMatch: PERF_SPEC,
      use: {
        browserName: 'chromium',
        ...PHONE,
        isMobile: true,
        baseURL: `http://localhost:${PREVIEW_PORT}`,
      },
    },
  ],
});
