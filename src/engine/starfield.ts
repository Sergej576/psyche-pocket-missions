/**
 * A scrolling star background with depth.
 *
 * Drawing hundreds of stars one by one every frame would be wasteful. Instead each
 * depth layer is painted ONCE into a small square tile, and a frame just repeats
 * the tiles across the screen: a handful of image copies however many stars there
 * are. Distant layers scroll more slowly than near ones (parallax), which is what
 * gives the feeling of depth.
 *
 * The brightest stars are drawn individually on top. They are the ones the eye
 * would recognise if they came round again, so each of them repeats at its own
 * distance, and they can twinkle.
 *
 * The same seed always gives exactly the same sky.
 */

import type { Viewport } from './api';
import { parseColor, rgba } from './color';
import { TAU } from './math';
import { createRng } from './rng';
import { makeCanvas } from './sprites';

/** Settings for createStarfield(). */
export interface StarfieldOptions {
  /** Picks the sky: the same seed always gives the same stars. */
  seed: number;
  /** Number of depth layers, 1 to 6. Default 3. */
  layers?: number;
  /** Multiplier for the number of stars: 1 (default) is normal, 0.5 half as many. At most 4. */
  density?: number;
  /**
   * Star colours to choose from, as hex or rgb() strings (anything parseColor()
   * accepts). Default: white with faint blue and warm tints.
   */
  tints?: readonly string[];
}

/**
 * Per-frame settings for Starfield.draw(). Keep the object in a constant instead
 * of writing a new literal every frame.
 */
export interface StarfieldDrawOptions {
  /** Let the bright stars slowly pulse. Default false; leave it off for reduced motion. */
  twinkle?: boolean;
  /** Opacity of the whole sky, 0..1 (multiplied with the context's globalAlpha). Default 1. */
  alpha?: number;
}

/** A pre-rendered star background. Create one with createStarfield(). */
export interface Starfield {
  /**
   * Draws the sky over the whole viewport. Paint the background colour first: the
   * starfield only adds the stars.
   *
   * `offsetX` / `offsetY` are the camera position in CSS px; the stars slide the
   * opposite way, each layer at its own fraction of that speed. Any value works,
   * negative or huge. `timeSeconds` drives the twinkle and should be game time.
   */
  draw(
    g: CanvasRenderingContext2D,
    viewport: Viewport,
    offsetX: number,
    offsetY: number,
    timeSeconds: number,
    options?: StarfieldDrawOptions,
  ): void;
  /**
   * Releases the tile images (several megabytes). Call it when leaving a game.
   * Drawing again simply rebuilds them, so calling this is never dangerous.
   */
  dispose(): void;
}

/** Side of the middle layer's tile in CSS px. */
const TILE_SIZE = 384;
/**
 * Each layer's tile is this much larger than the tile of the layer behind it.
 * Every layer then repeats at its own distance, so the layers never line up the
 * same way twice on one screen: the sky as a whole does not visibly repeat,
 * although each tile is small. A multiple of 32 keeps the tiles on whole screen
 * pixels at all common screen densities.
 */
const TILE_SIZE_STEP = 32;
/** Images are never rendered above this pixel density: beyond it only the memory use grows. */
const MAX_IMAGE_SCALE = 2;
/**
 * Stars keep this far (in CSS px) from the tile edges. With nothing ever painted
 * on an edge, neighbouring tiles cannot show a seam, whatever the scroll position
 * or the screen density.
 */
const TILE_EDGE_MARGIN = 3;
/**
 * The sky is drawn this far (in CSS px) beyond every screen edge, so that screen
 * shake does not reveal an empty strip.
 */
const OVERSCAN = 32;

const DEFAULT_LAYERS = 3;
const MAX_LAYERS = 6;
const MAX_DENSITY = 4;
const DEFAULT_TINTS: readonly string[] = ['#ffffff', '#dbe6ff', '#fff1d6'];

/**
 * The nearest layer scrolls at this fraction of the camera speed, and each layer
 * behind it at half the speed of the one in front.
 */
const NEAREST_PARALLAX = 0.4;
/**
 * Stars of the farthest layer on a TILE_SIZE square. Each nearer layer has
 * STAR_COUNT_FALLOFF times as many as the layer behind it.
 */
const FAR_STAR_COUNT = 70;
const STAR_COUNT_FALLOFF = 0.55;
/**
 * Every tile star has a soft glow GLOW_SCALE times its own radius, which starts
 * at GLOW_ALPHA times the star's brightness and fades to nothing.
 */
const GLOW_SCALE = 3;
const GLOW_ALPHA = 0.4;

/** Number of individually drawn bright stars at density 1. A phone shows about a quarter. */
const BRIGHT_STAR_COUNT = 48;
/**
 * A bright star comes round again after this distance plus a random share of the
 * spread (in CSS px, chosen per star and per axis). No two stars wrap around
 * together, so the group never reappears as a recognisable pattern, not even on
 * a wide desktop screen.
 */
const BRIGHT_MIN_PERIOD = 1024;
const BRIGHT_PERIOD_SPREAD = 512;
const BRIGHT_SPRITE_SIZE = 32;
/** Drawn size range of a bright star in CSS px, glow included. Most are near the small end. */
const BRIGHT_MIN_SIZE = 10;
const BRIGHT_MAX_SIZE = 26;
/** How far outside the screen a bright star is still drawn: overscan plus its own radius. */
const BRIGHT_MARGIN = OVERSCAN + BRIGHT_MAX_SIZE / 2;
/** A twinkling star dims by up to this fraction of its brightness. */
const TWINKLE_DEPTH = 0.3;

interface Layer {
  /** Side of this layer's tile in CSS px. */
  size: number;
  /** Scroll speed relative to the camera: small for distant layers. */
  parallax: number;
  starCount: number;
  minRadius: number;
  maxRadius: number;
  minAlpha: number;
  maxAlpha: number;
  /** The pre-rendered tile, or null until first drawn and after dispose(). */
  tile: HTMLCanvasElement | null;
}

interface BrightStar {
  /** How far apart the copies of this star are, in CSS px. */
  periodX: number;
  periodY: number;
  /** Position inside its own repeating rectangle. */
  x: number;
  y: number;
  /** Drawn diameter in CSS px, including the glow. */
  size: number;
  /** Index into the tint list (and into the matching sprites). */
  tint: number;
  parallax: number;
  alpha: number;
  /** Twinkle speed in radians per second and starting point in the cycle. */
  twinkleSpeed: number;
  twinklePhase: number;
}

/** Remainder that is never negative, so scrolling left wraps the same way as scrolling right. */
function positiveModulo(value: number, period: number): number {
  const remainder = value % period;
  return remainder < 0 ? remainder + period : remainder;
}

function between(random: number, min: number, max: number): number {
  return min + (max - min) * random;
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function isPositiveFinite(value: number): boolean {
  return value > 0 && Number.isFinite(value);
}

/**
 * The pixel density at which to render the images for a screen of density `dpr`.
 *
 * At the density of the screen, drawing a tile is a plain copy of pixels: as
 * sharp as it gets, and the cheapest thing a canvas can do. The density is
 * rounded to the nearest step at which every tile measures a whole number of
 * pixels (all tile sizes are multiples of TILE_SIZE_STEP), which is never more
 * than 2 % off. Common densities such as 1.5, the low graphics quality on phones,
 * are met exactly.
 */
function imageScale(dpr: number): number {
  if (!(dpr > 1)) return 1;
  const wholePixelStep = Math.round(dpr * TILE_SIZE_STEP) / TILE_SIZE_STEP;
  return Math.min(wholePixelStep, MAX_IMAGE_SCALE);
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
  // Shrinking a canvas frees its pixel memory at once instead of at some later
  // garbage collection, which matters on phones.
  canvas.width = 0;
  canvas.height = 0;
}

/** Paints one star of a tile: a soft glow that fades to nothing, with the solid star on top. */
function paintStar(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  tint: string,
  alpha: number,
): void {
  const glowRadius = radius * GLOW_SCALE;
  const glow = g.createRadialGradient(x, y, 0, x, y, glowRadius);
  glow.addColorStop(0, rgba(tint, alpha * GLOW_ALPHA));
  glow.addColorStop(1, rgba(tint, 0));
  g.fillStyle = glow;
  g.beginPath();
  g.arc(x, y, glowRadius, 0, TAU);
  g.fill();

  g.fillStyle = rgba(tint, alpha);
  g.beginPath();
  g.arc(x, y, radius, 0, TAU);
  g.fill();
}

/** Paints the image shared by all bright stars of one tint: a white core inside a tinted glow. */
function renderBrightStar(tint: string, scale: number): HTMLCanvasElement {
  const centre = BRIGHT_SPRITE_SIZE / 2;
  return makeCanvas(
    BRIGHT_SPRITE_SIZE,
    BRIGHT_SPRITE_SIZE,
    (g) => {
      const glow = g.createRadialGradient(centre, centre, 0, centre, centre, centre);
      glow.addColorStop(0, rgba('#ffffff', 1));
      glow.addColorStop(0.1, rgba('#ffffff', 1));
      glow.addColorStop(0.22, rgba(tint, 0.5));
      glow.addColorStop(0.5, rgba(tint, 0.12));
      glow.addColorStop(1, rgba(tint, 0));
      g.fillStyle = glow;
      g.fillRect(0, 0, BRIGHT_SPRITE_SIZE, BRIGHT_SPRITE_SIZE);
    },
    scale,
  );
}

class TiledStarfield implements Starfield {
  private readonly seed: number;
  private readonly tints: readonly string[];
  private readonly layers: Layer[] = [];
  private readonly brightStars: BrightStar[] = [];
  /** One sprite per tint; empty until first drawn and after dispose(). */
  private readonly brightSprites: HTMLCanvasElement[] = [];
  /** Pixel density the images were rendered at; 0 means nothing is built. */
  private builtScale = 0;

  constructor(options: StarfieldOptions) {
    this.seed = options.seed;
    const tints = options.tints !== undefined && options.tints.length > 0 ? options.tints : null;
    this.tints = tints === null ? DEFAULT_TINTS : [...tints];
    // Fail here, where the mistake was made, rather than inside the first frame.
    for (const tint of this.tints) parseColor(tint);

    const wantedLayers = finiteOr(options.layers ?? DEFAULT_LAYERS, DEFAULT_LAYERS);
    const layerCount = Math.min(MAX_LAYERS, Math.max(1, Math.floor(wantedLayers)));
    const density = Math.min(MAX_DENSITY, Math.max(0, finiteOr(options.density ?? 1, 1)));
    const middleLayer = Math.floor((layerCount - 1) / 2);

    for (let i = 0; i < layerCount; i++) {
      // 0 for the farthest layer up to 1 for the nearest.
      const depth = layerCount === 1 ? 1 : i / (layerCount - 1);
      const size = TILE_SIZE + TILE_SIZE_STEP * (i - middleLayer);
      // Larger tiles get more stars, so the sky is equally dense everywhere.
      const area = (size * size) / (TILE_SIZE * TILE_SIZE);
      this.layers.push({
        size,
        parallax: NEAREST_PARALLAX / 2 ** (layerCount - 1 - i),
        starCount: Math.round(FAR_STAR_COUNT * density * STAR_COUNT_FALLOFF ** i * area),
        // Tiles carry the faint and medium stars only: a star bright enough to be
        // recognised would give the repetition away.
        minRadius: 0.4 + 0.15 * depth,
        maxRadius: 0.65 + 0.4 * depth,
        minAlpha: 0.25 + 0.2 * depth,
        maxAlpha: 0.55 + 0.3 * depth,
        tile: null,
      });
    }

    const rng = createRng(this.seed).fork('starfield-bright');
    const brightCount = Math.round(BRIGHT_STAR_COUNT * density);
    for (let i = 0; i < brightCount; i++) {
      const periodX = Math.round(BRIGHT_MIN_PERIOD + BRIGHT_PERIOD_SPREAD * rng.next());
      const periodY = Math.round(BRIGHT_MIN_PERIOD + BRIGHT_PERIOD_SPREAD * rng.next());
      this.brightStars.push({
        periodX,
        periodY,
        x: rng.next() * periodX,
        y: rng.next() * periodY,
        // Squaring the random number makes large stars rare, as in a real sky.
        size: between(rng.next() ** 2, BRIGHT_MIN_SIZE, BRIGHT_MAX_SIZE),
        tint: Math.floor(rng.next() * this.tints.length),
        parallax: between(rng.next(), NEAREST_PARALLAX / 4, NEAREST_PARALLAX),
        alpha: between(rng.next(), 0.85, 1),
        twinkleSpeed: between(rng.next(), 0.7, 2.2),
        twinklePhase: rng.next() * TAU,
      });
    }
  }

  draw(
    g: CanvasRenderingContext2D,
    viewport: Viewport,
    offsetX: number,
    offsetY: number,
    timeSeconds: number,
    options?: StarfieldDrawOptions,
  ): void {
    const alpha = options?.alpha ?? 1;
    const width = viewport.width;
    const height = viewport.height;
    // Also stops at an infinite size, which would keep the loops below running for ever.
    if (!(alpha > 0) || !isPositiveFinite(width) || !isPositiveFinite(height)) return;

    // The images match the density of the screen. A change of density (the
    // graphics-quality setting) rebuilds them once.
    const scale = imageScale(viewport.dpr);
    if (scale !== this.builtScale) this.build(scale);

    const scrollX = finiteOr(offsetX, 0);
    const scrollY = finiteOr(offsetY, 0);
    const dpr = isPositiveFinite(viewport.dpr) ? viewport.dpr : 1;
    const previousAlpha = g.globalAlpha;
    const skyAlpha = previousAlpha * Math.min(1, alpha);
    const right = width + OVERSCAN;
    const bottom = height + OVERSCAN;

    // Everything is placed on whole screen pixels. That keeps tiny stars crisp
    // instead of smearing them across two pixels, and stops them from shimmering
    // while the sky scrolls.
    g.globalAlpha = skyAlpha;
    const layers = this.layers;
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i] as Layer;
      const tile = layer.tile;
      if (tile === null) continue;
      const size = layer.size;
      // Left/top edge of the first tile: at or just before the overscan border.
      const startX = -OVERSCAN - positiveModulo(scrollX * layer.parallax - OVERSCAN, size);
      const startY = -OVERSCAN - positiveModulo(scrollY * layer.parallax - OVERSCAN, size);
      for (let y = startY; y < bottom; y += size) {
        const pixelY = Math.round(y * dpr) / dpr;
        for (let x = startX; x < right; x += size) {
          g.drawImage(tile, Math.round(x * dpr) / dpr, pixelY, size, size);
        }
      }
    }

    const twinkle = options?.twinkle === true;
    const stars = this.brightStars;
    const sprites = this.brightSprites;
    const brightRight = width + BRIGHT_MARGIN;
    const brightBottom = height + BRIGHT_MARGIN;
    for (let i = 0; i < stars.length; i++) {
      const star = stars[i] as BrightStar;
      const sprite = sprites[star.tint];
      if (sprite === undefined) continue;

      let brightness = star.alpha;
      if (twinkle) {
        const wave = 0.5 + 0.5 * Math.sin(timeSeconds * star.twinkleSpeed + star.twinklePhase);
        brightness *= 1 - TWINKLE_DEPTH * wave;
      }
      g.globalAlpha = skyAlpha * brightness;

      const size = star.size;
      const half = size / 2;
      // First copy at or just inside the left/top margin; further copies one
      // period apart cover screens larger than the period.
      const periodX = star.periodX;
      const periodY = star.periodY;
      const firstX =
        positiveModulo(star.x - scrollX * star.parallax + BRIGHT_MARGIN, periodX) - BRIGHT_MARGIN;
      const firstY =
        positiveModulo(star.y - scrollY * star.parallax + BRIGHT_MARGIN, periodY) - BRIGHT_MARGIN;
      for (let y = firstY; y < brightBottom; y += periodY) {
        const pixelY = Math.round((y - half) * dpr) / dpr;
        for (let x = firstX; x < brightRight; x += periodX) {
          g.drawImage(sprite, Math.round((x - half) * dpr) / dpr, pixelY, size, size);
        }
      }
    }
    g.globalAlpha = previousAlpha;
  }

  dispose(): void {
    for (const layer of this.layers) {
      if (layer.tile !== null) releaseCanvas(layer.tile);
      layer.tile = null;
    }
    for (const sprite of this.brightSprites) releaseCanvas(sprite);
    this.brightSprites.length = 0;
    this.builtScale = 0;
  }

  private build(scale: number): void {
    this.dispose();
    for (let i = 0; i < this.layers.length; i++) {
      const layer = this.layers[i] as Layer;
      // A layer without stars (density 0) needs no tile and is skipped when drawing.
      if (layer.starCount > 0) layer.tile = this.renderTile(i, layer, scale);
    }
    if (this.brightStars.length > 0) {
      for (const tint of this.tints) this.brightSprites.push(renderBrightStar(tint, scale));
    }
    this.builtScale = scale;
  }

  private renderTile(index: number, layer: Layer, scale: number): HTMLCanvasElement {
    const tints = this.tints;
    const size = layer.size;
    // A fresh stream per layer, derived from the seed alone: rebuilding a tile
    // (after dispose() or a density change) repaints exactly the same stars.
    const rng = createRng(this.seed).fork(`starfield-layer-${index}`);
    return makeCanvas(
      size,
      size,
      (g) => {
        for (let n = 0; n < layer.starCount; n++) {
          const radius = between(rng.next(), layer.minRadius, layer.maxRadius);
          const inset = TILE_EDGE_MARGIN + radius * GLOW_SCALE;
          const x = between(rng.next(), inset, size - inset);
          const y = between(rng.next(), inset, size - inset);
          const alpha = between(rng.next(), layer.minAlpha, layer.maxAlpha);
          const tint = tints[Math.floor(rng.next() * tints.length)] ?? '#ffffff';
          paintStar(g, x, y, radius, tint, alpha);
        }
      },
      scale,
    );
  }
}

/**
 * Creates a star background. Nothing is painted until the first draw(), so this
 * is cheap and needs no DOM.
 */
export function createStarfield(options: StarfieldOptions): Starfield {
  return new TiledStarfield(options);
}
