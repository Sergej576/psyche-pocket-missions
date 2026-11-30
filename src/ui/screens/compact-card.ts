/**
 * The compact card: what the player sees when the game area is too short to
 * play in (less than about 430 px high).
 *
 * That happens in two places. On the game portal every game first appears in a
 * small landscape frame (about 366 x 220 px on a phone) and only becomes usable
 * after the portal's full-screen button is pressed; that button lies over the
 * top-right corner of our frame, so the card draws an arrow towards it. Outside
 * the portal it happens when a phone is held sideways.
 *
 * The card is one icon and one short sentence and fits in 320 x 200 px.
 */

import '@/ui/styles/menu.css';

import { h, svg } from '@/ui/dom';
import { type IconName, icon } from '@/ui/kit';
import type { UiContext } from '@/ui/screen';

/**
 * Why the stage is too short:
 * 'embedded' = inside the portal's small frame, 'rotate' = a phone held sideways,
 * 'enlarge' = a desktop window that is not tall enough.
 */
export type CompactReason = 'embedded' | 'rotate' | 'enlarge';

const ICONS: Readonly<Record<CompactReason, IconName>> = {
  embedded: 'maximize',
  rotate: 'smartphone',
  enlarge: 'maximize',
};

/**
 * A dotted arc that rises from the sentence to the top-right corner and ends in
 * an arrow head just left of the portal's full-screen button.
 */
function cornerArrow(): SVGSVGElement {
  return svg(
    'svg',
    {
      class: 'pm-compact__arrow',
      viewBox: '0 0 100 52',
      width: 100,
      height: 52,
      'aria-hidden': 'true',
      focusable: 'false',
    },
    svg('path', { class: 'pm-compact__arc', d: 'M4 48 C 18 28, 50 18, 88 18' }),
    svg('path', { class: 'pm-compact__head', d: 'M82 10 L93 18 L82 26' }),
  );
}

/** Builds the compact card for the given reason. */
export function createCompactCard(ui: UiContext, reason: CompactReason): HTMLElement {
  const strings = ui.services.content.ui.menu.compact;
  return h(
    'div',
    { class: 'pm-compact', data: { reason } },
    reason === 'embedded' ? cornerArrow() : null,
    h(
      'div',
      { class: 'pm-compact__card' },
      h('span', { class: 'pm-compact__icon' }, icon(ICONS[reason], 24)),
      h('p', { class: 'pm-compact__text' }, strings[reason]),
    ),
  );
}
