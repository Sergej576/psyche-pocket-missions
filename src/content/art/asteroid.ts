/**
 * Asteroid Psyche: an ARTIST'S CONCEPT.
 *
 * Nobody has seen Psyche's surface yet, so everything here is invented, guided by
 * what is known: a lumpy "potato" of about 279 x 232 x 189 km (not a ball), thought
 * to be a mix of metal and rock, with hints of two large crater-like depressions,
 * turning once every 4 hours 12 minutes.
 *
 * HOW IT IS BUILT
 *  - The body is an ellipsoid with those three axes, spinning about its shortest
 *    one, seen from a little above its equator.
 *  - A list of LUMPS (bumps and dents) reshapes the outline. Each lump belongs to
 *    a place on the surface, so it only shows while that place is on the edge of
 *    the disc: the silhouette changes as the body turns.
 *  - Surface features (depressions, craters, dark rock, pale metal) are patches
 *    on the ellipsoid, projected every frame by the helpers in globe.ts. They
 *    drift across the disc, flatten near the edge and disappear around it.
 *  - Last come the light and shade: a brighter rim on the sunlit side and a soft
 *    day/night edge. The night side stays dark grey, never black.
 *
 * All of it depends on the spin only through sines and cosines, so one full turn
 * loops without a seam.
 */

import { UI_COLORS, WORLD_COLORS } from '@/content/theme';
import { mix, rgba } from '@/engine/color';
import { cachedLinearGradient } from '@/engine/draw';
import { DEG_TO_RAD, TAU } from '@/engine/math';
import { createRng } from '@/engine/rng';
import {
  createGlobeView,
  type GlobeView,
  makePatch,
  nightStops,
  outlineRadius,
  type Patch,
  patchFacing,
  setGlobeView,
  tracePatch,
} from './globe';

// ---------------------------------------------------------------------------
// Public types and facts
// ---------------------------------------------------------------------------

/** Psyche's three diameters in kilometres (NASA figures). */
export const PSYCHE_SIZE_KM = { long: 279, middle: 232, short: 189 } as const;

/** One turn of Psyche about its axis in seconds: 4 hours 12 minutes. */
export const PSYCHE_DAY_SECONDS = 4 * 3600 + 12 * 60;

/** Optional looks of one asteroid draw. Every field may be left out. */
export interface AsteroidStyle {
  /** Radians. Rotation phase about the asteroid's own axis; 2 PI is one full turn. Default 0. */
  spin?: number;
  /**
   * Radians. The direction the sunlight comes FROM, as seen from the asteroid, in
   * canvas angles (0 = from the right, PI/2 = from below). Default: upper left.
   * For a Sun at (sx, sy): Math.atan2(sy - y, sx - x).
   */
  lightAngle?: number;
  /**
   * 'low' draws only the silhouette, the shading and the two big depressions.
   * Default: 'low' below a radius of 40 px, otherwise 'high'.
   */
  detail?: 'low' | 'high';
  /** Radians. Turns the whole drawing on screen (clockwise positive). Default 0. */
  tilt?: number;
}

/** The outline of the asteroid as returned by psycheOutlinePath(). */
export interface PsycheOutline {
  /**
   * The outline as a flat list of points `[x0, y0, x1, y1, ...]` in CSS px,
   * relative to the centre of the asteroid.
   */
  readonly points: Float32Array;
  /**
   * Adds the outline (smoothed) to a path as one closed shape, centred on (x, y).
   * `target` may be the canvas context or a Path2D.
   */
  trace(target: CanvasPath, x?: number, y?: number): void;
  /** The outline as a new Path2D centred on (0, 0). Needs a browser. */
  toPath2D(): Path2D;
  /** True when the point (given relative to the centre) lies inside. Needs no canvas. */
  contains(px: number, py: number): boolean;
}

// ---------------------------------------------------------------------------
// Shape
// ---------------------------------------------------------------------------

/**
 * Half-axes relative to the `radius` argument. The long one is a little under 1
 * because the lumps add a few percent on top.
 */
const AXIS_A = 0.95;
const AXIS_B = (AXIS_A * PSYCHE_SIZE_KM.middle) / PSYCHE_SIZE_KM.long;
const AXIS_C = (AXIS_A * PSYCHE_SIZE_KM.short) / PSYCHE_SIZE_KM.long;
/** The north pole leans this far towards the viewer, so features travel on gentle arcs. */
const INCLINATION = 0.4;
/**
 * Where the day/night edge crosses the body, in radii from the centre along the
 * direction of the light (negative = beyond the centre, so a bit more than half
 * of the body is lit), and the half-width of its blur.
 */
const TERMINATOR_AT = -0.22;
const TERMINATOR_SOFTNESS = 0.2;
/** Width of the brighter rim on the sunlit edge, in radii. */
const LIMB_WIDTH = 0.03;
/** Default light direction: from the upper left. */
const DEFAULT_LIGHT_ANGLE = -0.75 * Math.PI;

const OUTLINE_POINTS_HIGH = 96;
const OUTLINE_POINTS_LOW = 44;

/**
 * Bumps (+) and dents (-) of the silhouette:
 * [longitude, latitude (degrees), width (radians), height (fraction of the radius)].
 * The first two are the big depressions, at the same places as the patches below.
 */
const LUMPS: readonly (readonly [number, number, number, number])[] = [
  [18, 22, 0.5, -0.085],
  [205, -20, 0.45, -0.075],
  [75, -30, 0.55, 0.07],
  [140, 35, 0.5, 0.06],
  [265, 30, 0.6, 0.075],
  [320, -35, 0.5, 0.055],
  [110, 5, 0.33, -0.045],
  [300, 5, 0.4, 0.04],
  [170, -40, 0.42, 0.05],
  [240, -50, 0.4, -0.035],
  [0, -80, 0.7, 0.035],
  [180, 80, 0.7, -0.04],
];

/** Per lump: its place on the unit ball and the length of its surface normal there. */
const lumpPoints = new Float32Array(LUMPS.length * 4);
for (let i = 0; i < LUMPS.length; i++) {
  const lump = LUMPS[i] as readonly [number, number, number, number];
  const lon = lump[0] * DEG_TO_RAD;
  const lat = lump[1] * DEG_TO_RAD;
  const x = Math.cos(lat) * Math.cos(lon);
  const y = Math.cos(lat) * Math.sin(lon);
  const z = Math.sin(lat);
  lumpPoints[i * 4] = x;
  lumpPoints[i * 4 + 1] = y;
  lumpPoints[i * 4 + 2] = z;
  lumpPoints[i * 4 + 3] = Math.hypot(x / AXIS_A, y / AXIS_B, z / AXIS_C);
}

/** Per lump and frame: the direction on screen in which it lies, and how much of it shows. */
const lumpAngle = new Float32Array(LUMPS.length);
const lumpHeight = new Float32Array(LUMPS.length);

/** Scratch: the view of the current frame and the outline points of the current frame. */
const view: GlobeView = createGlobeView();
const outline = new Float32Array(OUTLINE_POINTS_HIGH * 2);

/**
 * Computes the outline for the given spin into `out` (x, y pairs scaled by
 * `radius`) and leaves `view` set for the same spin.
 */
function computeOutline(out: Float32Array, count: number, spin: number, radius: number): void {
  setGlobeView(view, spin, INCLINATION, AXIS_A, AXIS_B, AXIS_C);

  for (let k = 0; k < LUMPS.length; k++) {
    const lump = LUMPS[k] as readonly [number, number, number, number];
    const x = lumpPoints[k * 4] as number;
    const y = lumpPoints[k * 4 + 1] as number;
    const z = lumpPoints[k * 4 + 2] as number;
    const sx = view.xx * x + view.xy * y + view.xz * z;
    const sy = view.yx * x + view.yy * y + view.yz * z;
    // -1 (far side) .. 0 (exactly on the edge of the disc) .. 1 (facing the viewer).
    const towardsViewer =
      (view.fx * x + view.fy * y + view.fz * z) / (lumpPoints[k * 4 + 3] as number);
    const offEdge = towardsViewer / lump[2];
    lumpAngle[k] = Math.atan2(sy, sx);
    lumpHeight[k] = lump[3] * Math.exp(-offEdge * offEdge);
  }

  for (let i = 0; i < count; i++) {
    const angle = (i / count) * TAU;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    let bulge = 0;
    for (let k = 0; k < LUMPS.length; k++) {
      const height = lumpHeight[k] as number;
      if (height > -0.002 && height < 0.002) continue;
      let apart = angle - (lumpAngle[k] as number);
      if (apart > Math.PI) apart -= TAU;
      else if (apart < -Math.PI) apart += TAU;
      const width = (LUMPS[k] as readonly [number, number, number, number])[2];
      const ratio = apart / width;
      bulge += height * Math.exp(-ratio * ratio);
    }
    const reach = outlineRadius(view, cos, sin) * (1 + bulge) * radius;
    out[i * 2] = cos * reach;
    out[i * 2 + 1] = sin * reach;
  }
}

/** Adds a smooth closed curve through `count` points (x, y pairs) to `path`. */
function traceSmooth(
  path: CanvasPath,
  points: Float32Array,
  count: number,
  offsetX: number,
  offsetY: number,
): void {
  const lastX = points[(count - 1) * 2] as number;
  const lastY = points[(count - 1) * 2 + 1] as number;
  const firstX = points[0] as number;
  const firstY = points[1] as number;
  path.moveTo(offsetX + (lastX + firstX) / 2, offsetY + (lastY + firstY) / 2);
  for (let i = 0; i < count; i++) {
    const next = i + 1 < count ? i + 1 : 0;
    const x = points[i * 2] as number;
    const y = points[i * 2 + 1] as number;
    const nextX = points[next * 2] as number;
    const nextY = points[next * 2 + 1] as number;
    path.quadraticCurveTo(
      offsetX + x,
      offsetY + y,
      offsetX + (x + nextX) / 2,
      offsetY + (y + nextY) / 2,
    );
  }
  path.closePath();
}

/**
 * The asteroid's outline for a given size and spin, for clipping and hit tests.
 *
 * `radius` is the half-length of the long axis in CSS px, exactly as in
 * drawPsyche(). The outline is centred on (0, 0) and is the one drawPsyche() uses
 * with tilt 0; if you draw with a tilt, rotate by the same angle.
 *
 * Clip something to the asteroid:
 *   g.save(); g.beginPath(); outline.trace(g, x, y); g.clip(); ...; g.restore();
 * Hit test (no canvas needed):
 *   outline.contains(pointerX - x, pointerY - y)
 *
 * This creates a new object: call it when the spin or size changes, not for
 * every pointer event.
 */
export function psycheOutlinePath(radius: number, spin = 0): PsycheOutline {
  const count = OUTLINE_POINTS_HIGH;
  const points = new Float32Array(count * 2);
  computeOutline(points, count, spin, radius);

  return {
    points,
    trace(target, x = 0, y = 0) {
      traceSmooth(target, points, count, x, y);
    },
    toPath2D() {
      const path = new Path2D();
      traceSmooth(path, points, count, 0, 0);
      return path;
    },
    contains(px, py) {
      // Ray casting: count how many edges a ray to the right of the point crosses.
      let inside = false;
      for (let i = 0, j = count - 1; i < count; j = i++) {
        const xi = points[i * 2] as number;
        const yi = points[i * 2 + 1] as number;
        const xj = points[j * 2] as number;
        const yj = points[j * 2 + 1] as number;
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
          inside = !inside;
        }
      }
      return inside;
    },
  };
}

// ---------------------------------------------------------------------------
// Surface features (artist's concept)
// ---------------------------------------------------------------------------

/** The two large crater-like depressions hinted at by Earth-based models. */
const BASINS: readonly Patch[] = [
  makePatch(18, 22, 0.4, { wobble: [0.08, 30, 0.05, 140], points: 28 }),
  makePatch(205, -20, 0.33, { stretch: 1.15, wobble: [0.1, 200, 0.06, 20], points: 26 }),
];
/** Angular radius of each basin, for sizing its shading. */
const BASIN_RADII: readonly number[] = [0.4, 0.33];

/** Smaller craters: [longitude, latitude, radius]. */
const CRATER_SPECS: readonly (readonly [number, number, number])[] = [
  [62, -34, 0.115],
  [96, 31, 0.085],
  [132, -8, 0.13],
  [163, 47, 0.07],
  [243, 32, 0.12],
  [276, -31, 0.09],
  [312, 14, 0.105],
  [338, -46, 0.075],
  [36, 62, 0.065],
  [222, -58, 0.08],
  [352, -8, 0.06],
  [115, -52, 0.07],
];
/**
 * On top of those, small pits sprinkled over the whole surface. They are only
 * drawn on large versions. Their places come from a seeded random stream, so they
 * are the same on every run.
 */
const PIT_COUNT = 22;
/** The craters first, then the pits: one list, so that both are painted in the same fills. */
const CRATERS: Patch[] = [];
const CRATER_RADII: number[] = [];
for (const [longitude, latitude, radius] of CRATER_SPECS) {
  CRATERS.push(makePatch(longitude, latitude, radius, { points: 12 }));
  CRATER_RADII.push(radius);
}
{
  const rng = createRng(16);
  for (let i = 0; i < PIT_COUNT; i++) {
    const longitude = rng.range(0, 360);
    // Picking the sine of the latitude spreads the pits evenly over the ball.
    const latitude = Math.asin(rng.range(-0.92, 0.92)) / DEG_TO_RAD;
    const radius = rng.range(0.026, 0.05);
    CRATERS.push(makePatch(longitude, latitude, radius, { points: 8 }));
    CRATER_RADII.push(radius);
  }
}

/** Darker, rocky regions. */
const DARK_REGIONS: readonly Patch[] = [
  makePatch(100, -28, 0.36, { stretch: 1.3, turn: 20, wobble: [0.22, 40, 0.12, 190] }),
  makePatch(258, 4, 0.4, { stretch: 1.2, turn: -15, wobble: [0.25, 120, 0.1, 300] }),
  makePatch(330, 44, 0.26, { wobble: [0.2, 10, 0.12, 80] }),
  makePatch(178, 26, 0.22, { stretch: 1.4, wobble: [0.2, 260, 0.1, 40] }),
  makePatch(40, -55, 0.24, { stretch: 1.5, wobble: [0.18, 80, 0.1, 10] }),
];

/** Slightly paler ground. */
const LIGHT_REGIONS: readonly Patch[] = [
  makePatch(52, -6, 0.27, { stretch: 1.3, turn: -20, wobble: [0.2, 70, 0.1, 200] }),
  makePatch(150, 62, 0.28, { stretch: 1.4, wobble: [0.15, 30, 0.1, 120] }),
  makePatch(296, -42, 0.3, { stretch: 1.2, turn: 25, wobble: [0.2, 160, 0.12, 20] }),
  makePatch(216, 34, 0.2, { wobble: [0.2, 300, 0.1, 90] }),
];

/** Pale, warm patches: exposed metal. The first and last lie on the floors of the two basins. */
const METAL_PATCHES: readonly Patch[] = [
  makePatch(12, 17, 0.15, { stretch: 1.3, turn: 30, wobble: [0.25, 20, 0.15, 150] }),
  makePatch(74, 14, 0.16, { stretch: 1.2, wobble: [0.2, 200, 0.12, 60] }),
  makePatch(152, -36, 0.15, { stretch: 1.4, turn: -25, wobble: [0.22, 100, 0.1, 10] }),
  makePatch(290, 34, 0.17, { wobble: [0.25, 330, 0.12, 240] }),
  makePatch(322, -12, 0.11, { stretch: 1.5, turn: 40, wobble: [0.2, 50, 0.1, 0] }),
  makePatch(238, -12, 0.1, { wobble: [0.2, 140, 0.1, 280] }),
  makePatch(198, -23, 0.12, { stretch: 1.3, turn: -30, wobble: [0.22, 260, 0.12, 100] }),
];
/** Small bright cores inside some of the metal patches. */
const METAL_GLINTS: readonly Patch[] = [
  makePatch(10, 16, 0.07, { points: 10, wobble: [0.2, 90] }),
  makePatch(76, 15, 0.07, { points: 10, wobble: [0.2, 10] }),
  makePatch(291, 36, 0.075, { points: 10, wobble: [0.2, 200] }),
  makePatch(151, -35, 0.06, { points: 10, wobble: [0.2, 300] }),
];

// ---------------------------------------------------------------------------
// Colours
// ---------------------------------------------------------------------------

const COLOR_BASE = WORLD_COLORS.psycheMid;
const COLOR_LIGHT_REGION = mix(WORLD_COLORS.psycheMid, WORLD_COLORS.psycheLight, 0.22);
const COLOR_DARK_REGION = mix(WORLD_COLORS.psycheMid, WORLD_COLORS.psycheDark, 0.42);
const COLOR_METAL = mix(WORLD_COLORS.psycheMid, WORLD_COLORS.psycheMetal, 0.55);
const COLOR_METAL_GLINT = mix(WORLD_COLORS.psycheLight, WORLD_COLORS.psycheMetal, 0.6);
const COLOR_BASIN_LIT = mix(WORLD_COLORS.psycheMid, WORLD_COLORS.psycheLight, 0.5);
const COLOR_BASIN_SHADE = mix(WORLD_COLORS.psycheMid, WORLD_COLORS.psycheDark, 0.7);
const COLOR_BASIN_FLOOR = mix(WORLD_COLORS.psycheMid, WORLD_COLORS.psycheDark, 0.26);
const COLOR_CRATER_LIT = mix(WORLD_COLORS.psycheMid, WORLD_COLORS.psycheLight, 0.85);
const COLOR_CRATER_SHADE = WORLD_COLORS.psycheDark;
const COLOR_CRATER_FLOOR = mix(WORLD_COLORS.psycheMid, WORLD_COLORS.psycheDark, 0.4);
/** A thin rim all the way round keeps the night side readable against the sky. */
const COLOR_RIM = rgba(WORLD_COLORS.psycheMid, 0.55);

/** Night side: a dark violet-grey veil that still lets the surface show through. */
const NIGHT = nightStops(mix(WORLD_COLORS.psycheDark, UI_COLORS.space0, 0.6), 0.86);
/** The brighter rim on the sunlit side, with a faint warm (metallic) tint. */
const COLOR_LIMB = rgba(mix(WORLD_COLORS.psycheLight, WORLD_COLORS.psycheMetal, 0.35), 0.6);

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

const DEFAULT_STYLE: AsteroidStyle = {};
/** Pits are drawn from this radius on; below it they would be specks of a pixel or two. */
const PITS_FROM_RADIUS = 70;

/** Fills every visible patch of a list with one colour (a single fill call). */
function fillPatches(
  g: CanvasRenderingContext2D,
  patches: readonly Patch[],
  radius: number,
  color: string,
): void {
  g.beginPath();
  let any = false;
  for (let i = 0; i < patches.length; i++) {
    if (tracePatch(g, patches[i] as Patch, view, radius)) any = true;
  }
  if (!any) return;
  g.fillStyle = color;
  g.fill();
}

/**
 * Draws craters the flat-vector way, in three fills that sit inside one another:
 *  1. the whole crater in the LIT colour,
 *  2. a slightly smaller copy, pushed towards the Sun, in the SHADE colour: what
 *     stays visible of step 1 is a bright crescent on the far wall,
 *  3. the floor, smaller again: what stays visible of step 2 is a dark crescent
 *     on the wall nearest the Sun.
 *
 * `rim` and `wall` are the widths of those two crescents as fractions of the
 * crater's radius; `sizes` are the angular radii of the craters, and only the
 * first `count` craters of the list are drawn.
 */
function fillCraters(
  g: CanvasRenderingContext2D,
  patches: readonly Patch[],
  sizes: readonly number[],
  count: number,
  radius: number,
  lightX: number,
  lightY: number,
  rim: number,
  wall: number,
  lit: string,
  shade: string,
  floor: string,
): void {
  for (let pass = 0; pass < 3; pass++) {
    // How much smaller this layer is, and how far it is pushed towards the Sun.
    const shrink = pass === 0 ? 0 : pass === 1 ? rim : rim + wall;
    const push = pass === 0 ? 0 : pass === 1 ? rim : rim - wall;
    g.beginPath();
    let any = false;
    for (let i = 0; i < count; i++) {
      const patch = patches[i] as Patch;
      // Near the edge of the disc a crater is seen side-on, so the push shrinks too.
      const front = Math.max(0, Math.min(1, patchFacing(patch, view)));
      const reach = (sizes[i] as number) * radius * front * push;
      if (tracePatch(g, patch, view, radius, lightX * reach, lightY * reach, 1 - shrink)) {
        any = true;
      }
    }
    if (!any) continue;
    g.fillStyle = pass === 0 ? lit : pass === 1 ? shade : floor;
    g.fill();
  }
}

/**
 * Draws asteroid Psyche centred on (x, y).
 *
 * `radius` is the half-length of the long axis in CSS px: seen side-on the
 * asteroid is about `2 * radius` px wide and two thirds as high. Animate
 * `style.spin` to make it turn; one full turn is 2 PI. The context is left exactly
 * as it was found.
 */
export function drawPsyche(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  style: AsteroidStyle = DEFAULT_STYLE,
): void {
  if (!(radius > 0) || !Number.isFinite(radius)) return;
  const high = (style.detail ?? (radius < 40 ? 'low' : 'high')) === 'high';
  const tilt = style.tilt ?? 0;
  // The light direction in the asteroid's own (tilted) frame.
  const lightAngle = (style.lightAngle ?? DEFAULT_LIGHT_ANGLE) - tilt;
  const lightX = Math.cos(lightAngle);
  const lightY = Math.sin(lightAngle);
  const count = high ? OUTLINE_POINTS_HIGH : OUTLINE_POINTS_LOW;
  computeOutline(outline, count, style.spin ?? 0, radius);

  g.save();
  g.translate(x, y);
  if (tilt !== 0) g.rotate(tilt);

  // Silhouette, with a faint rim that stays visible on the night side.
  g.beginPath();
  traceSmooth(g, outline, count, 0, 0);
  g.fillStyle = COLOR_BASE;
  g.fill();
  g.strokeStyle = COLOR_RIM;
  g.lineWidth = radius < 20 ? 0.8 : 1.2;
  g.stroke();
  g.clip();

  if (high) {
    fillPatches(g, LIGHT_REGIONS, radius, COLOR_LIGHT_REGION);
    fillPatches(g, DARK_REGIONS, radius, COLOR_DARK_REGION);
  }
  fillCraters(
    g,
    BASINS,
    BASIN_RADII,
    BASINS.length,
    radius,
    lightX,
    lightY,
    0.05,
    0.075,
    COLOR_BASIN_LIT,
    COLOR_BASIN_SHADE,
    COLOR_BASIN_FLOOR,
  );
  if (high) {
    fillPatches(g, METAL_PATCHES, radius, COLOR_METAL);
    fillPatches(g, METAL_GLINTS, radius, COLOR_METAL_GLINT);
    fillCraters(
      g,
      CRATERS,
      CRATER_RADII,
      radius >= PITS_FROM_RADIUS ? CRATERS.length : CRATER_SPECS.length,
      radius,
      lightX,
      lightY,
      0.12,
      0.16,
      COLOR_CRATER_LIT,
      COLOR_CRATER_SHADE,
      COLOR_CRATER_FLOOR,
    );
  }

  // A brighter rim on the sunlit edge: the silhouette minus a copy of itself that
  // is pushed away from the Sun. With the "evenodd" rule only the part covered by
  // exactly one of the two outlines is filled, which is that thin crescent (its
  // twin on the night side lies outside the clip).
  const rim = Math.max(1, radius * (high ? LIMB_WIDTH : LIMB_WIDTH * 1.6));
  g.beginPath();
  traceSmooth(g, outline, count, 0, 0);
  traceSmooth(g, outline, count, -lightX * rim, -lightY * rim);
  g.fillStyle = COLOR_LIMB;
  g.fill('evenodd');

  // The night side is painted in "light space": x axis towards the Sun, one unit
  // = one radius. The gradient is defined there once and reused for every size
  // and every direction of the light.
  g.rotate(lightAngle);
  g.scale(radius, radius);
  g.fillStyle = cachedLinearGradient(
    g,
    'art-psyche-night',
    TERMINATOR_AT + TERMINATOR_SOFTNESS,
    0,
    TERMINATOR_AT - TERMINATOR_SOFTNESS,
    0,
    NIGHT.outside,
  );
  g.fillRect(-1.2, -1.2, 2.4, 2.4);

  g.restore();
}
