/**
 * CRUISE CONTROL - turning numbers of the simulation into the words of the game.
 *
 * Every word comes from the game's content file (src/content/games/cruise-control.ts);
 * this file only fills numbers and dates into those strings. Nothing here is called
 * every frame with new values: callers keep the result and ask again only when a
 * displayed number really changed.
 */

import { cruiseControlContent } from '@/content/games/cruise-control';
import { fill } from '@/ui/kit';
import { CONFIG } from '../logic/config';

/** The game's strings, by key. */
export type CruiseStrings = typeof cruiseControlContent.strings;

/** The game's strings. */
export const STRINGS: CruiseStrings = cruiseControlContent.strings;

const MONTH_NAMES: readonly string[] = STRINGS.months.split(' ');

/**
 * Calendar label of a mission month, in the content's words: 0 gives "Oct 2023",
 * 31 gives "May 2026". Fractions count as the month they fall in.
 */
export function dateLabel(month: number): string {
  const index = month > 0 && Number.isFinite(month) ? Math.floor(month) : 0;
  const absolute = CONFIG.clock.launchMonth - 1 + index;
  const name = MONTH_NAMES[absolute % 12] ?? '';
  return fill(STRINGS.date, {
    month: name,
    year: CONFIG.clock.launchYear + Math.floor(absolute / 12),
  });
}

/** A power in kW with one decimal ("4.5", "0.4"); two decimals below 0.1 kW would never be shown. */
export function kw(value: number): string {
  return (Math.round(value * 10) / 10).toFixed(1);
}

/** A power in kW as precise as the loads are defined (0.35 stays "0.35", 4.5 stays "4.5"). */
export function kwExact(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded * 10) ? rounded.toFixed(1) : rounded.toFixed(2);
}

/** Fills a template from the game's strings. */
export function say(
  key: keyof CruiseStrings,
  values: Readonly<Record<string, string | number>>,
): string {
  return fill(STRINGS[key], values);
}

/** The word for a heater level (0 off, 1 low, 2 high). */
export function heaterWord(level: number): string {
  if (level >= 2) return STRINGS['heaters.level2'];
  if (level === 1) return STRINGS['heaters.level1'];
  return STRINGS['heaters.level0'];
}
