/**
 * Helpers for the project-wide guard tests: list the source files and read
 * their import statements. Plain Node, no dependencies.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Absolute path of the project root. */
export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** All files below `dir` (relative to the root) whose names end with one of `extensions`. */
export function listFiles(dir: string, extensions: readonly string[]): string[] {
  const out: string[] = [];
  const walk = (absolute: string): void => {
    for (const name of readdirSync(absolute)) {
      const path = join(absolute, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (extensions.some((ext) => name.endsWith(ext))) out.push(path);
    }
  };
  walk(join(ROOT, dir));
  return out.sort();
}

/** Path relative to the root, always with forward slashes (for messages and matching). */
export function rel(path: string): string {
  return relative(ROOT, path).split(sep).join('/');
}

export function read(path: string): string {
  return readFileSync(path, 'utf8');
}

/** True for test files and test-only helpers, which may break production rules. */
export function isTestFile(path: string): boolean {
  const name = rel(path);
  return (
    /\.test\.ts$/.test(name) ||
    /(^|\/)test-(fakes|support)\.ts$/.test(name) ||
    /(^|\/)testing\.ts$/.test(name)
  );
}

export interface ImportInfo {
  /** The module specifier, e.g. '@/engine/api' or './sim'. */
  readonly from: string;
  /** True for `import type ...` and `export type ... from` (erased at build time). */
  readonly typeOnly: boolean;
  /** 1-based line number. */
  readonly line: number;
}

/**
 * The static and dynamic imports (and re-exports) of a TypeScript file.
 * An import whose named bindings are ALL marked `type` counts as type-only.
 */
export function importsOf(source: string): ImportInfo[] {
  const out: ImportInfo[] = [];
  const lineOf = (index: number): number => source.slice(0, index).split('\n').length;
  const statement = /(?:^|\n)\s*(import|export)\s+(type\s+)?([^;'"]*?)\s*from\s*['"]([^'"]+)['"]/g;
  for (let m = statement.exec(source); m !== null; m = statement.exec(source)) {
    const clause = m[3] ?? '';
    let typeOnly = m[2] !== undefined;
    if (!typeOnly) {
      const braces = /\{([^}]*)\}/.exec(clause);
      const outside = clause.replace(/\{[^}]*\}/, '').replace(/[\s,]/g, '');
      if (braces && outside === '') {
        const names = (braces[1] ?? '')
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean);
        typeOnly = names.length > 0 && names.every((name) => name.startsWith('type '));
      }
    }
    out.push({ from: m[4] ?? '', typeOnly, line: lineOf(m.index) });
  }
  const sideEffect = /(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g;
  for (let m = sideEffect.exec(source); m !== null; m = sideEffect.exec(source)) {
    out.push({ from: m[1] ?? '', typeOnly: false, line: lineOf(m.index) });
  }
  const dynamic = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (let m = dynamic.exec(source); m !== null; m = dynamic.exec(source)) {
    out.push({ from: m[1] ?? '', typeOnly: false, line: lineOf(m.index) });
  }
  return out;
}

/** Removes comments and string/template contents so that code scans do not hit prose. */
export function stripCommentsAndStrings(source: string): string {
  let out = '';
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      while (i < n && source[i] !== '\n') i++;
    } else if (c === '/' && next === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
    } else if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      out += quote;
      i++;
      while (i < n && source[i] !== quote) {
        if (source[i] === '\\') i++;
        else if (source[i] === '\n') out += '\n';
        i++;
      }
      out += quote;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}
