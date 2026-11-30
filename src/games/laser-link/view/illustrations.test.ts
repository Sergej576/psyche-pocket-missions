// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeContext2D } from '@/logic/test-fakes';
import { cardArt } from '../card-art';
import { ILLUSTRATIONS } from './illustrations';

/** A path that accepts every drawing call (happy-dom has no Path2D). */
class FakePath2D {
  constructor() {
    // biome-ignore lint/correctness/noConstructorReturn: a stand-in that answers every method call
    return new Proxy(this, {
      get: (target, key) => (key in target ? Reflect.get(target, key) : () => undefined),
    });
  }
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => createFakeContext2D() as unknown as RenderingContext,
  );
  vi.stubGlobal('Path2D', FakePath2D);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('laser link pictures', () => {
  it.each(Object.keys(ILLUSTRATIONS))(
    'draws briefing picture %s at every size and moment',
    (key) => {
      const draw = ILLUSTRATIONS[key];
      const g = createFakeContext2D();
      for (const [width, height] of [
        [320, 170],
        [280, 150],
        [340, 180],
      ] as const) {
        for (const time of [0, 0.4, 1.7, 3.9, 4.1, 7.5, 60, 3600]) {
          expect(() => draw?.(g, width, height, time)).not.toThrow();
        }
      }
      expect(g.calls.fillRect).toBeGreaterThan(0);
      expect(g.calls.stroke).toBeGreaterThan(0);
    },
  );

  it('draws the menu card at its sizes', () => {
    const g = createFakeContext2D();
    for (const size of [96, 110, 120]) {
      for (const time of [0, 0.5, 2, 30]) expect(() => cardArt(g, size, size, time)).not.toThrow();
    }
    expect(g.calls.stroke).toBeGreaterThan(0);
  });

  it('takes no randomness from Math.random', () => {
    const random = vi.spyOn(Math, 'random');
    const g = createFakeContext2D();
    for (const draw of Object.values(ILLUSTRATIONS)) draw(g, 320, 170, 1.5);
    cardArt(g, 110, 110, 1.5);
    expect(random).not.toHaveBeenCalled();
  });
});
