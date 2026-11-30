// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h } from '@/ui/dom';
import { confirmWith, createDialogHost, type DialogHost } from './dialog';
import { pressKey, setUpKit, TEST_KIT_STRINGS } from './testing';

describe('dialog host', () => {
  let layer: HTMLElement;
  let behind: HTMLElement;
  let opener: HTMLButtonElement;
  let host: DialogHost;

  beforeEach(() => {
    setUpKit();
    opener = h('button', { attrs: { type: 'button' } }, 'Open');
    behind = h('div', null, opener);
    layer = h('div');
    document.body.append(behind, layer);
    // Reduced motion: closed dialogs leave the page at once, so tests need no timers.
    host = createDialogHost({ layer, background: [behind], reducedMotion: () => true });
    opener.focus();
  });

  afterEach(() => {
    host.destroy();
    behind.remove();
    layer.remove();
  });

  const dialogElement = (): HTMLElement => layer.querySelector('[role="dialog"]') as HTMLElement;
  const buttonsIn = (root: HTMLElement): HTMLButtonElement[] =>
    Array.from(root.querySelectorAll('button'));

  it('renders a labelled modal dialog', () => {
    host.open({ title: 'Paused', body: 'Take your time.', actions: [{ label: 'Resume' }] });
    const dialog = dialogElement();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const title = document.getElementById(dialog.getAttribute('aria-labelledby') ?? '');
    const body = document.getElementById(dialog.getAttribute('aria-describedby') ?? '');
    expect(title?.textContent).toBe('Paused');
    expect(body?.textContent).toBe('Take your time.');
    expect(host.count).toBe(1);
    expect(layer.classList.contains('is-active')).toBe(true);
  });

  it('uses role="alertdialog" for urgent messages', () => {
    host.open({ title: 'Error', urgent: true });
    expect(layer.querySelector('[role="alertdialog"]')).not.toBeNull();
  });

  it('hides what is behind it from screen readers and shows it again afterwards', () => {
    behind.setAttribute('aria-hidden', 'false');
    const dialog = host.open({ title: 'A' });
    expect(behind.getAttribute('aria-hidden')).toBe('true');
    dialog.close();
    // The value from before the dialog comes back, not a blanket removal.
    expect(behind.getAttribute('aria-hidden')).toBe('false');
  });

  it('moves the focus into the dialog: to the primary action', () => {
    host.open({
      title: 'A',
      actions: [{ label: 'Later' }, { label: 'Go', variant: 'primary' }],
    });
    expect(document.activeElement?.textContent).toBe('Go');
  });

  it('lets an action ask for the focus instead', () => {
    host.open({
      title: 'A',
      actions: [
        { label: 'Keep', autofocus: true },
        { label: 'Erase', variant: 'primary' },
      ],
    });
    expect(document.activeElement?.textContent).toBe('Keep');
  });

  it('focuses the dialog itself when it has no controls', () => {
    host.open({ title: 'A', dismissible: false });
    expect(document.activeElement).toBe(dialogElement());
  });

  it('traps Tab inside the dialog in both directions', () => {
    host.open({ title: 'A', actions: [{ label: 'One' }, { label: 'Two' }, { label: 'Three' }] });
    const [one, , three] = buttonsIn(dialogElement()) as [
      HTMLButtonElement,
      HTMLButtonElement,
      HTMLButtonElement,
    ];

    three.focus();
    const forward = pressKey(three, 'Tab');
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(one);

    const backward = pressKey(one, 'Tab', { shiftKey: true });
    expect(backward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(three);
  });

  it('leaves Tab alone in the middle of the dialog', () => {
    host.open({ title: 'A', actions: [{ label: 'One' }, { label: 'Two' }, { label: 'Three' }] });
    const two = buttonsIn(dialogElement())[1] as HTMLButtonElement;
    two.focus();
    expect(pressKey(two, 'Tab').defaultPrevented).toBe(false);
  });

  it('pulls the focus back when it lands behind the dialog', () => {
    host.open({ title: 'A', actions: [{ label: 'One' }] });
    opener.focus();
    opener.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(document.activeElement?.textContent).toBe('One');
  });

  it('closes on Escape, reports why, and returns the focus to the opener', async () => {
    const onClose = vi.fn();
    const dialog = host.open({ title: 'A', actions: [{ label: 'One' }], onClose });
    const event = pressKey(document.activeElement as Element, 'Escape');

    expect(event.defaultPrevented).toBe(true);
    expect(dialog.isOpen).toBe(false);
    expect(dialogElement()).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(onClose).toHaveBeenCalledWith({ reason: 'escape', action: null });
    await expect(dialog.closed).resolves.toEqual({ reason: 'escape', action: null });
    expect(host.count).toBe(0);
    expect(layer.classList.contains('is-active')).toBe(false);
  });

  it('stops Escape from reaching the app behind it', () => {
    const appShortcut = vi.fn();
    window.addEventListener('keydown', appShortcut);
    host.open({ title: 'A', actions: [{ label: 'One' }] });
    pressKey(document.activeElement as Element, 'Escape');
    window.removeEventListener('keydown', appShortcut);
    expect(appShortcut).not.toHaveBeenCalled();
  });

  it('ignores Escape and the scrim when it is not dismissible', () => {
    const dialog = host.open({ title: 'A', dismissible: false, actions: [{ label: 'One' }] });
    const event = pressKey(document.activeElement as Element, 'Escape');
    (layer.querySelector('.pm-modal__scrim') as HTMLElement).click();
    expect(dialog.isOpen).toBe(true);
    // Still swallowed, so the app does not act behind the dialog.
    expect(event.defaultPrevented).toBe(true);
  });

  it('closes on a tap on the scrim', async () => {
    const dialog = host.open({ title: 'A' });
    (layer.querySelector('.pm-modal__scrim') as HTMLElement).click();
    await expect(dialog.closed).resolves.toEqual({ reason: 'scrim', action: null });
  });

  it('closes when an action is pressed and names the action', async () => {
    const onPress = vi.fn();
    const dialog = host.open({ title: 'A', actions: [{ id: 'go', label: 'Go', onPress }] });
    (buttonsIn(dialogElement())[0] as HTMLButtonElement).click();
    expect(onPress).toHaveBeenCalledTimes(1);
    await expect(dialog.closed).resolves.toEqual({ reason: 'action', action: 'go' });
  });

  it('stays open when an action returns false', () => {
    const dialog = host.open({ title: 'A', actions: [{ label: 'Check', onPress: () => false }] });
    (buttonsIn(dialogElement())[0] as HTMLButtonElement).click();
    expect(dialog.isOpen).toBe(true);
  });

  it('gives sheets a close button with the kit label', async () => {
    const dialog = host.open({ title: 'A', presentation: 'sheet' });
    const close = layer.querySelector('.pm-dialog__close') as HTMLButtonElement;
    expect(close.getAttribute('aria-label')).toBe(TEST_KIT_STRINGS.close);
    close.click();
    await expect(dialog.closed).resolves.toEqual({ reason: 'close-button', action: null });
  });

  it('stacks dialogs: only the top one reacts, and focus steps back one at a time', () => {
    const first = host.open({ title: 'First', actions: [{ label: 'One' }] });
    const firstButton = document.activeElement as HTMLElement;
    const second = host.open({ title: 'Second', actions: [{ label: 'Two' }] });
    expect(host.count).toBe(2);
    expect(first.el.parentElement?.getAttribute('aria-hidden')).toBe('true');

    pressKey(document.activeElement as Element, 'Escape');
    expect(second.isOpen).toBe(false);
    expect(first.isOpen).toBe(true);
    expect(first.el.parentElement?.hasAttribute('aria-hidden')).toBe(false);
    expect(document.activeElement).toBe(firstButton);
    // The page behind stays hidden until the last dialog is gone.
    expect(behind.getAttribute('aria-hidden')).toBe('true');

    pressKey(document.activeElement as Element, 'Escape');
    expect(first.isOpen).toBe(false);
    expect(behind.hasAttribute('aria-hidden')).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('closes everything when the host is destroyed', async () => {
    const dialog = host.open({ title: 'A' });
    host.destroy();
    await expect(dialog.closed).resolves.toEqual({ reason: 'code', action: null });
    expect(host.count).toBe(0);
  });

  it('keeps a closed dialog on the page for its fade-out when motion is allowed', () => {
    vi.useFakeTimers();
    const animated = createDialogHost({ layer });
    const dialog = animated.open({ title: 'A' });
    dialog.close();
    expect(layer.querySelector('.pm-modal.is-leaving')).not.toBeNull();
    vi.runAllTimers();
    expect(layer.querySelector('.pm-modal')).toBeNull();
    vi.useRealTimers();
  });
});

describe('confirmWith', () => {
  let layer: HTMLElement;
  let host: DialogHost;

  beforeEach(() => {
    setUpKit();
    layer = h('div');
    document.body.appendChild(layer);
    host = createDialogHost({ layer, reducedMotion: () => true });
  });

  afterEach(() => {
    host.destroy();
    layer.remove();
  });

  const button = (label: string): HTMLButtonElement =>
    Array.from(layer.querySelectorAll('button')).find(
      (candidate) => candidate.textContent === label,
    ) as HTMLButtonElement;

  it('resolves true for the confirming button', async () => {
    const answer = confirmWith(host, { title: 'Sure?', message: 'Really?' });
    button(TEST_KIT_STRINGS.confirm).click();
    await expect(answer).resolves.toBe(true);
  });

  it('resolves false for the cancelling button and for Escape', async () => {
    const cancelled = confirmWith(host, { title: 'Sure?', message: 'Really?' });
    button(TEST_KIT_STRINGS.cancel).click();
    await expect(cancelled).resolves.toBe(false);

    const escaped = confirmWith(host, { title: 'Sure?', message: 'Really?' });
    pressKey(document.activeElement as Element, 'Escape');
    await expect(escaped).resolves.toBe(false);
  });

  it('starts a dangerous question on the harmless answer', () => {
    void confirmWith(host, {
      title: 'Erase?',
      message: 'This cannot be undone.',
      confirmLabel: 'Erase',
      cancelLabel: 'Keep',
      danger: true,
    });
    expect(document.activeElement?.textContent).toBe('Keep');
    expect(button('Erase').classList.contains('pm-button--danger')).toBe(true);
  });
});
