/**
 * Colour helpers: parsing, blending and WCAG contrast maths.
 *
 * Canvas and CSS both take colours as strings, so these helpers accept strings and
 * return strings. Anything that depends only on the input string is memoised,
 * because games ask for the same few palette colours every single frame.
 */

/** A colour split into channels. `r`, `g`, `b` are whole numbers 0-255; `a` is opacity 0-1. */
export interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

/** What the helpers accept as a colour: a colour string, or channels from parseColor(). */
export type ColorInput = string | Rgba;

/** Caches are emptied when they reach their limit, so odd usage can never leak memory. */
const PARSE_CACHE_LIMIT = 512;
const RGBA_CACHE_LIMIT = 256;

/**
 * rgba() snaps opacity to steps of 1/ALPHA_STEPS. A fade then needs at most 101
 * strings per colour, which is what makes memoising it possible. One step is far
 * too small to see.
 */
const ALPHA_STEPS = 100;

/** WCAG 2.x AA minimum contrast for body text, and for large text or UI graphics. */
const AA_NORMAL_TEXT = 4.5;
const AA_LARGE_TEXT = 3;

const HEX_PATTERN = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTION_PATTERN = /^rgba?\(([^()]*)\)$/i;
/** Splits "r, g, b, a" as well as the newer "r g b / a" spelling. */
const SEPARATOR_PATTERN = /\s*[,/]\s*|\s+/;
const NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)%?$/;

const parseCache = new Map<string, Rgba>();
const rgbaCache = new Map<string, (string | undefined)[]>();

/**
 * Turns a colour string into channels. Supports `#rgb`, `#rgba`, `#rrggbb`,
 * `#rrggbbaa`, `rgb(...)` and `rgba(...)`; anything else (including colour names)
 * throws, so a typo in a palette is caught the first time it is used.
 *
 * The result is cached and frozen: repeated calls are cheap and return the same object.
 */
export function parseColor(input: string): Rgba {
  const cached = parseCache.get(input);
  if (cached !== undefined) return cached;

  const text = typeof input === 'string' ? input.trim() : '';
  const parsed = parseHex(text) ?? parseRgbFunction(text);
  if (parsed === null) {
    throw new Error(
      `Cannot parse colour "${String(input)}". Supported formats: #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(r, g, b) and rgba(r, g, b, a).`,
    );
  }
  if (parseCache.size >= PARSE_CACHE_LIMIT) parseCache.clear();
  parseCache.set(input, parsed);
  return parsed;
}

/**
 * Formats a colour as `#rrggbb`, or as `#rrggbbaa` when it is not fully opaque.
 * Handy for normalising colours and for printing them in tests and debug output.
 */
export function toHex(color: ColorInput): string {
  const { r, g, b, a } = toRgba(color);
  return formatHex(r, g, b, a);
}

/**
 * Returns `color` at the given opacity as an `rgba(r, g, b, a)` string, ready for
 * fillStyle or strokeStyle. If the colour is already see-through the two opacities
 * multiply.
 *
 * Safe to call every frame: results are memoised per colour string, with the
 * opacity snapped to steps of 0.01, so a fade does not create new strings.
 */
export function rgba(color: ColorInput, alpha: number): string {
  const step = alpha >= 1 ? ALPHA_STEPS : alpha > 0 ? Math.round(alpha * ALPHA_STEPS) : 0;
  if (typeof color !== 'string') return formatRgba(color, step / ALPHA_STEPS);

  let steps = rgbaCache.get(color);
  if (steps === undefined) {
    parseColor(color); // Throws on a bad colour before anything is cached for it.
    if (rgbaCache.size >= RGBA_CACHE_LIMIT) rgbaCache.clear();
    steps = new Array<string | undefined>(ALPHA_STEPS + 1);
    rgbaCache.set(color, steps);
  }
  let css = steps[step];
  if (css === undefined) {
    css = formatRgba(parseColor(color), step / ALPHA_STEPS);
    steps[step] = css;
  }
  return css;
}

/**
 * Blends from colour `a` (t = 0) to colour `b` (t = 1) and returns a hex string.
 *
 * Channels are weighted by opacity, so fading towards a transparent colour keeps
 * the visible colour's hue instead of drifting towards the invisible one.
 *
 * This builds a new string on every call. For a colour that changes every frame,
 * precompute a small ramp of colours once and index into it.
 */
export function mix(a: ColorInput, b: ColorInput, t: number): string {
  const from = toRgba(a);
  const to = toRgba(b);
  const amount = unit(t);
  const weightFrom = from.a * (1 - amount);
  const weightTo = to.a * amount;
  const alpha = weightFrom + weightTo;
  if (alpha <= 0) {
    // Nothing visible to weight by, so fall back to a plain channel blend.
    return formatHex(
      from.r + (to.r - from.r) * amount,
      from.g + (to.g - from.g) * amount,
      from.b + (to.b - from.b) * amount,
      0,
    );
  }
  return formatHex(
    (from.r * weightFrom + to.r * weightTo) / alpha,
    (from.g * weightFrom + to.g * weightTo) / alpha,
    (from.b * weightFrom + to.b * weightTo) / alpha,
    alpha,
  );
}

/** Moves a colour towards white by `amount` (0 = unchanged, 1 = white). Opacity is kept. */
export function lighten(color: ColorInput, amount: number): string {
  const { r, g, b, a } = toRgba(color);
  const k = unit(amount);
  return formatHex(r + (255 - r) * k, g + (255 - g) * k, b + (255 - b) * k, a);
}

/** Moves a colour towards black by `amount` (0 = unchanged, 1 = black). Opacity is kept. */
export function darken(color: ColorInput, amount: number): string {
  const { r, g, b, a } = toRgba(color);
  const keep = 1 - unit(amount);
  return formatHex(r * keep, g * keep, b * keep, a);
}

/**
 * WCAG relative luminance: 0 for black up to 1 for white, weighted the way the eye
 * perceives brightness (green counts most, blue least). Opacity is ignored.
 */
export function relativeLuminance(color: ColorInput): number {
  const { r, g, b } = toRgba(color);
  return luminance(r, g, b);
}

/**
 * WCAG 2.x contrast ratio between two colours, from 1 (identical) to 21 (black on
 * white). The order of the arguments does not change the result for opaque colours.
 *
 * A see-through foreground is first blended onto the background, because that
 * blend is what the player actually sees. The background is treated as opaque.
 */
export function contrastRatio(foreground: ColorInput, background: ColorInput): number {
  const front = toRgba(foreground);
  const back = toRgba(background);
  const cover = front.a;
  const frontLuminance = luminance(
    front.r * cover + back.r * (1 - cover),
    front.g * cover + back.g * (1 - cover),
    front.b * cover + back.b * (1 - cover),
  );
  const backLuminance = luminance(back.r, back.g, back.b);
  const lighter = Math.max(frontLuminance, backLuminance);
  const darker = Math.min(frontLuminance, backLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * True when the pair passes WCAG AA: at least 4.5:1 for normal text, or 3:1 when
 * `largeText` is true (text of 24px and up, bold text of about 19px and up, and
 * meaningful graphics such as icons and control outlines).
 */
export function meetsAA(
  foreground: ColorInput,
  background: ColorInput,
  largeText = false,
): boolean {
  return contrastRatio(foreground, background) >= (largeText ? AA_LARGE_TEXT : AA_NORMAL_TEXT);
}

function toRgba(color: ColorInput): Rgba {
  return typeof color === 'string' ? parseColor(color) : color;
}

function parseHex(text: string): Rgba | null {
  if (!HEX_PATTERN.test(text)) return null;
  let digits = text.slice(1);
  // Short form: every digit stands for a doubled pair, so #f80 means #ff8800.
  if (digits.length <= 4) digits = digits.replace(/./g, '$&$&');
  const rgb = Number.parseInt(digits.slice(0, 6), 16);
  const alpha = digits.length === 8 ? Number.parseInt(digits.slice(6), 16) / 255 : 1;
  return Object.freeze({ r: (rgb >> 16) & 255, g: (rgb >> 8) & 255, b: rgb & 255, a: alpha });
}

function parseRgbFunction(text: string): Rgba | null {
  const match = FUNCTION_PATTERN.exec(text);
  if (match === null) return null;
  const parts = (match[1] ?? '').trim().split(SEPARATOR_PATTERN);
  if (parts.length !== 3 && parts.length !== 4) return null;

  const r = parseNumber(parts[0], 255);
  const g = parseNumber(parts[1], 255);
  const b = parseNumber(parts[2], 255);
  const a = parts.length === 4 ? parseNumber(parts[3], 1) : 1;
  if (Number.isNaN(r + g + b + a)) return null;
  return Object.freeze({ r: toByte(r), g: toByte(g), b: toByte(b), a: unit(a) });
}

/** Reads "128", "0.5" or "50%"; 100% stands for `fullScale`. Not-a-number if malformed. */
function parseNumber(token: string | undefined, fullScale: number): number {
  if (token === undefined || !NUMBER_PATTERN.test(token)) return Number.NaN;
  const value = Number.parseFloat(token);
  return token.endsWith('%') ? (value / 100) * fullScale : value;
}

function formatHex(r: number, g: number, b: number, a: number): string {
  const rgb = `#${hexPair(r)}${hexPair(g)}${hexPair(b)}`;
  return a >= 1 ? rgb : rgb + hexPair(unit(a) * 255);
}

function formatRgba(color: Rgba, opacity: number): string {
  const alpha = Math.round(unit(color.a * opacity) * 1000) / 1000;
  return `rgba(${toByte(color.r)}, ${toByte(color.g)}, ${toByte(color.b)}, ${alpha})`;
}

function hexPair(value: number): string {
  return toByte(value).toString(16).padStart(2, '0');
}

/** Rounds to a whole channel value 0-255 (not-a-number becomes 0). */
function toByte(value: number): number {
  return value > 0 ? Math.min(255, Math.round(value)) : 0;
}

/** Limits a value to the range 0-1 (not-a-number becomes 0). */
function unit(value: number): number {
  return value > 0 ? Math.min(1, value) : 0;
}

/** sRGB channel (0-255) to linear light (0-1), as defined by WCAG. */
function linearChannel(value: number): number {
  const srgb = value / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function luminance(r: number, g: number, b: number): number {
  return 0.2126 * linearChannel(r) + 0.7152 * linearChannel(g) + 0.0722 * linearChannel(b);
}
