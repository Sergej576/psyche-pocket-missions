// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Viewport } from './api';
import { createStarfield, type Starfield, type StarfieldDrawOptions } from './starfield';

// ---------------------------------------------------------------------------
// Stand-ins. happy-dom has canvas elements but no 2D renderer, so every canvas
// the starfield creates (layer tiles and bright-star sprites) gets a fake
// context that records the stars painted on it.
// ---------------------------------------------------------------------------

/** The colour stops of a gradient: this is how the fake context represents one. */
type GradientStops = Array<[offset: number, color: string]>;

/** One filled circle on a tile, in the tile's own CSS-pixel coordinates. */
interface Dot {
  x: number;
  y: number;
  radius: number;
  /** A colour string for the solid star, or the gradient of its soft glow. */
  fill: string | GradientStops;
}

interface Painting {
  scale: number;
  dots: Dot[];
}

/** One drawImage call on the screen. */
interface Stamp {
  image: HTMLCanvasElement;
  x: number;
  y: number;
  width: number;
  height: number;
  alpha: number;
}

let paintings: Map<HTMLCanvasElement, Painting>;

function installFakeContexts(): void {
  paintings = new Map();
  function getContext(this: HTMLCanvasElement): unknown {
    const painting: Painting = { scale: 1, dots: [] };
    paintings.set(this, painting);
    let pending: { x: number; y: number; radius: number } | null = null;
    const context = {
      fillStyle: '#000000' as string | GradientStops,
      scale(x: number): void {
        painting.scale = x;
      },
      beginPath(): void {
        pending = null;
      },
      arc(x: number, y: number, radius: number): void {
        pending = { x, y, radius };
      },
      fill(): void {
        if (pending === null) return;
        const fill =
          typeof context.fillStyle === 'string' ? context.fillStyle : [...context.fillStyle];
        painting.dots.push({ ...pending, fill });
      },
      createRadialGradient() {
        const stops: GradientStops = [];
        return Object.assign(stops, {
          addColorStop(offset: number, color: string): void {
            stops.push([offset, color]);
          },
        });
      },
      fillRect(): void {},
    };
    return context;
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    getContext as unknown as HTMLCanvasElement['getContext'],
  );
}

/** A stand-in for the game's 2D context: it only records the images stamped on it. */
function fakeScreen(globalAlpha = 1) {
  const stamps: Stamp[] = [];
  const target = {
    globalAlpha,
    drawImage(image: HTMLCanvasElement, x: number, y: number, width: number, height: number): void {
      stamps.push({ image, x, y, width, height, alpha: target.globalAlpha });
    },
  };
  return { g: target as unknown as CanvasRenderingContext2D, target, stamps };
}

function viewport(width: number, height: number, dpr = 1): Viewport {
  return { width, height, dpr, safe: { x: 0, y: 0, width, height } };
}

const PHONE = viewport(390, 844);
/** Layer tiles are a few hundred CSS px wide; bright stars are far smaller than this. */
const SMALLEST_TILE = 100;
/** Each bright star comes round again after its own distance, somewhere in this range (CSS px). */
const BRIGHT_MIN_REPEAT = 1024;
const BRIGHT_MAX_REPEAT = 1536;

/** Draws one frame and returns everything that was stamped on the screen. */
function frame(
  sky: Starfield,
  view: Viewport,
  offsetX = 0,
  offsetY = 0,
  time = 0,
  options?: StarfieldDrawOptions,
): Stamp[] {
  const screen = fakeScreen();
  sky.draw(screen.g, view, offsetX, offsetY, time, options);
  return screen.stamps;
}

function tilesOf(stamps: Stamp[]): Stamp[] {
  return stamps.filter((stamp) => stamp.width >= SMALLEST_TILE);
}

function brightStarsOf(stamps: Stamp[]): Stamp[] {
  return stamps.filter((stamp) => stamp.width < SMALLEST_TILE);
}

/** Tile stamps grouped per layer, in the order the layers are drawn (far to near). */
function tilesByLayer(stamps: Stamp[]): Stamp[][] {
  const layers = new Map<HTMLCanvasElement, Stamp[]>();
  for (const stamp of tilesOf(stamps)) {
    const list = layers.get(stamp.image) ?? [];
    list.push(stamp);
    layers.set(stamp.image, list);
  }
  return [...layers.values()];
}

/** The first tile stamped for a layer; all tiles of the layer share its image and size. */
function firstOf(layer: Stamp[]): Stamp {
  const first = layer[0];
  if (first === undefined) throw new Error('this layer drew no tile');
  return first;
}

/** Everything painted on a layer's tile: for each star its glow, then the star itself. */
function dotsOf(layer: Stamp[]): Dot[] {
  return paintings.get(firstOf(layer).image)?.dots ?? [];
}

/** The solid stars of a tile, without their glows. */
function coresOf(layer: Stamp[]): Dot[] {
  return dotsOf(layer).filter((dot) => typeof dot.fill === 'string');
}

/** How many different bright stars there are: each one has its own size. */
function distinctStars(bright: Stamp[]): number {
  return new Set(bright.map((star) => star.width)).size;
}

/** The bright-star stamps of a frame, grouped into the copies of each individual star. */
function copiesByStar(stamps: Stamp[]): Stamp[][] {
  const stars = new Map<number, Stamp[]>();
  for (const stamp of brightStarsOf(stamps)) {
    const copies = stars.get(stamp.width) ?? [];
    copies.push(stamp);
    stars.set(stamp.width, copies);
  }
  return [...stars.values()];
}

function sortedUnique(values: number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b);
}

/** Fails unless the tiles of one layer form a gap-free grid over the whole viewport. */
function expectSeamlessCover(layer: Stamp[], view: Viewport, label: string): void {
  const size = firstOf(layer).width;
  const columns = sortedUnique(layer.map((stamp) => stamp.x));
  const rows = sortedUnique(layer.map((stamp) => stamp.y));
  // A full grid: every column appears in every row.
  expect(layer.length, label).toBe(columns.length * rows.length);
  for (const [starts, extent] of [
    [columns, view.width],
    [rows, view.height],
  ] as const) {
    expect(starts[0], label).toBeLessThanOrEqual(0);
    expect((starts[starts.length - 1] as number) + size, label).toBeGreaterThanOrEqual(extent);
    for (let i = 1; i < starts.length; i++) {
      expect((starts[i] as number) - (starts[i - 1] as number), label).toBeCloseTo(size, 6);
    }
  }
  for (const stamp of layer) {
    expect(stamp.width, label).toBe(size);
    expect(stamp.height, label).toBe(size);
  }
}

function positiveModulo(value: number, period: number): number {
  return ((value % period) + period) % period;
}

/**
 * How far each layer's pattern moves (to the left, in CSS px) when the camera
 * moves `distance` px to the right. Divided by `distance` this is the layer's
 * parallax factor.
 */
function layerShifts(sky: Starfield, distance: number): number[] {
  const rest = tilesByLayer(frame(sky, PHONE, 0, 0));
  const moved = tilesByLayer(frame(sky, PHONE, distance, 0));
  return rest.map((layer, i) => {
    const before = firstOf(layer);
    const after = firstOf(moved[i] as Stamp[]);
    expect(after.image).toBe(before.image);
    return positiveModulo(before.x - after.x, before.width);
  });
}

beforeEach(installFakeContexts);

describe('createStarfield', () => {
  it('paints nothing until the first frame is drawn', () => {
    const createElement = vi.spyOn(document, 'createElement');
    createStarfield({ seed: 1 });
    expect(createElement).not.toHaveBeenCalled();
    expect(paintings.size).toBe(0);
  });

  it('rejects a tint it cannot parse straight away', () => {
    expect(() => createStarfield({ seed: 1, tints: ['#ffffff', 'skyblue'] })).toThrow(
      /Cannot parse colour "skyblue"/,
    );
  });

  it('pre-renders one tile per layer, three layers by default', () => {
    const layers = tilesByLayer(frame(createStarfield({ seed: 1 }), PHONE));
    expect(layers.length).toBe(3);
    for (const layer of layers) {
      const { image, width } = firstOf(layer);
      // On a screen with one pixel per CSS pixel the tile is as large as it is drawn.
      expect(image.width).toBe(width);
      expect(image.height).toBe(width);
      expect(dotsOf(layer).length).toBeGreaterThan(0);
    }
  });

  it('uses tiles of about 384 px, a different size for every layer', () => {
    for (const layerCount of [1, 2, 3, 6]) {
      const sky = createStarfield({ seed: 1, layers: layerCount });
      const sizes = tilesByLayer(frame(sky, PHONE)).map((layer) => firstOf(layer).width);
      expect(new Set(sizes).size).toBe(layerCount);
      expect(sizes).toContain(384);
      for (const size of sizes) {
        expect(size).toBeGreaterThanOrEqual(320);
        expect(size).toBeLessThanOrEqual(480);
        // Whole device pixels at every common screen density (1.25, 1.5, 2.625 ...).
        expect(size % 32).toBe(0);
      }
    }
  });

  it('honours the number of layers and keeps it between 1 and 6', () => {
    const layerCount = (layers: number): number =>
      tilesByLayer(frame(createStarfield({ seed: 1, layers }), PHONE)).length;
    expect(layerCount(1)).toBe(1);
    expect(layerCount(2)).toBe(2);
    expect(layerCount(5)).toBe(5);
    expect(layerCount(0)).toBe(1);
    expect(layerCount(-3)).toBe(1);
    expect(layerCount(99)).toBe(6);
    expect(layerCount(Number.NaN)).toBe(3);
    expect(layerCount(2.9)).toBe(2);
  });

  it('paints more stars for a higher density', () => {
    const starCount = (density: number | undefined): number => {
      installFakeContexts();
      const stamps = frame(createStarfield({ seed: 1, density }), PHONE);
      let stars = brightStarsOf(stamps).length;
      for (const layer of tilesByLayer(stamps)) stars += coresOf(layer).length;
      return stars;
    };
    const normal = starCount(undefined);
    expect(normal).toBeGreaterThan(50);
    expect(starCount(1)).toBe(normal);
    expect(starCount(2)).toBeGreaterThan(normal * 1.5);
    expect(starCount(0.5)).toBeLessThan(normal * 0.75);
    expect(starCount(Number.NaN)).toBe(normal);
    // The density is capped, so a typing mistake cannot ask for a million stars.
    expect(starCount(1e6)).toBeLessThan(normal * 6);
  });

  it('draws and builds nothing at all at a density of zero', () => {
    for (const density of [0, -1]) {
      const sky = createStarfield({ seed: 1, density });
      expect(frame(sky, PHONE)).toEqual([]);
      expect(paintings.size).toBe(0);
    }
  });

  it('spreads stars equally densely over tiles of different sizes', () => {
    const sky = createStarfield({ seed: 1, layers: 2, density: 4 });
    const [far, near] = tilesByLayer(frame(sky, PHONE));
    const perArea = (layer: Stamp[]): number => coresOf(layer).length / firstOf(layer).width ** 2;
    // Each nearer layer is meant to have 55 % of the stars of the one behind it.
    expect(perArea(near as Stamp[]) / perArea(far as Stamp[])).toBeCloseTo(0.55, 2);
  });

  it('puts fewer, larger stars in the nearer layers', () => {
    const layers = tilesByLayer(frame(createStarfield({ seed: 7 }), PHONE));
    const stats = layers.map((layer) => {
      const cores = coresOf(layer);
      const meanRadius = cores.reduce((sum, dot) => sum + dot.radius, 0) / cores.length;
      return { perArea: cores.length / firstOf(layer).width ** 2, meanRadius };
    });
    expect(stats.length).toBe(3);
    for (let i = 1; i < stats.length; i++) {
      const near = stats[i] as (typeof stats)[number];
      const far = stats[i - 1] as (typeof stats)[number];
      expect(near.perArea).toBeLessThan(far.perArea);
      expect(near.meanRadius).toBeGreaterThan(far.meanRadius);
    }
  });

  it('gives every star a soft glow that fades to nothing', () => {
    const layers = tilesByLayer(frame(createStarfield({ seed: 1 }), PHONE));
    for (const layer of layers) {
      const dots = dotsOf(layer);
      expect(dots.length % 2).toBe(0);
      for (let i = 0; i < dots.length; i += 2) {
        const glow = dots[i] as Dot;
        const core = dots[i + 1] as Dot;
        expect(typeof core.fill).toBe('string');
        expect([glow.x, glow.y]).toEqual([core.x, core.y]);
        expect(glow.radius).toBeGreaterThan(core.radius);
        const stops = glow.fill as GradientStops;
        expect(stops[0]?.[0]).toBe(0);
        expect(stops[stops.length - 1]?.[0]).toBe(1);
        expect(stops[stops.length - 1]?.[1]).toMatch(/, 0\)$/);
      }
    }
  });

  it('colours the stars with the given tints only', () => {
    const stamps = frame(createStarfield({ seed: 3, tints: ['#ff0000', '#0000ff'] }), PHONE);
    const used = new Set<string>();
    for (const layer of tilesByLayer(stamps)) {
      for (const dot of dotsOf(layer)) {
        const colors = typeof dot.fill === 'string' ? [dot.fill] : dot.fill.map((stop) => stop[1]);
        for (const color of colors) used.add(color.replace(/, [\d.]+\)$/, ')'));
      }
    }
    expect([...used].sort()).toEqual(['rgba(0, 0, 255)', 'rgba(255, 0, 0)']);
  });

  it('falls back to the default tints for an empty list', () => {
    const stamps = frame(createStarfield({ seed: 3, tints: [] }), PHONE);
    expect(tilesByLayer(stamps).length).toBe(3);
    expect(brightStarsOf(stamps).length).toBeGreaterThan(0);
  });
});

describe('Starfield tiles', () => {
  it('keeps every star clear of the tile edges, so neighbouring tiles cannot show a seam', () => {
    for (const seed of [1, 2, 3]) {
      const stamps = frame(createStarfield({ seed, density: 3, layers: 6 }), PHONE);
      for (const layer of tilesByLayer(stamps)) {
        const size = firstOf(layer).width;
        expect(dotsOf(layer).length).toBeGreaterThan(0);
        for (const dot of dotsOf(layer)) {
          expect(dot.x - dot.radius).toBeGreaterThanOrEqual(2);
          expect(dot.y - dot.radius).toBeGreaterThanOrEqual(2);
          expect(dot.x + dot.radius).toBeLessThanOrEqual(size - 2);
          expect(dot.y + dot.radius).toBeLessThanOrEqual(size - 2);
        }
      }
    }
  });

  it('covers the whole viewport with a gap-free grid, whatever its size', () => {
    const sky = createStarfield({ seed: 1 });
    const views = [
      viewport(390, 844),
      viewport(844, 390),
      viewport(1920, 1080),
      viewport(320, 480),
      viewport(100, 50),
      viewport(384, 384),
      viewport(1, 1),
    ];
    for (const view of views) {
      const layers = tilesByLayer(frame(sky, view));
      expect(layers.length).toBe(3);
      for (const layer of layers) {
        expectSeamlessCover(layer, view, `${view.width} x ${view.height}`);
      }
    }
  });

  it('covers the viewport for any camera position, including negative and huge ones', () => {
    const sky = createStarfield({ seed: 1 });
    const offsets = [
      0, 1, -1, 37.5, -37.5, 383.9, 384, 384.1, -384, 959.99, 960, 3840, -3840, 12_345.678,
      -98_765.4321, 1e9, -1e9, 1e15,
    ];
    for (const offsetX of offsets) {
      for (const offsetY of [0, -offsetX, offsetX / 3]) {
        const layers = tilesByLayer(frame(sky, PHONE, offsetX, offsetY));
        expect(layers.length).toBe(3);
        for (const layer of layers) {
          expectSeamlessCover(layer, PHONE, `offset ${offsetX}, ${offsetY}`);
        }
      }
    }
  });

  it('draws only the tiles that can be seen: a frame is a few dozen image copies', () => {
    const sky = createStarfield({ seed: 1 });
    for (const [offsetX, offsetY] of [
      [0, 0],
      [-5000.5, 777.7],
      [1e9, -1e9],
    ] as const) {
      const stamps = frame(sky, PHONE, offsetX, offsetY);
      expect(stamps.length).toBeLessThan(80);
      for (const stamp of stamps) {
        // Nothing is drawn far outside the screen (a small overscan hides screen shake).
        expect(stamp.x + stamp.width).toBeGreaterThan(-64);
        expect(stamp.y + stamp.height).toBeGreaterThan(-64);
        expect(stamp.x).toBeLessThan(PHONE.width + 64);
        expect(stamp.y).toBeLessThan(PHONE.height + 64);
      }
    }
  });

  it('extends a little beyond the screen edges, so screen shake reveals no empty strip', () => {
    const sky = createStarfield({ seed: 1 });
    for (const offset of [0, 100, -250.5, 3839]) {
      for (const layer of tilesByLayer(frame(sky, PHONE, offset, offset))) {
        const left = Math.min(...layer.map((stamp) => stamp.x));
        const right = Math.max(...layer.map((stamp) => stamp.x + stamp.width));
        const top = Math.min(...layer.map((stamp) => stamp.y));
        const bottom = Math.max(...layer.map((stamp) => stamp.y + stamp.height));
        expect(left).toBeLessThanOrEqual(-24);
        expect(top).toBeLessThanOrEqual(-24);
        expect(right).toBeGreaterThanOrEqual(PHONE.width + 24);
        expect(bottom).toBeGreaterThanOrEqual(PHONE.height + 24);
      }
    }
  });

  it('slides the stars against the camera, near layers faster than far ones', () => {
    const shifts = layerShifts(createStarfield({ seed: 1 }), 100);
    expect(shifts.length).toBe(3);
    // Every layer moves, but less than the camera does.
    for (const shift of shifts) {
      expect(shift).toBeGreaterThan(0);
      expect(shift).toBeLessThan(100);
    }
    expect(shifts[1]).toBeGreaterThan(shifts[0] as number);
    expect(shifts[2]).toBeGreaterThan(shifts[1] as number);
  });

  it('scrolls each axis on its own', () => {
    const sky = createStarfield({ seed: 1 });
    const rest = tilesByLayer(frame(sky, PHONE, 0, 0));
    const right = tilesByLayer(frame(sky, PHONE, 100, 0));
    const down = tilesByLayer(frame(sky, PHONE, 0, 100));
    rest.forEach((layer, i) => {
      const before = firstOf(layer);
      const afterRight = firstOf(right[i] as Stamp[]);
      const afterDown = firstOf(down[i] as Stamp[]);
      expect(afterRight.x).not.toBe(before.x);
      expect(afterRight.y).toBe(before.y);
      expect(afterDown.x).toBe(before.x);
      expect(afterDown.y).not.toBe(before.y);
    });
  });

  it('scrolls both axes at the same rate', () => {
    const sky = createStarfield({ seed: 1 });
    const rest = tilesByLayer(frame(sky, PHONE, 0, 0));
    const moved = tilesByLayer(frame(sky, PHONE, 100, 100));
    rest.forEach((layer, i) => {
      const before = firstOf(layer);
      const after = firstOf(moved[i] as Stamp[]);
      const shiftX = positiveModulo(before.x - after.x, before.width);
      const shiftY = positiveModulo(before.y - after.y, before.width);
      expect(shiftX).toBeGreaterThan(0);
      expect(shiftY).toBeCloseTo(shiftX, 6);
    });
  });

  it('wraps around: after a whole number of tiles a layer looks exactly as before', () => {
    const sky = createStarfield({ seed: 1 });
    const parallax = layerShifts(sky, 100).map((shift) => shift / 100);
    for (const start of [0, 123.25, -777]) {
      const here = tilesByLayer(frame(sky, PHONE, start, -start));
      here.forEach((layer, i) => {
        // The camera distance after which this layer has scrolled by one whole tile.
        const period = firstOf(layer).width / (parallax[i] as number);
        for (const turns of [1, -1, 250]) {
          const far = start + turns * period;
          const there = tilesByLayer(frame(sky, PHONE, far, -far))[i] as Stamp[];
          expect(there.length).toBe(layer.length);
          there.forEach((stamp, n) => {
            const twin = layer[n] as Stamp;
            expect(stamp.image).toBe(twin.image);
            expect(stamp.x).toBeCloseTo(twin.x, 6);
            expect(stamp.y).toBeCloseTo(twin.y, 6);
          });
        }
      });
    }
  });

  it('gives each layer its own repeat distance, so the sky as a whole does not repeat', () => {
    const sky = createStarfield({ seed: 1, layers: 6 });
    const sizes = tilesByLayer(frame(sky, PHONE)).map((layer) => firstOf(layer).width);
    // On screen a layer repeats every tile width; no two layers share that distance.
    expect(new Set(sizes).size).toBe(6);
    // The combined picture only repeats where all layers repeat at once.
    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    const combined = sizes.reduce((lcm, size) => (lcm * size) / gcd(lcm, size), 1);
    expect(combined).toBeGreaterThan(100_000);
  });

  it('treats a camera position that is not a finite number as zero', () => {
    const sky = createStarfield({ seed: 1 });
    const origin = frame(sky, PHONE, 0, 0);
    expect(frame(sky, PHONE, Number.NaN, Number.POSITIVE_INFINITY)).toEqual(origin);
    expect(frame(sky, PHONE, Number.NEGATIVE_INFINITY, Number.NaN)).toEqual(origin);
  });

  it('places everything on whole device pixels, which keeps small stars crisp', () => {
    const sky = createStarfield({ seed: 1 });
    for (const dpr of [1, 1.5, 2]) {
      const stamps = frame(sky, viewport(390, 844, dpr), 33.3333, -12.3456);
      expect(tilesOf(stamps).length).toBeGreaterThan(0);
      expect(brightStarsOf(stamps).length).toBeGreaterThan(0);
      for (const stamp of stamps) {
        expect(stamp.x * dpr).toBeCloseTo(Math.round(stamp.x * dpr), 6);
        expect(stamp.y * dpr).toBeCloseTo(Math.round(stamp.y * dpr), 6);
      }
    }
  });

  it('draws nothing into an empty viewport', () => {
    const sky = createStarfield({ seed: 1 });
    expect(frame(sky, viewport(0, 844))).toEqual([]);
    expect(frame(sky, viewport(390, 0))).toEqual([]);
    expect(frame(sky, viewport(Number.NaN, 844))).toEqual([]);
    expect(paintings.size).toBe(0);
  });

  it('draws nothing for a viewport of infinite size instead of looping for ever', () => {
    const sky = createStarfield({ seed: 1 });
    expect(frame(sky, viewport(Number.POSITIVE_INFINITY, 844))).toEqual([]);
    expect(frame(sky, viewport(390, Number.POSITIVE_INFINITY))).toEqual([]);
  });
});

describe('Starfield rendering cost', () => {
  it('builds its images on the first frame only', () => {
    const sky = createStarfield({ seed: 1 });
    frame(sky, PHONE);
    const built = paintings.size;
    expect(built).toBe(6); // three tiles and one bright-star sprite per default tint
    for (let i = 0; i < 20; i++) frame(sky, PHONE, i * 17, i * -9, i / 60, { twinkle: true });
    expect(paintings.size).toBe(built);
  });

  it('renders tiles at double resolution on dense screens, drawn at the same size', () => {
    const coarse = tilesByLayer(frame(createStarfield({ seed: 1 }), viewport(390, 844, 1)));
    const fine = tilesByLayer(frame(createStarfield({ seed: 1 }), viewport(390, 844, 2)));
    expect(fine.length).toBe(3);
    fine.forEach((layer, i) => {
      const { image, width } = firstOf(layer);
      expect(width).toBe(firstOf(coarse[i] as Stamp[]).width);
      expect(image.width).toBe(width * 2);
      expect(paintings.get(image)?.scale).toBe(2);
    });
  });

  it('never renders above double resolution', () => {
    for (const dpr of [2.5, 2.625, 3, 4.5]) {
      const stamps = frame(createStarfield({ seed: 1 }), viewport(390, 844, dpr));
      const { image, width } = firstOf(tilesOf(stamps));
      expect(image.width).toBe(width * 2);
    }
  });

  it('matches the screen density exactly where tiles then have whole pixels', () => {
    // 1.5 is what the low graphics quality uses on a phone: a tile drawn at its own
    // size is a plain copy of pixels, the cheapest way to draw it.
    for (const dpr of [1.25, 1.5, 1.75]) {
      const layers = tilesByLayer(frame(createStarfield({ seed: 1 }), viewport(390, 844, dpr)));
      expect(layers.length).toBe(3);
      for (const layer of layers) {
        const { image, width } = firstOf(layer);
        expect(image.width).toBe(width * dpr);
        expect(image.height).toBe(width * dpr);
        expect(paintings.get(image)?.scale).toBe(dpr);
      }
    }
  });

  it('rounds an odd density to the nearest one that gives whole pixels', () => {
    for (const dpr of [1.007, 1.1, 1.3634, 1.5013, 1.99, 2.0026]) {
      const layers = tilesByLayer(frame(createStarfield({ seed: 1 }), viewport(390, 844, dpr)));
      const scales = new Set<number>();
      for (const layer of layers) {
        const { image, width } = firstOf(layer);
        const scale = image.width / width;
        expect(Number.isInteger(image.width)).toBe(true);
        // Close enough to the screen that drawing a tile hardly resamples it.
        expect(Math.abs(scale - dpr)).toBeLessThan(0.02);
        expect(paintings.get(image)?.scale).toBe(scale);
        scales.add(scale);
      }
      expect(scales.size).toBe(1);
    }
  });

  it('still draws when the reported density is not a usable number', () => {
    const sky = createStarfield({ seed: 1 });
    const normal = frame(sky, viewport(390, 844, 1));
    for (const dpr of [0, -2, Number.NaN]) {
      expect(frame(sky, viewport(390, 844, dpr))).toEqual(normal);
    }
    const dense = frame(createStarfield({ seed: 1 }), viewport(390, 844, Number.POSITIVE_INFINITY));
    expect(dense.length).toBe(normal.length);
    for (const stamp of dense) expect(Number.isFinite(stamp.x + stamp.y)).toBe(true);
  });

  it('renders at single resolution for a density of 1 or less', () => {
    for (const dpr of [1, 0.75, 0.5, 0, Number.NaN]) {
      const stamps = frame(createStarfield({ seed: 1 }), viewport(390, 844, dpr));
      const { image, width } = firstOf(tilesOf(stamps));
      expect(image.width).toBe(width);
    }
  });

  it('rebuilds once when the screen density class changes, with the same stars', () => {
    const sky = createStarfield({ seed: 1 });
    const coarse = tilesByLayer(frame(sky, viewport(390, 844, 1)));
    const coarseDots = coarse.map(dotsOf);
    expect(paintings.size).toBe(6);

    const fine = tilesByLayer(frame(sky, viewport(390, 844, 2)));
    frame(sky, viewport(390, 844, 2));
    frame(sky, viewport(390, 844, 3)); // drawn with the same double-resolution images
    expect(paintings.size).toBe(12);
    expect(fine.map(dotsOf)).toEqual(coarseDots);
    // The replaced tiles gave their memory back.
    for (const layer of coarse) expect(firstOf(layer).image.width).toBe(0);
  });
});

describe('Starfield determinism', () => {
  /** Everything that defines the picture: what is on each image, and where each is stamped. */
  function fingerprint(sky: Starfield): unknown {
    const stamps = frame(sky, PHONE, 321.5, -99, 2.5, { twinkle: true });
    return stamps.map((stamp) => ({
      painted: paintings.get(stamp.image)?.dots,
      x: stamp.x,
      y: stamp.y,
      width: stamp.width,
      alpha: stamp.alpha,
    }));
  }

  it('gives exactly the same sky for the same seed', () => {
    const first = fingerprint(createStarfield({ seed: 42 }));
    expect(JSON.stringify(first).length).toBeGreaterThan(1000);
    expect(fingerprint(createStarfield({ seed: 42 }))).toEqual(first);
  });

  it('gives a different sky for a different seed', () => {
    expect(fingerprint(createStarfield({ seed: 42 }))).not.toEqual(
      fingerprint(createStarfield({ seed: 43 })),
    );
  });

  it('never uses the global random generator', () => {
    const random = vi.spyOn(Math, 'random');
    const sky = createStarfield({ seed: 5 });
    frame(sky, PHONE, 10, 20, 1, { twinkle: true });
    expect(random).not.toHaveBeenCalled();
  });

  it('paints different stars on the tiles for a different seed', () => {
    const tilesFor = (seed: number): Dot[][] =>
      tilesByLayer(frame(createStarfield({ seed }), PHONE)).map(dotsOf);
    const first = tilesFor(42);
    const second = tilesFor(43);
    expect(first.length).toBe(3);
    first.forEach((dots, i) => {
      expect(dots.length).toBeGreaterThan(0);
      expect(dots).not.toEqual(second[i]);
    });
    expect(tilesFor(42)).toEqual(first);
  });

  it('gives every layer its own stars', () => {
    const layers = tilesByLayer(frame(createStarfield({ seed: 1 }), PHONE));
    // Where the first stars of each tile sit, as a fraction of the tile width.
    const placements = layers.map((layer) =>
      coresOf(layer)
        .slice(0, 12)
        .map((dot) => dot.x / firstOf(layer).width),
    );
    for (let i = 1; i < placements.length; i++) {
      const here = placements[i] as number[];
      const behind = placements[i - 1] as number[];
      const different = here.filter((x, n) => Math.abs(x - (behind[n] as number)) > 0.03);
      // Layers that shared their random numbers would agree on every one of them.
      expect(different.length).toBeGreaterThanOrEqual(6);
    }
  });
});

describe('Starfield bright stars', () => {
  it('draws a small number of individual bright stars on top of the tiles', () => {
    const sky = createStarfield({ seed: 1 });
    const stamps = frame(sky, viewport(1024, 1024));
    const tiles = tilesOf(stamps);
    const bright = brightStarsOf(stamps);
    expect(bright.length).toBeGreaterThan(5);
    expect(bright.length).toBeLessThan(100);
    // Drawn after (on top of) every tile.
    const lastTile = stamps.lastIndexOf(tiles[tiles.length - 1] as Stamp);
    expect(stamps.indexOf(bright[0] as Stamp)).toBeGreaterThan(lastTile);
    for (const star of bright) {
      expect(star.width).toBeGreaterThan(4);
      expect(star.width).toBeLessThan(48);
      expect(star.height).toBe(star.width);
    }
  });

  it('shows a handful of bright stars on a phone screen', () => {
    for (const seed of [1, 2, 3, 4]) {
      const bright = brightStarsOf(frame(createStarfield({ seed }), PHONE));
      expect(bright.length).toBeGreaterThanOrEqual(4);
      expect(bright.length).toBeLessThanOrEqual(30);
    }
  });

  it('lets every bright star come round again at its own distance', () => {
    const sky = createStarfield({ seed: 1 });
    // Large enough to hold at least two copies of every star in each direction.
    const side = 2 * BRIGHT_MAX_REPEAT + 100;
    const stars = copiesByStar(frame(sky, viewport(side, side)));
    expect(stars.length).toBeGreaterThan(20);

    const distances = new Set<number>();
    for (const copies of stars) {
      const columns = sortedUnique(copies.map((copy) => copy.x));
      const rows = sortedUnique(copies.map((copy) => copy.y));
      expect(columns.length).toBeGreaterThanOrEqual(2);
      expect(rows.length).toBeGreaterThanOrEqual(2);
      expect(copies.length).toBe(columns.length * rows.length);
      for (const starts of [columns, rows]) {
        const distance = (starts[1] as number) - (starts[0] as number);
        expect(distance).toBeGreaterThanOrEqual(BRIGHT_MIN_REPEAT);
        expect(distance).toBeLessThanOrEqual(BRIGHT_MAX_REPEAT);
        for (let i = 2; i < starts.length; i++) {
          expect((starts[i] as number) - (starts[i - 1] as number)).toBe(distance);
        }
        distances.add(distance);
      }
    }
    // No shared repeat distance: the group never comes round again as a whole.
    expect(distances.size).toBeGreaterThan(stars.length);
  });

  it('shows every bright star for any camera position, and never far off screen', () => {
    const sky = createStarfield({ seed: 1 });
    const view = viewport(BRIGHT_MAX_REPEAT, BRIGHT_MAX_REPEAT);
    const all = distinctStars(brightStarsOf(frame(sky, view)));
    expect(all).toBeGreaterThan(20);
    for (const offset of [-1e9, -4096.5, 777, 1e9]) {
      const bright = brightStarsOf(frame(sky, view, offset, -offset));
      expect(distinctStars(bright)).toBe(all);
      for (const star of bright) {
        expect(star.x + star.width).toBeGreaterThan(-64);
        expect(star.x).toBeLessThan(view.width + 64);
        expect(star.y + star.height).toBeGreaterThan(-64);
        expect(star.y).toBeLessThan(view.height + 64);
      }
    }
  });

  it('slides the bright stars against the camera too, each slower than the camera', () => {
    const sky = createStarfield({ seed: 1 });
    const view = viewport(BRIGHT_MAX_REPEAT, BRIGHT_MAX_REPEAT);
    const rest = copiesByStar(frame(sky, view, 0, 0));
    const moved = new Map(
      copiesByStar(frame(sky, view, 100, 0)).map((copies) => [firstOf(copies).width, copies]),
    );
    const shifts = new Set<number>();
    for (const copies of rest) {
      const after = moved.get(firstOf(copies).width) as Stamp[];
      // Copies are far apart, so the smallest move to the left is this star's own move.
      let shift = Number.POSITIVE_INFINITY;
      for (const from of copies) {
        for (const to of after) {
          if (to.y === from.y && from.x > to.x) shift = Math.min(shift, from.x - to.x);
        }
      }
      expect(shift).toBeGreaterThan(0);
      expect(shift).toBeLessThan(100);
      shifts.add(shift);
    }
    // Every bright star sits at its own depth.
    expect(shifts.size).toBeGreaterThan(5);
  });

  it('places the bright stars differently for a different seed', () => {
    const layout = (seed: number): number[][] =>
      brightStarsOf(frame(createStarfield({ seed }), viewport(1024, 1024))).map((star) => [
        star.x,
        star.y,
        star.width,
      ]);
    expect(layout(42)).toEqual(layout(42));
    expect(layout(42)).not.toEqual(layout(43));
  });

  it('makes most bright stars small and only a few large', () => {
    const sky = createStarfield({ seed: 1, density: 4 });
    const sizes = copiesByStar(frame(sky, viewport(BRIGHT_MAX_REPEAT, BRIGHT_MAX_REPEAT))).map(
      (copies) => firstOf(copies).width,
    );
    const smallest = Math.min(...sizes);
    const largest = Math.max(...sizes);
    const middle = (smallest + largest) / 2;
    const small = sizes.filter((size) => size < middle).length;
    expect(sizes.length).toBeGreaterThan(100);
    expect(small).toBeGreaterThan(sizes.length * 0.6);
  });

  it('keeps bright stars steady unless twinkle is on', () => {
    const sky = createStarfield({ seed: 1 });
    const alphasAt = (time: number, options?: StarfieldDrawOptions): number[] =>
      brightStarsOf(frame(sky, PHONE, 0, 0, time, options)).map((star) => star.alpha);

    expect(alphasAt(0).length).toBeGreaterThan(0);
    expect(alphasAt(0)).toEqual(alphasAt(7.3));
    expect(alphasAt(0, { twinkle: false })).toEqual(alphasAt(7.3, { twinkle: false }));
    expect(alphasAt(0, { twinkle: true })).not.toEqual(alphasAt(7.3, { twinkle: true }));
  });

  it('twinkles gently: stars dim a little and never get brighter than normal', () => {
    const sky = createStarfield({ seed: 1 });
    const steady = brightStarsOf(frame(sky, PHONE)).map((star) => star.alpha);
    const lowest = steady.map(() => 1);
    for (let step = 0; step < 600; step++) {
      const now = brightStarsOf(frame(sky, PHONE, 0, 0, step / 20, { twinkle: true }));
      now.forEach((star, i) => {
        expect(star.alpha).toBeLessThanOrEqual((steady[i] as number) + 1e-9);
        expect(star.alpha).toBeGreaterThanOrEqual((steady[i] as number) * 0.5);
        lowest[i] = Math.min(lowest[i] as number, star.alpha);
      });
    }
    // Over 30 seconds every star has visibly dimmed at some point.
    lowest.forEach((alpha, i) => {
      expect(alpha).toBeLessThan((steady[i] as number) * 0.9);
    });
  });

  it('does not let twinkle touch the tiled layers', () => {
    const sky = createStarfield({ seed: 1 });
    const still = tilesOf(frame(sky, PHONE, 5, 5, 0));
    expect(tilesOf(frame(sky, PHONE, 5, 5, 3.3, { twinkle: true }))).toEqual(still);
  });
});

describe('Starfield opacity', () => {
  it('multiplies `alpha` with the globalAlpha of the context and puts that back', () => {
    const sky = createStarfield({ seed: 1 });
    const screen = fakeScreen(0.5);
    sky.draw(screen.g, PHONE, 0, 0, 0, { alpha: 0.5 });
    expect(tilesOf(screen.stamps).length).toBeGreaterThan(0);
    for (const stamp of tilesOf(screen.stamps)) expect(stamp.alpha).toBe(0.25);
    for (const stamp of brightStarsOf(screen.stamps)) expect(stamp.alpha).toBeLessThanOrEqual(0.25);
    expect(screen.target.globalAlpha).toBe(0.5);
  });

  it('draws at full strength by default and never above it', () => {
    const sky = createStarfield({ seed: 1 });
    for (const stamp of tilesOf(frame(sky, PHONE))) expect(stamp.alpha).toBe(1);
    for (const stamp of tilesOf(frame(sky, PHONE, 0, 0, 0, { alpha: 5 }))) {
      expect(stamp.alpha).toBe(1);
    }
  });

  it('draws nothing when fully transparent', () => {
    const sky = createStarfield({ seed: 1 });
    expect(frame(sky, PHONE, 0, 0, 0, { alpha: 0 })).toEqual([]);
    expect(frame(sky, PHONE, 0, 0, 0, { alpha: -1 })).toEqual([]);
    expect(frame(sky, PHONE, 0, 0, 0, { alpha: Number.NaN })).toEqual([]);
  });
});

describe('Starfield dispose', () => {
  it('releases the memory of its images', () => {
    const sky = createStarfield({ seed: 1 });
    frame(sky, PHONE);
    const images = [...paintings.keys()];
    expect(images.length).toBe(6);
    for (const image of images) expect(image.width).toBeGreaterThan(0);
    sky.dispose();
    for (const image of images) {
      expect(image.width).toBe(0);
      expect(image.height).toBe(0);
    }
  });

  it('rebuilds the same sky when drawn again', () => {
    const sky = createStarfield({ seed: 9 });
    const before = frame(sky, PHONE, 40, 40);
    const dotsBefore = tilesByLayer(before).map(dotsOf);
    sky.dispose();

    const after = frame(sky, PHONE, 40, 40);
    expect(tilesByLayer(after).map(dotsOf)).toEqual(dotsBefore);
    expect(after.map(({ x, y, width, alpha }) => ({ x, y, width, alpha }))).toEqual(
      before.map(({ x, y, width, alpha }) => ({ x, y, width, alpha })),
    );
    expect((after[0] as Stamp).image).not.toBe((before[0] as Stamp).image);
    expect((after[0] as Stamp).image.width).toBe((after[0] as Stamp).width);
  });

  it('is safe before the first frame and when called twice', () => {
    const sky = createStarfield({ seed: 1 });
    sky.dispose();
    frame(sky, PHONE);
    sky.dispose();
    sky.dispose();
    expect(frame(sky, PHONE).length).toBeGreaterThan(0);
  });
});
