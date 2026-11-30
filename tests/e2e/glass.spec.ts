/**
 * FROSTED GLASS - the materials of the interface (src/content/theme.ts, base.css).
 *
 * Three promises are checked in a real browser:
 *
 *  1. Where the browser can blur what is behind an element, the HUD, the control
 *     deck and the bars really are see-through and blurred.
 *  2. The fallbacks work: low graphics quality and high contrast turn every glass
 *     panel into a solid one (so do browsers that cannot blur, by an @supports
 *     rule that this test cannot switch off, but which uses the same tokens).
 *  3. The picture under the HUD and the control deck of every game stays darker
 *     than BACKDROP_LIMITS.thick. The contrast of text on thick glass is
 *     calculated for that limit (tests/unit/theme.test.ts), so a scene that
 *     kept to it everywhere it was sampled is a scene on which the HUD can be read.
 */

import { expect, type Page, test } from '@playwright/test';
import { BACKDROP_LIMITS } from '../../src/content/theme';
import { advance, autoplay, GAMES, openApp, startGame, stateName } from './helpers';

/** What the browser reports for the looks of one element. */
interface GlassLook {
  /** Opacity of the background colour, 0..1. */
  alpha: number;
  /** The backdrop filter in effect ('none' when there is none). */
  filter: string;
}

async function lookOf(page: Page, selector: string): Promise<GlassLook> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (el === null) throw new Error(`no element matches ${sel}`);
    const style = getComputedStyle(el) as CSSStyleDeclaration & { webkitBackdropFilter?: string };
    const parts = (/rgba?\(([^)]+)\)/.exec(style.backgroundColor)?.[1] ?? '')
      .split(/[ ,/]+/)
      .filter(Boolean)
      .map(Number);
    const filter = style.backdropFilter || style.webkitBackdropFilter || 'none';
    return { alpha: parts[3] ?? 1, filter };
  }, selector);
}

test('glass is see-through and blurred, and becomes solid when asked to', async ({ page }) => {
  await openApp(page);
  // 'high' and not the default 'auto': a slow test machine must not switch the glass off by itself.
  await page.evaluate(() => window.__PSYCHE_TEST__!.setSetting('quality', 'high'));
  await startGame(page, 'cruise-control', { seed: 4, skipBriefing: true });
  await expect(page.locator('.pm-hud')).toBeVisible();

  for (const selector of ['.pm-hud', '.pm-game__panel']) {
    const look = await lookOf(page, selector);
    expect(look.filter, `${selector} blurs what is behind it`).toMatch(/blur\(/);
    expect(look.alpha, `${selector} is see-through`).toBeGreaterThan(0.5);
    expect(look.alpha, `${selector} is see-through`).toBeLessThan(0.95);
  }

  await page.evaluate(() => window.__PSYCHE_TEST__!.setSetting('quality', 'low'));
  for (const selector of ['.pm-hud', '.pm-game__panel']) {
    const look = await lookOf(page, selector);
    expect(look.filter, `${selector} at low quality`).toBe('none');
    expect(look.alpha, `${selector} at low quality`).toBe(1);
  }

  await page.evaluate(() => {
    window.__PSYCHE_TEST__!.setSetting('quality', 'high');
    window.__PSYCHE_TEST__!.setSetting('highContrast', true);
  });
  for (const selector of ['.pm-hud', '.pm-game__panel']) {
    const look = await lookOf(page, selector);
    expect(look.filter, `${selector} in high contrast`).toBe('none');
    expect(look.alpha, `${selector} in high contrast`).toBe(1);
  }
});

/**
 * The brightest spot of the game's picture under the HUD and under the control
 * deck, as relative luminance (0..1). "Spot" means the average over a square of
 * about 24 CSS px, which is what remains of the picture after the glass has
 * blurred it.
 */
async function brightestUnderGlass(page: Page): Promise<{ hud: number; deck: number }> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.pm-game__canvas');
    const g = canvas?.getContext('2d');
    if (!canvas || !g) throw new Error('the game canvas is not a 2D canvas');
    const box = canvas.getBoundingClientRect();
    const scale = canvas.width / box.width;
    const toLinear = (value: number): number => {
      const s = value / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };

    const brightest = (selector: string): number => {
      const el = document.querySelector(selector);
      if (el === null) return 0;
      const r = el.getBoundingClientRect();
      const left = Math.max(0, Math.round((r.left - box.left) * scale));
      const top = Math.max(0, Math.round((r.top - box.top) * scale));
      const width = Math.min(canvas.width - left, Math.round(r.width * scale));
      const height = Math.min(canvas.height - top, Math.round(r.height * scale));
      if (width <= 0 || height <= 0) return 0;
      const data = g.getImageData(left, top, width, height).data;
      const block = Math.max(4, Math.round(24 * scale));
      let most = 0;
      for (let by = 0; by < height; by += block) {
        for (let bx = 0; bx < width; bx += block) {
          let sum = 0;
          let count = 0;
          // Every other pixel is plenty for an average.
          for (let y = by; y < Math.min(by + block, height); y += 2) {
            for (let x = bx; x < Math.min(bx + block, width); x += 2) {
              const i = (y * width + x) * 4;
              sum +=
                0.2126 * toLinear(data[i] ?? 0) +
                0.7152 * toLinear(data[i + 1] ?? 0) +
                0.0722 * toLinear(data[i + 2] ?? 0);
              count += 1;
            }
          }
          if (count > 0) most = Math.max(most, sum / count);
        }
      }
      return most;
    };

    return { hud: brightest('.pm-hud'), deck: brightest('.pm-game__panel') };
  });
}

for (const game of GAMES) {
  test(`${game}: the picture under the HUD and the deck stays dark enough for the glass`, async ({
    page,
  }) => {
    await openApp(page);
    await startGame(page, game, { seed: 11, skipBriefing: true });
    await autoplay(page, 'win');

    const limit = BACKDROP_LIMITS.thick;
    // Samples spread over a whole session: the scenes change as a mission goes on.
    for (let sample = 0; sample < 10 && (await stateName(page)) === 'PLAYING'; sample++) {
      // Two real frames, so that what is measured is a picture the game has drawn.
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      const { hud, deck } = await brightestUnderGlass(page);
      expect(hud, `under the HUD, sample ${sample}`).toBeLessThanOrEqual(limit);
      expect(deck, `under the control deck, sample ${sample}`).toBeLessThanOrEqual(limit);
      await advance(page, 14);
    }
  });
}
