/**
 * The progress bar: a thin track filled with the warm accent ramp.
 */

import { h, setAttr, setText } from '@/ui/dom';
import { kitStrings } from './context';
import { fill } from './text';

export interface ProgressBarOptions {
  /** What is progressing, for screen readers, e.g. "Journey to the asteroid". */
  label: string;
  /** Starting value as a fraction 0..1. Default 0. */
  value?: number;
  /** Also show the number ("42%") after the bar. Default false. */
  showValue?: boolean;
  /** 'thin' is the 3 px rule used inside tight layouts. Default 'regular' (6 px). */
  weight?: 'regular' | 'thin';
  className?: string;
}

export interface ProgressBar {
  readonly el: HTMLElement;
  /** Shows a new fraction 0..1. Touches the DOM only when the whole percent changed. */
  set(fraction: number): void;
}

function toPercent(fraction: number): number {
  if (!(fraction > 0)) return 0;
  return fraction >= 1 ? 100 : Math.round(fraction * 100);
}

/** Creates a progress bar (role="progressbar"). */
export function progressBar(options: ProgressBarOptions): ProgressBar {
  const strings = kitStrings();
  const bar = h('span', { class: 'pm-progress__fill' });
  const readout = options.showValue
    ? h('span', { class: 'pm-progress__value', aria: { hidden: true } })
    : null;
  const el = h(
    'div',
    {
      class: ['pm-progress', options.weight === 'thin' && 'pm-progress--thin', options.className],
      role: 'progressbar',
      aria: { label: options.label, valuemin: 0, valuemax: 100 },
    },
    h('span', { class: 'pm-progress__track' }, bar),
    readout,
  );

  let shown = -1;
  const set = (fraction: number): void => {
    const percent = toPercent(fraction);
    if (percent === shown) return;
    shown = percent;
    // The ramp always spans the whole track; this cuts off the part not reached yet.
    bar.style.setProperty('--pm-cut', `${100 - percent}%`);
    setAttr(el, 'aria-valuenow', String(percent));
    if (readout) setText(readout, fill(strings.percent, { value: percent }));
  };
  set(options.value ?? 0);

  return { el, set };
}
