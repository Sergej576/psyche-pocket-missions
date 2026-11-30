import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Minimum browsers from the requirements (UNFR-10 / SNFR-12):
 * Chrome 90+, Firefox 90+ and Safari 16.4+ (iOS 16.4).
 * The build target only lowers SYNTAX; unsupported runtime APIs are caught by
 * tsconfig "lib" (ES2021) and by tests/unit/compat.test.ts.
 */
const BROWSER_TARGETS = ['chrome90', 'firefox90', 'safari16.4', 'ios16.4'];

export default defineConfig(({ mode }) => ({
  // Relative base so the build can be dropped into any folder of the game portal.
  base: './',
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  define: {
    // Test hooks (window.__PSYCHE_TEST__) exist only in dev and in the e2e build.
    __TEST_HOOKS__: JSON.stringify(mode !== 'production'),
  },
  build: {
    target: BROWSER_TARGETS,
    cssTarget: BROWSER_TARGETS,
    outDir: mode === 'e2e' ? 'dist-e2e' : 'dist',
    sourcemap: mode !== 'production',
    chunkSizeWarningLimit: 400,
  },
  server: { host: true, port: 5173 },
  preview: { host: true, port: 4173 },
  test: {
    include: ['src/**/*.test.ts', 'tests/unit/**/*.test.ts'],
    environment: 'node',
    restoreMocks: true,
  },
}));
