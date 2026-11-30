/**
 * Stateless Canvas 2D drawing helpers.
 *
 * Every helper takes the 2D context as its first argument, named `g`, and works in
 * CSS pixels (the Surface has already applied the device-pixel scale).
 *
 * TRACE or PAINT? One naming rule covers the whole file:
 *  - A helper named after a shape (circle, ring, polygon, star, roundRectPath ...)
 *    only TRACES it: it starts a fresh path for you and stops there. You then call
 *    g.fill(), g.stroke() or g.clip(). One helper therefore serves filled shapes,
 *    outlines and clipping masks alike.
 *  - A helper whose name starts with fill, stroke or draw PAINTS straight away.
 *
 * Angles are in radians and follow the Canvas convention: 0 points right and
 * positive angles turn clockwise on screen.
 */

import { TAU } from './math';

// ---------------------------------------------------------------------------
// Rounded rectangles
// ---------------------------------------------------------------------------

/**
 * Corner radius for a rounded rectangle: one number for all four corners, or
 * `[topLeft, topRight, bottomRight, bottomLeft]` to round corners individually.
 */
export type CornerRadii =
  | number
  | readonly [topLeft: number, topRight: number, bottomRight: number, bottomLeft: number];

/**
 * Traces a rectangle with rounded corners.
 *
 * The context's built-in rounded-rectangle method is newer than our minimum
 * browsers, so this is built from arcTo(), which every browser supports. Each
 * radius is limited to half the shorter side, so a huge radius gives a pill shape
 * instead of a broken outline.
 */
export function roundRectPath(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: CornerRadii = 0,
): void {
  if (width < 0) {
    x += width;
    width = -width;
  }
  if (height < 0) {
    y += height;
    height = -height;
  }
  const limit = Math.min(width, height) / 2;
  const uniform = typeof radius === 'number';
  const topLeft = cornerRadius(uniform ? radius : radius[0], limit);
  const topRight = cornerRadius(uniform ? radius : radius[1], limit);
  const bottomRight = cornerRadius(uniform ? radius : radius[2], limit);
  const bottomLeft = cornerRadius(uniform ? radius : radius[3], limit);
  const right = x + width;
  const bottom = y + height;

  g.beginPath();
  g.moveTo(x + topLeft, y);
  g.arcTo(right, y, right, bottom, topRight);
  g.arcTo(right, bottom, x, bottom, bottomRight);
  g.arcTo(x, bottom, x, y, bottomLeft);
  g.arcTo(x, y, right, y, topLeft);
  g.closePath();
}

/** Fills a rounded rectangle with the current fillStyle. */
export function fillRoundRect(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: CornerRadii = 0,
): void {
  roundRectPath(g, x, y, width, height, radius);
  g.fill();
}

/** Outlines a rounded rectangle with the current strokeStyle and lineWidth. */
export function strokeRoundRect(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: CornerRadii = 0,
): void {
  roundRectPath(g, x, y, width, height, radius);
  g.stroke();
}

/** arcTo() throws on a negative radius, so negatives and not-a-number become 0. */
function cornerRadius(radius: number, limit: number): number {
  return radius > 0 ? Math.min(radius, limit) : 0;
}

// ---------------------------------------------------------------------------
// Circles, rings and arcs
// ---------------------------------------------------------------------------

/**
 * The canvas throws an error for a negative radius, which would abort the whole
 * frame. Animated sizes can dip below zero by accident, so radii are floored at 0.
 * Written as a comparison because Math.max() would let not-a-number through.
 */
function safeRadius(radius: number): number {
  if (radius > 0) return radius;
  return 0;
}

/** Traces a full circle. */
export function circle(g: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  g.beginPath();
  g.arc(x, y, safeRadius(radius), 0, TAU);
}

/** Fills a circle with the current fillStyle. */
export function fillCircle(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
): void {
  circle(g, x, y, radius);
  g.fill();
}

/** Outlines a circle with the current strokeStyle and lineWidth. */
export function strokeCircle(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
): void {
  circle(g, x, y, radius);
  g.stroke();
}

/**
 * Traces a ring (a disc with a round hole). g.fill() paints only the band between
 * the two radii; g.stroke() outlines both circles.
 */
export function ring(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  innerRadius: number,
  outerRadius: number,
): void {
  const inner = safeRadius(innerRadius);
  g.beginPath();
  g.arc(x, y, safeRadius(outerRadius), 0, TAU);
  // The hole runs the opposite way round, which is what makes fill() leave it empty.
  g.moveTo(x + inner, y);
  g.arc(x, y, inner, 0, TAU, true);
}

/** Traces an open arc (part of a circle's outline), ready for g.stroke(). */
export function arc(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  startAngle: number,
  endAngle: number,
  anticlockwise = false,
): void {
  g.beginPath();
  g.arc(x, y, safeRadius(radius), startAngle, endAngle, anticlockwise);
}

/** Traces a pie slice running clockwise from `startAngle` to `endAngle`. */
export function sector(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  startAngle: number,
  endAngle: number,
): void {
  g.beginPath();
  g.moveTo(x, y);
  g.arc(x, y, safeRadius(radius), startAngle, endAngle);
  g.closePath();
}

/**
 * Traces part of a ring, clockwise from `startAngle` to `endAngle`. Fill it to get
 * the classic circular gauge or progress indicator.
 */
export function ringSegment(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  innerRadius: number,
  outerRadius: number,
  startAngle: number,
  endAngle: number,
): void {
  g.beginPath();
  g.arc(x, y, safeRadius(outerRadius), startAngle, endAngle);
  g.arc(x, y, safeRadius(innerRadius), endAngle, startAngle, true);
  g.closePath();
}

// ---------------------------------------------------------------------------
// Lines and polygons
// ---------------------------------------------------------------------------

/** Traces a straight line, ready for g.stroke(). */
export function line(
  g: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  g.beginPath();
  g.moveTo(x1, y1);
  g.lineTo(x2, y2);
}

/**
 * Traces an open chain of line segments through `points`, a flat list of
 * coordinates `[x0, y0, x1, y1, ...]`.
 *
 * A flat list (a plain array or a Float32Array) lets a game keep a trail or a
 * predicted path in one preallocated buffer. `count` is the number of POINTS to
 * use when only the first part of the buffer is filled.
 */
export function polyline(
  g: CanvasRenderingContext2D,
  points: ArrayLike<number>,
  count: number = points.length / 2,
): void {
  tracePoints(g, points, count);
}

/** Traces a closed polygon through `points` (`[x0, y0, x1, y1, ...]`, see polyline). */
export function polygon(
  g: CanvasRenderingContext2D,
  points: ArrayLike<number>,
  count: number = points.length / 2,
): void {
  if (tracePoints(g, points, count) > 0) g.closePath();
}

/** Starts a new path through the first `count` points and returns how many were used. */
function tracePoints(
  g: CanvasRenderingContext2D,
  points: ArrayLike<number>,
  count: number,
): number {
  const available = Math.floor(points.length / 2);
  const used = count > 0 ? Math.min(Math.floor(count), available) : 0;
  g.beginPath();
  for (let i = 0; i < used; i++) {
    const px = points[i * 2] as number;
    const py = points[i * 2 + 1] as number;
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  return used;
}

/**
 * Most sides of a regular polygon, and most tips of a star. Far beyond this the
 * shape would look like a circle anyway, and a wild number (a bug elsewhere) must
 * not be able to freeze the frame.
 */
const MAX_SIDES = 360;

/** A whole number between `least` and MAX_SIDES (not-a-number gives `least`). */
function sideCount(wanted: number, least: number): number {
  if (!(wanted >= least)) return least;
  return Math.min(Math.floor(wanted), MAX_SIDES);
}

/**
 * Traces a polygon with equal sides (3 = triangle, 6 = hexagon ...). With
 * `rotation` 0 the first corner points straight up.
 */
export function regularPolygon(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  sides: number,
  rotation = 0,
): void {
  traceSpokes(g, x, y, radius, radius, sideCount(sides, 3), rotation);
}

/**
 * Traces a star with `points` tips (default 5). `outerRadius` reaches the tips and
 * `innerRadius` the notches between them. With `rotation` 0 one tip points straight up.
 */
export function star(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  outerRadius: number,
  innerRadius: number,
  points = 5,
  rotation = 0,
): void {
  traceSpokes(g, x, y, outerRadius, innerRadius, sideCount(points, 2) * 2, rotation);
}

/** Corners placed evenly around a centre, alternating between two radii, starting at the top. */
function traceSpokes(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  evenRadius: number,
  oddRadius: number,
  corners: number,
  rotation: number,
): void {
  const step = TAU / corners;
  g.beginPath();
  for (let i = 0; i < corners; i++) {
    const angle = rotation - Math.PI / 2 + i * step;
    const radius = i % 2 === 0 ? evenRadius : oddRadius;
    const px = x + Math.cos(angle) * radius;
    const py = y + Math.sin(angle) * radius;
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.closePath();
}

/**
 * Traces an arrow from (x1, y1) to (x2, y2): a shaft plus a V-shaped head at the
 * end point. Call g.stroke() to draw it (round line caps and joins look best).
 *
 * The head shrinks on arrows shorter than `headLength`, so a tiny velocity vector
 * does not get an oversized head, and an arrow of zero length draws nothing.
 */
export function arrow(
  g: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  headLength = 10,
  headAngle = Math.PI / 6,
): void {
  g.beginPath();
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.sqrt(dx * dx + dy * dy);
  if (!(length > 0)) return;

  const direction = Math.atan2(dy, dx);
  const barb = Math.min(headLength, length);
  g.moveTo(x1, y1);
  g.lineTo(x2, y2);
  g.moveTo(
    x2 - barb * Math.cos(direction - headAngle),
    y2 - barb * Math.sin(direction - headAngle),
  );
  g.lineTo(x2, y2);
  g.lineTo(
    x2 - barb * Math.cos(direction + headAngle),
    y2 - barb * Math.sin(direction + headAngle),
  );
}

/**
 * Traces a solid triangular arrow head whose tip sits at (x, y) and points along
 * `angle`. Fill it to cap a curved path, or to mark a direction on its own.
 */
export function arrowHead(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  length: number,
  width: number = length,
): void {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const baseX = x - cos * length;
  const baseY = y - sin * length;
  const half = width / 2;
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(baseX - sin * half, baseY + cos * half);
  g.lineTo(baseX + sin * half, baseY - cos * half);
  g.closePath();
}

// ---------------------------------------------------------------------------
// Dashed strokes
// ---------------------------------------------------------------------------

/** Reused for every dashed stroke so that the helpers never create a pattern array. */
const dashPattern: [number, number] = [0, 0];

function setDash(g: CanvasRenderingContext2D, dash: number, gap: number, offset: number): void {
  dashPattern[0] = dash;
  dashPattern[1] = gap;
  g.setLineDash(dashPattern);
  g.lineDashOffset = offset;
}

/**
 * Strokes a dashed line: `dash` px drawn, then `gap` px skipped. Animate `offset`
 * to make the dashes march along the line.
 *
 * The dash settings are put back afterwards, so later strokes stay solid.
 */
export function strokeDashedLine(
  g: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  dash: number,
  gap: number = dash,
  offset = 0,
): void {
  g.save();
  setDash(g, dash, gap, offset);
  g.beginPath();
  g.moveTo(x1, y1);
  g.lineTo(x2, y2);
  g.stroke();
  g.restore();
}

/**
 * Strokes a dashed circle (an orbit guide, a target marker ...). Animate `offset`
 * to make the dashes travel around it. The dash settings are put back afterwards.
 */
export function strokeDashedCircle(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  dash: number,
  gap: number = dash,
  offset = 0,
): void {
  g.save();
  setDash(g, dash, gap, offset);
  g.beginPath();
  g.arc(x, y, safeRadius(radius), 0, TAU);
  g.stroke();
  g.restore();
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/**
 * Runs `fn` between g.save() and g.restore(), so transforms, clips and styles set
 * inside cannot leak out, even if `fn` throws. Returns whatever `fn` returns.
 *
 * An arrow function written at the call site is created anew on every call; in a
 * loop that runs hundreds of times per frame use plain g.save() / g.restore().
 */
export function withState<T>(
  g: CanvasRenderingContext2D,
  fn: (g: CanvasRenderingContext2D) => T,
): T {
  g.save();
  try {
    return fn(g);
  } finally {
    g.restore();
  }
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

/**
 * The fonts used for canvas text: the device's own interface font (San Francisco
 * on iOS and macOS, Roboto on Android, Segoe UI on Windows). System fonts need no
 * download and are already on screen in the HTML parts of the game.
 */
export const FONT_STACK =
  "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

/** Horizontal alignment of text relative to its x position. */
export type TextAlign = 'left' | 'center' | 'right';

/** Font sizes are kept within this range, in px. */
const MIN_FONT_SIZE = 1;
const MAX_FONT_SIZE = 999;

const FONT_FAMILY_LIMIT = 8;
const FONT_VARIANT_LIMIT = 256;
/** Most text widths remembered at once, over all fonts. Reaching it empties the cache. */
const MEASURE_CACHE_LIMIT = 2000;

const fontCache = new Map<string, Map<number, string>>();
/** Text widths, by font string and then by text. */
const measureCache = new Map<string, Map<string, number>>();
let measureCacheSize = 0;

/**
 * Builds the value for `g.font`, for example "600 18px system-ui, ...". Strings
 * are cached so that setting the font every frame creates no garbage. Sizes are
 * kept between 1 and 999 px and rounded to a hundredth of a pixel.
 */
export function fontString(sizePx: number, weight = 400, family: string = FONT_STACK): string {
  const hundredths = Math.round(fontSizeInRange(sizePx) * 100);
  const key = weight * 100_000 + hundredths;

  let variants = fontCache.get(family);
  if (variants === undefined) {
    if (fontCache.size >= FONT_FAMILY_LIMIT) fontCache.clear();
    variants = new Map();
    fontCache.set(family, variants);
  }
  let font = variants.get(key);
  if (font === undefined) {
    if (variants.size >= FONT_VARIANT_LIMIT) variants.clear();
    font = `${weight} ${hundredths / 100}px ${family}`;
    variants.set(key, font);
  }
  return font;
}

/** Brings a font size into the supported range (not-a-number becomes the minimum). */
function fontSizeInRange(sizePx: number): number {
  if (!(sizePx >= MIN_FONT_SIZE)) return MIN_FONT_SIZE;
  return Math.min(sizePx, MAX_FONT_SIZE);
}

/** Sets the context font to `sizePx` at the given weight (400 normal, 700 bold). */
export function setFont(
  g: CanvasRenderingContext2D,
  sizePx: number,
  weight = 400,
  family: string = FONT_STACK,
): void {
  g.font = fontString(sizePx, weight, family);
}

/**
 * Width of `text` in the context's CURRENT font, in CSS px.
 *
 * Measuring text is slow compared with drawing shapes, and games measure the same
 * labels again and again, so results are remembered per font. If a web font is
 * ever added, call clearTextCache() once it has loaded, because the same font
 * string then measures differently.
 */
export function measureCached(g: CanvasRenderingContext2D, text: string): number {
  const font = g.font;
  let widths = measureCache.get(font);
  const known = widths?.get(text);
  if (known !== undefined) return known;

  const width = g.measureText(text).width;
  if (measureCacheSize >= MEASURE_CACHE_LIMIT) {
    clearTextCache();
    widths = undefined;
  }
  if (widths === undefined) {
    widths = new Map();
    measureCache.set(font, widths);
  }
  widths.set(text, width);
  measureCacheSize += 1;
  return width;
}

/** Forgets every remembered text width (see measureCached). */
export function clearTextCache(): void {
  measureCache.clear();
  measureCacheSize = 0;
}

/**
 * Finds the largest whole-pixel font size from `maxSize` down to `minSize` at
 * which one line of `text` is no wider than `maxWidth`. Returns `minSize` when
 * even that is too wide, so the caller can then wrap or shorten the text.
 *
 * The context font is left set to the returned size, ready for fillText().
 */
export function fitFontSize(
  g: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxSize: number,
  minSize: number,
  weight = 400,
  family: string = FONT_STACK,
): number {
  const largest = Math.floor(fontSizeInRange(maxSize));
  const smallest = Math.min(largest, Math.ceil(fontSizeInRange(minSize)));
  setFont(g, largest, weight, family);
  if (measureCached(g, text) <= maxWidth) return largest;

  // Binary search over whole pixel sizes. `fits` is the best size known to fit (or
  // the minimum, which is returned even if it does not); `tooBig` never fits.
  let fits = smallest;
  let tooBig = largest;
  while (tooBig - fits > 1) {
    const middle = (fits + tooBig) >> 1;
    setFont(g, middle, weight, family);
    if (measureCached(g, text) <= maxWidth) fits = middle;
    else tooBig = middle;
  }
  setFont(g, fits, weight, family);
  return fits;
}

const LINE_BREAK = /\r?\n/;
const WORD_GAP = /[ \t]+/;

/**
 * Splits `text` into lines no wider than `maxWidth` in the context's current font.
 *
 * - Lines break between words; runs of spaces count as one space.
 * - A newline in the text always starts a new line, and an empty line stays empty.
 * - A single word wider than a whole line is cut into pieces that fit.
 *
 * It returns a new array each time. Wrap when the text or the layout changes and
 * keep the result, rather than wrapping the same text again every frame.
 */
export function wrapText(g: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(LINE_BREAK)) {
    wrapParagraph(g, paragraph, maxWidth, lines);
  }
  return lines;
}

function wrapParagraph(
  g: CanvasRenderingContext2D,
  paragraph: string,
  maxWidth: number,
  lines: string[],
): void {
  let current = '';
  for (const word of paragraph.split(WORD_GAP)) {
    if (word === '') continue;
    const candidate = current === '' ? word : `${current} ${word}`;
    if (measureCached(g, candidate) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current !== '') lines.push(current);
    current = measureCached(g, word) <= maxWidth ? word : breakLongWord(g, word, maxWidth, lines);
  }
  // Pushing unconditionally is what keeps the blank line of an empty paragraph.
  lines.push(current);
}

/**
 * Cuts a word that is wider than a whole line. Full pieces go into `lines`; the
 * last, shorter piece is returned so that following words can share its line.
 */
function breakLongWord(
  g: CanvasRenderingContext2D,
  word: string,
  maxWidth: number,
  lines: string[],
): string {
  let piece = '';
  // for...of walks whole characters, so an emoji is never cut in half.
  for (const character of word) {
    const candidate = piece + character;
    if (piece !== '' && measureCached(g, candidate) > maxWidth) {
      lines.push(piece);
      piece = character;
    } else {
      piece = candidate;
    }
  }
  return piece;
}

/**
 * Draws lines of text (usually from wrapText) with the current font and
 * fillStyle. Line `i` is drawn at `y + i * lineHeight`, using the context's
 * current textBaseline. Returns the height of the block, which is handy for
 * stacking the next element underneath.
 */
export function drawTextBlock(
  g: CanvasRenderingContext2D,
  lines: readonly string[],
  x: number,
  y: number,
  lineHeight: number,
  align: TextAlign = 'left',
): number {
  const previousAlign = g.textAlign;
  g.textAlign = align;
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i];
    if (text !== undefined && text !== '') g.fillText(text, x, y + i * lineHeight);
  }
  g.textAlign = previousAlign;
  return lines.length * lineHeight;
}

// ---------------------------------------------------------------------------
// Gradient cache
// ---------------------------------------------------------------------------

/** One colour stop of a gradient: a position from 0 to 1 and the colour there. */
export type GradientStop = readonly [offset: number, color: string];

interface GradientEntry {
  gradient: CanvasGradient;
  radial: boolean;
  /** The numbers the gradient was created with (x0, y0, x1, y1, or with radii). */
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
  offsets: number[];
  colors: string[];
}

/** Keys are meant to be a few fixed names; a runaway set of keys is simply dropped. */
const GRADIENT_KEY_LIMIT = 64;

const gradientCaches = new WeakMap<CanvasRenderingContext2D, Map<string, GradientEntry>>();

/**
 * Returns a linear gradient from (x0, y0) to (x1, y1), building it only when
 * needed. Creating a gradient is costly, so per-frame code should not do it.
 *
 * `key` names a slot: use one fixed name per gradient ('sky', 'fuel-bar' ...). The
 * gradient is rebuilt automatically whenever its coordinates or stops differ from
 * the previous call, so it can never be stale, for example after a resize.
 *
 * Keep the `stops` array in a constant; an array literal written inside draw()
 * would itself be created again every frame.
 */
export function cachedLinearGradient(
  g: CanvasRenderingContext2D,
  key: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  stops: readonly GradientStop[],
): CanvasGradient {
  return cachedGradient(g, key, false, x0, y0, x1, y1, 0, 0, stops);
}

/**
 * Radial version of cachedLinearGradient: blends from the circle (x0, y0, r0) out
 * to the circle (x1, y1, r1).
 *
 * To shade something that moves (a planet, say), define the gradient around
 * (0, 0) and g.translate() to the object before filling: the gradient moves with
 * the coordinate system, so the cached one is reused wherever the object is.
 */
export function cachedRadialGradient(
  g: CanvasRenderingContext2D,
  key: string,
  x0: number,
  y0: number,
  r0: number,
  x1: number,
  y1: number,
  r1: number,
  stops: readonly GradientStop[],
): CanvasGradient {
  return cachedGradient(g, key, true, x0, y0, safeRadius(r0), x1, y1, safeRadius(r1), stops);
}

function cachedGradient(
  g: CanvasRenderingContext2D,
  key: string,
  radial: boolean,
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
  f: number,
  stops: readonly GradientStop[],
): CanvasGradient {
  let cache = gradientCaches.get(g);
  if (cache === undefined) {
    cache = new Map();
    gradientCaches.set(g, cache);
  }
  const entry = cache.get(key);
  if (
    entry !== undefined &&
    entry.radial === radial &&
    entry.a === a &&
    entry.b === b &&
    entry.c === c &&
    entry.d === d &&
    entry.e === e &&
    entry.f === f &&
    sameStops(entry, stops)
  ) {
    return entry.gradient;
  }

  const gradient = radial
    ? g.createRadialGradient(a, b, c, d, e, f)
    : g.createLinearGradient(a, b, c, d);
  const offsets: number[] = [];
  const colors: string[] = [];
  for (const [offset, color] of stops) {
    gradient.addColorStop(offset > 0 ? Math.min(1, offset) : 0, color);
    offsets.push(offset);
    colors.push(color);
  }
  if (entry === undefined && cache.size >= GRADIENT_KEY_LIMIT) cache.clear();
  cache.set(key, { gradient, radial, a, b, c, d, e, f, offsets, colors });
  return gradient;
}

function sameStops(entry: GradientEntry, stops: readonly GradientStop[]): boolean {
  if (entry.offsets.length !== stops.length) return false;
  for (let i = 0; i < stops.length; i++) {
    const stop = stops[i];
    if (stop === undefined || stop[0] !== entry.offsets[i] || stop[1] !== entry.colors[i]) {
      return false;
    }
  }
  return true;
}
