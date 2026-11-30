/**
 * ORBIT OPS - the line icons the UI kit does not carry: the four goal icons, the
 * moon of the dark season and the "no signal" mark of a solar conjunction.
 *
 * Same source and same treatment as the kit's icons (src/ui/kit/icons.ts): the
 * drawings come from the lucide-static package (ISC licence) as raw SVG text,
 * are parsed once and cloned for every use, take the text colour of their
 * surroundings and are hidden from screen readers. Every icon sits next to a word
 * or inside a control that has its own label.
 */

import atom from 'lucide-static/icons/atom.svg?raw';
import magnet from 'lucide-static/icons/magnet.svg?raw';
import map from 'lucide-static/icons/map.svg?raw';
import moon from 'lucide-static/icons/moon.svg?raw';
import signalZero from 'lucide-static/icons/signal-zero.svg?raw';
import weight from 'lucide-static/icons/weight.svg?raw';
import type { GoalId } from '../logic/sim';

const SOURCES = {
  atom,
  magnet,
  map,
  moon,
  'signal-zero': signalZero,
  weight,
} as const;

/** Every icon this game draws. */
export type GlyphName = keyof typeof SOURCES;

/** The icon of each science goal, used on the goal bars, the orbit buttons and the clues. */
export const GOAL_GLYPHS: Readonly<Record<GoalId, GlyphName>> = {
  maps: 'map',
  elements: 'atom',
  gravity: 'weight',
  magnetism: 'magnet',
};

const parsed = new Map<GlyphName, SVGSVGElement>();

function parse(name: GlyphName): SVGSVGElement | null {
  const template = document.createElement('template');
  // Trusted text from our own build (the lucide files), never player input.
  template.innerHTML = SOURCES[name];
  const drawing = template.content.querySelector('svg');
  if (drawing === null) return null;
  for (let i = drawing.childNodes.length - 1; i >= 0; i--) {
    const node = drawing.childNodes[i] as ChildNode;
    if (node.nodeType === Node.TEXT_NODE) node.remove();
  }
  drawing.setAttribute('class', 'pm-icon');
  drawing.setAttribute('aria-hidden', 'true');
  drawing.setAttribute('focusable', 'false');
  return drawing;
}

/**
 * Creates one icon as an inline SVG element of `size` CSS px. It is decoration:
 * hidden from screen readers, coloured by the surrounding text colour. Returns an
 * empty span in the (theoretical) case that a file cannot be parsed.
 */
export function glyph(name: GlyphName, size = 16): Element {
  let original = parsed.get(name);
  if (original === undefined) {
    const made = parse(name);
    if (made === null) return document.createElement('span');
    original = made;
    parsed.set(name, original);
  }
  const copy = original.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('width', String(size));
  copy.setAttribute('height', String(size));
  return copy;
}
