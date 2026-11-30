/**
 * The ambient background of the menus: a deep, quiet star field.
 *
 * Three things, from back to front:
 *  1. the near-black stage gradient;
 *  2. a very faint band of the Milky Way running diagonally across the sky: a soft
 *     haze with a dense dusting of tiny stars in it, painted once;
 *  3. the engine's parallax starfield, drifting very slowly, its brightest stars
 *     breathing gently (still when motion is reduced).
 *
 * It must stay DARK, because the menus put text and frosted glass directly on it.
 * The haze is tuned to stay under BACKDROP_LIMITS.thin at its brightest
 * (ambientPeakLuminance() computes that, and a test checks it). Single stars are
 * points a pixel or two across: far smaller than a letter, and blurred away
 * entirely under glass.
 *
 * Cost per frame: one gradient fill, one image copy for the band and the tiled
 * starfield (a handful of image copies), cheap enough for any phone.
 */

import { UI_COLORS, WORLD_COLORS } from '@/content/theme';
import { parseColor } from '@/engine/color';
import { cachedLinearGradient, type GradientStop } from '@/engine/draw';
import { TAU } from '@/engine/math';
import { createRng } from '@/engine/rng';
import { makeCanvas } from '@/engine/sprites';
import { createStarfield, type Starfield, type StarfieldDrawOptions } from '@/engine/starfield';

/** The ambient background as menus use it. */
export interface AmbientBackdrop {
  /**
   * Paints the whole area (0,0)-(width,height). `timeSeconds` drifts the stars;
   * pass a constant for a still picture (reduced motion).
   */
  draw(g: CanvasRenderingContext2D, width: number, height: number, timeSeconds: number): void;
  /** Frees the cached images. The backdrop rebuilds them if it is drawn again. */
  dispose(): void;
}

const SKY_STOPS: readonly GradientStop[] = [
  [0, UI_COLORS.space1],
  [1, UI_COLORS.space2],
];

/** Opacity of the haze at the centre line of the band. */
const BAND_ALPHA = 0.12;
/** Half the width of the band, as a fraction of the longer side of the screen. */
const BAND_HALF_WIDTH = 0.2;
/** Tiny stars dusted into the band, per 100 x 100 CSS px of band. */
const BAND_STAR_DENSITY = 9;
/** CSS px per second the camera drifts across the star field (very slow). */
const DRIFT_X = 2.2;
const DRIFT_Y = 0.9;

/** sRGB channel (0..255) to linear light, for the luminance check. */
function toLinear(value: number): number {
  const s = value / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/**
 * The brightest the background between the stars can get, as relative luminance
 * (0..1): the haze at the centre of the band over the lighter stage colour. A
 * test keeps it under BACKDROP_LIMITS.thin.
 */
export function ambientPeakLuminance(): number {
  const base = parseColor(UI_COLORS.space2);
  const haze = parseColor(WORLD_COLORS.milkyWay);
  const mix = (a: number, b: number): number => a * (1 - BAND_ALPHA) + b * BAND_ALPHA;
  return (
    0.2126 * toLinear(mix(base.r, haze.r)) +
    0.7152 * toLinear(mix(base.g, haze.g)) +
    0.0722 * toLinear(mix(base.b, haze.b))
  );
}

/** Current pixel scale of a context (its transform), for the starfield's tiles. */
function pixelScale(g: CanvasRenderingContext2D): number {
  if (typeof g.getTransform !== 'function') return 1;
  const matrix = g.getTransform();
  const scale = Math.hypot(matrix.a, matrix.b);
  return scale > 0 && Number.isFinite(scale) ? scale : 1;
}

/**
 * Paints the Milky Way band for an area of the given size: a soft haze across the
 * diagonal, uneven along its length, with a dusting of very faint tiny stars.
 */
function createBand(width: number, height: number, seed: number): HTMLCanvasElement {
  const rng = createRng(seed);
  const haze = parseColor(WORLD_COLORS.milkyWay);
  // Painted at a quarter of the size and stretched: the haze is soft anyway.
  const shrink = 0.25;
  const columns = Math.max(2, Math.round(width * shrink));
  const rows = Math.max(2, Math.round(height * shrink));
  const reach = Math.max(width, height);
  // The band runs from the lower left to the upper right.
  const angle = -0.62;
  const nx = -Math.sin(angle);
  const ny = Math.cos(angle);
  const cx = width * 0.5;
  const cy = height * 0.55;
  // A few slow waves along the band make it uneven, as the real one is.
  const waves = [rng.range(0, TAU), rng.range(0, TAU), rng.range(0, TAU)];

  const hazeImage = makeCanvas(columns, rows, (g) => {
    const image = g.createImageData(columns, rows);
    const data = image.data;
    const noise = createRng(seed + 1);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const x = (column + 0.5) / shrink;
        const y = (row + 0.5) / shrink;
        const across = ((x - cx) * nx + (y - cy) * ny) / (reach * BAND_HALF_WIDTH);
        const along = ((x - cx) * ny - (y - cy) * nx) / reach;
        const lumpy =
          0.62 +
          0.2 * Math.sin(along * 7.1 + (waves[0] as number)) +
          0.12 * Math.sin(along * 15.3 + (waves[1] as number)) +
          0.06 * Math.sin(along * 31 + (waves[2] as number));
        const falloff = Math.exp(-2.6 * across * across);
        const alpha = BAND_ALPHA * falloff * Math.min(1, Math.max(0, lumpy));
        const index = (row * columns + column) * 4;
        data[index] = haze.r;
        data[index + 1] = haze.g;
        data[index + 2] = haze.b;
        // Dithering hides the faint stripes of very dark gradients.
        data[index + 3] = Math.max(0, Math.min(255, Math.round(alpha * 255 + noise.next() - 0.5)));
      }
    }
    g.putImageData(image, 0, 0);
  });

  return makeCanvas(
    width,
    height,
    (g) => {
      g.imageSmoothingEnabled = true;
      g.drawImage(hazeImage, 0, 0, width, height);
      // The dust of countless faint stars that makes the band look like stars, not fog.
      const bandArea = width * height * BAND_HALF_WIDTH * 1.6;
      const count = Math.round((bandArea / 10000) * BAND_STAR_DENSITY);
      g.fillStyle = WORLD_COLORS.starCool;
      for (let i = 0; i < count; i++) {
        const along = rng.range(-0.8, 0.8) * reach;
        // Gaussian-ish spread across the band.
        const across = (rng.next() + rng.next() + rng.next() - 1.5) * reach * BAND_HALF_WIDTH * 0.9;
        const x = cx + along * ny + across * nx;
        const y = cy - along * nx + across * ny;
        if (x < 0 || y < 0 || x > width || y > height) continue;
        g.globalAlpha = rng.range(0.08, 0.32);
        g.fillRect(x, y, 0.6, 0.6);
      }
      g.globalAlpha = 1;
    },
    2,
  );
}

/**
 * Creates the ambient background. Nothing is painted until the first draw, so it
 * is safe to create at start-up.
 */
export function createAmbientBackdrop(options: { seed: number }): AmbientBackdrop {
  let starfield: Starfield | null = null;
  let band: HTMLCanvasElement | null = null;
  let bandWidth = 0;
  let bandHeight = 0;
  const viewport = {
    width: 0,
    height: 0,
    dpr: 1,
    safe: { x: 0, y: 0, width: 0, height: 0 },
  };
  const starOptions: StarfieldDrawOptions = { twinkle: true, alpha: 0.9 };
  let lastTime = Number.NaN;

  return {
    draw(g, width, height, timeSeconds) {
      if (!(width > 0 && height > 0)) return;
      if (starfield === null) {
        starfield = createStarfield({
          seed: options.seed,
          layers: 4,
          density: 1.25,
          tints: [WORLD_COLORS.starCool, WORLD_COLORS.starWarm, UI_COLORS.text1],
        });
      }
      if (band === null || bandWidth !== width || bandHeight !== height) {
        band = createBand(width, height, options.seed + 3);
        bandWidth = width;
        bandHeight = height;
      }

      g.fillStyle = cachedLinearGradient(g, 'ambient-sky', 0, 0, 0, height, SKY_STOPS);
      g.fillRect(0, 0, width, height);
      g.drawImage(band, 0, 0, width, height);

      viewport.width = width;
      viewport.height = height;
      viewport.dpr = pixelScale(g);
      viewport.safe.width = width;
      viewport.safe.height = height;
      // A still picture (reduced motion) keeps the same time: no twinkle either.
      starOptions.twinkle = timeSeconds !== lastTime;
      lastTime = timeSeconds;
      starfield.draw(
        g,
        viewport,
        timeSeconds * DRIFT_X,
        timeSeconds * DRIFT_Y,
        timeSeconds,
        starOptions,
      );
    },

    dispose() {
      starfield?.dispose();
      band = null;
      bandWidth = 0;
      bandHeight = 0;
    },
  };
}
