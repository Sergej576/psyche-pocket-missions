/**
 * The toggle switch: a setting that is either on or off.
 *
 * The whole row is one button (role="switch"), so the touch target is as wide as
 * the row. The state is shown by the knob's position and by the word "On"/"Off",
 * never by colour alone.
 */

import { h, setText } from '@/ui/dom';
import { kitStrings, playTap } from './context';
import { uniqueId } from './text';

export interface ToggleOptions {
  /** Name of the setting, e.g. "High contrast". */
  label: string;
  /** Optional line under the label that explains what the setting does. */
  hint?: string;
  checked: boolean;
  /** Called when the player flips the switch. */
  onChange?: (checked: boolean) => void;
  className?: string;
}

export interface Toggle {
  /** The switch itself: a <button role="switch"> that fills its row. */
  readonly el: HTMLButtonElement;
  readonly checked: boolean;
  /** Sets the state from code. Does not call onChange. */
  set(checked: boolean): void;
}

/** Creates a toggle switch. */
export function toggle(options: ToggleOptions): Toggle {
  const strings = kitStrings();
  const labelId = uniqueId('pm-toggle-label');
  const hintId = options.hint ? uniqueId('pm-toggle-hint') : null;
  let current = options.checked;

  // The state word is for sighted players; screen readers get it from aria-checked.
  const state = h('span', { class: 'pm-toggle__state', aria: { hidden: true } });
  const el = h(
    'button',
    {
      class: ['pm-toggle', options.className],
      role: 'switch',
      attrs: { type: 'button' },
      aria: { labelledby: labelId, describedby: hintId },
    },
    h(
      'span',
      { class: 'pm-toggle__text' },
      h('span', { class: 'pm-toggle__label', id: labelId }, options.label),
      options.hint && hintId
        ? h('span', { class: 'pm-toggle__hint', id: hintId }, options.hint)
        : null,
    ),
    state,
    h(
      'span',
      { class: 'pm-toggle__track', aria: { hidden: true } },
      h('span', { class: 'pm-toggle__knob' }),
    ),
  );

  const show = (checked: boolean): void => {
    current = checked;
    el.setAttribute('aria-checked', checked ? 'true' : 'false');
    setText(state, checked ? strings.on : strings.off);
  };
  el.addEventListener('click', () => {
    show(!current);
    playTap();
    options.onChange?.(current);
  });
  show(current);

  return {
    el,
    get checked(): boolean {
      return current;
    },
    set: show,
  };
}
