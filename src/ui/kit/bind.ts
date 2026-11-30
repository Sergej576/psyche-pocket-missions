/**
 * Connects a mini-game's own on-screen buttons to its GameInput.
 *
 * A game never listens to its buttons directly. It creates a button (usually
 * with the kit's button() or iconButton()), calls bindHold() or bindTap() with
 * the name of an action, and then reacts to that action with input.onAction() or
 * input.isHeld(), exactly as it does for the keyboard. That way every button
 * obeys the same rules as all other input: nothing arrives while the game is
 * paused, and nothing stays "held" by accident.
 *
 *     const thrust = button({ label: strings.thrust, icon: 'zap', silent: true });
 *     context.panel.appendChild(thrust);
 *     const unbind = bindHold(thrust, context.input, 'thrust');
 *     // ... and in destroy(): unbind();
 */

import type { Unsubscribe } from '@/engine/api';
import type { GameInput } from '@/logic/api';
import { isDisabled } from './button';

/** Whatever is holding a button down: a pointer (by its id) or a key (by its code). */
type HoldSource = number | string;

/** True for the keys that press a focused button. */
function isPressKey(event: KeyboardEvent): boolean {
  return event.key === ' ' || event.key === 'Enter' || event.code === 'Space';
}

function preventDefault(event: Event): void {
  event.preventDefault();
}

/**
 * Makes a button a hold control: `input.press(action)` when it goes down and
 * `input.release(action)` when it comes up again.
 *
 * Every press is followed by exactly one release, whatever happens in between:
 * the finger lifts, the touch is cancelled by the system, the mouse leaves, the
 * key is released, or the button loses focus. Several fingers and keys may hold
 * the button together; the action is released when the last one lets go. A finger
 * that drifts off the button while pressing keeps holding until it is lifted.
 *
 * While held the button has the class "is-held" for styling.
 *
 * @returns A function that removes the binding (and releases the action if held).
 */
export function bindHold(control: HTMLElement, input: GameInput, action: string): Unsubscribe {
  const sources = new Set<HoldSource>();

  const hold = (source: HoldSource): void => {
    if (sources.has(source)) return;
    sources.add(source);
    if (sources.size === 1) {
      control.classList.add('is-held');
      input.press(action);
    }
  };
  const letGo = (source: HoldSource): void => {
    if (!sources.delete(source) || sources.size > 0) return;
    control.classList.remove('is-held');
    input.release(action);
  };
  const letGoAll = (): void => {
    if (sources.size === 0) return;
    sources.clear();
    control.classList.remove('is-held');
    input.release(action);
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (isDisabled(control)) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // Capturing keeps this pointer's events coming to the button even when the
    // finger slides off it, so the hold lasts until the finger is really lifted.
    try {
      control.setPointerCapture(event.pointerId);
    } catch {
      // No capture (very old browser, or the pointer is already gone): the
      // pointerleave listener below then ends the hold instead.
    }
    hold(event.pointerId);
  };
  const onPointerEnd = (event: PointerEvent): void => {
    letGo(event.pointerId);
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!isPressKey(event)) return;
    // Stops Space from scrolling the page and the browser from adding a click.
    event.preventDefault();
    if (event.repeat || isDisabled(control)) return;
    hold(event.code);
  };
  const onKeyUp = (event: KeyboardEvent): void => {
    if (!isPressKey(event)) return;
    event.preventDefault();
    letGo(event.code);
  };

  control.addEventListener('pointerdown', onPointerDown);
  control.addEventListener('pointerup', onPointerEnd);
  control.addEventListener('pointercancel', onPointerEnd);
  control.addEventListener('pointerleave', onPointerEnd);
  control.addEventListener('lostpointercapture', onPointerEnd);
  control.addEventListener('keydown', onKeyDown);
  control.addEventListener('keyup', onKeyUp);
  // The key-up of a button that lost focus goes to another element and would be missed.
  control.addEventListener('blur', letGoAll);
  // A long press must not open the browser's context menu in the middle of a hold.
  control.addEventListener('contextmenu', preventDefault);

  return () => {
    control.removeEventListener('pointerdown', onPointerDown);
    control.removeEventListener('pointerup', onPointerEnd);
    control.removeEventListener('pointercancel', onPointerEnd);
    control.removeEventListener('pointerleave', onPointerEnd);
    control.removeEventListener('lostpointercapture', onPointerEnd);
    control.removeEventListener('keydown', onKeyDown);
    control.removeEventListener('keyup', onKeyUp);
    control.removeEventListener('blur', letGoAll);
    control.removeEventListener('contextmenu', preventDefault);
    letGoAll();
  };
}

export interface BindTapOptions {
  /** Value passed to input.trigger(), for buttons that set an analog action. Default 1. */
  value?: number;
  /**
   * False (default): the action fires when the button is released on it, like any
   * button, so a player can still slide off to cancel. True: it fires the moment
   * the button goes down. Use true only for actions where reaction time is the game.
   */
  immediate?: boolean;
}

/**
 * Makes a button a tap control: one `input.trigger(action, value)` per tap, click,
 * Space or Enter.
 *
 * @returns A function that removes the binding.
 */
export function bindTap(
  control: HTMLElement,
  input: GameInput,
  action: string,
  options: BindTapOptions = {},
): Unsubscribe {
  const value = options.value ?? 1;
  const fire = (): void => {
    if (!isDisabled(control)) input.trigger(action, value);
  };

  if (!options.immediate) {
    // A click covers touch, mouse, pen and the keyboard in one event.
    control.addEventListener('click', fire);
    return () => control.removeEventListener('click', fire);
  }

  const onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    fire();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!isPressKey(event)) return;
    // Stops Space from scrolling the page. Holding the key down must not repeat the action.
    event.preventDefault();
    if (!event.repeat) fire();
  };

  // The click that follows a press is deliberately not listened to: the action
  // has already fired on the way down.
  control.addEventListener('pointerdown', onPointerDown);
  control.addEventListener('keydown', onKeyDown);
  return () => {
    control.removeEventListener('pointerdown', onPointerDown);
    control.removeEventListener('keydown', onKeyDown);
  };
}
