/**
 * BROWSER COMPATIBILITY GUARD - the minimum browsers are Chrome 90 (Android 9),
 * Firefox 90 and Safari 16.4 (iOS 16.4) (UNFR-10 / SNFR-12).
 *
 * TypeScript already rejects newer JavaScript built-ins (tsconfig "lib" is ES2021),
 * and Vite lowers newer syntax. What neither can catch are browser APIs that are
 * declared in the DOM type library but missing in those browsers, and CSS features
 * the oldest of them ignore. This test scans the source for them.
 *
 * To use a newer feature anyway, guard it with feature detection and add the
 * file and a reason to ALLOWED below.
 */

import { describe, expect, it } from 'vitest';
import { isTestFile, listFiles, read, rel, stripCommentsAndStrings } from './source-files';

interface Rule {
  readonly pattern: RegExp;
  readonly why: string;
}

const JS_RULES: readonly Rule[] = [
  {
    pattern: /\.roundRect\s*\(/,
    why: 'CanvasRenderingContext2D.roundRect: Chrome 99, Firefox 112, Safari 16',
  },
  { pattern: /\bOffscreenCanvas\b/, why: 'OffscreenCanvas: Firefox 105' },
  {
    pattern: /(?<!\.style)\.filter\s*=(?!=)/,
    why: 'canvas filter (element.style.filter is fine): not supported in Safari',
  },
  { pattern: /\bshadowBlur\b/, why: 'shadowBlur: far too slow on phones' },
  { pattern: /\bstructuredClone\s*\(/, why: 'structuredClone: Chrome 98, Firefox 94' },
  { pattern: /createElement\(\s*['"]dialog['"]|\bshowModal\s*\(/, why: '<dialog>: Firefox 98' },
  { pattern: /\.inert\b|['"]inert['"]/, why: 'inert: Chrome 102, Firefox 112' },
  { pattern: /AbortSignal\.timeout\s*\(/, why: 'AbortSignal.timeout: Chrome 103' },
  { pattern: /\brandomUUID\s*\(/, why: 'crypto.randomUUID: Chrome 92' },
  { pattern: /\brequestIdleCallback\s*\(/, why: 'requestIdleCallback: not in Safari' },
  { pattern: /devicePixelContentBoxSize/, why: 'devicePixelContentBoxSize: not in Safari' },
  { pattern: /\bscheduler\.(postTask|yield)\b/, why: 'scheduler: Chrome only' },
  { pattern: /\.showPopover\s*\(|['"]popover['"]/, why: 'popover: Chrome 114, Safari 17' },
  { pattern: /\bcheckVisibility\s*\(/, why: 'checkVisibility: Chrome 105, Safari 17.4' },
  { pattern: /\bnew Error\([^)]*,\s*\{\s*cause\b/, why: 'Error cause: Chrome 93' },
  { pattern: /^await\s/m, why: 'top-level await: broken in Safari before 27 (WebKit bug 242740)' },
  { pattern: /\bstatic\s*\{/, why: 'class static blocks: Chrome 94' },
];

const CSS_RULES: readonly Rule[] = [
  { pattern: /^\s*&/m, why: 'CSS nesting: Chrome 112, Firefox 117, Safari 17.2' },
  { pattern: /:has\(/, why: ':has(): Chrome 105, Firefox 121' },
  { pattern: /@container\b|container-type\s*:/, why: 'container queries: Chrome 105, Firefox 110' },
  { pattern: /color-mix\(/, why: 'color-mix(): Chrome 111, Firefox 113' },
  { pattern: /light-dark\(/, why: 'light-dark(): Chrome 123' },
  { pattern: /@layer\b/, why: '@layer: Chrome 99' },
  { pattern: /@property\b/, why: '@property: Firefox 128' },
  { pattern: /\bsubgrid\b/, why: 'subgrid: Chrome 117' },
  {
    pattern: /\d(cqw|cqh|cqi|cqb|cqmin|cqmax|lh|rlh)\b/,
    why: 'container/line-height units: too new',
  },
  {
    pattern: /(^|[;{\s])(translate|rotate|scale)\s*:/m,
    why: 'individual transform properties: Chrome 104 (use transform: ...)',
  },
];

/** Files allowed to use a rule's feature, with the reason. Keep it short. */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  // The compatibility table itself and the test helpers mention the names.
};

function scan(files: readonly string[], rules: readonly Rule[], strip: boolean): string[] {
  const found: string[] = [];
  for (const file of files) {
    const name = rel(file);
    const text = strip
      ? stripCommentsAndStrings(read(file))
      : read(file).replace(/\/\*[\s\S]*?\*\//g, '');
    const lines = text.split('\n');
    for (const rule of rules) {
      if ((ALLOWED[name] ?? []).includes(rule.pattern.source)) continue;
      lines.forEach((line, index) => {
        if (rule.pattern.test(line)) found.push(`${name}:${index + 1}  ${rule.why}`);
      });
    }
  }
  return found;
}

describe('JavaScript APIs newer than the minimum browsers', () => {
  const files = listFiles('src', ['.ts']).filter((path) => !isTestFile(path));
  it('are not used without a guard', () => {
    expect(scan(files, JS_RULES, true)).toEqual([]);
  });
});

describe('CSS features the minimum browsers ignore', () => {
  const files = listFiles('src', ['.css']);
  it('are not used', () => {
    expect(scan(files, CSS_RULES, false)).toEqual([]);
  });

  it('dynamic viewport units appear only inside @supports', () => {
    const found: string[] = [];
    for (const file of files) {
      const outside = read(file)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/@supports[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
      if (/\d(dvh|svh|lvh|dvw|svw|lvw)\b/.test(outside)) found.push(rel(file));
    }
    expect(found).toEqual([]);
  });

  it('user-select and backdrop-filter come with their -webkit- twin', () => {
    const found: string[] = [];
    for (const file of files) {
      const css = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
      for (const body of css.match(/\{[^{}]*\}/g) ?? []) {
        if (/[^-]user-select\s*:/.test(body) && !/-webkit-user-select\s*:/.test(body))
          found.push(`${rel(file)} user-select`);
        if (/[^-]backdrop-filter\s*:/.test(body) && !/-webkit-backdrop-filter\s*:/.test(body)) {
          found.push(`${rel(file)} backdrop-filter`);
        }
      }
    }
    expect(found).toEqual([]);
  });
});

describe('the page itself', () => {
  const html = read(
    listFiles('.', ['index.html']).find((path) => rel(path) === 'index.html') ?? '',
  );
  it('does not block pinch-zoom (an accessibility failure, and ignored by Safari anyway)', () => {
    expect(html).not.toMatch(/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/);
  });
  it('declares its language', () => {
    expect(html).toMatch(/<html[^>]*\blang="en"/);
  });
});
