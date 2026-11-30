// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Viewport } from './api';
import { computeBackingSize, Surface } from './surface';

const BUDGET = 2_600_000;

describe('computeBackingSize', () => {
  it('multiplies the CSS size by the device pixel ratio', () => {
    expect(computeBackingSize(390, 844, 2, 2, BUDGET)).toEqual({
      width: 780,
      height: 1688,
      dpr: 2,
    });
    expect(computeBackingSize(800, 600, 1, 2, BUDGET)).toEqual({ width: 800, height: 600, dpr: 1 });
    expect(computeBackingSize(412, 915, 1.5, 2, BUDGET)).toEqual({
      width: 618,
      height: 1373,
      dpr: 1.5,
    });
  });

  it('caps the pixel ratio at maxDpr', () => {
    expect(computeBackingSize(390, 844, 3, 2, BUDGET)).toEqual({
      width: 780,
      height: 1688,
      dpr: 2,
    });
    expect(computeBackingSize(390, 844, 3, 1, BUDGET)).toEqual({ width: 390, height: 844, dpr: 1 });
    expect(computeBackingSize(412, 915, 2.625, 2, BUDGET)).toEqual({
      width: 824,
      height: 1830,
      dpr: 2,
    });
    expect(computeBackingSize(100, 100, 3, 8, BUDGET)).toEqual({ width: 300, height: 300, dpr: 3 });
  });

  it('rounds to whole pixels', () => {
    const size = computeBackingSize(360.4, 640.2, 2, 2, BUDGET);
    expect(size).toEqual({ width: 721, height: 1280, dpr: 2 });
  });

  it('lowers the scale to stay within the pixel budget and keeps the shape', () => {
    // An iPad Pro in portrait would need 5.6 million pixels at its full density.
    const size = computeBackingSize(1024, 1366, 2, 2, BUDGET);
    expect(size.width * size.height).toBeLessThanOrEqual(BUDGET);
    expect(size.width * size.height).toBeGreaterThan(BUDGET * 0.99);
    expect(size.dpr).toBeCloseTo(Math.sqrt(BUDGET / (1024 * 1366)), 10);
    expect(size.dpr).toBeLessThan(2);
    expect(size.width / size.height).toBeCloseTo(1024 / 1366, 2);
    expect(size.width).toBe(Math.floor(1024 * size.dpr));
    expect(size.height).toBe(Math.floor(1366 * size.dpr));
  });

  it('goes below one pixel per CSS pixel on a huge canvas', () => {
    const size = computeBackingSize(3840, 2160, 1, 2, BUDGET);
    expect(size.dpr).toBeLessThan(1);
    expect(size.width * size.height).toBeLessThanOrEqual(BUDGET);
    expect(size.width / size.height).toBeCloseTo(16 / 9, 2);
  });

  it('leaves a size that is exactly on the budget alone', () => {
    expect(computeBackingSize(1000, 1300, 2, 2, 5_200_000)).toEqual({
      width: 2000,
      height: 2600,
      dpr: 2,
    });
  });

  it('never exceeds the budget, whatever the shape', () => {
    const sides = [0.2, 1, 3, 77, 390, 844, 1024.5, 1366, 2560, 5000, 100_000, 5_000_000];
    for (const cssWidth of sides) {
      for (const cssHeight of sides) {
        for (const ratio of [0.5, 1, 1.5, 2, 2.625, 3]) {
          for (const budget of [1, 1000, 250_000, BUDGET]) {
            const size = computeBackingSize(cssWidth, cssHeight, ratio, 2, budget);
            const label = `${cssWidth} x ${cssHeight} @${ratio}, budget ${budget}`;
            expect(size.width * size.height, label).toBeLessThanOrEqual(budget);
            expect(size.width, label).toBeGreaterThanOrEqual(1);
            expect(size.height, label).toBeGreaterThanOrEqual(1);
            expect(Number.isInteger(size.width) && Number.isInteger(size.height), label).toBe(true);
            expect(size.dpr, label).toBeGreaterThan(0);
            expect(size.dpr, label).toBeLessThanOrEqual(Math.min(ratio, 2));
          }
        }
      }
    }
  });

  it('gives a tiny canvas at least one pixel', () => {
    expect(computeBackingSize(0.2, 0.2, 1, 2, BUDGET)).toEqual({ width: 1, height: 1, dpr: 1 });
  });

  it('reports an unusable CSS size as 0 x 0', () => {
    const unusable = [0, -10, Number.NaN, Number.POSITIVE_INFINITY];
    for (const bad of unusable) {
      expect(computeBackingSize(bad, 600, 2, 2, BUDGET)).toMatchObject({ width: 0, height: 0 });
      expect(computeBackingSize(800, bad, 2, 2, BUDGET)).toMatchObject({ width: 0, height: 0 });
    }
  });

  it('treats an unusable device pixel ratio or maxDpr as 1', () => {
    for (const bad of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(computeBackingSize(100, 50, bad, 2, BUDGET)).toEqual({
        width: 100,
        height: 50,
        dpr: 1,
      });
    }
    for (const bad of [0, -2, Number.NaN]) {
      expect(computeBackingSize(100, 50, 3, bad, BUDGET)).toEqual({
        width: 100,
        height: 50,
        dpr: 1,
      });
    }
  });

  it('ignores an unusable pixel budget', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(computeBackingSize(4000, 3000, 2, 2, bad)).toEqual({
        width: 8000,
        height: 6000,
        dpr: 2,
      });
    }
  });
});

// ---------------------------------------------------------------------------
// Surface: happy-dom provides the canvas element, the 2D context is a stand-in.
// ---------------------------------------------------------------------------

type Call = [name: string, ...args: number[]];

/** Stand-in for the browser's ResizeObserver that tests can fire by hand. */
class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  readonly observed: Element[] = [];
  disconnected = false;
  private readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    FakeResizeObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.observed.push(target);
  }

  unobserve(): void {}

  disconnect(): void {
    this.disconnected = true;
  }

  fire(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

interface Rig {
  canvas: HTMLCanvasElement;
  /** Operations performed on the stand-in 2D context. */
  calls: Call[];
  context: {
    globalAlpha: number;
    globalCompositeOperation: string;
    fillStyle: string;
    /** The fillStyle in effect at each fillRect call. */
    fillColors: string[];
    fillRect: (...args: number[]) => void;
  };
  getContext: ReturnType<typeof vi.fn>;
  /** Changes the size the canvas appears to have on screen, like a CSS layout change. */
  layout(cssWidth: number, cssHeight: number): void;
  /** How many times canvas.width or canvas.height has been assigned. */
  gridWrites(): number;
}

function createRig(cssWidth: number, cssHeight: number): Rig {
  const canvas = document.createElement('canvas');
  const css = { width: cssWidth, height: cssHeight };
  Object.defineProperty(canvas, 'clientWidth', { configurable: true, get: () => css.width });
  Object.defineProperty(canvas, 'clientHeight', { configurable: true, get: () => css.height });

  // Count assignments to the pixel grid: each one erases a real canvas.
  let writes = 0;
  for (const side of ['width', 'height'] as const) {
    const inherited = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, side);
    if (inherited?.get === undefined || inherited.set === undefined) {
      throw new Error(`happy-dom no longer defines canvas.${side} as an accessor`);
    }
    const { get, set } = inherited;
    Object.defineProperty(canvas, side, {
      configurable: true,
      get: () => get.call(canvas) as number,
      set: (value: number) => {
        writes += 1;
        set.call(canvas, value);
      },
    });
  }

  const calls: Call[] = [];
  // Deliberately "dirty", so that begin() has something to reset.
  const context = {
    globalAlpha: 0.3,
    globalCompositeOperation: 'lighter',
    fillStyle: '#ff00ff',
    fillColors: [] as string[],
    setTransform: (...args: number[]) => {
      calls.push(['setTransform', ...args]);
    },
    fillRect: (...args: number[]) => {
      calls.push(['fillRect', ...args]);
      context.fillColors.push(context.fillStyle);
    },
  };
  const getContext = vi.fn(() => context);
  canvas.getContext = getContext as unknown as HTMLCanvasElement['getContext'];

  return {
    canvas,
    calls,
    context,
    getContext,
    layout(width, height) {
      css.width = width;
      css.height = height;
    },
    gridWrites: () => writes,
  };
}

/** Collects every viewport that the surface announces. */
function listen(surface: Surface): Viewport[] {
  const seen: Viewport[] = [];
  surface.resized.connect((viewport) => seen.push(viewport));
  return seen;
}

function fireWindowEvent(type: string): void {
  window.dispatchEvent(new Event(type));
}

/** Pretends the screen has the given pixel density (undone after each test). */
function setDevicePixelRatio(ratio: number): void {
  vi.stubGlobal('devicePixelRatio', ratio);
}

describe('Surface', () => {
  const surfaces: Surface[] = [];

  /** Creates a surface that is destroyed again after the test. */
  function createSurface(rig: Rig, options?: ConstructorParameters<typeof Surface>[1]): Surface {
    const surface = new Surface(rig.canvas, options);
    surfaces.push(surface);
    return surface;
  }

  beforeEach(() => {
    FakeResizeObserver.instances = [];
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    setDevicePixelRatio(2);
  });

  afterEach(() => {
    for (const surface of surfaces.splice(0)) surface.destroy();
    vi.unstubAllGlobals();
  });

  describe('construction', () => {
    it('throws a clear error when the canvas cannot provide a 2D context', () => {
      // What a browser does when the canvas is already used for WebGL.
      const canvas = document.createElement('canvas');
      vi.spyOn(canvas, 'getContext').mockReturnValue(null);
      expect(() => new Surface(canvas)).toThrow(/2D drawing context/);
    });

    it('asks for an opaque 2D context and exposes it', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      expect(rig.getContext).toHaveBeenCalledTimes(1);
      expect(rig.getContext).toHaveBeenCalledWith('2d', { alpha: false });
      expect(surface.ctx).toBe(rig.context);
      expect(surface.canvas).toBe(rig.canvas);
    });

    it('sizes the pixel grid from the CSS size and the device pixel ratio', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      expect(rig.canvas.width).toBe(780);
      expect(rig.canvas.height).toBe(1688);
      expect(surface.viewport).toEqual({
        width: 390,
        height: 844,
        dpr: 2,
        safe: { x: 0, y: 0, width: 390, height: 844 },
      });
    });

    it('caps the pixel ratio at 2 unless told otherwise', () => {
      setDevicePixelRatio(3);
      const standard = createSurface(createRig(300, 400));
      expect(standard.viewport.dpr).toBe(2);
      expect(standard.canvas.width).toBe(600);

      const low = createSurface(createRig(300, 400), { maxDpr: 1 });
      expect(low.viewport.dpr).toBe(1);
      expect(low.canvas.width).toBe(300);

      const sharp = createSurface(createRig(300, 400), { maxDpr: 3 });
      expect(sharp.viewport.dpr).toBe(3);
      expect(sharp.canvas.width).toBe(900);
      expect(sharp.canvas.height).toBe(1200);
    });

    it('stays within the pixel budget', () => {
      const tablet = createSurface(createRig(1024, 1366));
      expect(tablet.canvas.width * tablet.canvas.height).toBeLessThanOrEqual(2_600_000);
      expect(tablet.viewport.dpr).toBeLessThan(2);
      expect(tablet.viewport.width).toBe(1024);

      const tiny = createSurface(createRig(400, 300), { maxPixels: 30_000 });
      expect(tiny.canvas.width * tiny.canvas.height).toBeLessThanOrEqual(30_000);
      expect(tiny.viewport.dpr).toBeCloseTo(0.5, 5);
    });

    it('falls back to defaults for unusable options', () => {
      setDevicePixelRatio(3);
      const surface = createSurface(createRig(300, 400), { maxDpr: Number.NaN, maxPixels: -1 });
      expect(surface.viewport.dpr).toBe(2);
    });

    it('hands out a frozen viewport', () => {
      const surface = createSurface(createRig(390, 844));
      expect(Object.isFrozen(surface.viewport)).toBe(true);
      expect(Object.isFrozen(surface.viewport.safe)).toBe(true);
    });

    it('describes a canvas without a size on screen by its pixel grid', () => {
      const rig = createRig(0, 0);
      rig.canvas.width = 640;
      rig.canvas.height = 360;
      const surface = createSurface(rig);
      expect(surface.viewport).toMatchObject({ width: 640, height: 360, dpr: 1 });
      expect(rig.canvas.width).toBe(640);
      expect(rig.canvas.height).toBe(360);
    });

    it('gives a canvas with an empty pixel grid the standard 300 x 150', () => {
      const rig = createRig(0, 0);
      rig.canvas.width = 0;
      rig.canvas.height = 0;
      const surface = createSurface(rig);
      expect(surface.viewport).toMatchObject({ width: 300, height: 150, dpr: 1 });
      expect(rig.canvas.width).toBe(300);
      expect(rig.canvas.height).toBe(150);
    });

    it('works where ResizeObserver does not exist', () => {
      vi.stubGlobal('ResizeObserver', undefined);
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      const seen = listen(surface);
      rig.layout(844, 390);
      fireWindowEvent('resize');
      expect(seen.length).toBe(1);
      expect(surface.viewport.width).toBe(844);
    });
  });

  describe('resizing', () => {
    it('announces a new viewport when the element changes size', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      const before = surface.viewport;
      const seen = listen(surface);

      rig.layout(844, 390);
      FakeResizeObserver.instances[0]?.fire();

      expect(seen.length).toBe(1);
      expect(seen[0]).toBe(surface.viewport);
      expect(surface.viewport).not.toBe(before);
      expect(surface.viewport).toEqual({
        width: 844,
        height: 390,
        dpr: 2,
        safe: { x: 0, y: 0, width: 844, height: 390 },
      });
      // The old snapshot is immutable and still describes the old size.
      expect(before.width).toBe(390);
    });

    it('observes the canvas element', () => {
      const rig = createRig(390, 844);
      createSurface(rig);
      expect(FakeResizeObserver.instances.length).toBe(1);
      expect(FakeResizeObserver.instances[0]?.observed).toEqual([rig.canvas]);
    });

    it('also reacts to window resize and orientationchange', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      const seen = listen(surface);

      rig.layout(400, 800);
      fireWindowEvent('resize');
      expect(surface.viewport.width).toBe(400);

      rig.layout(800, 400);
      fireWindowEvent('orientationchange');
      expect(surface.viewport.width).toBe(800);
      expect(seen.length).toBe(2);
    });

    it('keeps the same viewport object and stays silent when nothing changed', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      const before = surface.viewport;
      const seen = listen(surface);

      FakeResizeObserver.instances[0]?.fire();
      fireWindowEvent('resize');
      surface.measure();

      expect(surface.viewport).toBe(before);
      expect(seen).toEqual([]);
    });

    it('keeps the last good size while the canvas is hidden', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      const before = surface.viewport;
      const seen = listen(surface);

      for (const [width, height] of [
        [0, 0],
        [390, 0],
        [Number.NaN, 844],
      ] as const) {
        rig.layout(width, height);
        surface.measure();
        surface.begin();
      }

      expect(surface.viewport).toBe(before);
      expect(seen).toEqual([]);
      expect(rig.canvas.width).toBe(780);
      expect(rig.canvas.height).toBe(1688);
    });

    it('measure() picks up a layout change straight away', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      rig.layout(500, 700);
      surface.measure();
      expect(surface.viewport).toMatchObject({ width: 500, height: 700 });
    });

    it('resizes the pixel grid immediately as long as nothing has been drawn', () => {
      const rig = createRig(390, 844);
      createSurface(rig);
      rig.layout(500, 700);
      fireWindowEvent('resize');
      expect(rig.canvas.width).toBe(1000);
      expect(rig.canvas.height).toBe(1400);
    });

    it('once drawing has started, resizes the pixel grid at the start of the next frame', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      surface.begin();

      rig.layout(500, 700);
      fireWindowEvent('resize');
      // The viewport is already up to date, but the picture on screen is left alone...
      expect(surface.viewport).toMatchObject({ width: 500, height: 700 });
      expect(rig.canvas.width).toBe(780);
      expect(rig.canvas.height).toBe(1688);

      // ...until the frame that will repaint it.
      surface.begin();
      expect(rig.canvas.width).toBe(1000);
      expect(rig.canvas.height).toBe(1400);
    });

    it('never assigns the pixel grid when its size is unchanged', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      const writesAfterSetup = rig.gridWrites();
      expect(writesAfterSetup).toBe(2);

      for (let frame = 0; frame < 5; frame++) surface.begin();
      surface.measure();
      fireWindowEvent('resize');
      FakeResizeObserver.instances[0]?.fire();
      surface.setInsets({ top: 10, right: 0, bottom: 0, left: 0 });
      surface.begin();
      expect(rig.gridWrites()).toBe(writesAfterSetup);

      // Only the side that really changed is assigned.
      rig.layout(390, 600);
      surface.measure();
      surface.begin();
      expect(rig.gridWrites()).toBe(writesAfterSetup + 1);
    });

    it('does not assign a pixel grid that already has the right size', () => {
      const rig = createRig(390, 844);
      rig.canvas.width = 780;
      rig.canvas.height = 1688;
      const writesBefore = rig.gridWrites();
      const surface = createSurface(rig);
      surface.begin();
      expect(rig.gridWrites()).toBe(writesBefore);
    });
  });

  describe('begin', () => {
    it('wipes the whole pixel grid and then scales drawing to CSS pixels', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      surface.begin();
      expect(rig.calls).toEqual([
        ['setTransform', 1, 0, 0, 1, 0, 0],
        ['fillRect', 0, 0, 780, 1688],
        ['setTransform', 2, 0, 0, 2, 0, 0],
      ]);
    });

    it('wipes to opaque black, at full strength, whatever the last frame left behind', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      let alphaAtWipe = Number.NaN;
      let blendAtWipe = '';
      const fillRect = rig.context.fillRect;
      rig.context.fillRect = (...args: number[]) => {
        alphaAtWipe = rig.context.globalAlpha;
        blendAtWipe = rig.context.globalCompositeOperation;
        fillRect(...args);
      };
      surface.begin();
      expect(rig.context.fillColors).toEqual(['#000000']);
      expect(alphaAtWipe).toBe(1);
      expect(blendAtWipe).toBe('source-over');
    });

    it('resets opacity and blend mode left over from the previous frame', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      surface.begin();
      expect(rig.context.globalAlpha).toBe(1);
      expect(rig.context.globalCompositeOperation).toBe('source-over');
    });

    it('scales by the true size of the pixel grid, so the drawing fills it exactly', () => {
      setDevicePixelRatio(1.5);
      const rig = createRig(333, 201);
      const surface = createSurface(rig);
      // 333 * 1.5 = 499.5 and 201 * 1.5 = 301.5 both round up.
      expect(rig.canvas.width).toBe(500);
      expect(rig.canvas.height).toBe(302);
      surface.begin();
      expect(rig.calls[2]).toEqual(['setTransform', 500 / 333, 0, 0, 302 / 201, 0, 0]);
    });

    it('notices a changed device pixel ratio without any resize event', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      const seen = listen(surface);
      surface.begin();

      setDevicePixelRatio(1); // moved to another monitor, or zoomed out
      surface.begin();

      expect(seen.length).toBe(1);
      expect(surface.viewport.dpr).toBe(1);
      expect(rig.canvas.width).toBe(390);
      expect(rig.calls.slice(-1)).toEqual([['setTransform', 1, 0, 0, 1, 0, 0]]);
    });

    it('draws at the fallback size while the canvas has no size on screen', () => {
      const rig = createRig(0, 0);
      const surface = createSurface(rig);
      surface.begin();
      expect(rig.calls).toEqual([
        ['setTransform', 1, 0, 0, 1, 0, 0],
        ['fillRect', 0, 0, 300, 150],
        ['setTransform', 1, 0, 0, 1, 0, 0],
      ]);
    });
  });

  describe('insets', () => {
    it('shrinks viewport.safe by the insets and announces it', () => {
      const surface = createSurface(createRig(390, 844));
      const before = surface.viewport;
      const seen = listen(surface);

      surface.setInsets({ top: 56, right: 8, bottom: 120, left: 4 });

      expect(surface.viewport).not.toBe(before);
      expect(surface.viewport).toEqual({
        width: 390,
        height: 844,
        dpr: 2,
        safe: { x: 4, y: 56, width: 378, height: 668 },
      });
      expect(seen).toEqual([surface.viewport]);
      expect(before.safe).toEqual({ x: 0, y: 0, width: 390, height: 844 });
    });

    it('stays silent when the insets are the same as before', () => {
      const surface = createSurface(createRig(390, 844));
      surface.setInsets({ top: 56, right: 0, bottom: 120, left: 0 });
      const before = surface.viewport;
      const seen = listen(surface);

      surface.setInsets({ top: 56, right: 0, bottom: 120, left: 0 });

      expect(surface.viewport).toBe(before);
      expect(seen).toEqual([]);
    });

    it('creates nothing when the same insets are reported again, frame after frame', () => {
      const surface = createSurface(createRig(390, 844));
      surface.setInsets({ top: 56, right: 0, bottom: 120, left: 0 });
      const insets = { top: 56, right: 0, bottom: 120, left: 0 };

      // Every viewport snapshot is frozen when it is made: no freeze, no new snapshot.
      const freeze = vi.spyOn(Object, 'freeze');
      for (let frame = 0; frame < 100; frame++) surface.setInsets(insets);
      const snapshotsMade = freeze.mock.calls.length;
      freeze.mockRestore();

      expect(snapshotsMade).toBe(0);
    });

    it('keeps the insets when the canvas is resized', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      surface.setInsets({ top: 56, right: 0, bottom: 120, left: 0 });
      rig.layout(844, 390);
      surface.measure();
      expect(surface.viewport.safe).toEqual({ x: 0, y: 56, width: 844, height: 214 });
    });

    it('treats negative and not-a-number insets as zero', () => {
      const surface = createSurface(createRig(390, 844));
      surface.setInsets({ top: -5, right: Number.NaN, bottom: Number.POSITIVE_INFINITY, left: 10 });
      expect(surface.viewport.safe).toEqual({ x: 10, y: 0, width: 380, height: 844 });
    });

    it('never reports a negative safe size', () => {
      const surface = createSurface(createRig(100, 100));
      surface.setInsets({ top: 80, right: 70, bottom: 80, left: 70 });
      expect(surface.viewport.safe).toEqual({ x: 70, y: 80, width: 0, height: 0 });
    });

    it('does not keep a reference to the object it was given', () => {
      const surface = createSurface(createRig(390, 844));
      const insets = { top: 10, right: 0, bottom: 0, left: 0 };
      surface.setInsets(insets);
      insets.top = 99;
      surface.measure();
      expect(surface.viewport.safe.y).toBe(10);
    });
  });

  describe('setMaxDpr', () => {
    it('changes the pixel density for the graphics-quality setting', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      const seen = listen(surface);

      surface.setMaxDpr(1);

      expect(surface.viewport).toMatchObject({ width: 390, height: 844, dpr: 1 });
      expect(seen).toEqual([surface.viewport]);
      expect(rig.canvas.width).toBe(390);
      expect(rig.canvas.height).toBe(844);

      surface.setMaxDpr(2);
      expect(surface.viewport.dpr).toBe(2);
      expect(rig.canvas.width).toBe(780);
    });

    it('ignores unusable values and repeated values', () => {
      const surface = createSurface(createRig(390, 844));
      const seen = listen(surface);
      for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 2]) surface.setMaxDpr(bad);
      expect(surface.viewport.dpr).toBe(2);
      expect(seen).toEqual([]);
    });

    it('applies a new limit later if the canvas is hidden right now', () => {
      const rig = createRig(390, 844);
      const surface = createSurface(rig);
      rig.layout(0, 0);
      surface.setMaxDpr(1);
      expect(surface.viewport.dpr).toBe(2);
      rig.layout(390, 844);
      FakeResizeObserver.instances[0]?.fire();
      expect(surface.viewport.dpr).toBe(1);
    });
  });

  describe('destroy', () => {
    it('stops observing, forgets its listeners and releases the pixel memory', () => {
      const rig = createRig(390, 844);
      const surface = new Surface(rig.canvas);
      const seen = listen(surface);
      const before = surface.viewport;

      surface.destroy();

      expect(FakeResizeObserver.instances[0]?.disconnected).toBe(true);
      expect(rig.canvas.width).toBe(0);
      expect(rig.canvas.height).toBe(0);

      rig.layout(844, 390);
      fireWindowEvent('resize');
      fireWindowEvent('orientationchange');
      FakeResizeObserver.instances[0]?.fire();
      surface.measure();
      surface.setInsets({ top: 10, right: 10, bottom: 10, left: 10 });
      expect(seen).toEqual([]);
      expect(surface.viewport.width).toBe(before.width);
    });

    it('removes exactly the window listeners it added', () => {
      const added = vi.spyOn(window, 'addEventListener');
      const removed = vi.spyOn(window, 'removeEventListener');
      const surface = new Surface(createRig(390, 844).canvas);
      const listeners = added.mock.calls.map(([type, listener]) => [type, listener]);
      expect(listeners.map(([type]) => type).sort()).toEqual(['orientationchange', 'resize']);

      surface.destroy();

      expect(removed.mock.calls.map(([type, listener]) => [type, listener])).toEqual(listeners);
    });

    it('makes begin() a no-op and can be called twice', () => {
      const rig = createRig(390, 844);
      const surface = new Surface(rig.canvas);
      surface.destroy();
      surface.destroy();
      surface.begin();
      expect(rig.calls).toEqual([]);
      expect(rig.canvas.width).toBe(0);
    });

    it('lets a new surface take over the same canvas', () => {
      const rig = createRig(390, 844);
      new Surface(rig.canvas).destroy();
      const second = createSurface(rig);
      expect(second.viewport).toMatchObject({ width: 390, height: 844, dpr: 2 });
      expect(rig.canvas.width).toBe(780);
      expect(rig.canvas.height).toBe(1688);
    });
  });
});
