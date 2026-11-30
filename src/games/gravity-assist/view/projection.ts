/**
 * GRAVITY ASSIST view: how kilometres around Mars become pixels on the screen.
 *
 * The problem: an approach starts 200,000 km from Mars, but everything that
 * decides a flyby happens within about 12,000 km of the planet, and Mars itself is
 * only 3,390 km across. Drawn to one scale on a phone, Mars would be a dot and the
 * flyby point would barely move.
 *
 * The answer is a "fisheye" centred on Mars:
 *  - Up to TRUE_SCALE_KM from the centre the picture is true to scale, so the
 *    planet, the best passes and the bend of the path keep their real shape and a
 *    nudge moves the flyby point by exactly as many pixels as its kilometres say.
 *  - Farther out, distances are squeezed (logarithmically), so the start of the
 *    approach still fits above the control deck. Directions seen from Mars are
 *    never changed: a ring around Mars stays a ring.
 *
 * Coordinates are those of the simulation: Mars at (0, 0), x to the right, y DOWN,
 * in km. The spacecraft comes up from the bottom of the screen.
 */

import type { Rect, Vec2 } from '@/engine/api';
import { clamp } from '@/engine/math';

/** Up to this distance from the centre of Mars (km) the picture is true to scale. */
export const TRUE_SCALE_KM = 9_000;

/** How strongly distances beyond TRUE_SCALE_KM are squeezed (0 would be not at all). */
const SQUEEZE = 3;

/** These distances (km) must fit beside Mars, below it (the start of an approach) and above it. */
const REACH_SIDE_KM = 16_000;
const REACH_BELOW_KM = 206_000;
const REACH_ABOVE_KM = 12_000;

/** Pixels kept free between those reaches and the edges of the safe area. */
const SIDE_MARGIN = 12;
const TOP_MARGIN = 20;
const BOTTOM_MARGIN = 40;

/** Share of the spare height (when the screen is taller than needed) that goes above Mars. */
const SPARE_ABOVE = 0.45;

/** Pixels per km in the true-to-scale zone, at most and at least. */
const MAX_SCALE = 0.0175;
const MIN_SCALE = 0.004;

/**
 * The squeezed distance (km) that is drawn for a true distance from the centre of
 * Mars (km): the same number up to TRUE_SCALE_KM, then growing ever more slowly.
 * Smooth (no kink) at the joint, so paths never show a corner there.
 */
export function squeezeKm(distanceKm: number): number {
  // Written as comparisons so that not-a-number and negative distances give 0.
  if (!(distanceKm > 0)) return 0;
  if (distanceKm <= TRUE_SCALE_KM) return distanceKm;
  const beyond = distanceKm - TRUE_SCALE_KM;
  return (
    TRUE_SCALE_KM + (TRUE_SCALE_KM / SQUEEZE) * Math.log(1 + (SQUEEZE * beyond) / TRUE_SCALE_KM)
  );
}

/** Places Mars on the screen and turns km into pixels. Recompute with fit() on every resize. */
export class Projection {
  /** Screen position of the centre of Mars, CSS px. */
  cx = 0;
  cy = 0;
  /** CSS px per km inside the true-to-scale zone. */
  scale = MIN_SCALE;

  /**
   * Chooses the largest scale at which the whole approach fits into `safe`, the
   * part of the canvas between the HUD and the control deck, and places Mars.
   */
  fit(safe: Readonly<Rect>): void {
    const side = (safe.width / 2 - SIDE_MARGIN) / squeezeKm(REACH_SIDE_KM);
    const above = squeezeKm(REACH_ABOVE_KM);
    const below = squeezeKm(REACH_BELOW_KM);
    const tall = (safe.height - TOP_MARGIN - BOTTOM_MARGIN) / (above + below);
    this.scale = clamp(Math.min(side, tall), MIN_SCALE, MAX_SCALE);
    const spare = Math.max(
      0,
      safe.height - TOP_MARGIN - BOTTOM_MARGIN - this.scale * (above + below),
    );
    this.cx = safe.x + safe.width / 2;
    this.cy = safe.y + TOP_MARGIN + this.scale * above + spare * SPARE_ABOVE;
  }

  /** Screen distance (px) from the centre of Mars of a point `distanceKm` away from it. */
  radius(distanceKm: number): number {
    return this.scale * squeezeKm(distanceKm);
  }

  /** Writes the screen position (CSS px) of the point (xKm, yKm) into `out` and returns it. */
  toScreen(xKm: number, yKm: number, out: Vec2): Vec2 {
    const distance = Math.sqrt(xKm * xKm + yKm * yKm);
    if (!(distance > 1e-6)) {
      out.x = this.cx;
      out.y = this.cy;
      return out;
    }
    const factor = (this.scale * squeezeKm(distance)) / distance;
    out.x = this.cx + xKm * factor;
    out.y = this.cy + yKm * factor;
    return out;
  }

  /**
   * Projects a list of points written as x0, y0, x1, y1, ... (km) into `out` as
   * screen px, `count` points in all. Returns `count`.
   */
  projectAll(points: readonly number[], count: number, out: Float32Array): number {
    const cx = this.cx;
    const cy = this.cy;
    const scale = this.scale;
    for (let i = 0; i < count; i++) {
      const x = points[i * 2] as number;
      const y = points[i * 2 + 1] as number;
      const distance = Math.sqrt(x * x + y * y);
      const factor = distance > 1e-6 ? (scale * squeezeKm(distance)) / distance : 0;
      out[i * 2] = cx + x * factor;
      out[i * 2 + 1] = cy + y * factor;
    }
    return count;
  }
}
