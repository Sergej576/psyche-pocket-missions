/**
 * A canvas that shows a small animated drawing: the how-to-play pictures of the
 * briefing, the spacecraft on its hardware page, the burst on the outcome screen.
 *
 * What it takes care of, so that screens do not have to:
 *  - the canvas pixels follow the canvas's size on screen (sharp on dense
 *    screens, but never denser than `maxDpr`, which keeps phones cool);
 *  - frames are drawn at the requested rate and only while it runs;
 *  - with reduced motion it draws one still picture instead of a loop;
 *  - a drawing that throws is switched off for good instead of filling the
 *    console sixty times a second (the screen around it keeps working).
 *
 *     const picture = animateCanvas(canvas, illustration, { fps: 15, reducedMotion });
 *     picture.start();   // when the picture can be seen
 *     picture.stop();    // when it cannot
 *     picture.destroy(); // in the screen's destroy()
 *
 * Import it from this file: `import { animateCanvas } from '@/ui/kit/canvas-animation'`.
 */

import { now } from '@/engine/platform';

/** Draws one frame into (0,0)-(width,height), in CSS px. The same shape as an Illustration. */
export type CanvasDrawing = (
  g: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeSeconds: number,
) => void;

export interface CanvasAnimationOptions {
  /** Frames per second while running. Small pictures look smooth at 12 to 20. */
  fps: number;
  /** Asked at every start(): true shows a still picture instead of the loop. */
  reducedMotion: () => boolean;
  /** The moment of the loop (in seconds) that is shown as the still picture. Default 1. */
  stillTime?: number;
  /** Highest pixel density the canvas is drawn at. Default 2. */
  maxDpr?: number;
}

export interface CanvasAnimation {
  readonly canvas: HTMLCanvasElement;
  /** True between start() and stop(). */
  readonly running: boolean;
  /** Seconds the loop has been running (the still time while motion is reduced). */
  readonly time: number;
  /** Starts the loop, or paints the still picture when motion is reduced. Safe to call again. */
  start(): void;
  /** Stops drawing. The last picture stays on the canvas. */
  stop(): void;
  /**
   * Draws a frame right now, for example after the player changed what it shows.
   * The frame shows the same moment of the loop as the last one.
   */
  paint(): void;
  /** Stops for good and hands the canvas memory back (matters on iOS Safari). */
  destroy(): void;
}

const DEFAULT_STILL_TIME = 1;
const DEFAULT_MAX_DPR = 2;
/**
 * Frames come from requestAnimationFrame, whose ticks are never exactly evenly
 * spaced. Allowing a frame to be this much early keeps 15 fps on a 60 Hz screen
 * at exactly every fourth tick instead of every fifth.
 */
const EARLY_FRAME_TOLERANCE_MS = 2;

/** Starts managing `canvas`. Nothing is drawn until start() or paint() is called. */
export function animateCanvas(
  canvas: HTMLCanvasElement,
  draw: CanvasDrawing,
  options: CanvasAnimationOptions,
): CanvasAnimation {
  const g = canvas.getContext('2d');
  const stillTime = options.stillTime ?? DEFAULT_STILL_TIME;
  const maxDpr = options.maxDpr ?? DEFAULT_MAX_DPR;
  const frameMs = 1000 / Math.max(1, options.fps);

  let request = 0;
  let running = false;
  let broken = false;
  let destroyed = false;
  /** now() at which the loop's time would have been 0. */
  let startedAt = 0;
  let lastFrameAt = 0;
  /** Seconds of loop time so far; it continues after a stop. */
  let loopTime = 0;
  /** The moment of the loop shown by the last frame. */
  let time = stillTime;

  const paintAt = (seconds: number): void => {
    if (g === null || broken || destroyed) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    // A canvas inside something hidden has no size: there is nothing to draw on.
    if (width === 0 || height === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    // Assigning a size erases the canvas, so it is only done when the size changed.
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    g.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
    g.clearRect(0, 0, width, height);
    // save/restore: whatever the drawing leaves set must not leak into its next frame.
    g.save();
    try {
      draw(g, width, height, seconds);
    } catch (error) {
      broken = true;
      stopLoop();
      console.error('A canvas picture failed and was switched off.', error);
    }
    g.restore();
  };

  const onFrame = (): void => {
    request = window.requestAnimationFrame(onFrame);
    const at = now();
    if (at - lastFrameAt < frameMs - EARLY_FRAME_TOLERANCE_MS) return;
    lastFrameAt = at;
    loopTime = (at - startedAt) / 1000;
    time = loopTime;
    paintAt(time);
  };

  function stopLoop(): void {
    if (request !== 0) window.cancelAnimationFrame(request);
    request = 0;
  }

  return {
    canvas,
    get running(): boolean {
      return running;
    },
    get time(): number {
      return time;
    },
    start(): void {
      if (destroyed || broken) return;
      stopLoop();
      running = true;
      if (options.reducedMotion()) {
        time = stillTime;
        paintAt(time);
        return;
      }
      // Continues where the loop stopped, so a picture does not jump back to its start.
      startedAt = now() - loopTime * 1000;
      lastFrameAt = now();
      time = loopTime;
      paintAt(time);
      request = window.requestAnimationFrame(onFrame);
    },
    stop(): void {
      running = false;
      stopLoop();
    },
    paint(): void {
      paintAt(time);
    },
    destroy(): void {
      running = false;
      destroyed = true;
      stopLoop();
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}
