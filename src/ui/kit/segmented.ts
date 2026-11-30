/**
 * The segmented control: two to four options side by side, exactly one selected.
 *
 * To screen readers it is a radio group. As in a native radio group, Tab enters
 * and leaves the group as a whole ("roving tabindex": only the selected option is
 * a Tab stop) and the arrow keys move the selection inside it.
 */

import { h } from '@/ui/dom';
import { playTap } from './context';
import { type IconName, icon } from './icons';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
}

export interface SegmentedOptions<T extends string> {
  /** Name of the group for screen readers, e.g. "Graphics quality". */
  label: string;
  options: readonly SegmentedOption<T>[];
  /** The option selected at the start. */
  value: T;
  /** Called when the player selects another option. */
  onChange?: (value: T) => void;
  className?: string;
}

export interface Segmented<T extends string> {
  readonly el: HTMLElement;
  /** The selected option. */
  readonly value: T;
  /** Selects an option from code. Does not call onChange. */
  set(value: T): void;
}

/** Creates a segmented control (role="radiogroup"). */
export function segmented<T extends string>(options: SegmentedOptions<T>): Segmented<T> {
  const choices = options.options;
  let current = options.value;

  const buttons = choices.map((choice) =>
    h(
      'button',
      {
        class: 'pm-segmented__option',
        role: 'radio',
        attrs: { type: 'button' },
        data: { value: choice.value },
      },
      choice.icon ? icon(choice.icon, 20) : null,
      h('span', { class: 'pm-segmented__label' }, choice.label),
    ),
  );

  const show = (value: T): void => {
    current = value;
    for (let i = 0; i < buttons.length; i++) {
      const button = buttons[i] as HTMLButtonElement;
      const selected = (choices[i] as SegmentedOption<T>).value === value;
      button.setAttribute('aria-checked', selected ? 'true' : 'false');
      button.tabIndex = selected ? 0 : -1;
      button.classList.toggle('is-selected', selected);
    }
  };

  const choose = (index: number, moveFocus: boolean): void => {
    const choice = choices[index];
    const button = buttons[index];
    if (choice === undefined || button === undefined) return;
    if (moveFocus) button.focus();
    if (choice.value === current) return;
    show(choice.value);
    playTap();
    options.onChange?.(choice.value);
  };

  const el = h(
    'div',
    {
      class: ['pm-segmented', options.className],
      role: 'radiogroup',
      aria: { label: options.label },
      on: {
        click: (event) => {
          const target = (event.target as Element).closest('.pm-segmented__option');
          const index = buttons.indexOf(target as HTMLButtonElement);
          if (index !== -1) choose(index, false);
        },
        keydown: (event) => {
          const count = buttons.length;
          const index = choices.findIndex((choice) => choice.value === current);
          let next = -1;
          if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % count;
          else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
            next = (index - 1 + count) % count;
          else if (event.key === 'Home') next = 0;
          else if (event.key === 'End') next = count - 1;
          if (next === -1) return;
          event.preventDefault();
          choose(next, true);
        },
      },
    },
    buttons,
  );
  show(current);

  return {
    el,
    get value(): T {
      return current;
    },
    set: show,
  };
}
