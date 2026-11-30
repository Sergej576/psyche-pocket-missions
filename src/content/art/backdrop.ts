/**
 * The deep-space background drawn behind every game and menu.
 *
 * Two layers:
 *  1. The SKY: a vertical gradient between the two stage colours of the theme with
 *     three very soft nebula clouds in it. It is painted once, pixel by pixel,
 *     into a small image and then stretched over the screen with a single
 *     drawImage() call per frame.
 *  2. The engine's parallax STARFIELD on top.
 *
 * Why paint the sky by hand instead of using canvas gradients? Very dark, very
 * smooth gradients show "banding": faint stripes where the colour steps from one
 * of its 256 levels to the next. Here every pixel is computed with fractions and
 * then rounded with a pinch of random noise (dithering), which hides the steps.
 *
 * Both layers are built on the first draw and follow from the seed alone: the
 * same seed always gives the same sky.
 */

import { UI_COLORS, WORLD_COLORS } from '@/content/theme';
import { mix, parseColor, type Rgba } from '@/engine/color';
import { cachedLinearGradient, type GradientStop } from '@/engine/draw';
import { clamp01 } from '@/engine/math';
import { createRng } from '@/engine/rng';
import { makeCanvas } from '@/engine/sprites';
import { createStarfield, type Starfield } from '@/engine/starfield';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Colour mood of a backdrop. */
export type BackdropTint = 'violet' | 'warm' | 'cool';

/** Settings for createSpaceBackdrop(). */
export interface SpaceBackdropOptions {
  /** Picks the sky: the same seed always gives the same clouds and stars. */
  seed: number;
  /** Colour mood of the nebula clouds and stars. Default 'violet'. */
  tint?: BackdropTint;
}

/** Per-frame settings for SpaceBackdrop.draw(). Keep the object in a constant. */
export interface SpaceBackdropDrawOptions {
  /** Let the brightest stars pulse slowly. Default false; leave it off for reduced motion. */
  twinkle?: boolean;
  /**
   * 0 (default) draws the sky at full strength; 1 leaves only the plain gradient.
   * Use values in between to calm the background behind text or a dialog.
   */
  dim?: number;
}

/** A pre-rendered space background. Create one with createSpaceBackdrop(). */
export interface SpaceBackdrop {
  /**
   * Paints the background over (0, 0)-(width, height), in CSS px. It also paints
   * a little beyond those edges, so that screen shake never shows an empty strip;
   * clip first if it must stay inside a box.
   *
   * `scrollX` / `scrollY` are the camera position in CSS px: the stars slide the
   * opposite way, each layer at its own fraction of that speed. The nebula clouds
   * are so far away that they stay put. `timeSeconds` drives the twinkle.
   */
  draw(
    g: CanvasRenderingContext2D,
    width: number,
    height: number,
    scrollX: number,
    scrollY: number,
    timeSeconds: number,
    options?: SpaceBackdropDrawOptions,
  ): void;
  /**
   * Releases the cached images. Call it when leaving a game; drawing again simply
   * rebuilds them.
   */
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Colours per tint
// ---------------------------------------------------------------------------

interface TintColors {
  /** Pairs of colours; every cloud blends between the two colours of one pair. */
  clouds: readonly (readonly [string, string])[];
  stars: readonly string[];
}

const TINTS: Record<BackdropTint, TintColors> = {
  violet: {
    clouds: [
      [WORLD_COLORS.nebulaA, WORLD_COLORS.nebulaB],
      [WORLD_COLORS.nebulaB, mix(WORLD_COLORS.nebulaA, UI_COLORS.surface3, 0.5)],
      [WORLD_COLORS.nebulaA, mix(WORLD_COLORS.nebulaA, UI_COLORS.info, 0.18)],
    ],
    stars: [UI_COLORS.text1, WORLD_COLORS.starCool, WORLD_COLORS.starWarm],
  },
  warm: {
    clouds: [
      [WORLD_COLORS.nebulaB, mix(WORLD_COLORS.nebulaPlum, UI_COLORS.space2, 0.55)],
      [mix(WORLD_COLORS.sunEdge, UI_COLORS.space2, 0.84), WORLD_COLORS.nebulaB],
      [WORLD_COLORS.nebulaA, WORLD_COLORS.nebulaB],
    ],
    stars: [UI_COLORS.text1, WORLD_COLORS.starWarm, WORLD_COLORS.starWarm, WORLD_COLORS.sun],
  },
  cool: {
    clouds: [
      [mix(WORLD_COLORS.nebulaA, WORLD_COLORS.earth, 0.32), WORLD_COLORS.nebulaA],
      [mix(WORLD_COLORS.nebulaA, UI_COLORS.info, 0.25), mix(UI_COLORS.good, UI_COLORS.space2, 0.8)],
      [WORLD_COLORS.nebulaA, mix(WORLD_COLORS.nebulaA, WORLD_COLORS.solarCell, 0.5)],
    ],
    stars: [UI_COLORS.text1, WORLD_COLORS.starCool, WORLD_COLORS.starCool, WORLD_COLORS.radio],
  },
};

const SKY_TOP = parseColor(UI_COLORS.space1);
const SKY_BOTTOM = parseColor(UI_COLORS.space2);
const SKY_STOPS: readonly GradientStop[] = [
  [0, UI_COLORS.space1],
  [1, UI_COLORS.space2],
];

// ---------------------------------------------------------------------------
// The sky image
// ---------------------------------------------------------------------------

const CLOUD_COUNT = 3;
/** Longest side of the sky image in pixels. The sky is blurry, so a small image is enough. */
const SKY_IMAGE_SIDE = 448;
/** A cloud's texture is smooth noise on a grid of this many cells per side. */
const NOISE_CELLS = 5;
/** Painted this far (CSS px) beyond every edge, like the starfield, for screen shake. */
const OVERSCAN = 32;
/** The image is repainted only when the shape of the screen changes by more than this fraction. */
const ASPECT_TOLERANCE = 0.02;

interface Cloud {
  first: Rgba;
  second: Rgba;
  /** Centre as a fraction of the screen width and height. */
  u: number;
  v: number;
  /** Height relative to the screen size, and width relative to the height. */
  size: number;
  aspect: number;
  /** Cosine and sine of the angle by which the cloud is turned. */
  cos: number;
  sin: number;
  /** Opacity at the densest point. */
  strength: number;
  /** Random grids for the cloud's density (coarse and fine) and for its colour. */
  density: Float32Array;
  detail: Float32Array;
  hue: Float32Array;
}

/** Smoothly interpolated random values on a small grid ("value noise"), 0..1. */
function sampleNoise(grid: Float32Array, cells: number, x: number, y: number): number {
  const side = cells + 1;
  const cellX = Math.max(0, Math.min(cells - 1, Math.floor(x)));
  const cellY = Math.max(0, Math.min(cells - 1, Math.floor(y)));
  const fx = x - cellX;
  const fy = y - cellY;
  // The S-curve hides the grid: values blend without visible creases.
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = grid[cellY * side + cellX] as number;
  const b = grid[cellY * side + cellX + 1] as number;
  const c = grid[(cellY + 1) * side + cellX] as number;
  const d = grid[(cellY + 1) * side + cellX + 1] as number;
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function randomGrid(next: () => number, cells: number): Float32Array {
  const grid = new Float32Array((cells + 1) * (cells + 1));
  for (let i = 0; i < grid.length; i++) grid[i] = next();
  return grid;
}

/** Lays out the clouds of a sky. Depends on the seed only, not on the screen size. */
function makeClouds(seed: number, colors: TintColors): Cloud[] {
  const rng = createRng(seed).fork('backdrop-clouds');
  const clouds: Cloud[] = [];
  for (let i = 0; i < CLOUD_COUNT; i++) {
    const pair = colors.clouds[i % colors.clouds.length] as readonly [string, string];
    const turn = rng.range(-0.6, 0.6);
    clouds.push({
      first: parseColor(pair[0]),
      second: parseColor(pair[1]),
      // One cloud per third of the height, so they never pile up in one corner.
      u: rng.range(0.1, 0.9),
      v: (i + rng.range(0.2, 0.8)) / CLOUD_COUNT,
      size: rng.range(0.75, 1.15),
      aspect: rng.range(1.2, 1.8),
      cos: Math.cos(turn),
      sin: Math.sin(turn),
      strength: rng.range(0.5, 0.72),
      density: randomGrid(rng.next, NOISE_CELLS),
      detail: randomGrid(rng.next, NOISE_CELLS * 2),
      hue: randomGrid(rng.next, NOISE_CELLS),
    });
  }
  return clouds;
}

/**
 * Paints the sky for a screen of the given shape: the gradient with the clouds
 * blended in, every pixel rounded with a little random noise against banding.
 */
function renderSky(
  width: number,
  height: number,
  clouds: readonly Cloud[],
  seed: number,
): HTMLCanvasElement {
  const shrink = Math.min(1, SKY_IMAGE_SIDE / Math.max(width, height));
  const columns = Math.max(2, Math.round(width * shrink));
  const rows = Math.max(2, Math.round(height * shrink));
  const noise = createRng(seed).fork('backdrop-dither');
  // Clouds are sized from the screen area, so they look alike in portrait and landscape.
  const base = Math.sqrt(width * height);

  return makeCanvas(columns, rows, (g) => {
    const image = g.createImageData(columns, rows);
    const data = image.data;
    for (let row = 0; row < rows; row++) {
      const v = (row + 0.5) / rows;
      const y = v * height;
      const skyR = SKY_TOP.r + (SKY_BOTTOM.r - SKY_TOP.r) * v;
      const skyG = SKY_TOP.g + (SKY_BOTTOM.g - SKY_TOP.g) * v;
      const skyB = SKY_TOP.b + (SKY_BOTTOM.b - SKY_TOP.b) * v;
      for (let column = 0; column < columns; column++) {
        const x = ((column + 0.5) / columns) * width;
        let red = skyR;
        let green = skyG;
        let blue = skyB;
        for (let i = 0; i < clouds.length; i++) {
          const cloud = clouds[i] as Cloud;
          const halfHeight = (base * cloud.size) / 2;
          const dx = x - cloud.u * width;
          const dy = y - cloud.v * height;
          // Position inside the cloud's own turned ellipse: -1..1 both ways.
          const along = (dx * cloud.cos + dy * cloud.sin) / (halfHeight * cloud.aspect);
          const across = (-dx * cloud.sin + dy * cloud.cos) / halfHeight;
          const distanceSq = along * along + across * across;
          if (distanceSq >= 1) continue;
          // Dense in the middle, fading to nothing at the rim of the ellipse.
          const falloff = (1 - distanceSq) * (1 - distanceSq);
          const gx = (along * 0.5 + 0.5) * NOISE_CELLS;
          const gy = (across * 0.5 + 0.5) * NOISE_CELLS;
          const texture =
            0.66 * sampleNoise(cloud.density, NOISE_CELLS, gx, gy) +
            0.34 * sampleNoise(cloud.detail, NOISE_CELLS * 2, gx * 2, gy * 2);
          const cover = falloff * (0.25 + 0.75 * texture) * cloud.strength;
          const blend = sampleNoise(cloud.hue, NOISE_CELLS, gx, gy);
          red += (cloud.first.r + (cloud.second.r - cloud.first.r) * blend - red) * cover;
          green += (cloud.first.g + (cloud.second.g - cloud.first.g) * blend - green) * cover;
          blue += (cloud.first.b + (cloud.second.b - cloud.first.b) * blend - blue) * cover;
        }
        // Dithering: the same small random offset for all three channels.
        const grain = noise.next() - 0.5;
        const index = (row * columns + column) * 4;
        data[index] = red + grain;
        data[index + 1] = green + grain;
        data[index + 2] = blue + grain;
        data[index + 3] = 255;
      }
    }
    g.putImageData(image, 0, 0);
  });
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
  // Shrinking a canvas frees its pixel memory at once, which matters on phones.
  canvas.width = 0;
  canvas.height = 0;
}

// ---------------------------------------------------------------------------
// The backdrop
// ---------------------------------------------------------------------------

/** How many device pixels one drawing unit covers right now (the canvas scale). */
function pixelScale(g: CanvasRenderingContext2D): number {
  if (typeof g.getTransform !== 'function') return 1;
  const matrix = g.getTransform();
  const scale = Math.hypot(matrix.a, matrix.b);
  return scale > 0 && Number.isFinite(scale) ? scale : 1;
}

/**
 * Creates a deep-space background. Nothing is painted until the first draw(), so
 * this is cheap and needs no canvas.
 *
 * Use one backdrop per view: the sky image is painted for the shape of the area
 * it is drawn into (a few milliseconds, once), and painted again only when that
 * shape changes, for example when the phone is turned.
 */
export function createSpaceBackdrop(options: SpaceBackdropOptions): SpaceBackdrop {
  const colors = TINTS[options.tint ?? 'violet'];
  const starfield: Starfield = createStarfield({
    seed: options.seed,
    layers: 3,
    tints: colors.stars,
  });
  const clouds = makeClouds(options.seed, colors);

  let sky: HTMLCanvasElement | null = null;
  /** Width divided by height of the screen the sky image was painted for. */
  let skyAspect = 0;

  // Reused every frame: the starfield wants a viewport and an options object.
  const viewport = { width: 0, height: 0, dpr: 1, safe: { x: 0, y: 0, width: 0, height: 0 } };
  const starOptions = { twinkle: false, alpha: 1 };
  let measuredFor: HTMLCanvasElement | null = null;
  let measuredCanvasWidth = -1;
  let measuredCanvasHeight = -1;

  return {
    draw(g, width, height, scrollX, scrollY, timeSeconds, drawOptions) {
      if (!(width > 0) || !(height > 0)) return;
      const strength = 1 - clamp01(drawOptions?.dim ?? 0);

      // A dimmed sky is the plain gradient with the sky image faded in over it.
      if (strength < 1) {
        g.fillStyle = cachedLinearGradient(g, 'art-backdrop-sky', 0, 0, 0, height, SKY_STOPS);
        g.fillRect(-OVERSCAN, -OVERSCAN, width + 2 * OVERSCAN, height + 2 * OVERSCAN);
        if (!(strength > 0)) return;
      }

      const aspect = width / height;
      if (sky === null || Math.abs(aspect - skyAspect) > skyAspect * ASPECT_TOLERANCE) {
        if (sky !== null) releaseCanvas(sky);
        sky = renderSky(width, height, clouds, options.seed);
        skyAspect = aspect;
      }
      const previousAlpha = g.globalAlpha;
      g.globalAlpha = previousAlpha * strength;
      g.drawImage(sky, -OVERSCAN, -OVERSCAN, width + 2 * OVERSCAN, height + 2 * OVERSCAN);
      g.globalAlpha = previousAlpha;

      // The starfield needs the pixel density. Measuring it creates a small object,
      // so it is only done again when the canvas or the size has changed.
      const canvas = g.canvas;
      if (
        canvas !== measuredFor ||
        canvas.width !== measuredCanvasWidth ||
        canvas.height !== measuredCanvasHeight ||
        viewport.width !== width ||
        viewport.height !== height
      ) {
        measuredFor = canvas;
        measuredCanvasWidth = canvas.width;
        measuredCanvasHeight = canvas.height;
        viewport.dpr = pixelScale(g);
        viewport.width = width;
        viewport.height = height;
        viewport.safe.width = width;
        viewport.safe.height = height;
      }
      starOptions.twinkle = drawOptions?.twinkle === true;
      starOptions.alpha = strength;
      starfield.draw(
        g,
        viewport,
        Number.isFinite(scrollX) ? scrollX : 0,
        Number.isFinite(scrollY) ? scrollY : 0,
        timeSeconds,
        starOptions,
      );
    },

    dispose() {
      starfield.dispose();
      if (sky !== null) releaseCanvas(sky);
      sky = null;
      measuredFor = null;
    },
  };
}
