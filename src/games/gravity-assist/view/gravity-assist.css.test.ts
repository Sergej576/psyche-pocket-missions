/**
 * The game's style sheet follows the project's CSS rules (the same ones that
 * src/ui/styles/styles.test.ts checks for the shared sheets): colours only as
 * --c-* tokens, nothing our oldest browsers lack, user-select with its -webkit-
 * twin, and class names of this game start with "pm-ga-".
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'gravity-assist.css');
/** The sheet without its comments. */
const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('gravity-assist.css', () => {
  it('contains no colour values', () => {
    expect(css.match(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/gi) ?? []).toEqual([]);
  });

  it('uses nothing the oldest supported browsers lack', () => {
    expect(css).not.toMatch(/:has\(|@container|color-mix\(|\b\d+d?v[hw]\b|[ds]vh/);
    // Flat rules: inside a rule body there is never another block (only @media and @keyframes nest).
    const blocks = css.replace(/@(?:media|keyframes)[^{]*\{/g, '').split('}');
    for (const block of blocks) expect((block.match(/\{/g) ?? []).length).toBeLessThanOrEqual(1);
  });

  it('pairs user-select with its -webkit- twin', () => {
    const plain = css.match(/(?<!-webkit-)user-select:/g) ?? [];
    const prefixed = css.match(/-webkit-user-select:/g) ?? [];
    expect(prefixed.length).toBe(plain.length);
  });

  it('names its classes pm-ga-*, apart from shared states and the app root', () => {
    const names = new Set(css.match(/\.[a-z][a-z0-9_-]*/gi) ?? []);
    for (const name of names) {
      // Decimal numbers such as "0.98" are not classes.
      if (/^\.\d/.test(name)) continue;
      expect(name, name).toMatch(/^\.(?:pm-ga-|is-|pm-app$|pm-icon$)/);
    }
  });
});
