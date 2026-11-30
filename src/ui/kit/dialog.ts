/**
 * Dialogs and bottom sheets.
 *
 * A dialog is a <div role="dialog" aria-modal="true"> (the native <dialog>
 * element is newer than our oldest supported browsers). While one is open:
 *  - a scrim covers the screen behind it;
 *  - keyboard focus is trapped inside (Tab and Shift+Tab cycle through it);
 *  - Escape closes it, unless it was opened as not dismissible;
 *  - everything behind it is hidden from screen readers;
 *  - on closing, focus returns to the control that opened it.
 *
 * Screens do not use this file directly: they call `ui.openDialog()` and
 * `ui.confirm()` on their UiContext, which forwards to the app's one dialog host.
 */

import type { ToastTone } from '@/logic/api';
import { h } from '@/ui/dom';
import { type ButtonVariant, button, iconButton } from './button';
import { kitStrings } from './context';
import { type IconName, icon } from './icons';
import { MOTION } from './motion';
import { uniqueId } from './text';

/** One button at the bottom of a dialog. */
export interface DialogAction {
  label: string;
  /** Default 'secondary'. */
  variant?: ButtonVariant;
  icon?: IconName;
  /** Name reported in the result when this button closed the dialog. Defaults to the label. */
  id?: string;
  /** Called when pressed. Return `false` to keep the dialog open; anything else closes it. */
  onPress?: () => unknown;
  /** Give this button the keyboard focus when the dialog opens. */
  autofocus?: boolean;
}

export interface DialogOptions {
  title: string;
  /** A paragraph of text, or ready-made elements for richer content. */
  body?: string | Node | readonly (string | Node)[];
  /** Icon above the title. Combine it with `tone` to colour it. */
  icon?: IconName;
  tone?: ToastTone;
  /** Buttons, in reading order. With several, put the main one last. */
  actions?: readonly DialogAction[];
  /** 'dialog' is a centred card; 'sheet' rises from the bottom edge. Default 'dialog'. */
  presentation?: 'dialog' | 'sheet';
  /**
   * False removes every way out except the action buttons: no Escape, no tap on
   * the scrim, no close button. Default true.
   */
  dismissible?: boolean;
  /** Show a close (X) button in the corner. Default: yes for sheets, no for dialogs. */
  closeButton?: boolean;
  /** True for messages that interrupt (role="alertdialog"): screen readers announce them at once. */
  urgent?: boolean;
  /** Extra class on the dialog element, for screen-specific styling. */
  className?: string;
  /** Called once when the dialog starts closing. */
  onClose?: (result: DialogResult) => void;
}

/** How a dialog was closed. */
export interface DialogResult {
  /** 'action' = one of its buttons; 'code' = DialogHandle.close() or the host shutting down. */
  reason: 'action' | 'escape' | 'scrim' | 'close-button' | 'code';
  /** Id of the action button, when reason is 'action'. */
  action: string | null;
}

export interface DialogHandle {
  /** The role="dialog" element. */
  readonly el: HTMLElement;
  /** The scrolling content area: append to it to add content after opening. */
  readonly body: HTMLElement;
  readonly isOpen: boolean;
  /** Closes the dialog from code. Safe to call more than once. */
  close(): void;
  /** Resolves when the dialog closes, with what closed it. */
  readonly closed: Promise<DialogResult>;
}

/** Options for a yes/no question. */
export interface ConfirmOptions {
  title: string;
  message: string;
  /** Label of the button that says yes. Default: the kit's "OK". */
  confirmLabel?: string;
  /** Label of the button that says no. Default: the kit's "Cancel". */
  cancelLabel?: string;
  /** True when saying yes deletes or resets something: the yes button turns red. */
  danger?: boolean;
  icon?: IconName;
}

export interface DialogHostOptions {
  /** Element the dialogs are appended to (the app's modal layer). */
  layer: HTMLElement;
  /** Everything behind the modal layer: hidden from screen readers while a dialog is open. */
  background?: readonly HTMLElement[];
  /** Asked whenever a dialog closes; true removes it at once, without the fade. */
  reducedMotion?: () => boolean;
  /** Called when the number of open dialogs changes. */
  onCountChange?: (count: number) => void;
}

/** Owns every open dialog of one app. */
export interface DialogHost {
  open(options: DialogOptions): DialogHandle;
  /** Number of dialogs that are open right now. */
  readonly count: number;
  /** Closes all dialogs and removes the listeners. */
  destroy(): void;
}

/** A dialog as the host keeps track of it. */
interface OpenDialog {
  readonly root: HTMLElement;
  readonly el: HTMLElement;
  readonly dismissible: boolean;
  close(reason: DialogResult['reason'], action: string | null): void;
}

const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]';

/** The controls inside `root` that Tab can reach, in document order. */
function focusableWithin(root: HTMLElement): HTMLElement[] {
  const found: HTMLElement[] = [];
  const candidates = root.querySelectorAll<HTMLElement>(FOCUSABLE);
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i] as HTMLElement;
    if (candidate.getAttribute('tabindex') === '-1') continue;
    if (candidate.hasAttribute('disabled')) continue;
    if (candidate.closest('[hidden]') !== null) continue;
    found.push(candidate);
  }
  return found;
}

function focusQuietly(element: HTMLElement): void {
  // preventScroll: a dialog must never make the page behind it jump.
  element.focus({ preventScroll: true });
}

/** Creates the dialog host of an app. */
export function createDialogHost(hostOptions: DialogHostOptions): DialogHost {
  const { layer } = hostOptions;
  const background = hostOptions.background ?? [];
  /** Open dialogs, bottom to top. Only the last one reacts to the keyboard. */
  const stack: OpenDialog[] = [];
  /** aria-hidden values the background elements had before the first dialog opened. */
  const previousHidden: (string | null)[] = [];

  const top = (): OpenDialog | undefined => stack[stack.length - 1];

  const onKeyDown = (event: KeyboardEvent): void => {
    const dialog = top();
    if (dialog === undefined) return;

    if (event.key === 'Escape') {
      // Stops here even when the dialog cannot be dismissed, so that the app's own
      // Escape shortcut (pause, back) does not act behind an open dialog.
      event.preventDefault();
      event.stopPropagation();
      if (dialog.dismissible) dialog.close('escape', null);
      return;
    }
    if (event.key !== 'Tab') return;

    const stops = focusableWithin(dialog.el);
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (first === undefined || last === undefined) {
      event.preventDefault();
      focusQuietly(dialog.el);
      return;
    }
    const active = document.activeElement;
    const inside = active !== null && dialog.el.contains(active);
    if (event.shiftKey && (!inside || active === first || active === dialog.el)) {
      event.preventDefault();
      focusQuietly(last);
    } else if (!event.shiftKey && (!inside || active === last)) {
      event.preventDefault();
      focusQuietly(first);
    }
  };

  /** Catches focus that got out some other way (a click behind, a screen-reader jump). */
  const onFocusIn = (event: FocusEvent): void => {
    const dialog = top();
    if (dialog === undefined) return;
    const target = event.target;
    if (target instanceof Node && dialog.el.contains(target)) return;
    focusQuietly(focusableWithin(dialog.el)[0] ?? dialog.el);
  };

  const countChanged = (): void => {
    const count = stack.length;
    layer.classList.toggle('is-active', count > 0);
    // Screen readers must only see the dialog on top.
    for (let i = 0; i < stack.length; i++) {
      const root = (stack[i] as OpenDialog).root;
      if (i === count - 1) root.removeAttribute('aria-hidden');
      else root.setAttribute('aria-hidden', 'true');
    }
    hostOptions.onCountChange?.(count);
  };

  const hideBackground = (): void => {
    for (let i = 0; i < background.length; i++) {
      const element = background[i] as HTMLElement;
      previousHidden[i] = element.getAttribute('aria-hidden');
      element.setAttribute('aria-hidden', 'true');
    }
    // Capture phase: runs before the listeners of the screens and of the app.
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocusIn);
  };

  const showBackground = (): void => {
    for (let i = 0; i < background.length; i++) {
      const element = background[i] as HTMLElement;
      const previous = previousHidden[i];
      if (previous === null || previous === undefined) element.removeAttribute('aria-hidden');
      else element.setAttribute('aria-hidden', previous);
    }
    previousHidden.length = 0;
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('focusin', onFocusIn);
  };

  const open = (options: DialogOptions): DialogHandle => {
    const strings = kitStrings();
    const sheet = options.presentation === 'sheet';
    const dismissible = options.dismissible !== false;
    const titleId = uniqueId('pm-dialog-title');
    const bodyId = uniqueId('pm-dialog-body');
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    let isOpen = true;
    let resolveClosed: (result: DialogResult) => void = () => undefined;
    const closed = new Promise<DialogResult>((resolve) => {
      resolveClosed = resolve;
    });

    const close = (reason: DialogResult['reason'], action: string | null): void => {
      if (!isOpen) return;
      isOpen = false;
      const index = stack.indexOf(entry);
      if (index !== -1) stack.splice(index, 1);
      if (stack.length === 0) showBackground();
      countChanged();

      // Focus goes back first, so a keyboard user never lands on the vanishing dialog.
      if (opener?.isConnected) focusQuietly(opener);

      const remove = (): void => {
        root.remove();
      };
      if (hostOptions.reducedMotion?.() === true) {
        remove();
      } else {
        root.classList.add('is-leaving');
        window.setTimeout(remove, MOTION.leave);
      }

      const result: DialogResult = { reason, action };
      options.onClose?.(result);
      resolveClosed(result);
    };

    let initialFocus: HTMLElement | null = null;
    const actionButtons = (options.actions ?? []).map((action) => {
      const element = button({
        label: action.label,
        variant: action.variant,
        icon: action.icon,
        onPress: () => {
          if (action.onPress?.() !== false) close('action', action.id ?? action.label);
        },
      });
      if (action.autofocus || (initialFocus === null && action.variant === 'primary')) {
        initialFocus = element;
      }
      return element;
    });

    const closeButton =
      dismissible && (options.closeButton ?? sheet)
        ? iconButton({
            icon: 'x',
            label: strings.close,
            variant: 'ghost',
            className: 'pm-dialog__close',
            onPress: () => close('close-button', null),
          })
        : null;

    const bodyContent = options.body;
    const body = h(
      'div',
      { class: 'pm-dialog__body pm-selectable', id: bodyId },
      typeof bodyContent === 'string' ? h('p', null, bodyContent) : (bodyContent ?? null),
    );
    const el = h(
      'div',
      {
        class: [
          'pm-dialog',
          sheet && 'pm-dialog--sheet',
          options.tone && `pm-dialog--${options.tone}`,
          options.className,
        ],
        role: options.urgent ? 'alertdialog' : 'dialog',
        // Focusable from code only: the fallback when the dialog has no controls.
        attrs: { tabindex: -1 },
        aria: {
          modal: true,
          labelledby: titleId,
          // Read out with the title when it is plain text; rich content is explored by the reader.
          describedby: typeof bodyContent === 'string' ? bodyId : undefined,
        },
      },
      closeButton,
      options.icon ? h('span', { class: 'pm-dialog__icon' }, icon(options.icon, 28)) : null,
      h('h2', { class: 'pm-dialog__title', id: titleId }, options.title),
      body,
      actionButtons.length > 0 ? h('div', { class: 'pm-dialog__actions' }, actionButtons) : null,
    );
    const scrim = h('div', { class: 'pm-modal__scrim' });
    if (dismissible) scrim.addEventListener('click', () => close('scrim', null));
    const root = h('div', { class: ['pm-modal', sheet && 'pm-modal--sheet'] }, scrim, el);

    const entry: OpenDialog = { root, el, dismissible, close };
    if (stack.length === 0) hideBackground();
    stack.push(entry);
    layer.appendChild(root);
    countChanged();
    focusQuietly(initialFocus ?? actionButtons[0] ?? closeButton ?? el);

    return {
      el,
      body,
      get isOpen(): boolean {
        return isOpen;
      },
      close: () => close('code', null),
      closed,
    };
  };

  return {
    open,
    get count(): number {
      return stack.length;
    },
    destroy(): void {
      // Copy first: closing removes entries from the stack.
      for (const dialog of stack.slice()) dialog.close('code', null);
    },
  };
}

/**
 * Asks a yes/no question in a dialog and resolves to the answer. Escape, a tap on
 * the scrim and the cancel button all mean "no". Use it instead of
 * window.confirm(), which is blocked inside the game portal's frame.
 */
export function confirmWith(host: DialogHost, options: ConfirmOptions): Promise<boolean> {
  const strings = kitStrings();
  const handle = host.open({
    title: options.title,
    body: options.message,
    icon: options.icon,
    tone: options.danger ? 'bad' : undefined,
    actions: [
      {
        id: 'cancel',
        label: options.cancelLabel ?? strings.cancel,
        // A dangerous question starts on the harmless answer, so a stray Enter deletes nothing.
        autofocus: options.danger === true,
      },
      {
        id: 'confirm',
        label: options.confirmLabel ?? strings.confirm,
        variant: options.danger ? 'danger' : 'primary',
      },
    ],
  });
  return handle.closed.then((result) => result.action === 'confirm');
}
