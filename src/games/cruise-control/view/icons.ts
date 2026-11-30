/**
 * CRUISE CONTROL - the few extra line icons the control deck needs.
 *
 * The UI kit bundles a fixed set of lucide icons (src/ui/kit/icons.ts). The game
 * also needs pictures for "charging", "draining", "paused", storms and science, so this file
 * bundles those from the same package (lucide-static, ISC licence) in the same way:
 * the SVG files are imported as text at build time, parsed once, and cloned.
 * They are decoration: always next to a word, and hidden from screen readers.
 */

import batteryCharging from 'lucide-static/icons/battery-charging.svg?raw';
import batteryFull from 'lucide-static/icons/battery-full.svg?raw';
import batteryWarning from 'lucide-static/icons/battery-warning.svg?raw';
import pauseCircle from 'lucide-static/icons/circle-pause.svg?raw';
import cloudLightning from 'lucide-static/icons/cloud-lightning.svg?raw';
import microscope from 'lucide-static/icons/microscope.svg?raw';

const SOURCES = {
  'battery-charging': batteryCharging,
  'battery-full': batteryFull,
  'battery-warning': batteryWarning,
  'cloud-lightning': cloudLightning,
  microscope,
  'circle-pause': pauseCircle,
} as const;

/** The extra icons of this game. */
export type CruiseIconName = keyof typeof SOURCES;

const NAMES: ReadonlySet<string> = new Set(Object.keys(SOURCES));
const parsed = new Map<CruiseIconName, SVGSVGElement>();

function parse(name: CruiseIconName): SVGSVGElement {
  // A static file of our own build, never text from a player or an author: safe as markup.
  const template = document.createElement('template');
  template.innerHTML = SOURCES[name];
  const drawing = template.content.querySelector('svg');
  if (drawing === null) throw new Error(`Icon "${name}" does not contain an <svg> element.`);
  for (let i = drawing.childNodes.length - 1; i >= 0; i--) {
    const node = drawing.childNodes[i] as ChildNode;
    if (node.nodeType === Node.TEXT_NODE) node.remove();
  }
  drawing.setAttribute('class', 'pm-icon');
  drawing.setAttribute('aria-hidden', 'true');
  drawing.setAttribute('focusable', 'false');
  return drawing;
}

/** True for the names of this file's icons (the rest come from the UI kit). */
export function isCruiseIcon(name: string): name is CruiseIconName {
  return NAMES.has(name);
}

/** Creates one of the extra icons as an inline SVG (stroke: currentColor), hidden from screen readers. */
export function cruiseIcon(name: CruiseIconName, size = 20): SVGSVGElement {
  let original = parsed.get(name);
  if (original === undefined) {
    original = parse(name);
    parsed.set(name, original);
  }
  const copy = original.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('width', String(size));
  copy.setAttribute('height', String(size));
  return copy;
}
