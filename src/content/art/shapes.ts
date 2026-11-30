/**
 * Small path-building helpers shared by the art modules.
 *
 * Every helper ADDS a closed shape to a path and never starts a new one, so several
 * shapes can be collected into a single Path2D (or into the context's current
 * path) and painted with one fill() call. Painting many shapes at once is what
 * keeps the spacecraft cheap to draw.
 *
 * The first argument is typed as CanvasPath, the part that Path2D objects and the
 * 2D context have in common, so the same helper works on both.
 *
 * This file is internal to src/content/art: games import from '@/content/art'.
 */

import { TAU } from '@/engine/math';

/** Adds a circle as its own closed sub-path. */
export function addCircle(path: CanvasPath, x: number, y: number, radius: number): void {
  // Without the moveTo the circle would be joined to the previous shape by a line.
  path.moveTo(x + radius, y);
  path.arc(x, y, radius, 0, TAU);
  path.closePath();
}

/**
 * Adds a rectangle with rounded corners. Built from arcTo() because the built-in
 * rounded-rectangle method is newer than our minimum browsers.
 */
export function addRoundRect(
  path: CanvasPath,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  const right = x + width;
  const bottom = y + height;
  path.moveTo(x + r, y);
  path.arcTo(right, y, right, bottom, r);
  path.arcTo(right, bottom, x, bottom, r);
  path.arcTo(x, bottom, x, y, r);
  path.arcTo(x, y, right, y, r);
  path.closePath();
}

/** Adds a closed polygon through `points`, a list of `[x, y]` corners. */
export function addPolygon(path: CanvasPath, points: readonly (readonly [number, number])[]): void {
  for (let i = 0; i < points.length; i++) {
    const point = points[i] as readonly [number, number];
    if (i === 0) path.moveTo(point[0], point[1]);
    else path.lineTo(point[0], point[1]);
  }
  path.closePath();
}

/**
 * Adds a rectangle that is turned by the angle whose cosine and sine are given,
 * around its own centre (cx, cy). `halfLength` runs along the turned x axis.
 */
export function addTurnedRect(
  path: CanvasPath,
  cx: number,
  cy: number,
  halfLength: number,
  halfWidth: number,
  cos: number,
  sin: number,
): void {
  const lx = cos * halfLength;
  const ly = sin * halfLength;
  const wx = -sin * halfWidth;
  const wy = cos * halfWidth;
  path.moveTo(cx - lx - wx, cy - ly - wy);
  path.lineTo(cx + lx - wx, cy + ly - wy);
  path.lineTo(cx + lx + wx, cy + ly + wy);
  path.lineTo(cx - lx + wx, cy - ly + wy);
  path.closePath();
}

/**
 * Adds a "pill": the outline of everything within `radius` of the line from
 * (x0, y0) to (x1, y1). Used for the selection outline around a boom.
 */
export function addPill(
  path: CanvasPath,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
): void {
  const angle = Math.atan2(y1 - y0, x1 - x0);
  const quarter = Math.PI / 2;
  path.moveTo(x0 + Math.cos(angle + quarter) * radius, y0 + Math.sin(angle + quarter) * radius);
  path.arc(x0, y0, radius, angle + quarter, angle + 3 * quarter);
  path.arc(x1, y1, radius, angle - quarter, angle + quarter);
  path.closePath();
}
