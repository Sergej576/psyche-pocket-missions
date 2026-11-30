/**
 * CRUISE CONTROL - where the three parts of the picture go.
 *
 * The canvas between the HUD (top) and the control deck (bottom) is shared, from
 * top to bottom, by:
 *
 *   MAP      the journey across the solar system (left out on short screens)
 *   RIBBON   the timeline: today's date, the arrival forecast and coming events
 *   CRAFT    the spacecraft itself, large
 *
 * Pure arithmetic on the safe rectangle, so it is tested without a browser.
 */

import type { Rect } from '@/engine/api';

/** A rectangle in CSS px. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The three areas of the picture. */
export interface SceneLayout {
  /** Side padding inside the canvas, in CSS px. */
  pad: number;
  /** True when there is room for the journey map. */
  showMap: boolean;
  /** Height of the ribbon's header line; grows with the large-text setting. */
  ribbonHeader: number;
  map: Box;
  ribbon: Box;
  craft: Box;
}

/** Height of the timeline ribbon at normal text size: a 26 px header over a 32 px strip. */
export const RIBBON_HEIGHT = 58;
/** Height of the ribbon's header line (date and forecast, DOM text) at normal text size. */
export const RIBBON_HEADER = 26;
/** Height of the ribbon below its header: the strip with the months, and padding. */
const RIBBON_STRIP = RIBBON_HEIGHT - RIBBON_HEADER;
/** Below this safe height the map is left out: the timeline and the craft matter more. */
export const MAP_MIN_SAFE_HEIGHT = 260;
/** Gap between the areas. */
const GAP = 8;

/** Creates an empty layout, to be filled by computeLayout(). */
export function createLayout(): SceneLayout {
  return {
    pad: 12,
    showMap: false,
    ribbonHeader: RIBBON_HEADER,
    map: { x: 0, y: 0, w: 0, h: 0 },
    ribbon: { x: 0, y: 0, w: 0, h: 0 },
    craft: { x: 0, y: 0, w: 0, h: 0 },
  };
}

function set(box: Box, x: number, y: number, w: number, h: number): void {
  box.x = x;
  box.y = y;
  box.w = Math.max(0, w);
  box.h = Math.max(0, h);
}

/**
 * Splits the safe rectangle into map, ribbon and craft areas. Writes into `out`
 * (no objects are created) and returns it. `textScale` is the page's text size
 * relative to normal (1.18 with the large-text setting): the ribbon's DOM header
 * grows with it.
 */
export function computeLayout(safe: Rect, out: SceneLayout, textScale = 1): SceneLayout {
  const pad = safe.width >= 380 ? 16 : 12;
  out.pad = pad;
  const x = safe.x + pad;
  const w = safe.width - 2 * pad;
  let y = safe.y + GAP;
  let left = safe.height - GAP;

  out.showMap = safe.height >= MAP_MIN_SAFE_HEIGHT;
  if (out.showMap) {
    const mapHeight = Math.round(Math.min(210, Math.max(96, safe.height * 0.34)));
    set(out.map, x, y, w, mapHeight);
    y += mapHeight + GAP;
    left -= mapHeight + GAP;
  } else {
    set(out.map, x, y, w, 0);
  }

  const header = Math.round(RIBBON_HEADER * Math.max(1, textScale));
  const ribbon = header + RIBBON_STRIP;
  out.ribbonHeader = header;
  set(out.ribbon, x, y, w, ribbon);
  y += ribbon + GAP;
  left -= ribbon + GAP;

  set(out.craft, safe.x, y, safe.width, left);
  return out;
}
