/**
 * Small helpers for text and ids that several kit components and screens share.
 */

import { h } from '@/ui/dom';

/**
 * Fills the {placeholders} of a content string:
 * `fill('{count} of {total} medals', { count: 2, total: 4 })` gives "2 of 4 medals".
 * A placeholder without a value is left as it is, so a typo is easy to spot on screen.
 */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (placeholder: string, name: string) => {
    const value = values[name];
    return value === undefined ? placeholder : String(value);
  });
}

let idCounter = 0;

/**
 * Returns an id that is unique on the page, e.g. "pm-slider-7". Needed wherever
 * one element refers to another by id (label/for, aria-labelledby, aria-controls).
 */
export function uniqueId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}

/**
 * Text that only screen readers get: invisible on screen but still read aloud.
 * Use it to add the word that a picture or a colour says to sighted players.
 */
export function srOnly(text: string): HTMLSpanElement {
  return h('span', { class: 'pm-sr-only' }, text);
}
