import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as art from './index';

const FOLDER = fileURLToPath(new URL('.', import.meta.url));

/** The library's own source files: no tests and no test helpers. */
function sourceFiles(): Array<{ name: string; code: string }> {
  return readdirSync(FOLDER)
    .filter(
      (name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && name !== 'test-support.ts',
    )
    .map((name) => ({ name, code: stripComments(readFileSync(`${FOLDER}/${name}`, 'utf8')) }));
}

/** Removes comments, so that explanations may mention what the code must not use. */
function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

describe('@/content/art', () => {
  it('can be imported without a browser', () => {
    // These tests run in plain Node: there is no window and no document, and
    // importing the library above did not need them.
    expect(typeof globalThis.document).toBe('undefined');
    expect(typeof (globalThis as { window?: unknown }).window).toBe('undefined');
    expect(typeof (globalThis as { Path2D?: unknown }).Path2D).toBe('undefined');
  });

  it('exports the public API of the five modules', () => {
    expect(Object.keys(art).sort()).toEqual(
      [
        'PSYCHE_DAY_SECONDS',
        'PSYCHE_SIZE_KM',
        'SOLAR_PANELS_M',
        'SPACECRAFT_POINTS_M',
        'SPACECRAFT_SIZE_M',
        'ambientPeakLuminance',
        'componentAnchor',
        'componentBounds',
        'createAmbientBackdrop',
        'createSpaceBackdrop',
        'createSpacecraftDiagram',
        'drawEarth',
        'drawMars',
        'drawPsyche',
        'drawSpacecraft',
        'drawSun',
        'hitTestSpacecraft',
        'psycheOutlinePath',
        'spacecraftDiagramPose',
        'spacecraftToScreen',
      ].sort(),
    );
    for (const [name, value] of Object.entries(art)) {
      // CONSTANTS are data, everything else is a function.
      if (name === name.toUpperCase()) expect(['object', 'number']).toContain(typeof value);
      else expect(typeof value).toBe('function');
    }
  });

  it('has source files to check', () => {
    const names = sourceFiles().map((file) => file.name);
    for (const expected of [
      'spacecraft.ts',
      'asteroid.ts',
      'planets.ts',
      'backdrop.ts',
      'index.ts',
    ]) {
      expect(names).toContain(expected);
    }
  });

  it('uses nothing newer than Chrome 90, Firefox 90 and Safari 16.4', () => {
    const banned: Array<[label: string, pattern: RegExp]> = [
      ['the built-in rounded rectangle', /\.roundRect\s*\(/],
      ['OffscreenCanvas', /OffscreenCanvas/],
      ['the canvas filter property', /\.filter\s*=[^=]/],
      ['canvas shadows', /shadow(Blur|Color|OffsetX|OffsetY)/],
      ['structuredClone', /structuredClone/],
      ['Array.prototype.at', /\.at\s*\(/],
      ['findLast', /\.findLast(Index)?\s*\(/],
      ['Object.hasOwn', /Object\.hasOwn\b/],
      [
        'String.prototype.replaceAll is fine, but Array.prototype.toSorted is not',
        /\.to(Sorted|Reversed|Spliced)\s*\(/,
      ],
      ['conic gradients', /createConicGradient/],
    ];
    for (const file of sourceFiles()) {
      for (const [label, pattern] of banned) {
        expect(pattern.test(file.code), `${file.name} uses ${label}`).toBe(false);
      }
    }
  });

  it('is deterministic: no clocks and no unseeded randomness', () => {
    for (const file of sourceFiles()) {
      expect(/Math\.random\s*\(/.test(file.code), `${file.name} uses Math.random()`).toBe(false);
      expect(/Date\.now\s*\(|new Date\s*\(/.test(file.code), `${file.name} reads the date`).toBe(
        false,
      );
      expect(/performance\.now\s*\(/.test(file.code), `${file.name} reads the clock`).toBe(false);
    }
  });

  it('takes every colour from the theme tokens: no colour literals of its own', () => {
    for (const file of sourceFiles()) {
      expect(/#[0-9a-fA-F]{3,8}\b/.test(file.code), `${file.name} contains a hex colour`).toBe(
        false,
      );
      expect(
        /\b(rgb|hsl)a?\(\s*\d/.test(file.code),
        `${file.name} contains a colour function`,
      ).toBe(false);
    }
  });

  it('touches the page only inside functions, never while a module loads', () => {
    for (const file of sourceFiles()) {
      // Globals of the page may only appear indented, that is inside a function body.
      const topLevel = file.code
        .split('\n')
        .filter((line) => /^(const|let|var|export const|export let)\b/.test(line))
        .join('\n');
      expect(/\b(document|window|navigator)\.|new Path2D\(/.test(topLevel), file.name).toBe(false);
    }
  });
});
