/**
 * The slider: a row of segments (vertical bars) with a label, a value readout and
 * a minus and a plus button.
 *
 * The filled segments show the value, the quiet ones what is left. The player can
 * tap a segment or drag across the row; the step buttons are for players who find
 * dragging difficult.
 *
 * Under the segments lies a native <input type="range">, invisible but kept for
 * what it brings: the keyboard (arrows, Home/End, Page up/down), screen readers
 * (role, value, aria-valuetext) and the label. Pointer input goes to the row of
 * segments instead, so that the segment under the finger is exactly the one that
 * fills (the native input maps positions to values a little differently).
 */

import { h, setText } from '@/ui/dom';
import { iconButton, setDisabled } from './button';
import { kitStrings } from './context';
import { type IconName, icon } from './icons';
import { fill, uniqueId } from './text';

/** Most segments in a row; a slider with more steps shares a segment between several. */
const MAX_SEGMENTS = 24;
/** A touch has to move this far sideways (CSS px) before it counts as a drag. */
const TOUCH_SLOP_PX = 6;

export interface SliderOptions {
  /** Visible name of the setting, e.g. "Music volume". */
  label: string;
  min: number;
  max: number;
  /** Distance between two allowed values. Values are always snapped to a step. */
  step: number;
  value: number;
  /** Turns a value into the text of the readout, e.g. (v) => `${v}%`. Default: the number itself. */
  format?: (value: number) => string;
  /** Called when the player changes the value (dragging, keys or the step buttons). */
  onChange?: (value: number) => void;
  /** Icon shown before the label. */
  icon?: IconName;
  className?: string;
}

export interface Slider {
  readonly el: HTMLElement;
  /** The native range input, e.g. to give it the focus. */
  readonly input: HTMLInputElement;
  /** The current value. */
  readonly value: number;
  /** Shows a value from code (snapped and clamped). Does not call onChange. */
  set(value: number): void;
}

/** Creates a slider. */
export function slider(options: SliderOptions): Slider {
  const strings = kitStrings();
  const { min, max } = options;
  const step = options.step > 0 ? options.step : 1;
  const format = options.format ?? String;
  const id = uniqueId('pm-slider');

  /** Nearest allowed value. toFixed() removes the tiny errors of decimal steps (0.1 + 0.2). */
  const snap = (value: number): number => {
    const snapped = min + Math.round((value - min) / step) * step;
    return Number(Math.min(max, Math.max(min, snapped)).toFixed(6));
  };

  // One segment per step while that fits, so each segment is exactly one step.
  const steps = max > min ? Math.round((max - min) / step) : 0;
  const count = Math.max(1, Math.min(MAX_SEGMENTS, steps));
  const segments = Array.from({ length: count }, () => h('span', { class: 'pm-slider__segment' }));

  const input = h('input', {
    class: 'pm-slider__input',
    id,
    attrs: { type: 'range', min, max, step },
  });
  // Hidden from screen readers: the input already reads the same text (aria-valuetext).
  const readout = h('span', { class: 'pm-slider__value', aria: { hidden: true } });
  const bar = h('span', { class: 'pm-slider__segments', aria: { hidden: true } }, segments);
  const track = h('div', { class: 'pm-slider__track' }, input, bar);

  let current = Number.NaN;
  const show = (value: number): void => {
    current = snap(value);
    input.value = String(current);
    const text = format(current);
    setText(readout, text);
    input.setAttribute('aria-valuetext', text);
    const fraction = max > min ? (current - min) / (max - min) : 0;
    input.style.setProperty('--pm-fill', `${fraction * 100}%`);
    const filled = Math.round(fraction * count);
    for (let i = 0; i < count; i++) segments[i]?.classList.toggle('is-filled', i < filled);
    setDisabled(minus, current <= min);
    setDisabled(plus, current >= max);
  };
  const change = (value: number): void => {
    const next = snap(value);
    if (next === current) return;
    show(next);
    options.onChange?.(next);
  };

  const minus = iconButton({
    icon: 'minus',
    label: fill(strings.decrease, { label: options.label }),
    variant: 'ghost',
    className: 'pm-slider__step',
    onPress: () => change(current - step),
  });
  const plus = iconButton({
    icon: 'plus',
    label: fill(strings.increase, { label: options.label }),
    variant: 'ghost',
    className: 'pm-slider__step',
    onPress: () => change(current + step),
  });
  input.addEventListener('input', () => change(Number(input.value)));
  input.addEventListener('keydown', () => track.classList.remove('is-pointer'));
  input.addEventListener('blur', () => track.classList.remove('is-pointer'));

  // --- Pointer: tap a segment, or drag across the row ----------------------------

  /**
   * The value of the segment under the pointer: touching segment n fills it and
   * every one before it. Left of the first segment is the minimum.
   */
  const valueAt = (clientX: number): number => {
    const box = bar.getBoundingClientRect();
    if (box.width <= 0) return current;
    const filled = Math.ceil(((clientX - box.left) / box.width) * count);
    return min + (Math.min(count, Math.max(0, filled)) / count) * (max - min);
  };

  /** The pointer that is pressed on the row, and whether it moves the value yet. */
  let pointerId: number | null = null;
  let dragging = false;
  let startX = 0;

  const release = (): void => {
    if (pointerId !== null && track.hasPointerCapture?.(pointerId))
      track.releasePointerCapture(pointerId);
    pointerId = null;
    dragging = false;
    track.classList.remove('is-dragging');
  };

  track.addEventListener('pointerdown', (event) => {
    if (pointerId !== null || (event.pointerType === 'mouse' && event.button !== 0)) return;
    pointerId = event.pointerId;
    startX = event.clientX;
    // The keyboard can carry on from here. Browsers would ring a focus given from code,
    // so the ring stays hidden (is-pointer) until a key is pressed.
    track.classList.add('is-pointer');
    input.focus({ preventScroll: true });
    // A touch may be the start of a scroll: it only acts once it moves sideways or lifts.
    // A mouse or pen acts at once.
    if (event.pointerType !== 'touch') {
      event.preventDefault();
      dragging = true;
      track.setPointerCapture?.(event.pointerId);
      track.classList.add('is-dragging');
      change(valueAt(event.clientX));
    }
  });
  track.addEventListener('pointermove', (event) => {
    if (event.pointerId !== pointerId) return;
    if (!dragging) {
      if (Math.abs(event.clientX - startX) < TOUCH_SLOP_PX) return;
      dragging = true;
      track.setPointerCapture?.(event.pointerId);
      track.classList.add('is-dragging');
    }
    change(valueAt(event.clientX));
  });
  track.addEventListener('pointerup', (event) => {
    if (event.pointerId !== pointerId) return;
    // A touch that lifted without moving away is a tap on a segment.
    change(valueAt(event.clientX));
    release();
  });
  // The browser took the touch for scrolling: nothing more changes. (A lost capture is
  // not an end: Chrome moves the implicit capture of a touch around while it drags.)
  track.addEventListener('pointercancel', (event) => {
    if (event.pointerId === pointerId) release();
  });

  const el = h(
    'div',
    { class: ['pm-slider', options.className] },
    h(
      'div',
      { class: 'pm-slider__head' },
      options.icon ? icon(options.icon, 20) : null,
      h('label', { class: 'pm-slider__label', attrs: { for: id } }, options.label),
      readout,
    ),
    h('div', { class: 'pm-slider__row' }, minus, track, plus),
  );
  show(options.value);

  return {
    el,
    input,
    get value(): number {
      return current;
    },
    set: show,
  };
}
