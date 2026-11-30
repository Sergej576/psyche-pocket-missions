import { describe, expect, it } from 'vitest';
import type { Viewport } from '@/engine/api';
import {
  axisPerPixel,
  axisToX,
  computeLayout,
  createLayout,
  landingY,
  surfaceAngle,
  surfaceY,
  xToAxis,
} from './layout';

/** The phone sizes of the requirements, with a 104 px HUD and a 96 px control deck. */
const SIZES: readonly (readonly [number, number])[] = [
  [320, 430],
  [320, 568],
  [360, 640],
  [360, 800],
  [390, 844],
  [414, 896],
  [560, 900],
];

function view(width: number, height: number): Viewport {
  return { width, height, dpr: 2, safe: { x: 0, y: 104, width, height: height - 104 - 96 } };
}

describe('layout', () => {
  it.each(SIZES)('keeps everything that matters inside the safe area at %i x %i', (w, h) => {
    const layout = computeLayout(createLayout(), view(w, h));
    const safeBottom = layout.safeY + layout.safeHeight;
    // The whole axis, and so every aim and every telescope position, is on screen.
    expect(axisToX(layout, -1)).toBeGreaterThanOrEqual(layout.safeX + 16);
    expect(axisToX(layout, 1)).toBeLessThanOrEqual(layout.safeX + layout.safeWidth - 16);
    // Earth's edge, the telescope and the spacecraft are in the safe area, top to bottom.
    expect(surfaceY(layout, axisToX(layout, -1))).toBeGreaterThan(layout.safeY);
    expect(landingY(layout, layout.axisCenterX) + layout.domeMaxHeight).toBeLessThan(
      layout.middleY,
    );
    expect(layout.middleY).toBeLessThan(layout.craftTop);
    expect(layout.craftTop).toBeGreaterThan(layout.safeY + 120);
    expect(layout.craftY).toBeLessThan(safeBottom);
    // The laser sits on the spacecraft, below the open space.
    expect(layout.apertureY).toBeLessThan(layout.craftY);
    expect(layout.apertureY).toBeGreaterThan(layout.middleY);
  });

  it('switches to the compact layout only on very short screens', () => {
    expect(computeLayout(createLayout(), view(320, 430)).compact).toBe(true);
    expect(computeLayout(createLayout(), view(320, 568)).compact).toBe(false);
    expect(computeLayout(createLayout(), view(390, 844)).compact).toBe(false);
  });

  it('maps the axis to the screen and back', () => {
    const layout = computeLayout(createLayout(), view(390, 844));
    for (const axis of [-1, -0.4, 0, 0.25, 1]) {
      expect(xToAxis(layout, axisToX(layout, axis))).toBeCloseTo(axis, 12);
    }
    // A finger moving one pixel moves the aim one pixel.
    expect(axisToX(layout, 0.3 + axisPerPixel(layout)) - axisToX(layout, 0.3)).toBeCloseTo(1, 9);
  });

  it("curves Earth's edge gently: lowest in the middle, a little higher at the sides", () => {
    const layout = computeLayout(createLayout(), view(390, 844));
    const middle = surfaceY(layout, layout.axisCenterX);
    const side = surfaceY(layout, axisToX(layout, 1));
    expect(middle).toBeCloseTo(layout.surfaceTop, 6);
    expect(middle - side).toBeGreaterThan(3);
    expect(middle - side).toBeLessThan(30);
    expect(surfaceAngle(layout, layout.axisCenterX)).toBeCloseTo(0, 12);
    expect(surfaceAngle(layout, axisToX(layout, 1))).toBeLessThan(0);
    expect(surfaceAngle(layout, axisToX(layout, -1))).toBeGreaterThan(0);
  });
});
