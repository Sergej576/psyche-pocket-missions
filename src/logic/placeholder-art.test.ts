import { describe, expect, it } from 'vitest';
import { WORLD_COLORS } from '@/content/theme';
import { createPlaceholderArt } from './placeholder-art';
import { createFakeContext2D } from './test-fakes';

describe('placeholder card art', () => {
  it('draws a background, an orbit, a body, a traveller and its label', () => {
    const g = createFakeContext2D();
    const draw = createPlaceholderArt('LL', WORLD_COLORS.earth);
    draw(g, 320, 180, 0);
    expect(g.calls).toMatchObject({ fillRect: 1, ellipse: 1, arc: 2, fillText: 1 });
  });

  it('draws at any size and time without throwing', () => {
    const g = createFakeContext2D();
    const draw = createPlaceholderArt('GA', WORLD_COLORS.mars);
    for (const [width, height] of [
      [320, 180],
      [96, 96],
      [1, 1],
      [0, 0],
    ] as const) {
      for (const time of [0, 0.016, 7.5, 16, 3600]) {
        expect(() => draw(g, width, height, time)).not.toThrow();
      }
    }
  });

  it('loops: the picture is the same one trip around later', () => {
    const positions = (time: number): unknown[][] => {
      const seen: unknown[][] = [];
      const g = createFakeContext2D();
      // Wraps arc() to see where the traveller is drawn.
      const target = g as unknown as { arc: (...args: unknown[]) => void };
      target.arc = (...args) => {
        seen.push(args.slice(0, 2).map((value) => Math.round(Number(value) * 1000) / 1000));
      };
      createPlaceholderArt('CC', WORLD_COLORS.sun)(g, 320, 180, time);
      return seen;
    };
    expect(positions(3)).toEqual(positions(3 + 16));
    expect(positions(3)).not.toEqual(positions(7));
  });
});
