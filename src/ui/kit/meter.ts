/**
 * The HUD resource meter: icon, label, a bar (or pips), and the value with its unit.
 *
 * A meter also shows how worried the player should be. The level ('ok', 'low',
 * 'critical', 'empty') changes three things at once, so that it is never shown by
 * colour alone (WCAG 1.4.1): the colour of the bar, the icon (the resource's own
 * icon gives way to a warning sign), and a word that screen readers add
 * ("12 kg, running low").
 *
 * update() is called very often while a game runs. It compares numbers first and
 * only touches the DOM for the parts whose displayed value really changed.
 */

import { formatNumber } from '@/engine/math';
import type { HudIcon, ResourceLevel, ResourceState } from '@/logic/api';
import { h } from '@/ui/dom';
import { kitStrings } from './context';
import { HUD_ICONS, type IconName, icon } from './icons';

export interface MeterOptions {
  icon: HudIcon;
  /** Short name of the resource, e.g. "Xenon". */
  label: string;
  /** Value that fills the bar completely. */
  max: number;
  /** Starting value, 0..max. */
  value: number;
  /** Unit shown after the number, e.g. "kg". */
  unit?: string;
  /** Digits after the decimal point. Default 0. */
  decimals?: number;
  /** 'pips' draws one mark per unit and suits small whole numbers (attempts left). Default 'bar'. */
  display?: 'bar' | 'pips';
  /** Starting level. Default 'ok'. */
  level?: ResourceLevel;
  className?: string;
}

export interface Meter {
  readonly el: HTMLElement;
  /** Shows a new value and level. Cheap to call every frame. */
  update(value: number, level: ResourceLevel): void;
}

/** The bar moves in steps of half a percent: finer steps would not be visible. */
const BAR_STEPS = 200;
/** More pips than this would not fit in a HUD column, so the meter falls back to a bar. */
const MAX_PIPS = 8;

/** The warning sign that replaces the resource's icon at each level that needs one. */
const LEVEL_ICONS: Readonly<Record<Exclude<ResourceLevel, 'ok'>, IconName>> = {
  low: 'triangle-alert',
  critical: 'circle-alert',
  empty: 'circle-x',
};

/** Creates a resource meter. */
export function meter(options: MeterOptions): Meter {
  const strings = kitStrings();
  const max = options.max > 0 ? options.max : 1;
  const decimals = options.decimals !== undefined && options.decimals > 0 ? options.decimals : 0;
  const scale = 10 ** decimals;
  const unit = options.unit ?? '';
  const pipCount = Math.round(max);
  const usePips = options.display === 'pips' && pipCount <= MAX_PIPS;

  const pips: HTMLElement[] = [];
  let bar: HTMLElement | null = null;
  let gauge: HTMLElement;
  if (usePips) {
    for (let i = 0; i < pipCount; i++) pips.push(h('span', { class: 'pm-meter__pip' }));
    gauge = h('span', { class: 'pm-meter__pips' }, pips);
  } else {
    bar = h('span', { class: 'pm-meter__fill' });
    gauge = h('span', { class: 'pm-meter__track' }, bar);
  }

  const numberText = document.createTextNode('');
  // All four icons are in the page from the start; the style sheet shows the one
  // that belongs to the current level, so a change of level costs one attribute.
  const resourceIcon = icon(HUD_ICONS[options.icon], 16);
  resourceIcon.setAttribute('data-for', 'ok');
  const icons = h(
    'span',
    { class: 'pm-meter__icon' },
    resourceIcon,
    (Object.keys(LEVEL_ICONS) as (keyof typeof LEVEL_ICONS)[]).map((level) => {
      const drawing = icon(LEVEL_ICONS[level], 16);
      drawing.setAttribute('data-for', level);
      return drawing;
    }),
  );
  const el = h(
    'div',
    {
      class: ['pm-meter', usePips && 'pm-meter--pips', options.className],
      role: 'meter',
      aria: { label: options.label, valuemin: 0, valuemax: max },
    },
    h(
      'span',
      { class: 'pm-meter__head', aria: { hidden: true } },
      icons,
      h('span', { class: 'pm-meter__label' }, options.label),
    ),
    gauge,
    h(
      'span',
      { class: 'pm-meter__value', aria: { hidden: true } },
      h('span', { class: 'pm-meter__number' }, numberText),
      unit ? h('span', { class: 'pm-meter__unit' }, unit) : null,
    ),
  );

  // What is on screen right now, as numbers that are cheap to compare.
  let shownBarStep = -1;
  let shownPips = -1;
  let shownScaled = Number.NaN;
  let shownLevel: ResourceLevel | null = null;
  let shownNumber = '';

  const update = (value: number, level: ResourceLevel): void => {
    const clamped = value > 0 ? Math.min(value, max) : 0;

    if (bar !== null) {
      const step = Math.round((clamped / max) * BAR_STEPS);
      if (step !== shownBarStep) {
        shownBarStep = step;
        bar.style.transform = `scaleX(${step / BAR_STEPS})`;
      }
    } else {
      const filled = Math.round(clamped);
      if (filled !== shownPips) {
        shownPips = filled;
        for (let i = 0; i < pips.length; i++) {
          (pips[i] as HTMLElement).classList.toggle('is-filled', i < filled);
        }
      }
    }

    let describeAgain = false;
    const scaled = Math.round(clamped * scale);
    if (scaled !== shownScaled) {
      shownScaled = scaled;
      shownNumber = formatNumber(scaled / scale, decimals);
      numberText.data = shownNumber;
      el.setAttribute('aria-valuenow', String(scaled / scale));
      describeAgain = true;
    }
    if (level !== shownLevel) {
      shownLevel = level;
      el.setAttribute('data-level', level);
      describeAgain = true;
    }
    if (describeAgain) {
      const word = strings.levels[level];
      const amount = unit ? `${shownNumber} ${unit}` : shownNumber;
      el.setAttribute('aria-valuetext', word ? `${amount}, ${word}` : amount);
    }
  };
  update(options.value, options.level ?? 'ok');

  return { el, update };
}

/** Creates the meter for a resource of the running session, as the game logic describes it. */
export function meterForResource(state: ResourceState): Meter {
  const def = state.def;
  return meter({
    icon: def.icon,
    label: def.label,
    max: def.max,
    value: state.value,
    unit: def.unit,
    decimals: def.decimals,
    display: def.display,
    level: state.level,
  });
}
