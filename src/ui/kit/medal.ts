/**
 * The medal picture: a small disc on a ribbon, drawn as inline SVG.
 *
 * The three medals differ in colour AND in the number of dots on the disc
 * (bronze one, silver two, gold three), so they can be told apart without colour.
 * `null` draws a dashed outline: the place where a medal will go.
 */

import type { Medal } from '@/content/model';
import { svg } from '@/ui/dom';
import { kitStrings } from './context';

/** Number of dots on the disc, by medal. */
const DOTS: Readonly<Record<Medal, number>> = { bronze: 1, silver: 2, gold: 3 };

/** Horizontal distance between two dots, in drawing units (the drawing is 32 units wide). */
const DOT_SPACING = 4.5;

/** The swallow-tailed ribbon that hangs behind the disc. */
const RIBBON_POINTS = '10,17 10,30.5 16,26.5 22,30.5 22,17';

/** The same ribbon for the empty outline: it starts at the rim, as nothing hides the part behind the disc. */
const RIBBON_OUTLINE_POINTS = '10,20 10,30.5 16,26.5 22,30.5 22,20';

/**
 * Creates a medal picture with its name as the text alternative ("Gold medal",
 * "No medal yet").
 *
 * @param kind The medal, or null for the empty outline.
 * @param size Width and height in CSS px. Default 32.
 */
export function medal(kind: Medal | null, size: number = 32): SVGSVGElement {
  const strings = kitStrings();
  const drawing = svg('svg', {
    class: `pm-medal pm-medal--${kind ?? 'none'}`,
    viewBox: '0 0 32 32',
    width: size,
    height: size,
    role: 'img',
    'aria-label': strings.medals[kind ?? 'none'],
  });

  if (kind === null) {
    drawing.appendChild(
      svg('polyline', { class: 'pm-medal__ribbon', points: RIBBON_OUTLINE_POINTS }),
    );
    drawing.appendChild(svg('circle', { class: 'pm-medal__disc', cx: 16, cy: 12, r: 9.25 }));
    return drawing;
  }

  drawing.appendChild(svg('polygon', { class: 'pm-medal__ribbon', points: RIBBON_POINTS }));
  drawing.appendChild(svg('circle', { class: 'pm-medal__disc', cx: 16, cy: 12, r: 10 }));
  drawing.appendChild(svg('circle', { class: 'pm-medal__rim', cx: 16, cy: 12, r: 7.25 }));
  const dots = DOTS[kind];
  const firstX = 16 - ((dots - 1) * DOT_SPACING) / 2;
  for (let i = 0; i < dots; i++) {
    drawing.appendChild(
      svg('circle', { class: 'pm-medal__dot', cx: firstX + i * DOT_SPACING, cy: 12, r: 1.6 }),
    );
  }
  return drawing;
}
