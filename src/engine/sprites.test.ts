// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSpriteCache, drawGlow, glowSprite, makeCanvas } from './sprites';

// ---------------------------------------------------------------------------
// happy-dom has canvas elements but no 2D renderer, so every canvas created
// during a test gets a stand-in context that records what is painted on it.
// ---------------------------------------------------------------------------

interface FakeGradient {
  circles: number[];
  stops: Array<[offset: number, color: string]>;
  addColorStop(offset: number, color: string): void;
}

interface Painting {
  scales: Array<[number, number]>;
  gradients: FakeGradient[];
  fillRects: Array<{ rect: number[]; fillStyle: unknown }>;
}

let paintings: Map<HTMLCanvasElement, Painting>;

function installFakeContexts(): void {
  paintings = new Map();
  function getContext(this: HTMLCanvasElement): unknown {
    const painting: Painting = { scales: [], gradients: [], fillRects: [] };
    paintings.set(this, painting);
    const context = {
      fillStyle: '#000000' as unknown,
      scale(x: number, y: number): void {
        painting.scales.push([x, y]);
      },
      createRadialGradient(...circles: number[]): FakeGradient {
        const gradient: FakeGradient = {
          circles,
          stops: [],
          addColorStop(offset, color) {
            gradient.stops.push([offset, color]);
          },
        };
        painting.gradients.push(gradient);
        return gradient;
      },
      fillRect(...rect: number[]): void {
        painting.fillRects.push({ rect, fillStyle: context.fillStyle });
      },
    };
    return context;
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    getContext as unknown as HTMLCanvasElement['getContext'],
  );
}

/** What was painted on a sprite; fails the test if the canvas was never painted. */
function paintingOf(canvas: HTMLCanvasElement): Painting {
  const painting = paintings.get(canvas);
  if (painting === undefined) throw new Error('this canvas was never painted');
  return painting;
}

/** A different valid colour for every index. */
function colorNumber(index: number): string {
  return `#${index.toString(16).padStart(6, '0')}`;
}

/** Opacity of an "rgba(r, g, b, a)" string. */
function alphaOf(color: string): number {
  return Number(/,\s*([\d.]+)\)$/.exec(color)?.[1]);
}

beforeEach(() => {
  installFakeContexts();
  clearSpriteCache();
});

describe('makeCanvas', () => {
  it('creates a canvas element of the given size and paints it once', () => {
    const draw = vi.fn();
    const canvas = makeCanvas(40, 30, draw);
    expect(canvas).toBeInstanceOf(HTMLCanvasElement);
    expect(canvas.width).toBe(40);
    expect(canvas.height).toBe(30);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(paintingOf(canvas).scales).toEqual([[1, 1]]);
  });

  it('hands the 2D context of the new canvas to the paint function', () => {
    const canvas = makeCanvas(8, 8, (g) => {
      g.fillStyle = '#123456';
      g.fillRect(1, 2, 3, 4);
    });
    expect(paintingOf(canvas).fillRects).toEqual([{ rect: [1, 2, 3, 4], fillStyle: '#123456' }]);
  });

  it('multiplies the pixel size by `scale` while painting stays in CSS pixels', () => {
    const canvas = makeCanvas(40, 30, () => {}, 2);
    expect(canvas.width).toBe(80);
    expect(canvas.height).toBe(60);
    expect(paintingOf(canvas).scales).toEqual([[2, 2]]);
  });

  it('applies the scale before painting starts', () => {
    let scalesSeenByPainter = -1;
    const canvas = makeCanvas(
      10,
      10,
      () => {
        scalesSeenByPainter = [...paintings.values()][0]?.scales.length ?? 0;
      },
      2,
    );
    expect(scalesSeenByPainter).toBe(1);
    expect(paintingOf(canvas).scales.length).toBe(1);
  });

  it('rounds a fractional pixel size up, so nothing is cut off', () => {
    const canvas = makeCanvas(10.2, 5, () => {}, 1.5);
    expect(canvas.width).toBe(16); // 15.3 rounded up
    expect(canvas.height).toBe(8); // 7.5 rounded up
  });

  it('never creates a canvas smaller than one pixel', () => {
    for (const size of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const canvas = makeCanvas(size, size, () => {});
      expect(canvas.width).toBe(1);
      expect(canvas.height).toBe(1);
    }
  });

  it('falls back to a scale of 1 for an unusable scale', () => {
    for (const scale of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
      const canvas = makeCanvas(40, 30, () => {}, scale);
      expect(canvas.width).toBe(40);
      expect(paintingOf(canvas).scales).toEqual([[1, 1]]);
    }
  });

  it('uses an ordinary canvas element', () => {
    const createElement = vi.spyOn(document, 'createElement');
    makeCanvas(4, 4, () => {});
    expect(createElement).toHaveBeenCalledWith('canvas');
  });

  it('throws a clear error when the browser gives no 2D context', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(() => makeCanvas(4, 4, () => {})).toThrow(/2D canvas context/);
  });
});

describe('glowSprite', () => {
  it('paints a radial gradient that is solid in the centre and clear at the edge', () => {
    const sprite = glowSprite('#ff8000', 10);
    const painting = paintingOf(sprite);
    expect(painting.gradients.length).toBe(1);

    const gradient = painting.gradients[0] as FakeGradient;
    const centre = sprite.width / 2;
    expect(gradient.circles).toEqual([centre, centre, 0, centre, centre, centre]);
    expect(gradient.stops[0]).toEqual([0, 'rgba(255, 128, 0, 1)']);
    expect(gradient.stops[gradient.stops.length - 1]).toEqual([1, 'rgba(255, 128, 0, 0)']);
    expect(painting.fillRects).toEqual([
      { rect: [0, 0, sprite.width, sprite.height], fillStyle: gradient },
    ]);
  });

  it('fades smoothly: stops are in order and only ever get more transparent', () => {
    const gradient = paintingOf(glowSprite('#ffffff', 10)).gradients[0] as FakeGradient;
    expect(gradient.stops.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < gradient.stops.length; i++) {
      const [offset, color] = gradient.stops[i] as [number, string];
      const [previousOffset, previousColor] = gradient.stops[i - 1] as [number, string];
      expect(offset).toBeGreaterThan(previousOffset);
      expect(alphaOf(color)).toBeLessThan(alphaOf(previousColor));
    }
  });

  it('renders at one of three sizes, picked from the radius asked for', () => {
    const widthFor = (radius: number): number => glowSprite('#ffffff', radius).width;
    expect(widthFor(1)).toBe(32);
    expect(widthFor(16)).toBe(32);
    expect(widthFor(17)).toBe(64);
    expect(widthFor(32)).toBe(64);
    expect(widthFor(33)).toBe(128);
    expect(widthFor(5000)).toBe(128);
    expect(glowSprite('#ffffff', 5000).height).toBe(128);
  });

  it('paints each colour and size class once and then reuses the sprite', () => {
    const small = glowSprite('#ff0000', 5);
    expect(glowSprite('#ff0000', 12)).toBe(small);
    expect(glowSprite('#ff0000', 16)).toBe(small);
    expect(paintings.size).toBe(1);

    const medium = glowSprite('#ff0000', 20);
    const otherColor = glowSprite('#00ff00', 5);
    expect(medium).not.toBe(small);
    expect(otherColor).not.toBe(small);
    expect(glowSprite('#ff0000', 30)).toBe(medium);
    expect(glowSprite('#00ff00', 9)).toBe(otherColor);
    expect(paintings.size).toBe(3);
  });

  it('treats differently written but equal colours as separate sprites', () => {
    // The cache compares the strings, which is what keeps a lookup cheap.
    expect(glowSprite('#f00', 5)).not.toBe(glowSprite('#ff0000', 5));
  });

  it('accepts colours that are already see-through', () => {
    const gradient = paintingOf(glowSprite('rgba(0, 0, 255, 0.5)', 10))
      .gradients[0] as FakeGradient;
    expect(gradient.stops[0]).toEqual([0, 'rgba(0, 0, 255, 0.5)']);
  });

  it('throws for a colour it cannot parse, every time', () => {
    expect(() => glowSprite('tomato', 10)).toThrow(/Cannot parse colour/);
    expect(() => glowSprite('tomato', 10)).toThrow(/Cannot parse colour/);
    expect(paintings.size).toBe(0);
  });

  it('keeps a sprite that is used again and again, however many others come and go', () => {
    const favourite = glowSprite('#abcdef', 10);
    for (let i = 0; i < 300; i++) {
      glowSprite(colorNumber(i), 10);
      expect(glowSprite('#abcdef', 10)).toBe(favourite);
    }
  });

  it('drops the least recently used sprite once the cache is full', () => {
    const first = glowSprite('#abcdef', 10);
    const sprites: HTMLCanvasElement[] = [];
    for (let i = 0; i < 300; i++) sprites.push(glowSprite(colorNumber(i), 10));

    // The most recent ones are still cached...
    expect(glowSprite(colorNumber(299), 10)).toBe(sprites[299]);
    expect(glowSprite(colorNumber(298), 10)).toBe(sprites[298]);
    // ...the oldest ones had to make room and are painted afresh.
    expect(glowSprite('#abcdef', 10)).not.toBe(first);
    expect(glowSprite(colorNumber(0), 10)).not.toBe(sprites[0]);
  });

  it('holds a limited number of sprites, so memory cannot grow without end', () => {
    const sprites: HTMLCanvasElement[] = [];
    for (let i = 0; i < 300; i++) sprites.push(glowSprite(colorNumber(i), 10));
    const paintedBefore = paintings.size;
    let stillCached = 0;
    for (let i = 299; i >= 0; i--) {
      if (glowSprite(colorNumber(i), 10) === sprites[i]) stillCached += 1;
      else break;
    }
    expect(stillCached).toBeGreaterThanOrEqual(8);
    expect(stillCached).toBeLessThanOrEqual(64);
    expect(paintings.size).toBe(paintedBefore + 1);
  });

  it('clearSpriteCache() forgets every sprite', () => {
    const before = glowSprite('#ff0000', 10);
    clearSpriteCache();
    const after = glowSprite('#ff0000', 10);
    expect(after).not.toBe(before);
    expect(glowSprite('#ff0000', 10)).toBe(after);
    // A sprite handed out earlier stays usable: it is not wiped behind the caller's back.
    expect(before.width).toBe(32);
  });
});

describe('drawGlow', () => {
  interface Stamp {
    image: unknown;
    rect: number[];
    alpha: number;
    blend: string;
  }

  function fakeTarget(globalAlpha = 1, blend = 'source-over') {
    const stamps: Stamp[] = [];
    const target = {
      globalAlpha,
      globalCompositeOperation: blend,
      drawImage(image: unknown, ...rect: number[]): void {
        stamps.push({
          image,
          rect,
          alpha: target.globalAlpha,
          blend: target.globalCompositeOperation,
        });
      },
    };
    return { g: target as unknown as CanvasRenderingContext2D, target, stamps };
  }

  it('stamps the cached sprite centred on the point, scaled to the radius', () => {
    const { g, stamps } = fakeTarget();
    drawGlow(g, 100, 50, 20, '#ff0000');
    expect(stamps).toEqual([
      {
        image: glowSprite('#ff0000', 20),
        rect: [80, 30, 40, 40],
        alpha: 1,
        blend: 'source-over',
      },
    ]);
  });

  it('paints the sprite only on first use', () => {
    const { g } = fakeTarget();
    for (let frame = 0; frame < 50; frame++) drawGlow(g, frame, frame, 20, '#ff0000', 0.5, true);
    expect(paintings.size).toBe(1);
  });

  it('multiplies `alpha` with the current globalAlpha and puts it back', () => {
    const { g, target, stamps } = fakeTarget(0.5);
    drawGlow(g, 0, 0, 10, '#ff0000', 0.5);
    expect(stamps[0]?.alpha).toBe(0.25);
    expect(target.globalAlpha).toBe(0.5);
  });

  it('never makes a glow brighter than the sprite itself', () => {
    const { g, stamps } = fakeTarget(0.5);
    drawGlow(g, 0, 0, 10, '#ff0000', 4);
    expect(stamps[0]?.alpha).toBe(0.5);
  });

  it('blends additively on request and restores the previous blend mode', () => {
    const { g, target, stamps } = fakeTarget(1, 'multiply');
    drawGlow(g, 0, 0, 10, '#ff0000', 1, true);
    expect(stamps[0]?.blend).toBe('lighter');
    expect(target.globalCompositeOperation).toBe('multiply');

    drawGlow(g, 0, 0, 10, '#ff0000', 1, false);
    expect(stamps[1]?.blend).toBe('multiply');
  });

  it('draws nothing for a radius or alpha that is zero, negative or not-a-number', () => {
    const { g, target, stamps } = fakeTarget(0.7);
    for (const bad of [0, -3, Number.NaN]) {
      drawGlow(g, 0, 0, bad, '#ff0000');
      drawGlow(g, 0, 0, 10, '#ff0000', bad);
    }
    expect(stamps).toEqual([]);
    expect(paintings.size).toBe(0);
    expect(target.globalAlpha).toBe(0.7);
  });
});
