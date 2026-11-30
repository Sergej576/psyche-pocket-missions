/**
 * Pre-rendered sprites.
 *
 * Soft glows are expensive to draw directly (a radial gradient fill for every
 * glow, every frame) and we never use canvas shadows, which are slower still.
 * Instead a glow is painted ONCE into a small hidden canvas and then stamped
 * wherever it is needed with drawImage(), the fastest call the canvas has.
 */

import { parseColor, rgba } from './color';

/**
 * Creates a hidden canvas of `width` x `height` CSS px and runs `draw` on it once.
 *
 * `scale` multiplies the pixel density (pass 2 for a sprite that stays crisp on
 * high-density screens); `draw` still works in CSS px either way. Stamp the result
 * with `g.drawImage(sprite, x, y, width, height)`.
 *
 * Uses an ordinary canvas element because worker-style canvases are missing from
 * some of our minimum browsers. Needs a DOM, so call it from game code, never at
 * the top level of a module.
 */
export function makeCanvas(
  width: number,
  height: number,
  draw: (g: CanvasRenderingContext2D) => void,
  scale = 1,
): HTMLCanvasElement {
  const density = scale > 0 && Number.isFinite(scale) ? scale : 1;
  const canvas = document.createElement('canvas');
  canvas.width = pixelCount(width * density);
  canvas.height = pixelCount(height * density);
  const g = canvas.getContext('2d');
  if (g === null) {
    throw new Error('makeCanvas: this browser could not create a 2D canvas context.');
  }
  g.scale(density, density);
  draw(g);
  return canvas;
}

/** A canvas side must be a whole number of at least 1 pixel. */
function pixelCount(size: number): number {
  return size >= 1 && Number.isFinite(size) ? Math.ceil(size) : 1;
}

// ---------------------------------------------------------------------------
// Glow sprites
// ---------------------------------------------------------------------------

/**
 * Glow sprites are rendered at one of three radii (in px) and scaled to the size
 * asked for. A glow is a smooth blur, so scaling it is invisible, and having only
 * a few size classes keeps the number of cached sprites small.
 */
const SMALL_GLOW_RADIUS = 16;
const MEDIUM_GLOW_RADIUS = 32;
const LARGE_GLOW_RADIUS = 64;

/** Most glow sprites kept at once. At the largest size that is about 3 MB in total. */
const GLOW_CACHE_LIMIT = 48;

/** How many gradient steps approximate the smooth fall-off of a glow. */
const GLOW_STEPS = 8;

interface GlowEntry {
  color: string;
  spriteRadius: number;
  sprite: HTMLCanvasElement;
  /** Value of `useClock` when this entry was last asked for. */
  lastUsed: number;
}

const glowCache: GlowEntry[] = [];
let useClock = 0;

/** Picks the size class used for a glow of the given radius. */
function spriteRadiusFor(radius: number): number {
  if (radius <= SMALL_GLOW_RADIUS) return SMALL_GLOW_RADIUS;
  if (radius <= MEDIUM_GLOW_RADIUS) return MEDIUM_GLOW_RADIUS;
  return LARGE_GLOW_RADIUS;
}

function renderGlow(color: string, spriteRadius: number): HTMLCanvasElement {
  parseColor(color); // Throws a clear error for an unsupported colour.
  const size = spriteRadius * 2;
  return makeCanvas(size, size, (g) => {
    const gradient = g.createRadialGradient(
      spriteRadius,
      spriteRadius,
      0,
      spriteRadius,
      spriteRadius,
      spriteRadius,
    );
    // Opacity falls off with the square of the distance from the edge: a bright
    // core with a long, faint halo, like a point of light.
    for (let step = 0; step <= GLOW_STEPS; step++) {
      const t = step / GLOW_STEPS;
      gradient.addColorStop(t, rgba(color, (1 - t) ** 2));
    }
    g.fillStyle = gradient;
    g.fillRect(0, 0, size, size);
  });
}

function indexOfLeastRecentlyUsed(): number {
  let oldest = 0;
  for (let i = 1; i < glowCache.length; i++) {
    if ((glowCache[i] as GlowEntry).lastUsed < (glowCache[oldest] as GlowEntry).lastUsed) {
      oldest = i;
    }
  }
  return oldest;
}

/**
 * Returns a soft round glow in the given colour: opaque in the centre and fading
 * to nothing at the edge. Most code should simply call drawGlow().
 *
 * `color` must be a hex or rgb()/rgba() colour, as accepted by parseColor();
 * anything else throws.
 *
 * Sprites are cached by colour and by size class, so asking again is cheap. The
 * cache holds a limited number of sprites and drops the least recently used one
 * when full. Use a small, fixed set of glow colours: a colour that changes every
 * frame would force a new sprite to be painted every frame.
 *
 * The sprite may be larger than `radius`; draw it scaled, as drawGlow() does.
 */
export function glowSprite(color: string, radius: number): HTMLCanvasElement {
  const spriteRadius = spriteRadiusFor(radius);
  for (let i = 0; i < glowCache.length; i++) {
    const entry = glowCache[i] as GlowEntry;
    if (entry.spriteRadius === spriteRadius && entry.color === color) {
      entry.lastUsed = ++useClock;
      return entry.sprite;
    }
  }

  const sprite = renderGlow(color, spriteRadius);
  const entry: GlowEntry = { color, spriteRadius, sprite, lastUsed: ++useClock };
  if (glowCache.length < GLOW_CACHE_LIMIT) glowCache.push(entry);
  else glowCache[indexOfLeastRecentlyUsed()] = entry;
  return sprite;
}

/**
 * Draws a soft glow centred on (x, y) that fades out at `radius` CSS px. `color`
 * must be a hex or rgb()/rgba() colour (see glowSprite).
 *
 * `alpha` (0..1) is multiplied with the context's current globalAlpha. With
 * `additive` true, overlapping glows add up towards white, which suits engines,
 * sparks and stars; leave it false for glows over light backgrounds. The context
 * state is left exactly as it was.
 */
export function drawGlow(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  alpha = 1,
  additive = false,
): void {
  if (!(radius > 0) || !(alpha > 0)) return;
  const sprite = glowSprite(color, radius);
  const size = radius * 2;
  const previousAlpha = g.globalAlpha;
  g.globalAlpha = previousAlpha * Math.min(1, alpha);
  if (additive) {
    const previousOperation = g.globalCompositeOperation;
    g.globalCompositeOperation = 'lighter';
    g.drawImage(sprite, x - radius, y - radius, size, size);
    g.globalCompositeOperation = previousOperation;
  } else {
    g.drawImage(sprite, x - radius, y - radius, size, size);
  }
  g.globalAlpha = previousAlpha;
}

/**
 * Forgets every cached glow sprite so that its memory can be reclaimed, for
 * example when leaving a game. Sprites are simply painted again when next needed.
 */
export function clearSpriteCache(): void {
  glowCache.length = 0;
}
