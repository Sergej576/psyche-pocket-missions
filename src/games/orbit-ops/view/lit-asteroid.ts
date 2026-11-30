/**
 * ORBIT OPS - asteroid Psyche with the season's sunlight (an artist's concept).
 *
 * The shared drawing (drawPsyche) always shows a little more than half of the
 * body lit. This game needs the lit part to SHRINK in the dark season, because
 * that is the visual reason for the whole orbit plan. So the asteroid is first
 * drawn into a small layer canvas of its own, and then an extra night veil is
 * painted over it with 'source-atop', which only touches the asteroid's pixels:
 * everything beyond the season's day/night edge gets darker, leaving a crescent
 * in the darkest season. The night side stays dark violet, never black.
 *
 * The same pass also calms the day side: a soft shade that grows from the point
 * under the Sun towards the edges. The lit ground stays a quiet mid-grey with a
 * gentle fall-off (it reads as a round body, softly lit) instead of a flat bright
 * patch, so the asteroid never outshines the glass panels around the scene.
 *
 * Where a 2D canvas cannot be made (unit tests), the asteroid is drawn directly,
 * without the extra veil and shade.
 */

import { type AsteroidStyle, drawPsyche } from '@/content/art';
import { UI_COLORS, WORLD_COLORS } from '@/content/theme';
import { mix, rgba } from '@/engine/color';
import { clamp01 } from '@/engine/math';

/**
 * Night colour of the veil: a little deeper than drawPsyche's own night side, so
 * the dark season reads at a glance; still lighter than the sky behind it.
 */
const NIGHT = mix(WORLD_COLORS.psycheDark, UI_COLORS.space0, 0.7);
const NIGHT_SOLID = rgba(NIGHT, 0.9);
const NIGHT_CLEAR = rgba(NIGHT, 0);
/**
 * The soft shade of the day side, in the night colour: this much under the Sun,
 * and this much at the far end of its reach.
 */
const SHADE_NEAR = rgba(NIGHT, 0.07);
const SHADE_FAR = rgba(NIGHT, 0.46);
/** Where the shade is lightest (radii from the centre towards the Sun) and how far it reaches. */
const SHADE_CENTRE = 0.5;
const SHADE_INNER = 0.15;
const SHADE_REACH = 1.75;

/**
 * Half-width of the season's soft day/night edge, in radii along the light
 * direction (+1 = the edge facing the Sun).
 */
const SOFT = 0.2;
/** Terminator at full sunlight (= drawPsyche's own) and how far it moves at none. */
const TERMINATOR_FULL = -0.22;
const TERMINATOR_NONE = 0.76;
/** The veil gradient spans this many radii on each side of the centre. */
const SPAN = 1.3;
/** Terminator positions are rounded to steps of 1/QUANT radii, so a few gradients serve all frames. */
const QUANT = 50;
/** The layer is this many radii wide and high (the body with its lumps and a margin). */
const LAYER_RADII = 2.5;
/**
 * The layer is only painted again when the spin or the light direction has moved
 * by more than this (radians). The asteroid turns slowly, so most frames simply
 * stamp the previous picture: painting it is the most expensive part of a frame.
 */
const REDRAW_STEP = 0.012;

/** Where the season's day/night edge crosses the body for a sunlight value (0..1). */
function terminatorFor(sunlight: number): number {
  return TERMINATOR_NONE + (TERMINATOR_FULL - TERMINATOR_NONE) * clamp01(sunlight);
}

/**
 * Draws Psyche lit by a sunlight fraction. One instance per place it is drawn
 * (the scene, a briefing picture, the menu card): each keeps its own layer.
 */
export class LitAsteroid {
  private layer: HTMLCanvasElement | null = null;
  private layerG: CanvasRenderingContext2D | null = null;
  /** False once creating a layer has failed: then the asteroid is drawn directly. */
  private layerPossible = true;
  /** Side of the layer in device pixels, and the density it was made for. */
  private layerPixels = 0;
  private layerDpr = 1;
  /** Gradients by quantized terminator position; they belong to the layer's context. */
  private readonly veils = new Map<number, CanvasGradient>();
  /** The soft shade of the day side (one gradient per layer context). */
  private shadeGradient: CanvasGradient | null = null;
  private readonly style: AsteroidStyle = { spin: 0, lightAngle: Math.PI, tilt: 0 };
  /** What the layer shows now (NaN: nothing yet). */
  private shownSpin = Number.NaN;
  private shownLight = Number.NaN;
  private shownVeil = Number.NaN;
  private shownTilt = Number.NaN;

  /**
   * Draws the asteroid centred on (x, y).
   *
   * @param radius     half-length of the long axis in CSS px (as in drawPsyche)
   * @param spin       rotation phase in radians
   * @param lightAngle direction the sunlight comes FROM (canvas angle)
   * @param sunlight   0 (dark) .. 1 (fully lit season)
   * @param dpr        pixel density of the target canvas
   */
  draw(
    g: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    spin: number,
    lightAngle: number,
    sunlight: number,
    tilt: number,
    dpr: number,
  ): void {
    if (!(radius > 0)) return;
    const style = this.style;
    style.spin = spin;
    style.lightAngle = lightAngle;
    style.tilt = tilt;

    const lg = this.prepareLayer(radius, dpr);
    const layer = this.layer;
    if (lg === null || layer === null) {
      drawPsyche(g, x, y, radius, style);
      return;
    }
    const side = this.layerPixels / this.layerDpr;
    const half = side / 2;
    const key = Math.round(terminatorFor(sunlight) * QUANT);
    const stale =
      !(Math.abs(spin - this.shownSpin) < REDRAW_STEP) ||
      !(Math.abs(lightAngle - this.shownLight) < REDRAW_STEP) ||
      key !== this.shownVeil ||
      tilt !== this.shownTilt;
    if (stale) {
      this.shownSpin = spin;
      this.shownLight = lightAngle;
      this.shownVeil = key;
      this.shownTilt = tilt;
      lg.setTransform(this.layerDpr, 0, 0, this.layerDpr, 0, 0);
      lg.globalCompositeOperation = 'source-over';
      lg.clearRect(0, 0, side, side);
      drawPsyche(lg, half, half, radius, style);
      // Light space: +x points at the Sun, one unit is one radius. 'source-atop'
      // only touches the pixels of the asteroid.
      lg.globalCompositeOperation = 'source-atop';
      lg.translate(half, half);
      lg.rotate(lightAngle);
      lg.scale(radius, radius);
      lg.fillStyle = this.shade(lg);
      lg.fillRect(-SPAN, -SPAN, SPAN * 2, SPAN * 2);
      if (key / QUANT > TERMINATOR_FULL + 0.02) {
        lg.fillStyle = this.veil(lg, key);
        lg.fillRect(-SPAN, -SPAN, SPAN * 2, SPAN * 2);
      }
      lg.globalCompositeOperation = 'source-over';
    }
    g.drawImage(layer, x - half, y - half, side, side);
  }

  /** Frees the layer (call when the owner is destroyed). */
  dispose(): void {
    this.veils.clear();
    this.shadeGradient = null;
    this.layer = null;
    this.layerG = null;
    this.layerPixels = 0;
  }

  /** Makes sure a layer of the right size exists; returns its context, or null. */
  private prepareLayer(radius: number, dpr: number): CanvasRenderingContext2D | null {
    if (!this.layerPossible) return null;
    const density = dpr > 0 && Number.isFinite(dpr) ? dpr : 1;
    const pixels = Math.ceil(radius * LAYER_RADII * density);
    if (this.layerG !== null && pixels === this.layerPixels && density === this.layerDpr) {
      return this.layerG;
    }
    if (typeof document === 'undefined') {
      this.layerPossible = false;
      return null;
    }
    const canvas = this.layer ?? document.createElement('canvas');
    canvas.width = pixels;
    canvas.height = pixels;
    let context: CanvasRenderingContext2D | null = null;
    try {
      context = canvas.getContext('2d');
    } catch {
      context = null;
    }
    if (context === null) {
      this.layerPossible = false;
      return null;
    }
    this.layer = canvas;
    this.layerG = context;
    this.layerPixels = pixels;
    this.layerDpr = density;
    // A resized canvas keeps its context, but start the gradients afresh anyway.
    this.veils.clear();
    this.shadeGradient = null;
    this.shownSpin = Number.NaN;
    return context;
  }

  /** The soft shade of the day side (in light space), made once per layer context. */
  private shade(lg: CanvasRenderingContext2D): CanvasGradient {
    const known = this.shadeGradient;
    if (known !== null) return known;
    const gradient = lg.createRadialGradient(
      SHADE_CENTRE,
      0,
      SHADE_INNER,
      SHADE_CENTRE,
      0,
      SHADE_REACH,
    );
    gradient.addColorStop(0, SHADE_NEAR);
    gradient.addColorStop(1, SHADE_FAR);
    this.shadeGradient = gradient;
    return gradient;
  }

  /** The veil gradient (in light space: +x towards the Sun) for a quantized terminator. */
  private veil(lg: CanvasRenderingContext2D, key: number): CanvasGradient {
    const known = this.veils.get(key);
    if (known !== undefined) return known;
    const t = key / QUANT;
    // From the sunlit edge (+SPAN) to the far edge (-SPAN): clear, then the soft
    // edge, then night all the way (a gradient keeps its end colour beyond the end).
    const offset = (position: number): number => clamp01((SPAN - position) / (2 * SPAN));
    const gradient = lg.createLinearGradient(SPAN, 0, -SPAN, 0);
    gradient.addColorStop(offset(t + SOFT), NIGHT_CLEAR);
    gradient.addColorStop(offset(t - SOFT), NIGHT_SOLID);
    this.veils.set(key, gradient);
    return gradient;
  }
}
