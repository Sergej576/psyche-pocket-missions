/**
 * Buttons: the labelled button and the icon-only button.
 *
 * Both are real <button> elements, so the keyboard (Tab, Space, Enter) and screen
 * readers work without extra code. Looks live in styles/kit.css (.pm-button...).
 */

import { h } from '@/ui/dom';
import { playTap } from './context';
import { type IconName, icon } from './icons';

/** primary = the one main action of a view; danger = something that deletes or resets. */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

/** All sizes are at least 48 px tall (the minimum touch target). */
export type ButtonSize = 'sm' | 'md' | 'lg';

/** Options shared by button() and iconButton(). */
interface PressOptions {
  /** Called when the button is pressed (tap, click, Space or Enter). Not called while disabled. */
  onPress?: (event: MouseEvent) => void;
  /** Start disabled. Change it later with setDisabled(). */
  disabled?: boolean;
  /** True when the action plays its own sound, so the tap sound is left out. */
  silent?: boolean;
  /** Extra class names for screen-specific layout. */
  className?: string;
  /** Extra attributes, e.g. `{ 'data-action': 'start' }` for tests. */
  attrs?: Readonly<Record<string, string>>;
}

export interface ButtonOptions extends PressOptions {
  /** The visible text, in sentence case. Keep it to one or two words. */
  label: string;
  /** Default 'secondary'. Use 'primary' once per view at most. */
  variant?: ButtonVariant;
  /** Default 'md'. */
  size?: ButtonSize;
  icon?: IconName;
  /** Where the icon sits relative to the label. Default 'start'; 'top' stacks icon over label. */
  iconPosition?: 'start' | 'end' | 'top';
  /** Stretch to the full width of the container. */
  block?: boolean;
  /** Replaces the label for screen readers when the visible text alone would be unclear. */
  ariaLabel?: string;
}

export interface IconButtonOptions extends PressOptions {
  icon: IconName;
  /** What the button does. Not visible, but read by screen readers: always required. */
  label: string;
  /** 'surface' has a filled background and border; 'ghost' is just the icon. Default 'surface'. */
  variant?: 'surface' | 'ghost';
}

const ICON_SIZE: Readonly<Record<ButtonSize, number>> = { sm: 20, md: 20, lg: 24 };

/** True while a kit control is marked as disabled. */
export function isDisabled(control: Element): boolean {
  return control.getAttribute('aria-disabled') === 'true';
}

/**
 * Disables or enables a kit control.
 *
 * The control stays focusable (it gets aria-disabled, not the disabled attribute),
 * so keyboard and screen-reader users can still find it and hear that it is
 * unavailable; presses are simply ignored.
 */
export function setDisabled(control: Element, disabled: boolean): void {
  if (disabled) control.setAttribute('aria-disabled', 'true');
  else control.removeAttribute('aria-disabled');
}

function wirePress(element: HTMLButtonElement, options: PressOptions): void {
  if (options.attrs) {
    for (const name of Object.keys(options.attrs)) {
      element.setAttribute(name, options.attrs[name] as string);
    }
  }
  if (options.disabled) setDisabled(element, true);
  element.addEventListener('click', (event) => {
    if (isDisabled(element)) {
      // Also keeps listeners that other code added later from reacting.
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (!options.silent) playTap();
    options.onPress?.(event);
  });
}

/** Creates a labelled button, optionally with an icon. */
export function button(options: ButtonOptions): HTMLButtonElement {
  const size = options.size ?? 'md';
  const position = options.iconPosition ?? 'start';
  const drawing = options.icon ? icon(options.icon, ICON_SIZE[size]) : null;
  const label = h('span', { class: 'pm-button__label' }, options.label);
  const element = h(
    'button',
    {
      class: [
        'pm-button',
        `pm-button--${options.variant ?? 'secondary'}`,
        `pm-button--${size}`,
        position === 'top' && 'pm-button--stacked',
        options.block && 'pm-button--block',
        options.className,
      ],
      attrs: { type: 'button' },
      aria: { label: options.ariaLabel },
    },
    position === 'end' ? [label, drawing] : [drawing, label],
  );
  wirePress(element, options);
  return element;
}

/** Creates a square 48 px button that shows only an icon (pause, back, close). */
export function iconButton(options: IconButtonOptions): HTMLButtonElement {
  const element = h(
    'button',
    {
      class: [
        'pm-icon-button',
        `pm-icon-button--${options.variant ?? 'surface'}`,
        options.className,
      ],
      attrs: { type: 'button' },
      aria: { label: options.label },
    },
    icon(options.icon, 24),
  );
  wirePress(element, options);
  return element;
}
