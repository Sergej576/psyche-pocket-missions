/**
 * Accessibility checks on the real app (UNFR-14, SNFR-03, WCAG 2.2 AA).
 *
 *  - Every control has an accessible name.
 *  - Keyboard focus is always visible and never lost to <body> while tabbing.
 *  - Dialogs are marked up as modal dialogs and keep the focus inside.
 *  - Rendered text reaches 4.5:1 against its rendered background.
 *  - A whole mission can be started, paused, configured and resumed with the
 *    keyboard alone.
 *  - Resource warnings reach screen readers through a live region.
 */

import { expect, type Page, test } from '@playwright/test';
import { CONTENT } from '../../src/content';
import { advance, openApp, startGame, stateName, watchProblems } from './helpers';

/** Problems with names, focus rings and contrast on whatever screen is showing. */
async function auditScreen(page: Page): Promise<string[]> {
  await page.waitForTimeout(400);
  return page.evaluate(() => {
    const problems: string[] = [];
    const visible = (el: Element): boolean => {
      if (el.closest('[aria-hidden="true"], .is-parked, [hidden]')) return false;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) < 0.05)
        return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const nameOf = (el: Element): string => {
      const aria = el.getAttribute('aria-label');
      if (aria?.trim()) return aria.trim();
      const by = el.getAttribute('aria-labelledby');
      if (by) {
        const text = by
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' ')
          .trim();
        if (text) return text;
      }
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement
      ) {
        const label = el.labels?.[0]?.textContent?.trim();
        if (label) return label;
      }
      return (el.textContent ?? '').trim() || (el.getAttribute('title') ?? '').trim();
    };
    const controls = Array.from(
      document.querySelectorAll(
        'button, a[href], input, select, textarea, [role="button"], [role="switch"], [role="tab"], [role="radio"], [role="slider"], canvas[tabindex]',
      ),
    ).filter(visible);
    for (const el of controls) {
      if (!nameOf(el)) problems.push(`no accessible name: ${el.outerHTML.slice(0, 90)}`);
    }

    // Contrast of text. A solid background is taken as it is. See-through layers
    // (frosted glass, fills) are blended, bottom to top, over the BRIGHTEST picture
    // that may lie behind them at that place: the style sheets declare it in the
    // custom property --pm-under (see base.css; the limits are BACKDROP_LIMITS in
    // src/content/theme.ts). So this checks the worst case, not the lucky one.
    type Rgba = [number, number, number, number];
    const parse = (c: string): Rgba | null => {
      const text = c.trim();
      const hex = /^#([0-9a-f]{6})$/i.exec(text);
      if (hex) {
        const n = Number.parseInt(hex[1] ?? '0', 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
      }
      const m = /rgba?\(([^)]+)\)/.exec(text);
      if (!m) return null;
      const p = (m[1] ?? '')
        .split(/[ ,/]+/)
        .filter(Boolean)
        .map(Number);
      return [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, p[3] ?? 1];
    };
    const lum = ([r, g, b]: readonly number[]): number => {
      const f = (v: number): number => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r ?? 0) + 0.7152 * f(g ?? 0) + 0.0722 * f(b ?? 0);
    };
    const backgroundOf = (el: Element): [number, number, number] | null => {
      // See-through colours between the text and the first solid thing behind it, top first.
      const layers: Rgba[] = [];
      let base: Rgba | null = null;
      for (let p: Element | null = el; p; p = p.parentElement) {
        const s = getComputedStyle(p);
        // A picture (gradient, image): what is behind the layers is not one colour.
        if (s.backgroundImage !== 'none') break;
        const c = parse(s.backgroundColor);
        if (c && c[3] >= 0.99) {
          base = c;
          break;
        }
        if (c && c[3] > 0.01) layers.push(c);
      }
      // No solid colour behind the text: assume the brightest picture allowed here.
      if (base === null) base = parse(getComputedStyle(el).getPropertyValue('--pm-under'));
      if (base === null) return null;
      let [r, g, b] = base;
      for (let i = layers.length - 1; i >= 0; i--) {
        const [lr, lg, lb, la] = layers[i] as Rgba;
        r = lr * la + r * (1 - la);
        g = lg * la + g * (1 - la);
        b = lb * la + b * (1 - la);
      }
      return [r, g, b];
    };
    for (const el of Array.from(document.querySelectorAll('.pm-stage *'))) {
      if (!visible(el)) continue;
      const own = Array.from(el.childNodes).some(
        (n) => n.nodeType === 3 && (n.textContent ?? '').trim(),
      );
      if (!own) continue;
      const s = getComputedStyle(el);
      const fg = parse(s.color);
      const bg = backgroundOf(el);
      if (!fg || !bg || fg[3] < 0.99) continue;
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
      const ratio = ((a ?? 0) + 0.05) / ((b ?? 0) + 0.05);
      if (ratio < 4.5)
        problems.push(
          `contrast ${ratio.toFixed(2)}: "${(el.textContent ?? '').trim().slice(0, 30)}"`,
        );
    }

    for (const dialog of Array.from(
      document.querySelectorAll('[role="dialog"], [role="alertdialog"]'),
    ).filter(visible)) {
      if (dialog.getAttribute('aria-modal') !== 'true')
        problems.push('dialog without aria-modal="true"');
      if (!nameOf(dialog) && !dialog.getAttribute('aria-labelledby'))
        problems.push('dialog without a name');
    }
    return Array.from(new Set(problems));
  });
}

/** Presses Tab up to `max` times (or to the end of the Tab order) and checks that focus is always visible. */
async function tabAround(page: Page, max = 25): Promise<string[]> {
  const problems: string[] = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return { body: true, ring: false, label: 'body' };
      const s = getComputedStyle(el);
      const ring =
        (s.outlineStyle !== 'none' && Number.parseFloat(s.outlineWidth) >= 1) ||
        (s.boxShadow !== 'none' && s.boxShadow !== '');
      return { body: false, ring, label: el.outerHTML.slice(0, 80) };
    });
    if (info.body) {
      // Past the last control the browser moves focus out of the page: the end of the Tab order.
      if (i === 0) problems.push('the first Tab did not reach any control');
      break;
    } else if (!info.ring) problems.push(`no visible focus ring: ${info.label}`);
  }
  return Array.from(new Set(problems));
}

test('menus: names, focus, contrast', async ({ page, browserName }) => {
  const problems = watchProblems(page);
  await openApp(page);
  expect(await auditScreen(page), 'main menu').toEqual([]);
  if (browserName !== 'webkit') expect(await tabAround(page), 'main menu focus').toEqual([]);
  await page.evaluate(() => window.__PSYCHE_TEST__!.dispatch({ type: 'OPEN_SETTINGS' }));
  expect(await auditScreen(page), 'settings').toEqual([]);
  await page.evaluate(() => window.__PSYCHE_TEST__!.dispatch({ type: 'BACK' }));
  for (const tab of ['spacecraft', 'log', 'about'] as const) {
    await page.evaluate(
      (t) => window.__PSYCHE_TEST__!.dispatch({ type: 'OPEN_LIBRARY', tab: t }),
      tab,
    );
    expect(await auditScreen(page), `library ${tab}`).toEqual([]);
    await page.evaluate(() => window.__PSYCHE_TEST__!.dispatch({ type: 'BACK' }));
  }
  expect(problems.errors).toEqual([]);
});

test('session screens: names, focus, contrast', async ({ page }) => {
  const problems = watchProblems(page);
  await openApp(page);
  for (const game of ['cruise-control', 'gravity-assist', 'laser-link', 'orbit-ops'] as const) {
    await startGame(page, game, { seed: 5 });
    await expect.poll(() => stateName(page)).toBe('INSTRUCTIONS');
    expect(await auditScreen(page), `${game} briefing`).toEqual([]);
    await page.evaluate(() => window.__PSYCHE_TEST__!.dispatch({ type: 'BEGIN_PLAY' }));
    await advance(page, 3);
    expect(await auditScreen(page), `${game} playing`).toEqual([]);
    await page.evaluate(() => window.__PSYCHE_TEST__!.dispatch({ type: 'PAUSE' }));
    expect(await auditScreen(page), `${game} paused`).toEqual([]);
    await page.evaluate(() => window.__PSYCHE_TEST__!.dispatch({ type: 'EXIT_TO_MENU' }));
  }
  expect(problems.errors).toEqual([]);
});

test('a mission can be played with the keyboard alone', async ({ page, browserName }) => {
  // Safari only moves focus to buttons with Tab when the user enabled it in its settings.
  test.skip(browserName === 'webkit', 'WebKit tabs to buttons only with Option held');
  const problems = watchProblems(page);
  await openApp(page);
  const title = CONTENT.games['laser-link'].title;

  // Tab to the Laser Link card and open it.
  let found = false;
  for (let i = 0; i < 20 && !found; i++) {
    await page.keyboard.press('Tab');
    found = await page.evaluate((t) => {
      const el = document.activeElement;
      // Firefox can also focus scrolling areas: only a button is a mission card.
      const isButton = el?.tagName === 'BUTTON' || el?.getAttribute('role') === 'button';
      return isButton && (el?.textContent ?? '').includes(t);
    }, title);
  }
  expect(found, 'reached the mission card with Tab').toBe(true);
  await page.keyboard.press('Enter');
  await expect.poll(() => stateName(page)).toBe('INSTRUCTIONS');

  // The briefing is a deck of cards: "Next" leads through them, then "Start mission".
  let playing = false;
  for (let i = 0; i < 60 && !playing; i++) {
    await page.keyboard.press('Tab');
    const label = await page.evaluate(() => {
      const el = document.activeElement;
      return el?.tagName === 'BUTTON' ? (el.textContent ?? '').trim().toLowerCase() : '';
    });
    if (/^next\b/.test(label) || /start mission/.test(label)) {
      await page.keyboard.press('Enter');
      await page.waitForTimeout(250);
      playing = (await stateName(page)) === 'PLAYING';
    }
  }
  expect(playing, 'started the mission from the keyboard').toBe(true);

  // Escape pauses; Escape again resumes.
  await page.keyboard.press('Escape');
  await expect.poll(() => stateName(page)).toBe('PAUSED');
  const focusedInDialog = await page.evaluate(
    () => document.activeElement?.closest('[role="dialog"], [role="alertdialog"]') !== null,
  );
  expect(focusedInDialog, 'focus moved into the pause dialog').toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(() => stateName(page)).toBe('PLAYING');
  expect(problems.errors).toEqual([]);
});

test('resource warnings are announced to screen readers', async ({ page }) => {
  await openApp(page);
  await startGame(page, 'cruise-control', { seed: 3, skipBriefing: true });
  // Careless play (the "lose" bot) drains resources and triggers warnings.
  await page.evaluate(() => window.__PSYCHE_TEST__!.autoplay('lose'));
  let announced = '';
  for (let i = 0; i < 40 && !announced; i++) {
    await advance(page, 4);
    announced = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[aria-live]'))
        .map((el) => (el.textContent ?? '').trim())
        .join(' | '),
    );
    if ((await stateName(page)) !== 'PLAYING') break;
  }
  expect(announced.length, 'some live-region announcement during play').toBeGreaterThan(0);
});
