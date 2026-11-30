/**
 * Small math helpers shared by the engine and all games: numbers, angles, 2D
 * vectors, rectangles and text formatting for the HUD.
 *
 * Conventions used everywhere in the project:
 * - Angles are in radians. 0 points right (+x) and, because the canvas y axis
 *   points down, positive angles turn clockwise on screen.
 * - Positions and sizes are in CSS pixels.
 * - A function whose name ends in "Into" writes its result into the `out` object it
 *   is given and creates nothing. Use those in update() and render(), which run
 *   60 times per second; the plain versions return a new object every call.
 */

import type { Rect, Vec2 } from './api';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** A full turn in radians (2 x PI). */
export const TAU = Math.PI * 2;

/** Multiply an angle in degrees by this to get radians: `90 * DEG_TO_RAD` is a quarter turn. */
export const DEG_TO_RAD = Math.PI / 180;

/** Multiply an angle in radians by this to get degrees, for text such as "heading 270 degrees". */
export const RAD_TO_DEG = 180 / Math.PI;

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

/** Limits `value` to the range `min`..`max`. `min` must not be larger than `max`. */
export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/** Limits `value` to 0..1, the range of opacities, progress values and volumes. */
export function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/**
 * Linear interpolation: the value `t` of the way from `a` to `b` (0 gives `a`,
 * 1 gives `b`). `t` is not limited, so 1.5 goes half as far again beyond `b`.
 */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * The opposite of lerp(): how far `value` is from `a` to `b`, as a fraction
 * (`a` gives 0, `b` gives 1). Returns 0 when `a` and `b` are equal, because there
 * is no "way" to measure then.
 */
export function inverseLerp(a: number, b: number, value: number): number {
  if (a === b) return 0;
  return (value - a) / (b - a);
}

/**
 * Converts `value` from one range to another: remap(5, 0, 10, 100, 200) is 150.
 * Pass `clampResult = true` to keep the result between `outMin` and `outMax` when
 * `value` lies outside the input range.
 */
export function remap(
  value: number,
  inMin: number,
  inMax: number,
  outMin: number,
  outMax: number,
  clampResult = false,
): number {
  const t = inverseLerp(inMin, inMax, value);
  return lerp(outMin, outMax, clampResult ? clamp01(t) : t);
}

/**
 * A smooth S-curve between two edges: 0 at or below `edge0`, 1 at or above
 * `edge1`, and in between a curve that starts and ends gently. Use it to fade
 * something in or out without a visible "kink" (same as smoothstep in shaders).
 */
export function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Smoothly follows a target, independent of the frame rate.
 *
 * Returns a value between `current` and `target` that closes a fixed fraction of
 * the gap per second: fast at first, then ever more slowly. `lambda` is the
 * speed (0 or more): after 1 / lambda seconds about 63 % of the gap is closed, so
 * 12 feels snappy and 2 feels lazy.
 *
 * The well-known `value += (target - value) * 0.1` moves a fixed fraction per
 * FRAME, which makes the motion faster on fast displays. This does not.
 */
export function damp(current: number, target: number, lambda: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

/**
 * Moves `current` towards `target` by at most `maxDelta` (0 or more) and never
 * past it. For constant-speed motion: `x = approach(x, goal, speed * dt)`.
 */
export function approach(current: number, target: number, maxDelta: number): number {
  const difference = target - current;
  if (Math.abs(difference) <= maxDelta) return target;
  return current + (difference > 0 ? maxDelta : -maxDelta);
}

/**
 * Rounds `value` to the nearest multiple of `step`: roundTo(37, 5) is 35 and
 * roundTo(0.34, 0.1) is 0.3. Returns `value` unchanged when `step` is not a
 * positive, finite number.
 */
export function roundTo(value: number, step: number): number {
  if (!(step > 0) || !Number.isFinite(step)) return value;
  const count = Math.round(value / step);
  // Steps such as 0.1 cannot be stored exactly, so 3 * 0.1 gives 0.30000000000000004.
  // When the step is one over a whole number (0.1 = 1 / 10), dividing by that whole
  // number gives exactly the nearest value instead.
  const stepsPerUnit = 1 / step;
  return Number.isInteger(stepsPerUnit) ? count / stepsPerUnit : count * step;
}

/**
 * The sign of a number as -1, 0 or 1. Unlike Math.sign() the result is always one
 * of those three: zero, negative zero and NaN all give 0, so it is safe to
 * multiply with.
 */
export function sign0(value: number): number {
  if (value > 0) return 1;
  if (value < 0) return -1;
  return 0;
}

// ---------------------------------------------------------------------------
// Angles
// ---------------------------------------------------------------------------

/**
 * Brings an angle into the range -PI..PI without changing the direction it points
 * in. Angles grow without limit when something keeps turning; wrap them before
 * comparing two directions.
 */
export function wrapAngle(angle: number): number {
  // Already in range: return it untouched, without the rounding the math below adds.
  if (angle >= -Math.PI && angle <= Math.PI) return angle;
  const turned = (angle + Math.PI) % TAU;
  return (turned < 0 ? turned + TAU : turned) - Math.PI;
}

/**
 * The shortest turn from angle `from` to angle `to`, in -PI..PI. Positive means
 * "turn clockwise on screen". From 350 degrees to 10 degrees it is +20 degrees,
 * not -340.
 */
export function angleDelta(from: number, to: number): number {
  return wrapAngle(to - from);
}

/**
 * Interpolates between two angles along the shorter way round, so a turret that
 * turns from 350 degrees to 10 degrees passes through 0 and not through 180.
 * The result is not wrapped: it continues from `a`.
 */
export function lerpAngle(a: number, b: number, t: number): number {
  return a + angleDelta(a, b) * t;
}

// ---------------------------------------------------------------------------
// 2D vectors: versions that return a NEW object
// ---------------------------------------------------------------------------

/** Creates a vector. `vec()` is the zero vector. */
export function vec(x = 0, y = 0): Vec2 {
  return { x, y };
}

/** The sum a + b as a new vector. */
export function add(a: Readonly<Vec2>, b: Readonly<Vec2>): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

/** The difference a - b as a new vector: the arrow that points from `b` to `a`. */
export function sub(a: Readonly<Vec2>, b: Readonly<Vec2>): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

/** The vector `v` made `factor` times as long, as a new vector. */
export function scale(v: Readonly<Vec2>, factor: number): Vec2 {
  return { x: v.x * factor, y: v.y * factor };
}

/** The length of a vector. For a velocity this is the speed. */
export function length(v: Readonly<Vec2>): number {
  return Math.sqrt(v.x * v.x + v.y * v.y);
}

/**
 * The length of a vector, squared. Cheaper than length() because it needs no
 * square root; enough for comparisons such as `lengthSq(v) > maxSpeed * maxSpeed`.
 */
export function lengthSq(v: Readonly<Vec2>): number {
  return v.x * v.x + v.y * v.y;
}

/** The distance between two points. */
export function distance(a: Readonly<Vec2>, b: Readonly<Vec2>): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * The distance between two points, squared. Use it for collision checks, which
 * run many times per frame: `distanceSq(a, b) < radius * radius`.
 */
export function distanceSq(a: Readonly<Vec2>, b: Readonly<Vec2>): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

/**
 * A new vector with the same direction as `v` and length 1. The zero vector has
 * no direction and stays zero (instead of turning into NaN).
 */
export function normalize(v: Readonly<Vec2>): Vec2 {
  return normalizeInto({ x: 0, y: 0 }, v);
}

/**
 * The dot product of two vectors. For two vectors of length 1 it is the cosine of
 * the angle between them: 1 same direction, 0 at right angles, -1 opposite.
 */
export function dot(a: Readonly<Vec2>, b: Readonly<Vec2>): number {
  return a.x * b.x + a.y * b.y;
}

/** The vector `v` turned by `angle` radians (clockwise on screen), as a new vector. */
export function rotate(v: Readonly<Vec2>, angle: number): Vec2 {
  return rotateInto({ x: 0, y: 0 }, v, angle);
}

/**
 * A new vector that points in the direction `angle` (radians) and is `magnitude`
 * long. `fromAngle(ship.heading, thrust)` turns a heading into a push.
 */
export function fromAngle(angle: number, magnitude = 1): Vec2 {
  return { x: Math.cos(angle) * magnitude, y: Math.sin(angle) * magnitude };
}

// ---------------------------------------------------------------------------
// 2D vectors: versions that write into `out` and create nothing
// ---------------------------------------------------------------------------
//
// `out` may be the same object as one of the inputs: addInto(position, position,
// step) moves `position`. It must be an object you may change, so never the
// frozen `viewport.safe`. Every function returns `out`.

/** out = a + b. */
export function addInto(out: Vec2, a: Readonly<Vec2>, b: Readonly<Vec2>): Vec2 {
  out.x = a.x + b.x;
  out.y = a.y + b.y;
  return out;
}

/** out = a - b. */
export function subInto(out: Vec2, a: Readonly<Vec2>, b: Readonly<Vec2>): Vec2 {
  out.x = a.x - b.x;
  out.y = a.y - b.y;
  return out;
}

/** out = v x factor. */
export function scaleInto(out: Vec2, v: Readonly<Vec2>, factor: number): Vec2 {
  out.x = v.x * factor;
  out.y = v.y * factor;
  return out;
}

/**
 * out = a + b x factor. The everyday physics step, in one call and without a
 * temporary vector: `addScaledInto(position, position, velocity, dt)`.
 */
export function addScaledInto(
  out: Vec2,
  a: Readonly<Vec2>,
  b: Readonly<Vec2>,
  factor: number,
): Vec2 {
  out.x = a.x + b.x * factor;
  out.y = a.y + b.y * factor;
  return out;
}

/** out = `v` scaled to length 1. The zero vector stays zero. */
export function normalizeInto(out: Vec2, v: Readonly<Vec2>): Vec2 {
  const size = Math.sqrt(v.x * v.x + v.y * v.y);
  // Also catches NaN, which would otherwise spread into everything it touches.
  if (!(size > 0)) {
    out.x = 0;
    out.y = 0;
    return out;
  }
  out.x = v.x / size;
  out.y = v.y / size;
  return out;
}

/** out = `v` turned by `angle` radians (clockwise on screen). */
export function rotateInto(out: Vec2, v: Readonly<Vec2>, angle: number): Vec2 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // Read both parts before writing: `out` and `v` may be the same object.
  const x = v.x;
  const y = v.y;
  out.x = x * cos - y * sin;
  out.y = x * sin + y * cos;
  return out;
}

/** out = the vector that points in the direction `angle` and is `magnitude` long. */
export function fromAngleInto(out: Vec2, angle: number, magnitude = 1): Vec2 {
  out.x = Math.cos(angle) * magnitude;
  out.y = Math.sin(angle) * magnitude;
  return out;
}

// ---------------------------------------------------------------------------
// Rectangles
// ---------------------------------------------------------------------------

/**
 * True when the point (x, y) lies inside the rectangle. The left and top edges
 * count as inside, the right and bottom edges as outside, so two buttons that
 * share an edge can never both claim the same tap.
 */
export function rectContains(rect: Readonly<Rect>, x: number, y: number): boolean {
  return x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
}

/** The centre of a rectangle as a new vector. */
export function rectCenter(rect: Readonly<Rect>): Vec2 {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** out = the centre of the rectangle. Creates nothing; returns `out`. */
export function rectCenterInto(out: Vec2, rect: Readonly<Rect>): Vec2 {
  out.x = rect.x + rect.width / 2;
  out.y = rect.y + rect.height / 2;
  return out;
}

/**
 * A new rectangle that is `horizontal` smaller on the left and right and
 * `vertical` smaller on the top and bottom (the same as `horizontal` when left
 * out). `insetRect(viewport.safe, 16)` is the play area with a 16 px margin.
 *
 * Negative amounts grow the rectangle. Shrinking by more than half the size
 * leaves a rectangle of size zero at the centre, never one with a negative size.
 */
export function insetRect(rect: Readonly<Rect>, horizontal: number, vertical = horizontal): Rect {
  return insetRectInto({ x: 0, y: 0, width: 0, height: 0 }, rect, horizontal, vertical);
}

/** Like insetRect(), but writes into `out` (which may be `rect` itself) and creates nothing. */
export function insetRectInto(
  out: Rect,
  rect: Readonly<Rect>,
  horizontal: number,
  vertical = horizontal,
): Rect {
  const insetX = Math.min(horizontal, rect.width / 2);
  const insetY = Math.min(vertical, rect.height / 2);
  const x = rect.x + insetX;
  const y = rect.y + insetY;
  const width = rect.width - insetX * 2;
  const height = rect.height - insetY * 2;
  out.x = x;
  out.y = y;
  out.width = width;
  out.height = height;
  return out;
}

// ---------------------------------------------------------------------------
// Text for the HUD
// ---------------------------------------------------------------------------
//
// Both functions build a new string. Call them when the shown value changes (for
// a clock: once per second), not on every frame.

function twoDigits(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/**
 * Formats a duration in seconds as a clock: 75 gives "1:15", 3725 gives "1:02:05".
 *
 * Fractions are cut off, as on a real stopwatch (59.9 shows as "0:59"). For a
 * countdown pass `Math.ceil(secondsLeft)`, so that "0:00" appears only when the
 * time is really up. Negative values and NaN show as "0:00".
 */
export function formatClock(seconds: number): string {
  const total = seconds > 0 && Number.isFinite(seconds) ? Math.floor(seconds) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (hours > 0) return `${hours}:${twoDigits(minutes)}:${twoDigits(rest)}`;
  return `${minutes}:${twoDigits(rest)}`;
}

/** toFixed() accepts at most 100 decimals and throws beyond that. */
const MAX_DECIMALS = 100;

/**
 * Formats a number with a comma between every three digits and a fixed number of
 * decimals (default none): formatNumber(1234567.891, 2) gives "1,234,567.89".
 *
 * It is written by hand instead of using toLocaleString() or Intl.NumberFormat,
 * whose output depends on the language data installed in the browser: a score
 * must look the same on every phone and in every test run.
 */
export function formatNumber(value: number, decimals = 0): string {
  if (!Number.isFinite(value)) return String(value);
  const places = decimals > 0 ? Math.min(Math.floor(decimals), MAX_DECIMALS) : 0;
  const digits = Math.abs(value).toFixed(places);
  // From 1e21 on toFixed() answers in exponent form ("1e+21"): nothing to group.
  if (digits.indexOf('e') !== -1) return String(value);

  const pointIndex = digits.indexOf('.');
  const wholeLength = pointIndex === -1 ? digits.length : pointIndex;
  let text = '';
  for (let i = 0; i < wholeLength; i++) {
    if (i > 0 && (wholeLength - i) % 3 === 0) text += ',';
    text += digits.charAt(i);
  }
  text += digits.slice(wholeLength);
  // No minus sign for a value that rounds to zero: "-0.00" would look like a bug.
  const isNegative = value < 0 && Number(digits) !== 0;
  return isNegative ? `-${text}` : text;
}
