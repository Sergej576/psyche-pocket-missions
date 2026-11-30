/**
 * The pause menu: a small dialog over the dimmed game (the PAUSED state).
 *
 * Quick to read and quick to leave: "Paused" with the mission time, the objective
 * on one line over its progress bar, a big Resume (also Escape, which the app root
 * turns into RESUME), and four tiles with an icon each: How to play, Settings,
 * Restart and Exit. Restart and Exit throw progress away, so they ask first, in
 * place: the tile turns into "Really restart? Yes / No" across the row for a few
 * seconds instead of opening a second dialog on top of this one.
 *
 * The dialog is part of the game screen (not the app's dialog layer) because it
 * belongs to the PAUSED state and comes and goes with it. It behaves like every
 * other dialog: role="dialog" with aria-modal, the focus stays inside it, and it
 * starts on Resume.
 */

import { formatClock } from '@/engine/math';
import type { GameEvent } from '@/logic/api';
import { h, setText } from '@/ui/dom';
import { button, type IconName, icon, progressBar, srOnly, uniqueId } from '@/ui/kit';
import type { UiContext } from '@/ui/screen';

/** How long a "Really ...? Yes / No" question waits for an answer, in ms. */
export const CONFIRM_MS = 4000;

/** What the pause menu shows about the mission so far. */
export interface PauseStatus {
  readonly objective: string;
  /** Objective completion 0..1. */
  readonly progress: number;
  /** Seconds of play so far. */
  readonly elapsed: number;
}

/** The buttons that lead somewhere else and to which the focus returns afterwards. */
export type PauseExit = 'howto' | 'settings';

export interface PauseMenu {
  readonly el: HTMLElement;
  readonly isOpen: boolean;
  /**
   * Shows the menu with the mission's current status. The focus goes to Resume,
   * or to `returnTo` when the player comes back from that page.
   */
  open(status: PauseStatus, returnTo?: PauseExit | null): void;
  /** Hides the menu and withdraws any question that is still waiting. */
  close(): void;
  destroy(): void;
}

/** A button that asks "Really ...? Yes / No" in its own place before it acts. */
export interface ConfirmInPlace {
  /** The slot: the button, or the question while it is asked. */
  readonly el: HTMLElement;
  /** True while the question is shown. */
  readonly asking: boolean;
  /** Back to the plain button (the question is withdrawn without an answer). */
  reset(): void;
  destroy(): void;
}

export interface ConfirmInPlaceOptions {
  label: string;
  icon: IconName;
  question: string;
  yes: string;
  no: string;
  /** Called when the player answers Yes. */
  onConfirm(): void;
  /** Milliseconds before an unanswered question goes away again. Default CONFIRM_MS. */
  timeoutMs?: number;
  /** Extra attributes for the button, e.g. `{ 'data-action': 'restart' }`. */
  attrs?: Readonly<Record<string, string>>;
  /** Where the button's icon sits. Default 'start' (before the label). */
  iconPosition?: 'start' | 'top';
  /** Extra class on the button. */
  className?: string;
  /** Called when the question appears (true) and when it goes away again (false). */
  onAskChange?(asking: boolean): void;
}

/**
 * Creates a button that asks for confirmation in place.
 *
 * The question takes the button's place: the question text sits where the
 * middle of the button was, so a quick second tap lands on the text and not on
 * "Yes". The keyboard focus moves to "No", the harmless answer. Without an
 * answer the question goes away after a few seconds.
 */
export function confirmInPlace(options: ConfirmInPlaceOptions): ConfirmInPlace {
  const timeoutMs = options.timeoutMs ?? CONFIRM_MS;
  let asking = false;
  let timer = 0;

  const questionId = uniqueId('pm-confirm');
  const yes = button({
    label: options.yes,
    variant: 'danger',
    size: 'sm',
    className: 'pm-confirm__yes',
    attrs: { 'data-answer': 'yes' },
    onPress: () => {
      reset(false);
      options.onConfirm();
    },
  });
  const no = button({
    label: options.no,
    size: 'sm',
    className: 'pm-confirm__no',
    attrs: { 'data-answer': 'no' },
    onPress: () => reset(true),
  });
  const question = h(
    'div',
    { class: 'pm-confirm__question', role: 'group', aria: { labelledby: questionId } },
    h('p', { class: 'pm-confirm__text', id: questionId }, options.question),
    yes,
    no,
  );
  question.hidden = true;

  const trigger = button({
    label: options.label,
    icon: options.icon,
    iconPosition: options.iconPosition,
    block: true,
    className: ['pm-confirm__trigger', options.className].filter(Boolean).join(' '),
    attrs: options.attrs,
    onPress: () => ask(),
  });
  const el = h('div', { class: 'pm-confirm' }, trigger, question);

  const ask = (): void => {
    if (asking) return;
    asking = true;
    el.classList.add('is-asking');
    options.onAskChange?.(true);
    trigger.hidden = true;
    question.hidden = false;
    no.focus({ preventScroll: true });
    timer = window.setTimeout(() => reset(true), timeoutMs);
  };

  /** Puts the button back; `refocus` moves the focus to it when the focus was in the question. */
  const reset = (refocus: boolean): void => {
    window.clearTimeout(timer);
    timer = 0;
    if (!asking) return;
    asking = false;
    const focusWasInside = question.contains(document.activeElement);
    el.classList.remove('is-asking');
    options.onAskChange?.(false);
    question.hidden = true;
    trigger.hidden = false;
    if (refocus && focusWasInside) trigger.focus({ preventScroll: true });
  };

  return {
    el,
    get asking(): boolean {
      return asking;
    },
    reset: () => reset(false),
    destroy(): void {
      window.clearTimeout(timer);
      timer = 0;
    },
  };
}

/** The controls inside `root` that Tab can reach, in document order. */
function tabStops(root: HTMLElement): HTMLElement[] {
  const found: HTMLElement[] = [];
  const candidates = root.querySelectorAll<HTMLElement>('a[href], button, input, [tabindex]');
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i] as HTMLElement;
    if (candidate.tabIndex < 0) continue;
    if (candidate.closest('[hidden]') !== null) continue;
    found.push(candidate);
  }
  return found;
}

/** Builds the pause menu. It starts closed. */
export function createPauseMenu(ui: UiContext): PauseMenu {
  const { services } = ui;
  const strings = services.content.ui.session.pause;
  const dispatch = (event: GameEvent): void => {
    services.state.dispatch(event);
  };

  let isOpen = false;

  const titleId = uniqueId('pm-pause-title');
  const objective = h('span', { class: 'pm-pause__objective-text' });
  const progress = progressBar({
    label: strings.progress,
    showValue: true,
    className: 'pm-pause__progress',
  });
  const timeValue = h('span', { class: 'pm-pause__time-value' });

  const resume = button({
    label: strings.resume,
    icon: 'play',
    variant: 'primary',
    size: 'lg',
    block: true,
    attrs: { 'data-action': 'resume' },
    onPress: () => dispatch({ type: 'RESUME' }),
  });
  const tile = (label: string, glyph: IconName, action: string, event: GameEvent) =>
    button({
      label,
      icon: glyph,
      iconPosition: 'top',
      block: true,
      className: 'pm-pause__tile',
      attrs: { 'data-action': action },
      onPress: () => dispatch(event),
    });
  const howTo = tile(strings.howTo, 'book-open', 'howto', { type: 'OPEN_INSTRUCTIONS' });
  const settings = tile(strings.settings, 'settings', 'settings', { type: 'OPEN_SETTINGS' });

  /** While one of the two asks, it takes the whole row and the other steps aside. */
  const slots: { restart: HTMLElement | null; exit: HTMLElement | null } = {
    restart: null,
    exit: null,
  };
  const asking =
    (other: 'restart' | 'exit') =>
    (on: boolean): void => {
      const slot = slots[other];
      if (slot !== null) slot.hidden = on;
    };
  const restart = confirmInPlace({
    label: strings.restart,
    icon: 'rotate-ccw',
    iconPosition: 'top',
    className: 'pm-pause__tile',
    question: strings.confirmRestart,
    yes: strings.yes,
    no: strings.no,
    attrs: { 'data-action': 'restart' },
    onAskChange: asking('exit'),
    onConfirm: () => dispatch({ type: 'RESTART' }),
  });
  const exit = confirmInPlace({
    label: strings.exit,
    icon: 'house',
    iconPosition: 'top',
    className: 'pm-pause__tile',
    question: strings.confirmExit,
    yes: strings.yes,
    no: strings.no,
    attrs: { 'data-action': 'exit' },
    onAskChange: asking('restart'),
    onConfirm: () => dispatch({ type: 'EXIT_TO_MENU' }),
  });
  slots.restart = restart.el;
  slots.exit = exit.el;
  const tiles = h('div', { class: 'pm-pause__tiles' }, howTo, settings, restart.el, exit.el);

  const dialog = h(
    'div',
    {
      class: 'pm-pause__dialog',
      role: 'dialog',
      attrs: { tabindex: -1 },
      aria: { modal: true, labelledby: titleId },
    },
    h(
      'div',
      { class: 'pm-pause__head' },
      h('h2', { class: 'pm-pause__title', id: titleId }, strings.title),
      h('p', { class: 'pm-pause__time' }, icon('clock', 16), srOnly(`${strings.time}:`), timeValue),
    ),
    h(
      'div',
      { class: 'pm-pause__status' },
      h('p', { class: 'pm-pause__objective' }, srOnly(`${strings.objective}:`), objective),
      progress.el,
    ),
    resume,
    tiles,
  );
  // The scrim and the dialog are in the page only while the menu is open: a closed
  // menu leaves no dialog behind for screen readers (or anything else) to find.
  const scrim = h('div', { class: 'pm-pause__scrim' });
  const el = h('div', { class: 'pm-pause', data: { layer: 'pause' } });
  el.hidden = true;
  // A finished entrance must not linger: while its class is on, the browser keeps
  // the dialog on a layer of its own.
  dialog.addEventListener('animationend', (event) => {
    if (event.target === dialog) dialog.classList.remove('is-entering');
  });

  // The focus stays inside the open menu: Tab and Shift+Tab go round in a circle.
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const stops = tabStops(dialog);
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (first === undefined || last === undefined) return;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  });

  const close = (): void => {
    restart.reset();
    exit.reset();
    if (!isOpen) return;
    isOpen = false;
    el.hidden = true;
    scrim.remove();
    dialog.remove();
  };

  return {
    el,
    get isOpen(): boolean {
      return isOpen;
    },
    open(status: PauseStatus, returnTo: PauseExit | null = null): void {
      setText(objective, status.objective);
      progress.set(status.progress);
      setText(timeValue, formatClock(status.elapsed));
      const wasOpen = isOpen;
      isOpen = true;
      el.hidden = false;
      if (!wasOpen) {
        el.append(scrim, dialog);
        dialog.classList.remove('is-entering');
        if (!services.settings.game.reducedMotion) {
          void dialog.offsetWidth;
          dialog.classList.add('is-entering');
        }
      }
      // A menu that is already open keeps the focus where the player put it.
      if (wasOpen) return;
      const target = returnTo === 'howto' ? howTo : returnTo === 'settings' ? settings : resume;
      target.focus({ preventScroll: true });
    },
    close,
    destroy(): void {
      restart.destroy();
      exit.destroy();
    },
  };
}
