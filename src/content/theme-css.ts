/**
 * The theme as CSS custom properties.
 *
 * No style sheet of this project contains a colour value. Everything a style
 * sheet may use is listed here, computed from the tokens in theme.ts, and copied
 * onto the page's root element when the game starts (ui/app.ts):
 *
 *   --c-<token>          every UI colour, e.g. --c-text2, --c-accent, --c-good
 *   --c-clear            fully see-through: the open end of gradients and masks
 *   --c-scrim            the veil between a modal sheet and what is behind it
 *   --c-shadow           the soft shadow under floating glass
 *   --c-shadow-soft      a fainter shadow, for small floating things
 *   --c-press            the veil that darkens a pressed light-coloured control
 *   --c-hairline         the thin white edge of glass and the line between rows
 *   --c-hairline-strong  the same, a little clearer (the top edge that catches light)
 *   --c-fill1/2/3        white fills for controls: resting, button, selected
 *   --c-<x>-soft         a quiet wash of accent, highlight, good, warn, bad or info
 *   --m-<material>       the translucent colour of thin, regular and thick glass
 *   --m-<material>-solid the same glass without see-through (the fallback)
 *   --m-<material>-blur  what the glass does to the picture behind it
 *   --c-under-<material> the brightest picture that may lie behind that glass
 *                        (used by the contrast checks, not by the looks)
 *   --f-display, --f-body, --f-mono   the font stacks
 */

import { rgba } from '@/engine/color';
import {
  BACKDROP_LIMITS,
  FILLS,
  FONTS,
  HAIRLINE_ALPHA,
  MATERIALS,
  type MaterialName,
  SCRIM_ALPHA,
  SOFT_TINT_ALPHA,
  UI_COLORS,
} from './theme';

const BLACK = '#000000';
const WHITE = '#ffffff';

/** sRGB channel (0..255) to linear light. */
function toLinear(value: number): number {
  const s = value / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** The neutral grey with the given relative luminance, as a hex colour. */
export function greyOfLuminance(luminance: number): string {
  let low = 0;
  let high = 255;
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2;
    if (toLinear(middle) < luminance) low = middle;
    else high = middle;
  }
  const hex = Math.round((low + high) / 2)
    .toString(16)
    .padStart(2, '0');
  return `#${hex}${hex}${hex}`;
}

/** Every custom property of the theme, by name. */
export function themeCssVariables(): Record<string, string> {
  const css: Record<string, string> = {};

  for (const [name, color] of Object.entries(UI_COLORS)) css[`--c-${name}`] = color;

  css['--c-clear'] = rgba(BLACK, 0);
  css['--c-scrim'] = rgba(BLACK, SCRIM_ALPHA);
  css['--c-shadow'] = rgba(BLACK, 0.5);
  css['--c-shadow-soft'] = rgba(BLACK, 0.28);
  css['--c-press'] = rgba(BLACK, 0.2);
  css['--c-hairline'] = rgba(WHITE, HAIRLINE_ALPHA);
  css['--c-hairline-strong'] = rgba(WHITE, HAIRLINE_ALPHA * 1.8);
  for (const [name, alpha] of Object.entries(FILLS)) css[`--c-${name}`] = rgba(WHITE, alpha);
  for (const name of ['accent', 'highlight', 'good', 'warn', 'bad', 'info'] as const) {
    css[`--c-${name}-soft`] = rgba(UI_COLORS[name], SOFT_TINT_ALPHA);
  }

  for (const name of Object.keys(MATERIALS) as MaterialName[]) {
    const material = MATERIALS[name];
    css[`--m-${name}`] = rgba(material.tint, material.alpha);
    css[`--m-${name}-solid`] = material.tint;
    css[`--m-${name}-blur`] = `blur(${material.blur}px) saturate(${material.saturate})`;
    css[`--c-under-${name}`] = greyOfLuminance(BACKDROP_LIMITS[name]);
  }

  css['--f-display'] = FONTS.display;
  css['--f-body'] = FONTS.body;
  css['--f-mono'] = FONTS.mono;
  return css;
}
