/**
 * GRAVITY ASSIST view: numbers as the player reads them ("+1,004 mph", "4,609 km up").
 *
 * The words and units come from the content strings; this file only rounds,
 * groups digits and picks the sign. It builds new strings, so call it when a shown
 * value has changed, not every frame.
 */

import { gravityAssistContent } from '@/content/games/gravity-assist';
import { fill } from '@/ui/kit';

const TEXT = gravityAssistContent.strings;

/** The minus sign used in front of negative numbers (a real minus, not a hyphen). */
const MINUS = '−';

/** Writes a whole number with commas between groups of three digits: 12345 gives "12,345". */
export function groupDigits(value: number): string {
  const whole = Math.round(Math.abs(value));
  const digits = String(whole);
  let out = '';
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += ',';
    out += digits[i];
  }
  return value < 0 && whole !== 0 ? MINUS + out : out;
}

/** "+" for a positive value, a minus sign for a negative one, nothing for zero. */
export function signOf(value: number): string {
  if (value > 0) return '+';
  return value < 0 ? MINUS : '';
}

/** Rounds to the nearest multiple of `step` (step 1 rounds to whole numbers). */
export function roundStep(value: number, step: number): number {
  return Math.round(value / step) * step;
}

/** A speed change in mph, e.g. "+1,004 mph", rounded to `step`. */
export function formatMph(mph: number, step = 1): string {
  const value = roundStep(mph, step);
  return fill(TEXT['format.mph'], { sign: signOf(value), value: groupDigits(Math.abs(value)) });
}

/** A speed change in km/h, e.g. "+1,615 km/h", rounded to `step`. */
export function formatKmh(kmh: number, step = 1): string {
  const value = roundStep(kmh, step);
  return fill(TEXT['format.kmh'], { sign: signOf(value), value: groupDigits(Math.abs(value)) });
}

/** A height above the surface, e.g. "4,610 km up", rounded to `step`. */
export function formatAltitude(km: number, step = 1): string {
  return fill(TEXT['format.altitude'], { value: groupDigits(roundStep(km, step)) });
}

/** A plain distance, e.g. "4,609 km". */
export function formatKm(km: number, step = 1): string {
  return fill(TEXT['format.km'], { value: groupDigits(roundStep(km, step)) });
}

/** A share as a whole percentage, e.g. "42%". */
export function formatPercent(fraction: number): string {
  return fill(TEXT['power.value'], { percent: Math.round(fraction * 100) });
}
