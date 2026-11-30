/**
 * ARCHITECTURE GUARD - keeps the layered design of the report (section 6.1) true
 * as the code grows. Each layer may only import from the layers below it:
 *
 *   src/ui (presentation)
 *   src/logic + src/games (game logic)
 *   src/content (content / data)
 *   src/engine (engine / platform)
 *
 * plus a few specific rules that make the design work (pure, deterministic game
 * rules; a presentation layer that receives its text through the services).
 * A failure here names the file and line of the offending import.
 */

import { describe, expect, it } from 'vitest';
import {
  importsOf,
  isTestFile,
  listFiles,
  read,
  rel,
  stripCommentsAndStrings,
} from './source-files';

const SOURCES = listFiles('src', ['.ts']).filter((path) => !isTestFile(path));

/** Which top-level area of src an import specifier points at, or null for relative/other imports. */
function area(specifier: string): string | null {
  const match = /^@\/([^/]+)/.exec(specifier);
  return match ? (match[1] ?? null) : null;
}

/** Every import of the files under `prefix` that breaks `allowed`. */
function violations(
  prefix: string,
  allowed: (specifier: string, typeOnly: boolean, file: string) => boolean,
): string[] {
  const out: string[] = [];
  for (const file of SOURCES) {
    const name = rel(file);
    if (!name.startsWith(prefix)) continue;
    for (const imp of importsOf(read(file))) {
      if (!allowed(imp.from, imp.typeOnly, name)) {
        out.push(`${name}:${imp.line} imports ${imp.from}${imp.typeOnly ? ' (type)' : ''}`);
      }
    }
  }
  return out;
}

describe('layering', () => {
  it('src/engine imports nothing from the layers above it', () => {
    expect(
      violations('src/engine/', (from) => area(from) === null || area(from) === 'engine'),
    ).toEqual([]);
  });

  it('src/content imports only from the engine and from content', () => {
    expect(
      violations('src/content/', (from) => {
        const a = area(from);
        return a === null || a === 'engine' || a === 'content';
      }),
    ).toEqual([]);
  });

  it('src/logic never imports from the presentation layer or from a specific game', () => {
    expect(
      violations('src/logic/', (from) => {
        const a = area(from);
        return a !== 'ui' && a !== 'games';
      }),
    ).toEqual([]);
  });

  it('the presentation layer gets its text and games through the services (type imports only)', () => {
    expect(
      violations('src/ui/', (from, typeOnly) => {
        const a = area(from);
        return typeOnly || (a !== 'content' && a !== 'games');
      }),
    ).toEqual([]);
  });

  it('a game never imports another game, the screens or the logic implementation', () => {
    expect(
      violations('src/games/', (from, typeOnly, file) => {
        const a = area(from);
        if (a === 'ui') return /^@\/ui\/(kit|dom)(\/|$)/.test(from);
        if (a === 'logic') return typeOnly || from === '@/logic/api';
        if (a === 'games') {
          const own = /^src\/games\/([^/]+)\//.exec(file)?.[1];
          return own !== undefined && from.startsWith(`@/games/${own}/`);
        }
        return true;
      }),
    ).toEqual([]);
  });
});

describe('the rule simulations (src/games/*/logic) are pure', () => {
  const logicFiles = SOURCES.filter((file) => /^src\/games\/[^/]+\/logic\//.test(rel(file)));

  it('exist', () => {
    expect(logicFiles.length).toBeGreaterThanOrEqual(4);
  });

  it('import only the engine, contract types and their own folder', () => {
    expect(
      violations('src/games/', (from, typeOnly, file) => {
        if (!/^src\/games\/[^/]+\/logic\//.test(file)) return true;
        const a = area(from);
        if (a === null) return !from.includes('/view/');
        if (a === 'engine') return true;
        return typeOnly && (a === 'content' || from === '@/logic/api');
      }),
    ).toEqual([]);
  });

  it('use no clocks, timers, global randomness or DOM', () => {
    const banned = [
      /\bMath\.random\s*\(/,
      /\bDate\.now\s*\(/,
      /\bnew Date\s*\(/,
      /\bperformance\.now\s*\(/,
      /\bsetTimeout\s*\(/,
      /\bsetInterval\s*\(/,
      /\brequestAnimationFrame\s*\(/,
      /\bdocument\./,
      /\bwindow\./,
      /\bnavigator\./,
      /\blocalStorage\b/,
    ];
    const found: string[] = [];
    for (const file of logicFiles) {
      const lines = stripCommentsAndStrings(read(file)).split('\n');
      lines.forEach((line, index) => {
        for (const pattern of banned) {
          if (pattern.test(line)) found.push(`${rel(file)}:${index + 1} ${pattern.source}`);
        }
      });
    }
    expect(found).toEqual([]);
  });
});

describe('determinism helpers', () => {
  it('only the engine creates unpredictable seeds (Math.random / crypto)', () => {
    const allowed = new Set(['src/engine/rng.ts']);
    const found: string[] = [];
    for (const file of SOURCES) {
      const name = rel(file);
      if (allowed.has(name)) continue;
      const code = stripCommentsAndStrings(read(file));
      if (/\bMath\.random\s*\(|\bcrypto\.getRandomValues\s*\(/.test(code)) found.push(name);
    }
    expect(found).toEqual([]);
  });
});
