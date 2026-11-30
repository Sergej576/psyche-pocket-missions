/**
 * Icons: line drawings from the lucide-static package (ISC licence), bundled into
 * the game as text, so there are no image files and no network requests.
 *
 * To add an icon: find its file in node_modules/lucide-static/icons/, import it
 * below with `?raw` (which makes Vite hand us the file's text) and add it to
 * ICON_SOURCES. The IconName type picks the new name up by itself.
 *
 * Icons are decoration: they are hidden from screen readers and must sit next to
 * a text label (or inside a button that has an aria-label).
 */

import arrowLeft from 'lucide-static/icons/arrow-left.svg?raw';
import award from 'lucide-static/icons/award.svg?raw';
import batteryMedium from 'lucide-static/icons/battery-medium.svg?raw';
import bookOpen from 'lucide-static/icons/book-open.svg?raw';
import check from 'lucide-static/icons/check.svg?raw';
import chevronLeft from 'lucide-static/icons/chevron-left.svg?raw';
import chevronRight from 'lucide-static/icons/chevron-right.svg?raw';
import circleAlert from 'lucide-static/icons/circle-alert.svg?raw';
import circleCheck from 'lucide-static/icons/circle-check.svg?raw';
import circleHelp from 'lucide-static/icons/circle-help.svg?raw';
import circleX from 'lucide-static/icons/circle-x.svg?raw';
import clock from 'lucide-static/icons/clock.svg?raw';
import database from 'lucide-static/icons/database.svg?raw';
import externalLink from 'lucide-static/icons/external-link.svg?raw';
import eye from 'lucide-static/icons/eye.svg?raw';
import fuel from 'lucide-static/icons/fuel.svg?raw';
import gauge from 'lucide-static/icons/gauge.svg?raw';
import heart from 'lucide-static/icons/heart.svg?raw';
import house from 'lucide-static/icons/house.svg?raw';
import info from 'lucide-static/icons/info.svg?raw';
import listChecks from 'lucide-static/icons/list-checks.svg?raw';
import lock from 'lucide-static/icons/lock.svg?raw';
import maximize from 'lucide-static/icons/maximize.svg?raw';
import minus from 'lucide-static/icons/minus.svg?raw';
import orbit from 'lucide-static/icons/orbit.svg?raw';
import pause from 'lucide-static/icons/pause.svg?raw';
import play from 'lucide-static/icons/play.svg?raw';
import plus from 'lucide-static/icons/plus.svg?raw';
import radio from 'lucide-static/icons/radio.svg?raw';
import rocket from 'lucide-static/icons/rocket.svg?raw';
import rotateCcw from 'lucide-static/icons/rotate-ccw.svg?raw';
import satellite from 'lucide-static/icons/satellite.svg?raw';
import satelliteDish from 'lucide-static/icons/satellite-dish.svg?raw';
import settings from 'lucide-static/icons/settings.svg?raw';
import smartphone from 'lucide-static/icons/smartphone.svg?raw';
import sparkles from 'lucide-static/icons/sparkles.svg?raw';
import star from 'lucide-static/icons/star.svg?raw';
import sun from 'lucide-static/icons/sun.svg?raw';
import target from 'lucide-static/icons/target.svg?raw';
import telescope from 'lucide-static/icons/telescope.svg?raw';
import thermometer from 'lucide-static/icons/thermometer.svg?raw';
import triangleAlert from 'lucide-static/icons/triangle-alert.svg?raw';
import volume2 from 'lucide-static/icons/volume-2.svg?raw';
import volumeX from 'lucide-static/icons/volume-x.svg?raw';
import x from 'lucide-static/icons/x.svg?raw';
import zap from 'lucide-static/icons/zap.svg?raw';
import type { HudIcon, ToastTone } from '@/logic/api';

/** The text of each icon file, by the name the rest of the code uses. */
const ICON_SOURCES = {
  'arrow-left': arrowLeft,
  award,
  'battery-medium': batteryMedium,
  'book-open': bookOpen,
  check,
  'chevron-left': chevronLeft,
  'chevron-right': chevronRight,
  'circle-alert': circleAlert,
  'circle-check': circleCheck,
  'circle-help': circleHelp,
  'circle-x': circleX,
  clock,
  database,
  'external-link': externalLink,
  eye,
  fuel,
  gauge,
  heart,
  house,
  info,
  'list-checks': listChecks,
  lock,
  maximize,
  minus,
  orbit,
  pause,
  play,
  plus,
  radio,
  rocket,
  'rotate-ccw': rotateCcw,
  satellite,
  'satellite-dish': satelliteDish,
  settings,
  smartphone,
  sparkles,
  star,
  sun,
  target,
  telescope,
  thermometer,
  'triangle-alert': triangleAlert,
  'volume-2': volume2,
  'volume-x': volumeX,
  x,
  zap,
} as const;

/** Every icon the game can show. */
export type IconName = keyof typeof ICON_SOURCES;

/** All icon names, for pages that list them (the UI gallery). */
export const ICON_NAMES: readonly IconName[] = Object.keys(ICON_SOURCES) as IconName[];

/** The icon that stands for each HUD resource kind of the game logic. */
export const HUD_ICONS: Readonly<Record<HudIcon, IconName>> = {
  power: 'zap',
  xenon: 'fuel',
  battery: 'battery-medium',
  temperature: 'thermometer',
  data: 'database',
  time: 'clock',
  signal: 'radio',
  attempts: 'heart',
  target: 'target',
  sun: 'sun',
};

/** The icon that goes with each kind of message, so that tone is never shown by colour alone. */
export const TONE_ICONS: Readonly<Record<ToastTone, IconName>> = {
  info: 'info',
  good: 'circle-check',
  warn: 'triangle-alert',
  bad: 'circle-alert',
};

const DEFAULT_SIZE = 24;

/** One parsed copy of each icon that has been used; icon() clones from here. */
const parsed = new Map<IconName, SVGSVGElement>();

function parse(name: IconName): SVGSVGElement {
  // The files are static assets of our own build, which is why assigning them as
  // markup is safe here. Nothing a player or a content author types ever gets in.
  const template = document.createElement('template');
  template.innerHTML = ICON_SOURCES[name];
  const drawing = template.content.querySelector('svg');
  if (drawing === null) throw new Error(`Icon "${name}" does not contain an <svg> element.`);
  // The files are indented for reading; the line breaks between the shapes would
  // otherwise end up in the page as empty text, and in the text of every button.
  for (let i = drawing.childNodes.length - 1; i >= 0; i--) {
    const node = drawing.childNodes[i] as ChildNode;
    if (node.nodeType === Node.TEXT_NODE) node.remove();
  }
  drawing.setAttribute('class', 'pm-icon');
  drawing.setAttribute('aria-hidden', 'true');
  // Keeps old versions of Edge and Internet Explorer mode from tab-stopping on the drawing.
  drawing.setAttribute('focusable', 'false');
  return drawing;
}

/**
 * Creates an icon as an inline SVG element. It takes the text colour of its
 * surroundings (stroke: currentColor) and is hidden from screen readers.
 *
 * @param size Width and height in CSS px. The design uses 20 to 24 next to text.
 */
export function icon(name: IconName, size: number = DEFAULT_SIZE): SVGSVGElement {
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
