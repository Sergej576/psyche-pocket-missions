/**
 * Test helpers for the art library: stand-ins for the canvas, so that the draw
 * functions can run in Node (Vitest) where no browser exists.
 *
 * Nothing here paints anything. The fake context records which methods were
 * called and which properties were set, which is enough to check that a draw
 * function runs, is deterministic, restores the context and avoids the canvas
 * features our minimum browsers do not have.
 *
 * Used only by the *.test.ts files next to it; never import it from game code.
 */

import { vi } from 'vitest';

/** One recorded operation: a method call, or `set <property>` with the new value. */
export type RecordedCall = readonly [name: string, ...args: unknown[]];

/** Stand-in for Path2D that remembers the path commands it was given. */
export class FakePath2D {
  readonly commands: RecordedCall[] = [];
  moveTo(...args: number[]): void {
    this.commands.push(['moveTo', ...args]);
  }
  lineTo(...args: number[]): void {
    this.commands.push(['lineTo', ...args]);
  }
  rect(...args: number[]): void {
    this.commands.push(['rect', ...args]);
  }
  arc(...args: unknown[]): void {
    this.commands.push(['arc', ...args]);
  }
  arcTo(...args: number[]): void {
    this.commands.push(['arcTo', ...args]);
  }
  quadraticCurveTo(...args: number[]): void {
    this.commands.push(['quadraticCurveTo', ...args]);
  }
  closePath(): void {
    this.commands.push(['closePath']);
  }
}

/** A short text that changes when any of the bytes changes (FNV-1a hash). */
function fingerprint(bytes: Uint8ClampedArray): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i] as number;
    hash = Math.imul(hash, 0x01000193);
  }
  return `${bytes.length}:${(hash >>> 0).toString(16)}`;
}

/** A fake 2D context together with everything that was done to it. */
export interface FakeContext {
  g: CanvasRenderingContext2D;
  calls: RecordedCall[];
  /** Names of the recorded operations, in order. */
  names(): string[];
  /** How often one operation was recorded. */
  count(name: string): number;
  /** Every number that was passed to any method (to check for NaN and infinity). */
  numbers(): number[];
  /** Forget everything recorded so far. */
  reset(): void;
}

/**
 * Creates a context that accepts every method call and property assignment and
 * records them. The few methods whose results are used by the art library
 * (gradients, image data, the current transform) return minimal stand-ins.
 */
export function createFakeContext(canvasWidth = 800, canvasHeight = 600): FakeContext {
  const calls: RecordedCall[] = [];
  const state: Record<string, unknown> = {
    canvas: { width: canvasWidth, height: canvasHeight },
    globalAlpha: 1,
    lineWidth: 1,
  };
  const special: Record<string, (...args: unknown[]) => unknown> = {
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    createImageData: (width, height) => ({
      width,
      height,
      data: new Uint8ClampedArray((width as number) * (height as number) * 4),
    }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
  };

  const g = new Proxy(state, {
    get(target, property) {
      if (typeof property !== 'string') return undefined;
      if (property in target) return target[property];
      return (...args: unknown[]): unknown => {
        // Image data holds thousands of numbers: record a fingerprint of it instead.
        calls.push(
          property === 'putImageData'
            ? [property, fingerprint((args[0] as { data: Uint8ClampedArray }).data)]
            : [property, ...args],
        );
        return special[property]?.(...args);
      };
    },
    set(target, property, value) {
      if (typeof property === 'string') {
        target[property] = value;
        calls.push([`set ${property}`, value]);
      }
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;

  return {
    g,
    calls,
    names: () => calls.map((call) => call[0]),
    count: (name) => calls.filter((call) => call[0] === name).length,
    numbers: () => {
      const found: number[] = [];
      for (const call of calls) {
        for (const value of call.slice(1)) {
          if (typeof value === 'number') found.push(value);
        }
      }
      return found;
    },
    reset: () => {
      calls.length = 0;
    },
  };
}

/** What installFakeCanvas() reports about the canvases the code under test created. */
export interface FakeCanvasLog {
  /** One entry per created canvas element, with the context that painted it. */
  canvases: Array<{ element: { width: number; height: number }; context: FakeContext }>;
}

/**
 * Makes `Path2D` and `document.createElement('canvas')` exist for the current
 * test. Vitest removes them again after the test (call vi.unstubAllGlobals() in
 * afterEach). Returns a log of every canvas that was created.
 */
export function installFakeCanvas(): FakeCanvasLog {
  const log: FakeCanvasLog = { canvases: [] };
  vi.stubGlobal('Path2D', FakePath2D);
  vi.stubGlobal('document', {
    createElement(tag: string) {
      if (tag !== 'canvas') throw new Error(`fake document: cannot create <${tag}>`);
      const context = createFakeContext();
      const element = {
        width: 300,
        height: 150,
        getContext: () => context.g,
      };
      // The context's `canvas` must be the element it belongs to, as in a browser.
      (context.g as unknown as { canvas: unknown }).canvas = element;
      context.reset();
      log.canvases.push({ element, context });
      return element;
    },
  });
  return log;
}

/** Canvas features that are newer than Chrome 90, Firefox 90 or Safari 16.4, or banned for speed. */
export const FORBIDDEN_CANVAS_FEATURES: readonly string[] = [
  'roundRect',
  'set filter',
  'set shadowBlur',
  'set shadowColor',
  'reset',
  'isContextLost',
  'set letterSpacing',
  'set fontKerning',
];

/** True when every save() of a recording is matched by a restore(), in a valid order. */
export function isBalanced(names: readonly string[]): boolean {
  let depth = 0;
  for (const name of names) {
    if (name === 'save') depth++;
    if (name === 'restore') depth--;
    if (depth < 0) return false;
  }
  return depth === 0;
}
