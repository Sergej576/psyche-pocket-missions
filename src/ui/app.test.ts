// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type GameEvent, GameState } from '@/logic/api';
import {
  createMockServices,
  type MockOptions,
  type MockServices,
} from '../../tests/e2e/fixtures/ui-gallery/mock-services';
import { mountApp, mountShell } from './app';
import { MOTION } from './kit';
import { pressKey } from './kit/testing';
import type { Screen, UiContext } from './screen';

/** Reduced motion makes every screen change instant, so most tests need no timers. */
const INSTANT: MockOptions = { settings: { reducedMotion: 'on' } };

/**
 * The library screen is replaced by a stand-in that records what the app does
 * with it and keeps the UiContext it was given, so that tests can act as a screen.
 */
const library = vi.hoisted(() => ({
  ui: null as UiContext | null,
  events: [] as string[],
  /** Set to true to make the stand-in fail while it is being built. */
  broken: false,
}));

vi.mock('./screens/library', () => ({
  createLibraryScreen: (ui: UiContext): Screen => {
    if (library.broken) throw new Error('The library screen is broken.');
    library.ui = ui;
    library.events.push('create');
    const el = document.createElement('div');
    el.setAttribute('data-screen', 'library');
    return {
      el,
      onShow: () => library.events.push('show'),
      onHide: () => library.events.push('hide'),
      destroy: () => library.events.push('destroy'),
    };
  },
}));

describe('mountApp', () => {
  let mocks: MockServices;
  let app: { destroy(): void } | null;
  let root: HTMLElement;

  const start = (options: MockOptions = INSTANT): void => {
    mocks = createMockServices(options);
    app = mountApp(root, mocks);
  };
  const screen = (name: string): HTMLElement | null =>
    root.querySelector(`[data-screen="${name}"]`);
  const layerOf = (element: HTMLElement | null): string | null =>
    element?.parentElement?.getAttribute('data-layer') ?? null;
  const dialog = (): HTMLElement | null =>
    root.querySelector('[role="dialog"], [role="alertdialog"]');
  const dialogButton = (): HTMLButtonElement =>
    root.querySelector('[role="dialog"] button, [role="alertdialog"] button') as HTMLButtonElement;
  const dispatch = (event: GameEvent): void => {
    mocks.state.dispatch(event);
  };
  const play = (): void => {
    dispatch({ type: 'START_GAME', gameId: 'laser-link' });
    dispatch({ type: 'BEGIN_PLAY' });
  };

  beforeEach(() => {
    // The test DOM has no canvas, so the app reports that the ambient picture is off.
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    root = document.createElement('div');
    document.body.replaceChildren(root);
    app = null;
    library.ui = null;
    library.events.length = 0;
    library.broken = false;
  });

  afterEach(() => {
    app?.destroy();
  });

  describe('structure', () => {
    it('builds the stage with its layers, bottom to top', () => {
      start();
      const stage = root.querySelector('.pm-app > .pm-stage') as HTMLElement;
      const order = Array.from(stage.children).map(
        (child) => child.getAttribute('data-layer') ?? child.className,
      );
      // The star field lies behind the stage, as the first child of the app.
      expect(root.querySelector('.pm-app > .pm-ambient')).not.toBeNull();
      expect(order).toEqual([
        'screens',
        'game',
        'cover',
        'modal',
        'toast',
        'compact',
        'pm-sr-only',
      ]);
    });

    it('copies colours and fonts into CSS custom properties, with see-through variants', () => {
      start();
      const style = document.documentElement.style;
      expect(style.getPropertyValue('--c-surface1')).toBe(mocks.content.theme.ui.surface1);
      expect(style.getPropertyValue('--c-text1')).toBe(mocks.content.theme.ui.text1);
      expect(style.getPropertyValue('--c-scrim')).toBe(mocks.content.theme.css['--c-scrim']);
      expect(style.getPropertyValue('--c-clear')).toBe('rgba(0, 0, 0, 0)');
      expect(style.getPropertyValue('--m-thick')).toMatch(/^rgba\(/);
      expect(style.getPropertyValue('--m-thick-blur')).toMatch(/^blur\(\d+px\) saturate\(/);
      expect(style.getPropertyValue('--f-display')).toBe(mocks.content.theme.fonts.display);
    });
  });

  describe('screens follow the state machine', () => {
    it('starts on the main menu', () => {
      start();
      expect(layerOf(screen('main-menu'))).toBe('screens');
      expect(screen('game')).toBeNull();
    });

    it('swaps the menu for the game screen and destroys the menu', () => {
      start();
      dispatch({ type: 'START_GAME', gameId: 'laser-link' });
      expect(layerOf(screen('game'))).toBe('game');
      expect(screen('main-menu')).toBeNull();
    });

    it('keeps one game screen from briefing to outcome, across pause, settings and restart', () => {
      start();
      dispatch({ type: 'START_GAME', gameId: 'laser-link' });
      const game = screen('game');
      dispatch({ type: 'BEGIN_PLAY' });
      dispatch({ type: 'PAUSE' });
      dispatch({ type: 'OPEN_SETTINGS' });

      // Covered by the settings: alive, but out of sight and out of the Tab order.
      expect(screen('game')).toBe(game);
      expect(game?.classList.contains('is-parked')).toBe(true);
      expect(game?.getAttribute('aria-hidden')).toBe('true');
      expect(layerOf(screen('settings'))).toBe('cover');

      dispatch({ type: 'BACK' });
      expect(screen('settings')).toBeNull();
      expect(game?.classList.contains('is-parked')).toBe(false);
      expect(game?.hasAttribute('aria-hidden')).toBe(false);

      dispatch({ type: 'RESTART' });
      dispatch({ type: 'BEGIN_PLAY' });
      dispatch({ type: 'SESSION_ENDED', outcome: mocks.mock.outcome('laser-link', 'success') });
      expect(screen('game')).toBe(game);

      dispatch({ type: 'EXIT_TO_MENU' });
      expect(screen('game')).toBeNull();
      expect(screen('main-menu')).not.toBeNull();
    });

    it('parks the menu under the library and the settings, and brings the same one back', () => {
      start();
      const menu = screen('main-menu');
      dispatch({ type: 'OPEN_LIBRARY', tab: 'log' });
      expect(layerOf(screen('library'))).toBe('screens');
      expect(menu?.classList.contains('is-parked')).toBe(true);

      dispatch({ type: 'BACK' });
      expect(screen('library')).toBeNull();
      expect(screen('main-menu')).toBe(menu);
      expect(menu?.classList.contains('is-parked')).toBe(false);

      dispatch({ type: 'OPEN_SETTINGS' });
      expect(menu?.classList.contains('is-parked')).toBe(true);
      dispatch({ type: 'BACK' });
      expect(screen('main-menu')).toBe(menu);
    });

    it('tells a screen when it is shown, hidden and no longer needed', () => {
      start();
      dispatch({ type: 'OPEN_LIBRARY' });
      expect(library.events).toEqual(['create', 'show']);
      dispatch({ type: 'BACK' });
      expect(library.events).toEqual(['create', 'show', 'hide', 'destroy']);
    });

    it('lets a leaving screen fade out before it goes, when motion is allowed', () => {
      vi.useFakeTimers();
      start({ settings: { reducedMotion: 'off' } });
      const menu = screen('main-menu');
      dispatch({ type: 'START_GAME', gameId: 'orbit-ops' });
      expect(menu?.classList.contains('is-leaving')).toBe(true);
      expect(screen('game')?.classList.contains('is-entering')).toBe(true);
      vi.advanceTimersByTime(MOTION.leave);
      expect(screen('main-menu')).toBeNull();
      vi.useRealTimers();
    });

    it('survives a change of mind in the middle of a transition', () => {
      vi.useFakeTimers();
      start({ settings: { reducedMotion: 'off' } });
      const menu = screen('main-menu');
      dispatch({ type: 'OPEN_LIBRARY' });
      // Back before the menu has finished leaving.
      vi.advanceTimersByTime(MOTION.leave / 2);
      dispatch({ type: 'BACK' });
      vi.advanceTimersByTime(MOTION.leave * 2);
      expect(screen('main-menu')).toBe(menu);
      expect(menu?.classList.contains('is-parked')).toBe(false);
      expect(menu?.classList.contains('is-leaving')).toBe(false);
      expect(screen('library')).toBeNull();
      vi.useRealTimers();
    });

    it('moves the focus to the screen that has just appeared', () => {
      start();
      dispatch({ type: 'OPEN_LIBRARY' });
      expect(document.activeElement).toBe(screen('library'));
    });

    it('hands the focus back to the control that opened a covering screen', () => {
      start();
      const settingsButton = root.querySelector('[data-action="settings"]') as HTMLButtonElement;
      settingsButton.focus();
      settingsButton.click();
      expect(document.activeElement).toBe(screen('settings'));
      dispatch({ type: 'BACK' });
      expect(document.activeElement).toBe(settingsButton);
    });
  });

  describe('settings change the look at once', () => {
    it('marks high contrast and reduced motion on the app element', () => {
      start({ settings: { reducedMotion: 'off' } });
      const appElement = root.querySelector('.pm-app') as HTMLElement;
      expect(appElement.hasAttribute('data-contrast')).toBe(false);
      expect(appElement.hasAttribute('data-motion')).toBe(false);

      mocks.settings.set('highContrast', true);
      mocks.settings.set('reducedMotion', 'on');
      expect(appElement.getAttribute('data-contrast')).toBe('high');
      expect(appElement.getAttribute('data-motion')).toBe('reduced');
    });

    it('enlarges the root font size for large text and restores it', () => {
      start();
      mocks.settings.set('largeText', true);
      expect(document.documentElement.style.fontSize).toBe('118%');
      mocks.settings.set('largeText', false);
      expect(document.documentElement.style.fontSize).toBe('');
    });

    it('dims or brightens the stage, and uses no filter at 100 %', () => {
      start();
      const stage = root.querySelector('.pm-stage') as HTMLElement;
      expect(stage.style.filter).toBe('');
      mocks.settings.set('brightness', 70);
      expect(stage.style.filter).toBe('brightness(0.7)');
      mocks.settings.set('brightness', 100);
      expect(stage.style.filter).toBe('');
    });
  });

  describe('Escape key', () => {
    it('pauses while playing and resumes while paused', () => {
      start();
      play();
      expect(pressKey(document.body, 'Escape').defaultPrevented).toBe(true);
      expect(mocks.state.snapshot.state).toBe(GameState.PAUSED);
      pressKey(document.body, 'Escape');
      expect(mocks.state.snapshot.state).toBe(GameState.PLAYING);
    });

    it('goes back from the library and the settings', () => {
      start();
      dispatch({ type: 'OPEN_LIBRARY' });
      pressKey(document.body, 'Escape');
      expect(mocks.state.snapshot.state).toBe(GameState.MAIN_MENU);
      dispatch({ type: 'OPEN_SETTINGS' });
      pressKey(document.body, 'Escape');
      expect(mocks.state.snapshot.state).toBe(GameState.MAIN_MENU);
    });

    it('does nothing on the main menu', () => {
      start();
      expect(pressKey(document.body, 'Escape').defaultPrevented).toBe(false);
      expect(mocks.state.snapshot.state).toBe(GameState.MAIN_MENU);
    });

    it('closes an open dialog first and leaves the screen behind it alone', () => {
      start();
      dispatch({ type: 'OPEN_LIBRARY' });
      const opened = library.ui?.openDialog({ title: 'A fact', actions: [{ label: 'Got it' }] });
      expect(opened?.isOpen).toBe(true);

      pressKey(document.activeElement as Element, 'Escape');
      expect(opened?.isOpen).toBe(false);
      expect(mocks.state.snapshot.state).toBe(GameState.LIBRARY);

      pressKey(document.activeElement as Element, 'Escape');
      expect(mocks.state.snapshot.state).toBe(GameState.MAIN_MENU);
    });
  });

  describe('unexpected errors', () => {
    it('shows a calm dialog and pauses a running game', () => {
      start();
      play();
      window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }));
      const shown = root.querySelector('[role="alertdialog"]') as HTMLElement;
      expect(shown.textContent).toContain(mocks.content.ui.menu.app.errorTitle);
      expect(shown.textContent).toContain(mocks.content.ui.menu.app.errorBody);
      expect(mocks.state.snapshot.state).toBe(GameState.PAUSED);
    });

    it('goes back to the missions with ABORT, and does not repeat the message there', () => {
      start();
      play();
      window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }));
      dialogButton().click();
      expect(mocks.state.snapshot.state).toBe(GameState.MAIN_MENU);
      expect(mocks.state.snapshot.notice).toBe(mocks.content.ui.menu.app.errorBody);
      expect(dialog()).toBeNull();
      expect(screen('main-menu')).not.toBeNull();
    });

    it('finds the way back from the settings opened during a game', () => {
      start();
      play();
      dispatch({ type: 'PAUSE' });
      dispatch({ type: 'OPEN_SETTINGS' });
      window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }));
      dialogButton().click();
      expect(mocks.state.snapshot.state).toBe(GameState.MAIN_MENU);
      expect(screen('game')).toBeNull();
      expect(screen('settings')).toBeNull();
    });

    it('reports a screen that cannot be built, and still finds the way back', () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      start();
      library.broken = true;
      dispatch({ type: 'OPEN_LIBRARY' });
      expect(logged).toHaveBeenCalledTimes(1);
      expect(root.querySelector('[role="alertdialog"]')).not.toBeNull();

      dialogButton().click();
      expect(mocks.state.snapshot.state).toBe(GameState.MAIN_MENU);
      expect(screen('main-menu')?.classList.contains('is-parked')).toBe(false);
      expect(dialog()).toBeNull();
    });

    it('also catches rejected promises', () => {
      start();
      window.dispatchEvent(new Event('unhandledrejection'));
      expect(root.querySelector('[role="alertdialog"]')).not.toBeNull();
    });

    it('shows one dialog however many errors arrive', () => {
      start();
      for (let i = 0; i < 5; i++)
        window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }));
      expect(root.querySelectorAll('[role="alertdialog"]')).toHaveLength(1);
    });

    it('cannot be dismissed with Escape, and Escape does not reach the game behind', () => {
      start();
      play();
      window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }));
      pressKey(document.activeElement as Element, 'Escape');
      expect(root.querySelector('[role="alertdialog"]')).not.toBeNull();
      // Paused by the error, and not resumed by the Escape shortcut.
      expect(mocks.state.snapshot.state).toBe(GameState.PAUSED);
    });

    it.each([
      'ResizeObserver loop completed with undelivered notifications.',
      'ResizeObserver loop limit exceeded',
      'Script error.',
    ])('ignores the harmless browser message "%s"', (message) => {
      start();
      window.dispatchEvent(new ErrorEvent('error', { message }));
      expect(dialog()).toBeNull();
    });
  });

  describe('notice after a stopped mission', () => {
    it('shows the message of an ABORT on the main menu', () => {
      start();
      dispatch({ type: 'START_GAME', gameId: 'orbit-ops' });
      dispatch({ type: 'ABORT', message: 'This mission could not be loaded.' });
      const shown = dialog() as HTMLElement;
      expect(shown.getAttribute('role')).toBe('dialog');
      expect(shown.textContent).toContain(mocks.content.ui.menu.app.noticeTitle);
      expect(shown.textContent).toContain('This mission could not be loaded.');
    });
  });

  describe('compact card', () => {
    const resizeStageTo = (height: number): void => {
      const stage = root.querySelector('.pm-stage') as HTMLElement;
      Object.defineProperty(stage, 'clientHeight', { configurable: true, get: () => height });
      window.dispatchEvent(new Event('resize'));
    };
    const compactLayer = (): HTMLElement =>
      root.querySelector('[data-layer="compact"]') as HTMLElement;

    it('replaces everything when the stage is shorter than 430 px, and steps aside again', () => {
      start();
      expect(compactLayer().hidden).toBe(true);
      resizeStageTo(220);
      expect(compactLayer().hidden).toBe(false);
      expect(compactLayer().querySelector('.pm-compact')).not.toBeNull();
      expect(root.querySelector('.pm-stage')?.classList.contains('is-compact')).toBe(true);

      resizeStageTo(640);
      expect(compactLayer().hidden).toBe(true);
      expect(compactLayer().children).toHaveLength(0);
      expect(root.querySelector('.pm-stage')?.classList.contains('is-compact')).toBe(false);
    });

    it('pauses a running game, because nobody can play on a stage they cannot see', () => {
      start();
      play();
      resizeStageTo(220);
      expect(mocks.state.snapshot.state).toBe(GameState.PAUSED);
    });

    it('ignores a height of zero, which only means "not laid out"', () => {
      start();
      resizeStageTo(0);
      expect(compactLayer().hidden).toBe(true);
    });
  });

  describe('audio', () => {
    it('unlocks sound on the first press', () => {
      start();
      const unlock = vi.spyOn(mocks.audio, 'unlock');
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      expect(unlock).toHaveBeenCalledTimes(1);
    });

    it('stops trying once the audio is running', () => {
      mocks = createMockServices(INSTANT);
      let unlocked = false;
      const unlock = vi.fn(() => {
        unlocked = true;
      });
      const audio = {
        ...mocks.audio,
        unlock,
        get unlocked(): boolean {
          return unlocked;
        },
      };
      app = mountApp(root, { ...mocks, audio });
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      document.body.dispatchEvent(new Event('pointerup', { bubbles: true }));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      expect(unlock).toHaveBeenCalledTimes(1);
    });
  });

  describe('destroy', () => {
    it('removes the interface and everything it changed outside it', () => {
      start();
      mocks.settings.set('largeText', true);
      app?.destroy();
      app = null;
      expect(root.querySelector('.pm-app')).toBeNull();
      expect(document.documentElement.style.getPropertyValue('--c-surface1')).toBe('');
      expect(document.documentElement.style.fontSize).toBe('');
    });

    it('stops reacting to errors, keys and state changes', () => {
      start();
      app?.destroy();
      app = null;
      window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }));
      mocks.state.dispatch({ type: 'OPEN_LIBRARY' });
      pressKey(document.body, 'Escape');
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(mocks.state.snapshot.state).toBe(GameState.LIBRARY);
    });

    it('does not send the game anywhere when it is destroyed with the error dialog open', () => {
      start();
      play();
      window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }));
      app?.destroy();
      app = null;
      expect(mocks.state.snapshot.state).toBe(GameState.PAUSED);
    });
  });
});

describe('mountShell', () => {
  let mocks: MockServices;
  let root: HTMLElement;

  beforeEach(() => {
    mocks = createMockServices(INSTANT);
    root = document.createElement('div');
    document.body.replaceChildren(root);
  });

  it('gives screens a working UiContext', async () => {
    const shell = mountShell(root, mocks);
    const sfx = vi.spyOn(mocks.audio, 'sfx');
    const pulse = vi.spyOn(mocks.haptics, 'pulse');

    shell.ui.playTap();
    expect(sfx).toHaveBeenCalledWith('ui.tap');
    expect(pulse).toHaveBeenCalledWith('tap');

    shell.ui.announce('Paused');
    shell.ui.announce('Xenon is critically low', 'assertive');
    expect(root.querySelector('[aria-live="polite"]')?.textContent).toBe('Paused');
    expect(root.querySelector('[aria-live="assertive"]')?.textContent).toBe(
      'Xenon is critically low',
    );

    shell.ui.toasts.show({ text: 'New fact unlocked', tone: 'good' });
    expect(root.querySelector('.pm-toast')?.textContent).toContain('New fact unlocked');
    // Toasts are announced through the same live regions.
    expect(root.querySelector('[aria-live="polite"]')?.textContent).toContain('New fact unlocked');

    const answer = shell.ui.confirm({ title: 'Sure?', message: 'Really?' });
    const buttons = Array.from(root.querySelectorAll('[role="dialog"] button'));
    (buttons[buttons.length - 1] as HTMLButtonElement).click();
    await expect(answer).resolves.toBe(true);

    const handle = shell.ui.openDialog({ title: 'Hello' });
    expect(handle.isOpen).toBe(true);
    shell.destroy();
    expect(handle.isOpen).toBe(false);
  });

  it('removes an announcement again after a while', () => {
    vi.useFakeTimers();
    const shell = mountShell(root, mocks);
    shell.ui.announce('Paused');
    vi.advanceTimersByTime(10000);
    expect(root.querySelector('[aria-live="polite"]')?.textContent).toBe('');
    shell.destroy();
    vi.useRealTimers();
  });

  it('shows a single screen and tells it so', () => {
    const shell = mountShell(root, mocks);
    const onShow = vi.fn();
    const single: Screen = { el: document.createElement('div'), onShow, destroy: () => undefined };
    shell.show(single, 'cover');
    expect(single.el.parentElement?.getAttribute('data-layer')).toBe('cover');
    expect(onShow).toHaveBeenCalledTimes(1);
    shell.destroy();
  });
});
