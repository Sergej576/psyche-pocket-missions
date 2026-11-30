/**
 * The canvas "surface": keeps the canvas pixel grid matched to its size on screen.
 *
 * CSS decides how big the canvas LOOKS (it fills its parent). This class decides
 * how many real pixels back it: the CSS size times the device pixel ratio, with
 * two caps so that weak phones are not asked to fill millions of pixels every
 * frame. Games draw in CSS pixels throughout; begin() applies the scale that
 * makes those drawings land sharply on real pixels.
 */

import type { ReadonlySignal, Viewport } from './api';
import { Signal } from './signal';

/** Options for a Surface. */
export interface SurfaceOptions {
  /** Highest pixel density to render at. Default 2: beyond that the gain is invisible. */
  maxDpr?: number;
  /** Most pixels the canvas may have in total. Default 2,600,000. */
  maxPixels?: number;
}

/** Distances in CSS px from each canvas edge that are covered by something else. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Result of computeBackingSize(): the pixel grid to use and the scale it stands for. */
export interface BackingSize {
  /** Canvas width in real pixels (0 when the CSS size is unusable). */
  width: number;
  /** Canvas height in real pixels (0 when the CSS size is unusable). */
  height: number;
  /** Real pixels per CSS pixel actually in use. */
  dpr: number;
}

const DEFAULT_MAX_DPR = 2;
const DEFAULT_MAX_PIXELS = 2_600_000;
/** Size of a canvas that has never been given one, according to the HTML standard. */
const FALLBACK_WIDTH = 300;
const FALLBACK_HEIGHT = 150;

function isUsableSize(size: number): boolean {
  return size > 0 && Number.isFinite(size);
}

/**
 * Works out the canvas pixel grid for an element of `cssWidth` x `cssHeight`.
 *
 * - The scale is `devicePixelRatio`, capped at `maxDpr`.
 * - If that would give more than `maxPixels` pixels, the scale is lowered until
 *   the grid fits, keeping the shape. This is what protects tablets and large
 *   desktop windows.
 * - A size of zero or not-a-number (a hidden canvas) gives width and height 0, the
 *   signal for "nothing to measure, keep what you had".
 *
 * A pure function, kept apart from the DOM code so that it can be unit-tested.
 */
export function computeBackingSize(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
  maxDpr: number,
  maxPixels: number,
): BackingSize {
  const deviceDpr = isUsableSize(devicePixelRatio) ? devicePixelRatio : 1;
  let dpr = Math.min(deviceDpr, maxDpr > 0 ? maxDpr : 1);
  if (!isUsableSize(cssWidth) || !isUsableSize(cssHeight)) return { width: 0, height: 0, dpr };

  let width = Math.max(1, Math.round(cssWidth * dpr));
  let height = Math.max(1, Math.round(cssHeight * dpr));
  if (maxPixels >= 1 && width * height > maxPixels) {
    // Shrink both sides by the same factor. Rounding DOWN guarantees that the
    // result really is within the budget.
    dpr = Math.min(dpr, Math.sqrt(maxPixels / (cssWidth * cssHeight)));
    width = Math.max(1, Math.floor(cssWidth * dpr));
    height = Math.max(1, Math.floor(cssHeight * dpr));
    // Only an absurdly thin strip gets here: one side is already down to a single
    // pixel, so the other side alone has to give way.
    if (width * height > maxPixels) {
      if (width > height) width = Math.floor(maxPixels / height);
      else height = Math.floor(maxPixels / width);
    }
  }
  return { width, height, dpr };
}

function cleanInset(value: number): number {
  return isUsableSize(value) ? value : 0;
}

/** Uses the option when it is a positive number, otherwise the default. */
function optionOr(option: number | undefined, fallback: number): number {
  return option !== undefined && isUsableSize(option) ? option : fallback;
}

function makeViewport(width: number, height: number, dpr: number, insets: Insets): Viewport {
  return Object.freeze({
    width,
    height,
    dpr,
    safe: Object.freeze({
      x: insets.left,
      y: insets.top,
      width: Math.max(0, width - insets.left - insets.right),
      height: Math.max(0, height - insets.top - insets.bottom),
    }),
  });
}

function sameViewport(a: Viewport, b: Viewport): boolean {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.dpr === b.dpr &&
    a.safe.x === b.safe.x &&
    a.safe.y === b.safe.y &&
    a.safe.width === b.safe.width &&
    a.safe.height === b.safe.height
  );
}

/**
 * Owns a canvas and its 2D context, and keeps the pixel grid in step with the
 * element's size on screen.
 *
 * Typical frame: `surface.begin()`, then draw using `surface.ctx` and the sizes in
 * `surface.viewport`.
 *
 * The canvas must get its size from CSS (for example `display: block; width: 100%;
 * height: 100%` inside a sized parent). A canvas without a CSS size takes its
 * size from its own pixel grid, and the surface would then chase its own tail.
 */
export class Surface {
  /** The canvas element this surface manages. */
  readonly canvas: HTMLCanvasElement;
  /** The 2D drawing context of the canvas. After begin(), one unit is one CSS pixel. */
  readonly ctx: CanvasRenderingContext2D;
  /**
   * Emits the new viewport whenever the size, the pixel density or the insets
   * change. A game that is paused when this fires should draw one frame, because
   * the picture is redrawn at the new size only by the next begin().
   */
  readonly resized: ReadonlySignal<Viewport>;

  private readonly resizedSignal = new Signal<Viewport>();
  private readonly maxPixels: number;
  private maxDpr: number;
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private current: Viewport;
  /** Pixel grid the canvas should have. begin() applies it; see measure() for why. */
  private targetWidth: number;
  private targetHeight: number;
  private seenDevicePixelRatio = 0;
  private frameBegun = false;
  private destroyed = false;
  private observer: ResizeObserver | null = null;

  /** An arrow function, so the very same function can be removed again in destroy(). */
  private readonly handleResize = (): void => {
    this.measure();
  };

  constructor(canvas: HTMLCanvasElement, options: SurfaceOptions = {}) {
    // Games paint an opaque background every frame, so the canvas needs no
    // transparency of its own. Saying so lets the browser skip blending the
    // canvas with the page behind it (Safari ignores the hint; see begin()).
    const ctx = canvas.getContext('2d', { alpha: false });
    if (ctx === null) {
      throw new Error(
        'Surface: could not get a 2D drawing context for the canvas. The browser may not support canvas, or this canvas is already used for WebGL.',
      );
    }
    this.canvas = canvas;
    this.ctx = ctx;
    this.resized = this.resizedSignal;
    this.maxDpr = optionOr(options.maxDpr, DEFAULT_MAX_DPR);
    this.maxPixels = optionOr(options.maxPixels, DEFAULT_MAX_PIXELS);

    // Until the canvas has a size on screen, describe it by its current pixel grid.
    this.targetWidth = canvas.width > 0 ? canvas.width : FALLBACK_WIDTH;
    this.targetHeight = canvas.height > 0 ? canvas.height : FALLBACK_HEIGHT;
    this.current = makeViewport(this.targetWidth, this.targetHeight, 1, this.insets);
    this.measure();
    this.applyBackingSize();

    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(this.handleResize);
      this.observer.observe(canvas);
    }
    // Fallback for changes the observer does not report, such as browser zoom.
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('orientationchange', this.handleResize);
  }

  /**
   * The drawable area in CSS px. Always the latest snapshot: the object is frozen
   * and is replaced by a NEW object whenever something changes, so comparing with
   * `===` is a cheap way to notice a change.
   */
  get viewport(): Viewport {
    return this.current;
  }

  /**
   * Tells the surface how much of each canvas edge is covered by overlays (the HUD
   * bar, a control panel, a display notch). Updates `viewport.safe` and emits
   * `resized` if anything changed.
   */
  setInsets(insets: Insets): void {
    const top = cleanInset(insets.top);
    const right = cleanInset(insets.right);
    const bottom = cleanInset(insets.bottom);
    const left = cleanInset(insets.left);
    const old = this.insets;
    // Layout code may report the same insets every frame; that must cost nothing.
    if (top === old.top && right === old.right && bottom === old.bottom && left === old.left) {
      return;
    }
    this.insets = { top, right, bottom, left };
    this.setViewport(this.current.width, this.current.height, this.current.dpr);
  }

  /**
   * Changes the highest pixel density, for the graphics-quality setting (1 on
   * "low" makes every frame much cheaper on dense screens). Ignores unusable values.
   */
  setMaxDpr(maxDpr: number): void {
    if (!isUsableSize(maxDpr) || maxDpr === this.maxDpr) return;
    this.maxDpr = maxDpr;
    this.measure();
  }

  /**
   * Re-measures the canvas now. This happens automatically when the element is
   * resized or the device is rotated; call it yourself only after changing the
   * layout in a way those cannot detect.
   *
   * `viewport` and `resized` update immediately. The pixel grid itself is resized
   * by the next begin(), because resizing a canvas erases it: doing that between
   * frames would show a blank flash, while doing it at the start of a frame is
   * followed straight away by the redraw.
   */
  measure(): void {
    if (this.destroyed) return;
    const cssWidth = this.canvas.clientWidth;
    const cssHeight = this.canvas.clientHeight;
    this.seenDevicePixelRatio = window.devicePixelRatio;
    const size = computeBackingSize(
      cssWidth,
      cssHeight,
      this.seenDevicePixelRatio,
      this.maxDpr,
      this.maxPixels,
    );
    // A hidden or detached canvas measures 0: keep the last good size.
    if (size.width === 0 || size.height === 0) return;

    this.targetWidth = size.width;
    this.targetHeight = size.height;
    // Before the first frame there is no picture to protect, and an owner that
    // never calls begin() still gets a correctly sized canvas.
    if (!this.frameBegun) this.applyBackingSize();
    this.setViewport(cssWidth, cssHeight, size.dpr);
  }

  /**
   * Starts a frame: applies a pending resize, wipes the canvas to opaque black and
   * sets the transform so that one drawing unit is one CSS pixel. Also resets
   * globalAlpha, the blend mode and fillStyle to their defaults, so a frame that
   * went wrong cannot spoil the next one.
   */
  begin(): void {
    if (this.destroyed) return;
    this.frameBegun = true;
    // Zooming the page or moving the window to another monitor changes the pixel
    // density without resizing the element, so no resize event announces it.
    if (window.devicePixelRatio !== this.seenDevicePixelRatio) this.measure();
    this.applyBackingSize();

    const { canvas, ctx, current } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    // Filled, not cleared: Safari ignores the request for an opaque canvas, and a
    // cleared canvas would be see-through there. Black is what the other browsers
    // show after a clear, so every browser starts the frame with the same picture.
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // The grid has whole pixels, so its true scale can differ from `dpr` by a
    // fraction of a percent. Using the true scale makes the drawing fill the
    // canvas exactly, with no sliver left over at the right or bottom edge.
    ctx.setTransform(canvas.width / current.width, 0, 0, canvas.height / current.height, 0, 0);
  }

  /**
   * Stops watching for size changes, removes all `resized` listeners and releases
   * the canvas memory. Call it when the canvas is no longer shown.
   */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.observer?.disconnect();
    this.observer = null;
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('orientationchange', this.handleResize);
    this.resizedSignal.clear();
    // Shrinking the grid hands the pixel memory back at once. iOS Safari limits the
    // canvas memory of a page and is slow to reclaim canvases that are merely unused.
    this.canvas.width = 0;
    this.canvas.height = 0;
  }

  private applyBackingSize(): void {
    const canvas = this.canvas;
    // Assigning a size erases the canvas and resets its context, even when the
    // value is unchanged, so only assign on a real change.
    if (canvas.width !== this.targetWidth) canvas.width = this.targetWidth;
    if (canvas.height !== this.targetHeight) canvas.height = this.targetHeight;
  }

  private setViewport(width: number, height: number, dpr: number): void {
    const next = makeViewport(width, height, dpr, this.insets);
    if (sameViewport(next, this.current)) return;
    this.current = next;
    this.resizedSignal.emit(next);
  }
}
