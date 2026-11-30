/**
 * The toast lane: short messages that slide in, stay a few seconds and leave by
 * themselves ("Xenon is running low", "New fact unlocked").
 *
 * - At most two toasts are visible at once; further ones wait in a queue.
 * - Each kind of message (tone) has its own icon and its own word for screen
 *   readers, so tone is never shown by colour alone.
 * - A toast may carry one action button ("Read more").
 * - Every toast is also announced to screen readers, either through the function
 *   the app passes in or, without one, by the lane itself being a live region.
 */

import type { ToastTone } from '@/logic/api';
import { h } from '@/ui/dom';
import { button } from './button';
import { kitStrings } from './context';
import { icon, TONE_ICONS } from './icons';
import { MOTION } from './motion';
import { srOnly } from './text';

export interface ToastOptions {
  /** One short sentence. */
  text: string;
  /** Default 'info'. */
  tone?: ToastTone;
  /** Optional button inside the toast. Pressing it also closes the toast. */
  action?: { label: string; onPress: () => void };
  /**
   * Milliseconds on screen. Default: 4000, 6000 for 'warn' and 'bad' (they matter
   * more), 8000 with an action (the player needs time to reach the button).
   */
  duration?: number;
}

export interface ToastLane {
  readonly el: HTMLElement;
  /**
   * Shows a toast, or queues it while the lane is full. A message that is already
   * visible or waiting is not added a second time; a visible one starts its time over.
   */
  show(toast: ToastOptions): void;
  /** Removes every toast at once, visible and waiting (e.g. when leaving a screen). */
  clear(): void;
  /** clear() plus removal of the lane element. */
  destroy(): void;
}

export interface ToastLaneOptions {
  /** How many toasts may be visible together. Default 2. */
  maxVisible?: number;
  /** How many may wait. When the queue is full the oldest waiting toast is dropped. Default 4. */
  maxWaiting?: number;
  /** Asked when a toast leaves; true removes it at once, without the fade. */
  reducedMotion?: () => boolean;
  /**
   * Announces a toast to screen readers. Pass the app's announcer so that all
   * announcements share one queue; without it the lane is its own live region.
   */
  announce?: (text: string, urgency: 'polite' | 'assertive') => void;
}

/** A toast that is on screen. */
interface ShownToast {
  readonly key: string;
  readonly el: HTMLElement;
  readonly duration: number;
  timer: number | null;
  leaving: boolean;
}

const DEFAULT_DURATION = 4000;
const IMPORTANT_DURATION = 6000;
const ACTION_DURATION = 8000;

function keyOf(toast: ToastOptions): string {
  return `${toast.tone ?? 'info'}|${toast.text}`;
}

function durationOf(toast: ToastOptions): number {
  if (toast.duration !== undefined && toast.duration > 0) return toast.duration;
  if (toast.action) return ACTION_DURATION;
  return toast.tone === 'warn' || toast.tone === 'bad' ? IMPORTANT_DURATION : DEFAULT_DURATION;
}

/** Creates a toast lane. Append `lane.el` where the toasts should appear. */
export function createToastLane(options: ToastLaneOptions = {}): ToastLane {
  const strings = kitStrings();
  const maxVisible = options.maxVisible ?? 2;
  const maxWaiting = options.maxWaiting ?? 4;
  const waiting: ToastOptions[] = [];
  const shown: ShownToast[] = [];

  const el = h('div', {
    class: 'pm-toasts',
    aria: options.announce ? undefined : { live: 'polite', atomic: false },
  });

  const stopTimer = (toast: ShownToast): void => {
    if (toast.timer !== null) {
      window.clearTimeout(toast.timer);
      toast.timer = null;
    }
  };

  const startTimer = (toast: ShownToast): void => {
    stopTimer(toast);
    if (toast.leaving) return;
    toast.timer = window.setTimeout(() => dismiss(toast), toast.duration);
  };

  const remove = (toast: ShownToast): void => {
    toast.el.remove();
    const index = shown.indexOf(toast);
    if (index !== -1) shown.splice(index, 1);
    pump();
  };

  const dismiss = (toast: ShownToast): void => {
    if (toast.leaving) return;
    toast.leaving = true;
    stopTimer(toast);
    if (options.reducedMotion?.() === true) {
      remove(toast);
    } else {
      toast.el.classList.add('is-leaving');
      // The place stays taken until the toast is really gone, so two never overlap.
      toast.timer = window.setTimeout(() => remove(toast), MOTION.leave);
    }
  };

  const present = (toast: ToastOptions): void => {
    const tone = toast.tone ?? 'info';
    const toneWord = strings.tones[tone];
    const entry: ShownToast = {
      key: keyOf(toast),
      el: h(
        'div',
        { class: ['pm-toast', `pm-toast--${tone}`] },
        h('span', { class: 'pm-toast__icon' }, icon(TONE_ICONS[tone], 20)),
        h('p', { class: 'pm-toast__text' }, srOnly(`${toneWord}: `), toast.text),
      ),
      duration: durationOf(toast),
      timer: null,
      leaving: false,
    };
    const action = toast.action;
    if (action) {
      entry.el.appendChild(
        button({
          label: action.label,
          size: 'sm',
          variant: 'ghost',
          className: 'pm-toast__action',
          onPress: () => {
            action.onPress();
            dismiss(entry);
          },
        }),
      );
    }
    // A toast that is being read or pointed at must not vanish under the player.
    entry.el.addEventListener('pointerenter', () => stopTimer(entry));
    entry.el.addEventListener('pointerleave', () => startTimer(entry));
    entry.el.addEventListener('focusin', () => stopTimer(entry));
    entry.el.addEventListener('focusout', () => startTimer(entry));

    shown.push(entry);
    el.appendChild(entry.el);
    startTimer(entry);
    options.announce?.(
      `${toneWord}: ${toast.text}`,
      tone === 'warn' || tone === 'bad' ? 'assertive' : 'polite',
    );
  };

  function pump(): void {
    while (shown.length < maxVisible) {
      const next = waiting.shift();
      if (next === undefined) return;
      present(next);
    }
  }

  const clear = (): void => {
    waiting.length = 0;
    for (const toast of shown) {
      stopTimer(toast);
      toast.el.remove();
    }
    shown.length = 0;
  };

  return {
    el,
    show(toast: ToastOptions): void {
      const key = keyOf(toast);
      for (const visible of shown) {
        if (visible.key === key && !visible.leaving) {
          startTimer(visible);
          return;
        }
      }
      for (const queued of waiting) {
        if (keyOf(queued) === key) return;
      }
      waiting.push(toast);
      if (waiting.length > maxWaiting) waiting.shift();
      pump();
    },
    clear,
    destroy(): void {
      clear();
      el.remove();
    },
  };
}
