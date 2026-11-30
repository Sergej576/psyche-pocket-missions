/**
 * ORBIT OPS - small drawing helpers shared by the game scene, the briefing
 * pictures and the menu card.
 *
 * The orbit rings are drawn as flat ellipses (the system seen from a little above)
 * so that the spacecraft can pass behind and in front of the asteroid. Their sizes
 * are NOT to scale: the real heights (709, 303, 190 and 75 km) would squeeze the
 * three lower rings against the surface. This module is kept small and free of
 * game state, because the main menu loads it for the card picture.
 *
 * THE LOOK is a quiet instrument view. Rings are hairlines in white at a low
 * opacity; the one orbit the player has selected is the blue tint; a ring's
 * letter sits in a small disc that interrupts the line, like a label on a chart.
 * Nothing glows, nothing is thick.
 */

import { FONTS, UI_COLORS, WORLD_COLORS } from '@/content/theme';
import { rgba } from '@/engine/color';
import { fillRoundRect, setFont } from '@/engine/draw';
import { TAU } from '@/engine/math';
import type { Orbit } from '../logic/sim';

/**
 * Ring size of each orbit in asteroid radii (the `radius` given to drawPsyche).
 * Higher orbits get wider rings; the spacing is chosen for readability.
 */
export const RING_FACTORS: Readonly<Record<Orbit, number>> = { A: 3.0, B: 2.42, C: 1.92, D: 1.46 };

/** The widest ring (orbit A), in asteroid radii. */
export const OUTER_RING = RING_FACTORS.A;

// ---------------------------------------------------------------------------
// Rings
// ---------------------------------------------------------------------------

/** Line widths of the rings in CSS px: any ring, and the selected one. */
export const RING_WIDTH = 1;
export const RING_SELECTED_WIDTH = 1.5;

/** A ring nobody is looking at, the ring the spacecraft is on, and a locked ring. */
export const RING_PLAIN = rgba(UI_COLORS.text1, 0.17);
export const RING_CURRENT = rgba(UI_COLORS.text1, 0.4);
export const RING_LOCKED = rgba(UI_COLORS.text1, 0.15);
/** The ring the player has selected: the tint, on a very faint wider line of the same colour. */
export const RING_SELECTED = UI_COLORS.accentText;
export const RING_SELECTED_HALO = rgba(UI_COLORS.accentText, 0.1);
/** The far half of every ring (behind the asteroid) is drawn at this share of its opacity. */
export const RING_FAR = 0.62;

/** Dash pattern of a locked ring, and "no dashes". Kept as constants: no array per frame. */
export const LOCKED_DASH: readonly number[] = [2, 5];
export const NO_DASH: readonly number[] = [];

/** What the instruments draw while they work: all in the spacecraft's own cool, quiet colours. */
export const INSTRUMENT_COLORS = {
  /** The cameras' field of view. */
  view: UI_COLORS.text1,
  /** Radio waves towards Earth. */
  radio: WORLD_COLORS.radio,
  /** Magnetic field lines around the asteroid. */
  field: rgba(UI_COLORS.text1, 0.2),
  /** Spectrometer data rising from the surface. */
  data: WORLD_COLORS.ion,
} as const;

/**
 * Adds one half of a ring to a new path: the far half (above the centre, drawn
 * before the asteroid) or the near half (below it, drawn after).
 */
export function traceRingHalf(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  near: boolean,
): void {
  g.beginPath();
  if (near) g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI);
  else g.ellipse(cx, cy, rx, ry, 0, Math.PI, TAU);
}

// ---------------------------------------------------------------------------
// Ring labels
// ---------------------------------------------------------------------------

/** The look of a ring's letter: the disc behind it, the letter, and an optional fine edge. */
export interface BadgeLook {
  fill: string;
  text: string;
  edge: string | null;
}

/** The disc that interrupts the ring line behind a letter: almost the colour of the sky. */
const BADGE_GAP = rgba(UI_COLORS.space0, 0.86);

/** Badge looks: the selected orbit, the orbit the spacecraft is in, a locked one, any other. */
export const BADGE_SELECTED: BadgeLook = {
  fill: UI_COLORS.accentText,
  text: UI_COLORS.textOnLight,
  edge: null,
};
export const BADGE_CURRENT: BadgeLook = {
  fill: BADGE_GAP,
  text: UI_COLORS.text1,
  edge: RING_CURRENT,
};
export const BADGE_LOCKED: BadgeLook = {
  fill: BADGE_GAP,
  text: rgba(UI_COLORS.text2, 0.62),
  edge: null,
};
export const BADGE_PLAIN: BadgeLook = {
  fill: BADGE_GAP,
  text: UI_COLORS.text2,
  edge: null,
};

/**
 * Draws the orbit letter on a small disc centred on (x, y). `size` is the
 * diameter in CSS px; the letter is at least 11 px.
 */
export function drawBadge(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  letter: string,
  look: BadgeLook,
  edgeWidth = 1,
): void {
  const radius = size / 2;
  g.beginPath();
  g.arc(x, y, radius, 0, TAU);
  g.fillStyle = look.fill;
  g.fill();
  if (look.edge !== null) {
    g.lineWidth = edgeWidth;
    g.strokeStyle = look.edge;
    g.stroke();
  }
  setFont(g, Math.max(11, size * 0.66), 600, FONTS.body);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = look.text;
  g.fillText(letter, x, y + 0.5);
}

/** A tiny padlock (body and shackle) centred on (x, y), `size` px tall, in the current fill. */
export function drawPadlock(g: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  const w = size * 0.78;
  const bodyH = size * 0.55;
  const top = y - size / 2;
  g.lineWidth = Math.max(1, size * 0.11);
  g.strokeStyle = g.fillStyle;
  g.beginPath();
  g.arc(x, top + size * 0.32, w * 0.3, Math.PI, TAU);
  g.lineTo(x + w * 0.3, top + size * 0.45);
  g.moveTo(x - w * 0.3, top + size * 0.32);
  g.lineTo(x - w * 0.3, top + size * 0.45);
  g.stroke();
  fillRoundRect(g, x - w / 2, top + size - bodyH, w, bodyH, 1.5);
}
