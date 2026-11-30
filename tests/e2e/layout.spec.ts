/**
 * SNFR-01 / UNFR-02: all essential text and controls are shown without clipping
 * or overlap at 360 x 800, 390 x 844 and 414 x 896 - and also in the shorter
 * areas real phone browsers leave after their toolbars (360 x 640, 320 x 568).
 *
 * For every screen the test measures the live DOM:
 *  - no horizontal scrolling;
 *  - every visible control lies inside the stage horizontally, and vertically
 *    either on screen or inside a scrolling area;
 *  - every control is at least 44 x 44 CSS px (inline text links excepted);
 *  - no two controls overlap;
 *  - no text is cut off by its box unless it is deliberately ellipsised;
 *  - while playing, nothing operable sits in the top-right 60 x 60 px, where the
 *    portal lays its own full-screen button over the game.
 */

import { expect, type Page, test } from '@playwright/test';
import type { GameId } from '../../src/content/model';
import { advance, autoplay, GAMES, openApp, startGame, stateName } from './helpers';

const SIZES = [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 414, height: 896 },
  { width: 360, height: 640 },
  { width: 320, height: 568 },
] as const;

/** Measures the current screen; returns a list of human-readable problems. */
async function audit(page: Page, options: { playing?: boolean } = {}): Promise<string[]> {
  await page.waitForTimeout(450); // let enter transitions finish
  return page.evaluate(({ playing }) => {
    const problems: string[] = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1)
      problems.push(`horizontal scroll: ${doc.scrollWidth} > ${doc.clientWidth}`);
    const stage = document.querySelector('.pm-stage');
    if (!stage) return ['no .pm-stage'];
    const sr = stage.getBoundingClientRect();

    const visible = (el: Element): boolean => {
      if (el.closest('[aria-hidden="true"], .is-parked, [hidden]')) return false;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) < 0.05)
        return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const inScroller = (el: Element): boolean => {
      for (let p = el.parentElement; p && p !== stage; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (/(auto|scroll)/.test(s.overflowY) && p.scrollHeight > p.clientHeight + 1) return true;
      }
      return false;
    };
    /** The part of an element's box that is not hidden by a scrolling or clipping ancestor. */
    const shownRect = (
      el: Element,
    ): { left: number; top: number; right: number; bottom: number } => {
      const r = el.getBoundingClientRect();
      let left = r.left;
      let top = r.top;
      let right = r.right;
      let bottom = r.bottom;
      for (let p = el.parentElement; p; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
        const c = p.getBoundingClientRect();
        left = Math.max(left, c.left);
        top = Math.max(top, c.top);
        right = Math.min(right, c.right);
        bottom = Math.min(bottom, c.bottom);
      }
      return { left, top, right, bottom };
    };
    const nameOf = (el: Element): string => {
      const label =
        el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().replace(/\s+/g, ' ');
      return `<${el.tagName.toLowerCase()}${el.className ? ` .${String(el.className).split(' ')[0]}` : ''}> "${label.slice(0, 30)}"`;
    };

    const selector =
      'button, a[href], input, select, textarea, [role="button"], [role="switch"], [role="tab"], [role="radio"], [role="slider"]';
    const controls = Array.from(document.querySelectorAll(selector)).filter(
      (el) =>
        visible(el) &&
        el.tagName !== 'CANVAS' &&
        !(el instanceof HTMLInputElement && el.type === 'range' && el.closest('[role="slider"]')),
    );

    for (const el of controls) {
      const r = el.getBoundingClientRect();
      if (r.left < sr.left - 1 || r.right > sr.right + 1)
        problems.push(`outside stage horizontally: ${nameOf(el)}`);
      if ((r.top < sr.top - 1 || r.bottom > sr.bottom + 1) && !inScroller(el)) {
        problems.push(
          `outside stage vertically (and not scrollable): ${nameOf(el)} top=${Math.round(r.top)} bottom=${Math.round(r.bottom)}`,
        );
      }
      const inlineLink = el.tagName === 'A' && el.closest('p, li') !== null;
      const hiddenNative =
        el instanceof HTMLInputElement &&
        (el.type === 'radio' || el.type === 'checkbox') &&
        Number(getComputedStyle(el).opacity) < 0.05;
      if (!inlineLink && !hiddenNative && (r.width < 44 - 0.5 || r.height < 44 - 0.5)) {
        problems.push(`too small (${Math.round(r.width)}x${Math.round(r.height)}): ${nameOf(el)}`);
      }
      if (playing && r.right > sr.right - 60 && r.top < sr.top + 60)
        problems.push(`in the portal button corner: ${nameOf(el)}`);
    }

    const overlaps = (a: Element, b: Element): boolean => {
      const ra = shownRect(a);
      const rb = shownRect(b);
      const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      return w > 2 && h > 2;
    };
    /**
     * Content scrolls underneath the floating glass bars, so a control in a
     * scrolling area may lie under a bar at this moment. That is fine as long as
     * it can be scrolled clear of the bar: scroll it to the middle and look again.
     */
    const clearsWhenScrolled = (scrolling: Element, other: Element): boolean => {
      const scrollers: { el: Element; top: number }[] = [];
      for (let p = scrolling.parentElement; p && p !== stage; p = p.parentElement) {
        scrollers.push({ el: p, top: p.scrollTop });
      }
      scrolling.scrollIntoView({ block: 'center', inline: 'nearest' });
      const clear = !overlaps(scrolling, other);
      for (const scroller of scrollers) scroller.el.scrollTop = scroller.top;
      return clear;
    };

    for (let i = 0; i < controls.length; i++) {
      for (let j = i + 1; j < controls.length; j++) {
        const a = controls[i]!;
        const b = controls[j]!;
        if (a.contains(b) || b.contains(a)) continue;
        if (!overlaps(a, b)) continue;
        if (inScroller(a) && !inScroller(b) && clearsWhenScrolled(a, b)) continue;
        if (inScroller(b) && !inScroller(a) && clearsWhenScrolled(b, a)) continue;
        problems.push(`overlap: ${nameOf(a)} and ${nameOf(b)}`);
      }
    }

    for (const el of Array.from(document.querySelectorAll<HTMLElement>('.pm-stage *'))) {
      if (!visible(el) || el.children.length > 0 || !(el.textContent ?? '').trim()) continue;
      // Screen-reader-only text is clipped to 1 px on purpose.
      const box = el.getBoundingClientRect();
      if (el.closest('.pm-sr-only') !== null || (box.width <= 1 && box.height <= 1)) continue;
      const s = getComputedStyle(el);
      const clipsX = s.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1;
      const clipsY = s.overflowY === 'hidden' && el.scrollHeight > el.clientHeight + 2;
      const intended =
        s.textOverflow === 'ellipsis' ||
        el.closest('[data-ellipsis]') !== null ||
        s.webkitLineClamp !== 'none';
      if ((clipsX || clipsY) && !intended) problems.push(`text cut off: ${nameOf(el)}`);
    }
    return Array.from(new Set(problems));
  }, options);
}

for (const size of SIZES) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    test('menus: main menu, library tabs, settings', async ({ page }) => {
      await openApp(page);
      expect(await audit(page), 'main menu').toEqual([]);
      for (const tab of ['spacecraft', 'log', 'about'] as const) {
        await page.evaluate(
          (t) => window.__PSYCHE_TEST__!.dispatch({ type: 'OPEN_LIBRARY', tab: t }),
          tab,
        );
        expect(await audit(page), `library ${tab}`).toEqual([]);
        await page.evaluate(() => window.__PSYCHE_TEST__!.dispatch({ type: 'BACK' }));
      }
      await page.evaluate(() => window.__PSYCHE_TEST__!.dispatch({ type: 'OPEN_SETTINGS' }));
      expect(await audit(page), 'settings').toEqual([]);
    });

    for (const game of GAMES) {
      test(`session screens of ${game}`, async ({ page }) => {
        await openApp(page);
        await startGame(page, game as GameId, { seed: 11 });
        await expect.poll(() => stateName(page)).toBe('INSTRUCTIONS');
        expect(await audit(page), 'briefing').toEqual([]);
        await page.evaluate(() => window.__PSYCHE_TEST__!.dispatch({ type: 'BEGIN_PLAY' }));
        await expect.poll(() => stateName(page)).toBe('PLAYING');
        await advance(page, 4);
        expect(await audit(page, { playing: true }), 'playing').toEqual([]);
        await page.evaluate(() => window.__PSYCHE_TEST__!.dispatch({ type: 'PAUSE' }));
        expect(await audit(page), 'pause menu').toEqual([]);
        await page.evaluate(() => window.__PSYCHE_TEST__!.dispatch({ type: 'RESUME' }));
        await autoplay(page, 'win');
        for (let i = 0; i < 12 && (await stateName(page)) === 'PLAYING'; i++)
          await advance(page, 30);
        await expect.poll(() => stateName(page)).toBe('OUTCOME');
        expect(await audit(page), 'outcome').toEqual([]);
      });
    }
  });
}
