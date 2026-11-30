// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { animateCanvas, type CanvasDrawing } from './canvas-animation';

/** A canvas with a size on screen and a 2D context that records nothing. */
function sizedCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  Object.defineProperty(canvas, 'clientWidth', { value: width });
  Object.defineProperty(canvas, 'clientHeight', { value: height });
  const context = new Proxy(
    {},
    { get: () => () => undefined, set: () => true },
  ) as CanvasRenderingContext2D;
  canvas.getContext = (() => context) as unknown as typeof canvas.getContext;
  return canvas;
}

describe('animateCanvas', () => {
  let frames: FrameRequestCallback[];

  beforeEach(() => {
    frames = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('draws one still picture at the still time when motion is reduced', () => {
    const draw = vi.fn<CanvasDrawing>();
    const picture = animateCanvas(sizedCanvas(320, 170), draw, {
      fps: 15,
      reducedMotion: () => true,
      stillTime: 1.5,
    });
    picture.start();
    expect(draw).toHaveBeenCalledTimes(1);
    expect(draw.mock.calls[0]?.slice(1)).toEqual([320, 170, 1.5]);
    expect(frames).toHaveLength(0);
  });

  it('runs a loop while started and stops it again', () => {
    const draw = vi.fn<CanvasDrawing>();
    const picture = animateCanvas(sizedCanvas(100, 50), draw, {
      fps: 15,
      reducedMotion: () => false,
    });
    picture.start();
    expect(picture.running).toBe(true);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(frames).toHaveLength(1);
    picture.stop();
    expect(picture.running).toBe(false);
  });

  it('matches the pixels to the size on screen, at most at twice the density', () => {
    const canvas = sizedCanvas(100, 50);
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 3 });
    animateCanvas(canvas, () => undefined, { fps: 15, reducedMotion: () => true }).paint();
    expect([canvas.width, canvas.height]).toEqual([200, 100]);
  });

  it('switches a drawing that throws off for good', () => {
    const draw = vi.fn<CanvasDrawing>(() => {
      throw new Error('broken picture');
    });
    const picture = animateCanvas(sizedCanvas(100, 50), draw, {
      fps: 15,
      reducedMotion: () => true,
    });
    picture.start();
    picture.paint();
    picture.start();
    expect(draw).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it('draws nothing on a canvas without a size', () => {
    const draw = vi.fn<CanvasDrawing>();
    animateCanvas(sizedCanvas(0, 0), draw, { fps: 15, reducedMotion: () => true }).start();
    expect(draw).not.toHaveBeenCalled();
  });
});
