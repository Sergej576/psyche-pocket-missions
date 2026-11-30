/**
 * Checks every style sheet in this folder against the project's CSS rules, so
 * that a slip is caught by `npm test` and not on somebody's old phone:
 *
 *  - no colour values (colours are the --c-* tokens from src/content/theme.ts);
 *  - nothing our oldest browsers do not know (Chrome 90, Firefox 90, Safari 16.4):
 *    no nesting, :has(), container queries, color-mix(), and the dynamic viewport
 *    units only inside @supports;
 *  - user-select and backdrop-filter always together with their -webkit- twin;
 *  - class names start with "pm-" (or "is-" for a state).
 *
 * A new style sheet in this folder, or in the view folder of a mini-game
 * (src/games/<id>/view/), is checked automatically.
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const folder = path.dirname(fileURLToPath(import.meta.url));
const gamesFolder = path.resolve(folder, '../../games');

/** Every style sheet to check, by its path relative to src/ (for readable test names). */
const sheetPaths: Record<string, string> = {};
for (const name of readdirSync(folder)) {
  if (name.endsWith('.css')) sheetPaths[`ui/styles/${name}`] = path.join(folder, name);
}
for (const game of readdirSync(gamesFolder, { withFileTypes: true })) {
  if (!game.isDirectory()) continue;
  const view = path.join(gamesFolder, game.name, 'view');
  let names: string[] = [];
  try {
    names = readdirSync(view);
  } catch {
    continue; // A game without a view folder has no style sheets.
  }
  for (const name of names) {
    if (name.endsWith('.css'))
      sheetPaths[`games/${game.name}/view/${name}`] = path.join(view, name);
  }
}
const sheets = Object.keys(sheetPaths).sort();

/** The style sheet without its comments. Line breaks stay, so line numbers still match. */
function readWithoutComments(name: string): string {
  const text = readFileSync(sheetPaths[name] as string, 'utf8');
  return text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

/** "line 12: <text>" for every line that matches, to make a failure easy to find. */
function linesMatching(css: string, pattern: RegExp): string[] {
  return css
    .split('\n')
    .map((line, index) => (pattern.test(line) ? `line ${index + 1}: ${line.trim()}` : ''))
    .filter((hit) => hit !== '');
}

/** The declarations of every rule, as one string per `{ ... }` block without inner blocks. */
function ruleBodies(css: string): string[] {
  return css.match(/\{[^{}]*\}/g) ?? [];
}

const NAMED_COLORS =
  'white|black|red|green|blue|yellow|orange|purple|pink|gray|grey|silver|gold|navy|teal|cyan|magenta|brown|violet|indigo';

describe.each(sheets)('%s', (name) => {
  const css = readWithoutComments(name);

  it('contains no colour values', () => {
    expect(linesMatching(css, /#[0-9a-fA-F]{3,8}\b/)).toEqual([]);
    expect(linesMatching(css, /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/)).toEqual([]);
    // A colour name as a whole value or as one item of a value list.
    expect(linesMatching(css, new RegExp(`[:,(\\s](${NAMED_COLORS})\\s*[;,)]`))).toEqual([]);
  });

  it('uses nothing that the oldest supported browsers do not know', () => {
    expect(linesMatching(css, /:has\(|@container|color-mix\(|@layer|@scope/)).toEqual([]);
    // Nesting: a selector that starts with "&".
    expect(linesMatching(css, /^\s*&/)).toEqual([]);
  });

  it('uses the dynamic viewport units only inside @supports', () => {
    const outsideSupports = css.replace(/@supports[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
    expect(linesMatching(outsideSupports, /\d(dvh|svh|lvh|dvw|svw|lvw)\b/)).toEqual([]);
  });

  it('pairs user-select and backdrop-filter with their -webkit- twin', () => {
    for (const body of ruleBodies(css)) {
      if (/[^-]user-select\s*:/.test(body)) expect(body).toMatch(/-webkit-user-select\s*:/);
      if (/[^-]backdrop-filter\s*:/.test(body)) expect(body).toMatch(/-webkit-backdrop-filter\s*:/);
    }
  });

  it('prefixes every class name with "pm-" (or "is-" for a state)', () => {
    // Selectors only: everything outside the declaration blocks.
    // @import lines (file names such as latin-500.css) are not selectors.
    const selectors = css.replace(/@import[^;]*;/g, '').replace(/\{[^{}]*\}/g, '{}');
    const classNames = selectors.match(/\.[a-zA-Z_][\w-]*/g) ?? [];
    const wrong = classNames.filter((className) => !/^\.(pm-|is-)/.test(className));
    expect(Array.from(new Set(wrong))).toEqual([]);
  });
});

describe('style sheets', () => {
  it('are found, in the shared folder and in every mini-game', () => {
    expect(sheets).toEqual(
      expect.arrayContaining([
        'ui/styles/base.css',
        'ui/styles/kit.css',
        'ui/styles/menu.css',
        'ui/styles/session.css',
        'games/cruise-control/view/cruise-control.css',
        'games/gravity-assist/view/gravity-assist.css',
        'games/laser-link/view/laser-link.css',
        'games/orbit-ops/view/orbit-ops.css',
      ]),
    );
  });
});
