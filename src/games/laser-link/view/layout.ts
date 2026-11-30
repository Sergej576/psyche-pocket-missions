/**
 * LASER LINK view - where everything sits on the screen.
 *
 * The rules (../logic/sim.ts) know a single axis: positions from -1 (left) to +1
 * (right). The view lays that axis across the width of a portrait phone:
 *
 *   top      the edge of Earth, gently curved, with the ground telescope on it
 *   middle   empty space, crossed by the laser pulses
 *   bottom   the spacecraft, which fires every pulse from its laser telescope
 *
 * A pulse flies in a straight line from the spacecraft's laser to the point on
 * Earth's edge that belongs to its axis position (the "landing point").
 *
 * Everything here is plain arithmetic, worked out once per resize() from the safe
 * area (the part of the canvas that the HUD and the control deck leave free), so
 * the drawing code only reads numbers. Nothing here touches a canvas.
 */

import { SPACECRAFT_POINTS_M, SPACECRAFT_SIZE_M } from '@/content/art';
import type { Viewport } from '@/engine/api';
import { clamp } from '@/engine/math';

/**
 * Half the height of the spacecraft drawing in metres: the side panels of the
 * solar arrays reach this far forward and back from the centre of the body.
 */
const CRAFT_HALF_HEIGHT_M = 3.67;
/** A safe area shorter than this (CSS px) gets the compact layout. */
const COMPACT_BELOW = 330;

/** All the numbers the drawing needs, in CSS px of the canvas. */
export interface SceneLayout {
  /** Size of the whole canvas. */
  width: number;
  height: number;
  /** The safe area: keep everything the player must see inside it. */
  safeX: number;
  safeY: number;
  safeWidth: number;
  safeHeight: number;
  /**
   * Size factor for strokes, markers and text: 1 on a 390 px wide phone, a little
   * less on small phones and a little more on tablets.
   */
  unit: number;
  /** Screen x of the middle of the axis (axis position 0). */
  axisCenterX: number;
  /** Screen pixels per axis unit: the axis runs from axisCenterX - axisScale to + axisScale. */
  axisScale: number;
  /** Earth is a huge circle above the screen; only its lower edge shows. */
  earthX: number;
  earthY: number;
  earthRadius: number;
  /** Lowest point of Earth's edge (in the middle of the screen). */
  surfaceTop: number;
  /** How far below Earth's edge a pulse arrives: the height of the telescope's doorway. */
  landDepth: number;
  /** Height of the telescope building between Earth's edge and the dome. */
  baseHeight: number;
  /** Largest height of the telescope dome (it is flatter than a half circle when wide). */
  domeMaxHeight: number;
  /** Where the spacecraft is drawn: centre of its body and CSS px per metre. */
  craftX: number;
  craftY: number;
  craftScale: number;
  /** Top edge of the spacecraft drawing (the tips of its solar arrays). */
  craftTop: number;
  /** Where the laser leaves the spacecraft: every pulse starts here. */
  apertureX: number;
  apertureY: number;
  /** Middle of the open space between Earth and the spacecraft (for the stage banner). */
  middleY: number;
  /** Bottom edge of the two small labels beside the beam (distance and light time). */
  chipBottom: number;
  /** Width of each of those labels. */
  chipWidth: number;
  /** Height of the Earth picture, which is painted once and reused every frame. */
  earthImageHeight: number;
  /**
   * True on very short screens (a phone in a small browser window): the labels
   * beside the beam are left out and the banner is slimmer.
   */
  compact: boolean;
}

/** A layout with every number at zero; fill it with computeLayout(). */
export function createLayout(): SceneLayout {
  return {
    width: 0,
    height: 0,
    safeX: 0,
    safeY: 0,
    safeWidth: 0,
    safeHeight: 0,
    unit: 1,
    axisCenterX: 0,
    axisScale: 1,
    earthX: 0,
    earthY: 0,
    earthRadius: 1,
    surfaceTop: 0,
    landDepth: 0,
    baseHeight: 0,
    domeMaxHeight: 0,
    craftX: 0,
    craftY: 0,
    craftScale: 1,
    craftTop: 0,
    apertureX: 0,
    apertureY: 0,
    middleY: 0,
    chipBottom: 0,
    chipWidth: 0,
    earthImageHeight: 1,
    compact: false,
  };
}

/**
 * Works out the layout for a canvas and writes it into `out` (which is returned).
 * Call it from resize(); it creates no objects.
 */
export function computeLayout(out: SceneLayout, view: Viewport): SceneLayout {
  const safe = view.safe;
  const width = Math.max(1, safe.width);
  const height = Math.max(1, safe.height);
  out.width = view.width;
  out.height = view.height;
  out.safeX = safe.x;
  out.safeY = safe.y;
  out.safeWidth = width;
  out.safeHeight = height;

  const unit = clamp(width / 390, 0.82, 1.25);
  out.unit = unit;

  // The axis spans the safe width with a margin, so the aim marker at +/-1 stays inside.
  const margin = clamp(width * 0.065, 20, 34);
  out.axisCenterX = safe.x + width / 2;
  out.axisScale = width / 2 - margin;

  // Earth: a circle far wider than the screen, so its edge is a gentle curve.
  out.earthRadius = Math.max(720, width * 2.6);
  out.surfaceTop = safe.y + clamp(height * 0.085, 34, 62);
  out.earthX = out.axisCenterX;
  out.earthY = out.surfaceTop - out.earthRadius;
  out.baseHeight = 5 * unit;
  out.domeMaxHeight = 19 * unit;
  // Pulses arrive through the lower part of the dome, where its slit opens.
  out.landDepth = out.baseHeight + 11 * unit;

  // The spacecraft: its solar arrays span about 60 % of the width, at most 300 px,
  // and less on a short screen, so that the open space stays wide enough.
  const craftWidth = Math.min(width * 0.6, 300, height * 0.65);
  out.craftScale = craftWidth / SPACECRAFT_SIZE_M.length;
  const halfHeight = CRAFT_HALF_HEIGHT_M * out.craftScale;
  out.craftX = out.axisCenterX;
  out.craftY = safe.y + height - halfHeight - clamp(height * 0.03, 10, 22);
  out.craftTop = out.craftY - halfHeight;
  // Flying "up" the screen (rotation 0), so model x is screen x and model y is screen y.
  out.apertureX = out.craftX + SPACECRAFT_POINTS_M.laserAperture.x * out.craftScale;
  out.apertureY = out.craftY + SPACECRAFT_POINTS_M.laserAperture.y * out.craftScale;

  const bottomOfEarth = out.surfaceTop + out.baseHeight + out.domeMaxHeight;
  out.middleY = (bottomOfEarth + out.craftTop) / 2;
  out.chipBottom = out.craftTop - 10 * unit;
  // Wide enough for "In this game: 0.7 s" on one line, even on a 320 px phone.
  out.chipWidth = clamp(width * 0.4, 132, 170);
  // Earth and its glowing air, down to a little below the lowest point of its edge.
  out.earthImageHeight = Math.ceil(out.surfaceTop + 26 * unit);
  out.compact = height < COMPACT_BELOW;
  return out;
}

/** Screen x of an axis position. */
export function axisToX(layout: SceneLayout, axis: number): number {
  return layout.axisCenterX + axis * layout.axisScale;
}

/** Axis position of a screen x (the inverse of axisToX). */
export function xToAxis(layout: SceneLayout, x: number): number {
  return (x - layout.axisCenterX) / layout.axisScale;
}

/** How many axis units one CSS pixel is: a finger moving 1 px moves the aim this far. */
export function axisPerPixel(layout: SceneLayout): number {
  return 1 / layout.axisScale;
}

/** Screen y of Earth's edge at a screen x. */
export function surfaceY(layout: SceneLayout, x: number): number {
  const dx = x - layout.earthX;
  const r = layout.earthRadius;
  // Far outside the screen the circle would end; the edge then simply stays level.
  const inside = r * r - dx * dx;
  return layout.earthY + (inside > 0 ? Math.sqrt(inside) : 0);
}

/** Screen y where a pulse aimed at screen x arrives (just below Earth's edge). */
export function landingY(layout: SceneLayout, x: number): number {
  return surfaceY(layout, x) + layout.landDepth;
}

/**
 * Tilt of Earth's edge at a screen x, in radians, for drawing things that stand
 * on it: 0 in the middle, turning clockwise (positive) to the left of the middle.
 */
export function surfaceAngle(layout: SceneLayout, x: number): number {
  return -Math.asin(clamp((x - layout.earthX) / layout.earthRadius, -1, 1));
}
