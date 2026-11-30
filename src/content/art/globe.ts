/**
 * Shared maths for round bodies that turn: asteroid Psyche, Earth and Mars.
 *
 * The idea in three steps:
 *  1. A body is an ellipsoid (a ball is the special case with three equal axes).
 *     Things on its surface are described once, in the body's own coordinates:
 *     x and y lie in its equator, z is the spin axis (north).
 *  2. For every frame a GlobeView holds the nine numbers that turn a surface point
 *     into a screen position and tell whether it faces the viewer.
 *  3. A Patch is an area on the surface (a continent, a crater, a dark region),
 *     stored as a ring of rim points. tracePatch() projects the ring; whatever is
 *     on the far side is pushed out beyond the edge of the disc, where the caller's
 *     clip removes it. That is what makes features slide over the disc, flatten
 *     near the edge and vanish around it.
 *
 * Nothing in here creates objects per frame: the projections reuse two scratch
 * buffers.
 *
 * This file is internal to src/content/art: games import from '@/content/art'.
 */

import { rgba } from '@/engine/color';
import { cachedRadialGradient, type GradientStop } from '@/engine/draw';
import { DEG_TO_RAD, TAU } from '@/engine/math';

// ---------------------------------------------------------------------------
// The view: how the body is turned in this frame
// ---------------------------------------------------------------------------

/**
 * Orientation of a body for one frame. All positions are in units of the body's
 * longest half-axis; screen y points down as on the canvas.
 */
export interface GlobeView {
  /** Row that gives the screen x of a surface point (x, y, z on the unit ball). */
  xx: number;
  xy: number;
  xz: number;
  /** Row that gives the screen y. */
  yx: number;
  yy: number;
  yz: number;
  /** Row that is positive when the surface at that point faces the viewer. */
  fx: number;
  fy: number;
  fz: number;
  /** The outline of the body is the ellipse  ox*x*x + 2*oxy*x*y + oy*y*y = 1. */
  ox: number;
  oxy: number;
  oy: number;
}

/** Creates a view object to keep and refill every frame with setGlobeView(). */
export function createGlobeView(): GlobeView {
  return { xx: 1, xy: 0, xz: 0, yx: 0, yy: 0, yz: -1, fx: 0, fy: -1, fz: 0, ox: 1, oxy: 0, oy: 1 };
}

/**
 * Fills `view` for a body with half-axes a, b, c (c is the spin axis) that has
 * turned by `spin` radians and whose north pole leans towards the viewer by
 * `inclination` radians. North is up on screen; with spin 0 the viewer looks at
 * longitude -90 degrees, and features drift from left to right as spin grows.
 */
export function setGlobeView(
  view: GlobeView,
  spin: number,
  inclination: number,
  a: number,
  b: number,
  c: number,
): void {
  const cosSpin = Math.cos(spin);
  const sinSpin = Math.sin(spin);
  const cosInc = Math.cos(inclination);
  const sinInc = Math.sin(inclination);

  view.xx = a * cosSpin;
  view.xy = -b * sinSpin;
  view.xz = 0;
  view.yx = -a * sinSpin * sinInc;
  view.yy = -b * cosSpin * sinInc;
  view.yz = -c * cosInc;
  // The surface normal of an ellipsoid at a point is that point divided by the
  // squared axes, which is where the divisions come from.
  view.fx = (-sinSpin * cosInc) / a;
  view.fy = (-cosSpin * cosInc) / b;
  view.fz = sinInc / c;

  // Outline: the shadow of the ellipsoid on the screen is an ellipse whose shape
  // matrix is (rows x and y) times (rows x and y) transposed; invert it once here.
  const q11 = view.xx * view.xx + view.xy * view.xy;
  const q12 = view.xx * view.yx + view.xy * view.yy;
  const q22 = view.yx * view.yx + view.yy * view.yy + view.yz * view.yz;
  const determinant = q11 * q22 - q12 * q12;
  view.ox = q22 / determinant;
  view.oxy = -q12 / determinant;
  view.oy = q11 / determinant;
}

/** Distance from the centre to the outline of the body in the screen direction (cos, sin). */
export function outlineRadius(view: GlobeView, cos: number, sin: number): number {
  return 1 / Math.sqrt(view.ox * cos * cos + 2 * view.oxy * cos * sin + view.oy * sin * sin);
}

// ---------------------------------------------------------------------------
// Patches: areas on the surface
// ---------------------------------------------------------------------------

/** An area on the surface of a body. Create with makePatch(). */
export interface Patch {
  /** Centre as a point on the unit ball, in body coordinates. */
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  /** Rim points on the unit ball, as x, y, z triples. */
  readonly rim: Float32Array;
}

/** Optional shape of a patch. Without any of these it is a circle. */
export interface PatchShape {
  /** East-west size relative to north-south: 2 makes the patch twice as wide. Default 1. */
  stretch?: number;
  /** Turns the patch around its own centre, in degrees. Default 0. */
  turn?: number;
  /**
   * Makes the rim irregular: pairs of [amount, phase in degrees] for 2, 3, 4 ...
   * bumps around the rim. `[0.2, 40, 0.1, 200]` gives a potato-like outline.
   */
  wobble?: readonly number[];
  /** Number of rim points. Default 20; use fewer for small craters. */
  points?: number;
}

/** Most rim points a patch may have (the scratch buffers are sized for it). */
const MAX_RIM_POINTS = 40;
const DEFAULT_RIM_POINTS = 20;

/**
 * Describes an area on a body: its centre (longitude and latitude in degrees) and
 * its radius as an angle in radians seen from the body's centre (0.3 is a patch
 * that covers roughly a sixth of the visible disc's width).
 *
 * Call this once, at module level; the result is plain numbers and needs no canvas.
 */
export function makePatch(
  longitude: number,
  latitude: number,
  radius: number,
  shape: PatchShape = {},
): Patch {
  const count = Math.max(
    6,
    Math.min(MAX_RIM_POINTS, Math.floor(shape.points ?? DEFAULT_RIM_POINTS)),
  );
  const stretch = shape.stretch ?? 1;
  const turn = (shape.turn ?? 0) * DEG_TO_RAD;
  const wobble = shape.wobble ?? [];

  const lon = longitude * DEG_TO_RAD;
  const lat = latitude * DEG_TO_RAD;
  const cx = Math.cos(lat) * Math.cos(lon);
  const cy = Math.cos(lat) * Math.sin(lon);
  const cz = Math.sin(lat);
  // Local east and north directions on the surface at the centre.
  let ex = -cy;
  let ey = cx;
  const eastLength = Math.hypot(ex, ey);
  if (eastLength < 1e-6) {
    // Exactly on a pole there is no "east": any direction will do.
    ex = 1;
    ey = 0;
  } else {
    ex /= eastLength;
    ey /= eastLength;
  }
  const nx = -cz * ey;
  const ny = cz * ex;
  const nz = cx * ey - cy * ex;

  const rim = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const around = (i / count) * TAU;
    let size = radius;
    for (let w = 0; w + 1 < wobble.length; w += 2) {
      const bumps = w / 2 + 2;
      const amount = wobble[w] as number;
      const phase = (wobble[w + 1] as number) * DEG_TO_RAD;
      size *= 1 + amount * Math.cos(bumps * around + phase);
    }
    // Offset from the centre in the local east/north plane, then turned.
    const east = Math.cos(around) * size * stretch;
    const north = Math.sin(around) * size;
    const turnedEast = east * Math.cos(turn) - north * Math.sin(turn);
    const turnedNorth = east * Math.sin(turn) + north * Math.cos(turn);
    // Walk that far over the ball's surface in that direction.
    const angle = Math.hypot(turnedEast, turnedNorth);
    const along = angle > 0 ? Math.sin(angle) / angle : 0;
    const cosAngle = Math.cos(angle);
    rim[i * 3] = cx * cosAngle + (ex * turnedEast + nx * turnedNorth) * along;
    rim[i * 3 + 1] = cy * cosAngle + (ey * turnedEast + ny * turnedNorth) * along;
    rim[i * 3 + 2] = cz * cosAngle + nz * turnedNorth * along;
  }
  return { cx, cy, cz, rim };
}

/** How squarely the centre of a patch faces the viewer: above 0 on the near side, below on the far side. */
export function patchFacing(patch: Patch, view: GlobeView): number {
  return view.fx * patch.cx + view.fy * patch.cy + view.fz * patch.cz;
}

/** Projected rim points of the patch being traced (x, y pairs), plus room for edge crossings. */
const projected = new Float32Array(MAX_RIM_POINTS * 4);
/** The "faces the viewer" value of every rim point. */
const facing = new Float32Array(MAX_RIM_POINTS);
/** Hidden rim points are moved out to this many body radii, beyond any outline. */
const PUSH_OUT = 1.8;

/**
 * Adds the visible part of a patch to `path` as one closed, smooth shape, and
 * returns false (adding nothing) when the patch is entirely on the far side.
 *
 * The caller must clip to the body's outline first: the part of the patch that
 * has turned out of sight is drawn outside the outline on purpose.
 *
 * `scale` is the body's long radius in the caller's units. `shiftX`, `shiftY` and
 * `grow` move and resize the shape on screen about its own centre; craters use
 * them to draw a lit and a shaded copy of the same rim.
 */
export function tracePatch(
  path: CanvasPath,
  patch: Patch,
  view: GlobeView,
  scale: number,
  shiftX = 0,
  shiftY = 0,
  grow = 1,
): boolean {
  const rim = patch.rim;
  const count = rim.length / 3;
  let visible = 0;
  for (let i = 0; i < count; i++) {
    const x = rim[i * 3] as number;
    const y = rim[i * 3 + 1] as number;
    const z = rim[i * 3 + 2] as number;
    const front = view.fx * x + view.fy * y + view.fz * z;
    facing[i] = front;
    if (front >= 0) visible++;
  }
  if (visible === 0) return false;

  const centreX = (view.xx * patch.cx + view.xy * patch.cy + view.xz * patch.cz) * scale;
  const centreY = (view.yx * patch.cx + view.yy * patch.cy + view.yz * patch.cz) * scale;
  const pushed = PUSH_OUT * scale;

  // Pass 1: project every rim point. Where the rim dips behind the edge of the
  // disc, add the crossing point so that the shape follows the edge closely.
  let used = 0;
  for (let i = 0; i < count; i++) {
    const next = i + 1 < count ? i + 1 : 0;
    const x = rim[i * 3] as number;
    const y = rim[i * 3 + 1] as number;
    const z = rim[i * 3 + 2] as number;
    let sx = (view.xx * x + view.xy * y + view.xz * z) * scale;
    let sy = (view.yx * x + view.yy * y + view.yz * z) * scale;
    const front = facing[i] as number;
    if (front < 0) {
      const length = Math.hypot(sx, sy);
      const factor = length > 1e-6 ? pushed / length : 0;
      sx *= factor;
      sy *= factor;
    } else {
      sx = centreX + (sx - centreX) * grow + shiftX;
      sy = centreY + (sy - centreY) * grow + shiftY;
    }
    projected[used * 2] = sx;
    projected[used * 2 + 1] = sy;
    used++;

    const nextFront = facing[next] as number;
    if (front < 0 !== nextFront < 0) {
      // Linear step to where "facing" passes through zero: a point on the edge.
      const t = front / (front - nextFront);
      const mx = x + ((rim[next * 3] as number) - x) * t;
      const my = y + ((rim[next * 3 + 1] as number) - y) * t;
      const mz = z + ((rim[next * 3 + 2] as number) - z) * t;
      const ex = (view.xx * mx + view.xy * my + view.xz * mz) * scale;
      const ey = (view.yx * mx + view.yy * my + view.yz * mz) * scale;
      // Nudged outwards a little so the fill is sure to reach the clip edge.
      projected[used * 2] = ex * 1.06;
      projected[used * 2 + 1] = ey * 1.06;
      used++;
    }
  }

  // Pass 2: a smooth closed curve. Every point is a control point and the curve
  // passes through the midpoints between neighbours.
  const lastX = projected[(used - 1) * 2] as number;
  const lastY = projected[(used - 1) * 2 + 1] as number;
  const firstX = projected[0] as number;
  const firstY = projected[1] as number;
  path.moveTo((lastX + firstX) / 2, (lastY + firstY) / 2);
  for (let i = 0; i < used; i++) {
    const next = i + 1 < used ? i + 1 : 0;
    const x = projected[i * 2] as number;
    const y = projected[i * 2 + 1] as number;
    const nextX = projected[next * 2] as number;
    const nextY = projected[next * 2 + 1] as number;
    path.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
  }
  path.closePath();
  return true;
}

// ---------------------------------------------------------------------------
// Light and shade
// ---------------------------------------------------------------------------

/** Gradient stops for the night side: see nightStops(). */
export interface NightStops {
  /** Clear in the middle, dark outside: used when more than half the disc is lit. */
  readonly outside: readonly GradientStop[];
  /** Dark in the middle, clear outside: used for a crescent. */
  readonly inside: readonly GradientStop[];
}

/**
 * Builds the gradient stops for a soft day/night edge in the given night colour.
 * `strength` (0..1) is how opaque the night side gets: below 1 the surface stays
 * faintly visible, so a body is never a black hole in the sky.
 */
export function nightStops(color: string, strength: number): NightStops {
  // Five steps of an S-curve: the edge fades in and out gently.
  const curve: readonly number[] = [0, 0.12, 0.5, 0.88, 1];
  const outside: GradientStop[] = [];
  const inside: GradientStop[] = [];
  for (let i = 0; i < curve.length; i++) {
    const offset = i / (curve.length - 1);
    outside.push([offset, rgba(color, (curve[i] as number) * strength)]);
    inside.push([offset, rgba(color, (curve[curve.length - 1 - i] as number) * strength)]);
  }
  return { outside, inside };
}

/**
 * Paints the night side of a round body.
 *
 * Call it in "light space": the origin at the centre of the body, the x axis
 * pointing AT the light source, one unit equal to the body's radius, and the
 * canvas clipped to the body.
 *
 * `elevation` says how far the light source is in front of the screen, as an
 * angle: PI/2 lights the whole disc, 0 lights exactly half of it and negative
 * values leave a crescent. `softness` is the half-width of the blurred edge in
 * body radii. `key` names the cached gradient (one fixed name per kind of body).
 */
export function fillNightSide(
  g: CanvasRenderingContext2D,
  key: string,
  elevation: number,
  softness: number,
  stops: NightStops,
): void {
  const sine = Math.sin(elevation);
  const size = Math.max(Math.abs(sine), 0.03);
  // The day/night line is half an ellipse through the two "poles" of the disc.
  // A circle through those poles and through the ellipse's tip is an excellent
  // stand-in, and a circle is what a radial gradient can draw.
  const centre = (1 - size * size) / (2 * size);
  const radius = centre + size;
  // The blurred edge is centred on that line at half phase and slides towards the
  // dark side as the phase becomes more extreme: a full disc then has no shade at
  // all, and a thin crescent keeps its full brightness.
  const slide = size * size;
  if (sine >= 0) {
    const start = radius - softness * (1 - slide);
    g.fillStyle = cachedRadialGradient(
      g,
      key,
      centre,
      0,
      start,
      centre,
      0,
      start + 2 * softness,
      stops.outside,
    );
  } else {
    // A thin crescent also gets a crisper edge, or it would be all blur.
    const soft = softness * (0.3 + 0.7 * (1 - slide));
    const start = radius - soft * (1 + slide);
    g.fillStyle = cachedRadialGradient(
      g,
      key,
      -centre,
      0,
      start,
      -centre,
      0,
      start + 2 * soft,
      stops.inside,
    );
  }
  g.fillRect(-1.6, -1.6, 3.2, 3.2);
}
