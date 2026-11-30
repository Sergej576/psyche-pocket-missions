/**
 * PRESENTATION LAYER — the app root.
 *
 * Two functions live here:
 *
 *  - mountShell() builds what every screen stands in: the stage with its layers,
 *    the colours and fonts as CSS custom properties, the settings that change the
 *    look, and the UiContext (dialogs, toasts, announcements, tap sound).
 *  - mountApp() adds the behaviour of the running game on top: it shows the right
 *    screen for the current state of the state machine, draws the ambient
 *    background, switches to the compact card when the stage is too short,
 *    handles the Escape key and catches unexpected errors.
 *
 * "Calls go down, signals go up": this file calls the services and listens to
 * their signals. It contains no game rules, and it never decides what state the
 * game is in; it only asks, by dispatching events.
 */

import './styles/base.css';
import './styles/kit.css';

import type { AppContent } from '@/content/ui';
import type { Unsubscribe } from '@/engine/api';
import {
  isEmbedded,
  isTouchDevice,
  now,
  onMediaChange,
  onVisibilityChange,
  REDUCED_MOTION_QUERY,
} from '@/engine/platform';
import { Surface } from '@/engine/surface';
import { type AppServices, GameState, type GameStateSnapshot } from '@/logic/api';
import { clear, h } from './dom';
import {
  configureKit,
  confirmWith,
  createDialogHost,
  createToastLane,
  type DialogHost,
  MOTION,
} from './kit';
import type { Screen, ScreenFactory, UiContext } from './screen';
import { type CompactReason, createCompactCard } from './screens/compact-card';
import { createGameScreen } from './screens/game-screen';
import { createLibraryScreen } from './screens/library';
import { createMainMenu } from './screens/main-menu';
import { createSettingsScreen } from './screens/settings';

// ---------------------------------------------------------------------------
// The shell
// ---------------------------------------------------------------------------

/** The layers of the stage, from bottom to top. */
export interface ShellLayers {
  /** Canvas for the animated star field behind the menus (it fills the whole window, behind the stage). */
  readonly ambient: HTMLCanvasElement;
  /** Main menu and library. */
  readonly screens: HTMLElement;
  /** The game screen. */
  readonly game: HTMLElement;
  /** A screen that covers whatever is below it: the settings. */
  readonly cover: HTMLElement;
  /** Dialogs and bottom sheets. */
  readonly modal: HTMLElement;
  readonly toast: HTMLElement;
  /** The "too small to play" card. */
  readonly compact: HTMLElement;
}

/** The stage and everything screens need around them. Created by mountShell(). */
export interface Shell {
  /** The .pm-app element, which fills the window. */
  readonly el: HTMLElement;
  /** The .pm-stage element: the portrait column in which the game happens. */
  readonly stage: HTMLElement;
  readonly layers: ShellLayers;
  /** Hand this to screen factories. */
  readonly ui: UiContext;
  readonly dialogs: DialogHost;
  /** True while transitions must be instant (the setting, or the system preference). */
  reducedMotion(): boolean;
  /**
   * Puts a screen into a layer and tells it that it is visible. For pages that
   * show one screen by itself (the UI gallery); mountApp() manages screens itself.
   */
  show(screen: Screen, layer?: 'screens' | 'game' | 'cover'): void;
  /** Removes the shell from the page and undoes everything it changed outside its own element. */
  destroy(): void;
}

/** Root font size while the large-text setting is on. Layouts must reflow, not clip. */
const LARGE_TEXT_FONT_SIZE = '118%';
/** How long an announcement for screen readers stays in the page, in ms. */
const ANNOUNCEMENT_LIFETIME_MS = 6000;

/**
 * Copies the theme's CSS custom properties onto `target` (src/content/theme-css.ts
 * lists them). Returns a function that removes them again.
 */
function applyTheme(target: HTMLElement, theme: AppContent['theme']): () => void {
  const names = Object.keys(theme.css);
  for (const name of names) {
    const value = theme.css[name];
    if (value !== undefined) target.style.setProperty(name, value);
  }
  return () => {
    for (const name of names) target.style.removeProperty(name);
  };
}

/**
 * Builds the stage inside `root` and returns the Shell. Most callers want
 * mountApp() instead, which calls this and then runs the game on it.
 */
export function mountShell(root: HTMLElement, services: AppServices<AppContent>): Shell {
  const page = root.ownerDocument;
  const pageRoot = page.documentElement;
  const cleanups: Unsubscribe[] = [];

  const playTap = (): void => {
    services.audio.sfx('ui.tap');
    services.haptics.pulse('tap');
  };
  configureKit({ playTap, strings: services.content.ui.menu.kit });
  cleanups.push(applyTheme(pageRoot, services.content.theme));

  // --- Elements -------------------------------------------------------------

  const layer = (name: string): HTMLElement =>
    h('div', { class: `pm-layer pm-layer--${name}`, data: { layer: name } });
  const layers: ShellLayers = {
    ambient: h('canvas', { class: 'pm-ambient', aria: { hidden: true } }),
    screens: layer('screens'),
    game: layer('game'),
    cover: layer('cover'),
    modal: layer('modal'),
    toast: layer('toast'),
    compact: layer('compact'),
  };
  layers.compact.hidden = true;

  // Two regions that screen readers watch. Text added to them is read aloud;
  // the "assertive" one interrupts whatever is being read.
  const politeRegion = h('div', { aria: { live: 'polite', atomic: false } });
  const assertiveRegion = h('div', { aria: { live: 'assertive', atomic: false } });
  const liveRegions = h('div', { class: 'pm-sr-only' }, politeRegion, assertiveRegion);

  const stage = h(
    'main',
    { class: 'pm-stage' },
    layers.screens,
    layers.game,
    layers.cover,
    layers.modal,
    layers.toast,
    layers.compact,
    liveRegions,
  );
  // The star field lies behind the stage and fills the whole window, so that on
  // wide screens the sky continues on both sides of the phone-shaped column.
  const el = h('div', { class: 'pm-app' }, layers.ambient, stage);
  if (isEmbedded()) el.setAttribute('data-embedded', '');

  // --- Settings that change the look ------------------------------------------

  const reducedMotion = (): boolean => services.settings.game.reducedMotion;

  const applySettings = (): void => {
    const values = services.settings.values;
    // No filter at 100 %: an unneeded filter costs the browser an extra drawing pass.
    stage.style.filter = values.brightness === 100 ? '' : `brightness(${values.brightness / 100})`;
    pageRoot.style.fontSize = values.largeText ? LARGE_TEXT_FONT_SIZE : '';
    if (services.settings.game.highContrast) el.setAttribute('data-contrast', 'high');
    else el.removeAttribute('data-contrast');
    if (reducedMotion()) el.setAttribute('data-motion', 'reduced');
    else el.removeAttribute('data-motion');
    // Low graphics quality draws the frosted glass as plain panels: blurring what
    // is behind an element is the most expensive thing the interface asks of a phone.
    el.setAttribute('data-quality', services.settings.game.quality);
  };
  applySettings();
  cleanups.push(services.settings.changed.connect(applySettings));
  // With the setting on "system" the answer follows the device, which can change while we run.
  cleanups.push(onMediaChange(REDUCED_MOTION_QUERY, applySettings));
  cleanups.push(() => {
    pageRoot.style.fontSize = '';
  });

  // --- UiContext ------------------------------------------------------------

  const announce = (text: string, urgency: 'polite' | 'assertive' = 'polite'): void => {
    if (!text) return;
    const region = urgency === 'assertive' ? assertiveRegion : politeRegion;
    // A new element each time, so that the same sentence twice in a row is read twice.
    const line = h('p', null, text);
    region.appendChild(line);
    window.setTimeout(() => line.remove(), ANNOUNCEMENT_LIFETIME_MS);
  };

  const dialogs = createDialogHost({
    layer: layers.modal,
    background: [layers.screens, layers.game, layers.cover, layers.toast],
    reducedMotion,
  });
  const toasts = createToastLane({ reducedMotion, announce });
  layers.toast.appendChild(toasts.el);

  const ui: UiContext = {
    services,
    toasts,
    announce,
    openDialog: (options) => dialogs.open(options),
    confirm: (options) => confirmWith(dialogs, options),
    playTap,
  };

  // --- Browser quirks -------------------------------------------------------

  // Browsers only allow sound after the player has touched the page. Some count a
  // press, others only the release, so both are tried until the audio is running.
  const unlockAudio = (): void => {
    services.audio.unlock();
    if (services.audio.unlocked) stopUnlocking();
  };
  const stopUnlocking = (): void => {
    page.removeEventListener('pointerdown', unlockAudio, true);
    page.removeEventListener('pointerup', unlockAudio, true);
    page.removeEventListener('keydown', unlockAudio, true);
  };
  page.addEventListener('pointerdown', unlockAudio, true);
  page.addEventListener('pointerup', unlockAudio, true);
  page.addEventListener('keydown', unlockAudio, true);
  cleanups.push(stopUnlocking);

  // Safari on iOS shows the pressed (:active) look of buttons only on pages that
  // listen for touches. An empty listener is enough.
  const ignoreTouch = (): void => undefined;
  page.addEventListener('touchstart', ignoreTouch, { passive: true });
  cleanups.push(() => page.removeEventListener('touchstart', ignoreTouch));

  clear(root);
  root.appendChild(el);

  return {
    el,
    stage,
    layers,
    ui,
    dialogs,
    reducedMotion,
    show(screen, target = 'screens'): void {
      layers[target].appendChild(screen.el);
      screen.onShow?.();
    },
    destroy(): void {
      dialogs.destroy();
      toasts.destroy();
      for (const cleanup of cleanups) cleanup();
      el.remove();
    },
  };
}

// ---------------------------------------------------------------------------
// The app
// ---------------------------------------------------------------------------

/** Below this stage height (CSS px) the game cannot be played and the compact card is shown. */
const COMPACT_BELOW_PX = 430;
/** The ambient background is decoration: 30 frames per second are plenty. */
const AMBIENT_FPS = 30;
/** Time shown by the ambient background as a still picture when motion is reduced. */
const AMBIENT_STILL_SECONDS = 0;

/** One screen as the app keeps track of it. */
interface Slot {
  readonly factory: ScreenFactory;
  readonly layer: HTMLElement;
  /** The live screen, or null while it does not exist. */
  screen: Screen | null;
  /** True while this is the screen the player sees. */
  shown: boolean;
  /** Timer that finishes a leave transition; 0 when none is pending. */
  leaveTimer: number;
  /** Whether the screen is destroyed (true) or only parked (false) when it has left. */
  destroyOnLeave: boolean;
  /** The control that had the focus when the screen was covered, to hand the focus back later. */
  lastFocus: HTMLElement | null;
}

/** Errors that browsers report although nothing is wrong with the game. */
function isHarmlessError(message: string): boolean {
  return (
    // The browser postponed some resize notifications by one frame.
    message.indexOf('ResizeObserver loop') !== -1 ||
    // A script from another origin (a browser extension) failed; it is not ours.
    message === 'Script error.'
  );
}

/**
 * Starts the user interface of the game inside `root`.
 *
 * @param root An empty element; the app fills the whole window regardless of its size.
 * @param services Everything from the layers below, wired up by the composition root.
 * @returns `destroy()` removes the interface and all its listeners (used by tests).
 */
export function mountApp(
  root: HTMLElement,
  services: AppServices<AppContent>,
): { destroy(): void } {
  const shell = mountShell(root, services);
  const { layers, stage, ui } = shell;
  const { state } = services;
  const strings = services.content.ui.menu.app;
  const cleanups: Unsubscribe[] = [];

  // --- Screens --------------------------------------------------------------

  const slot = (factory: ScreenFactory, layer: HTMLElement): Slot => ({
    factory,
    layer,
    screen: null,
    shown: false,
    leaveTimer: 0,
    destroyOnLeave: false,
    lastFocus: null,
  });
  const slots = {
    menu: slot(createMainMenu, layers.screens),
    library: slot(createLibraryScreen, layers.screens),
    game: slot(createGameScreen, layers.game),
    settings: slot(createSettingsScreen, layers.cover),
  };
  type SlotName = keyof typeof slots;

  const finishLeaving = (leaving: Slot): void => {
    leaving.leaveTimer = 0;
    const screen = leaving.screen;
    if (screen === null) return;
    if (leaving.destroyOnLeave) {
      screen.destroy();
      screen.el.remove();
      leaving.screen = null;
      leaving.lastFocus = null;
    } else {
      // Parked: still alive (the game canvas keeps its picture), but invisible,
      // out of the Tab order and hidden from screen readers.
      screen.el.classList.remove('is-leaving');
      screen.el.classList.add('is-parked');
      screen.el.setAttribute('aria-hidden', 'true');
    }
  };

  const present = (target: Slot): void => {
    if (target.shown) return;
    window.clearTimeout(target.leaveTimer);
    target.leaveTimer = 0;
    if (target.screen === null) {
      const created = target.factory(ui);
      target.screen = created;
      // Focusable from code, so that keyboard and screen-reader users start at its top.
      if (!created.el.hasAttribute('tabindex')) created.el.tabIndex = -1;
      // A finished entrance must not linger: while its class is on, the browser
      // keeps the whole screen on a layer of its own.
      created.el.addEventListener('animationend', (event) => {
        if (event.target === created.el) created.el.classList.remove('is-entering');
      });
      target.layer.appendChild(created.el);
    }
    const element = target.screen.el;
    element.classList.remove('is-leaving', 'is-parked');
    element.removeAttribute('aria-hidden');
    if (!shell.reducedMotion()) element.classList.add('is-entering');
    target.shown = true;
    target.screen.onShow?.();
  };

  const conceal = (target: Slot, destroy: boolean): void => {
    const screen = target.screen;
    if (screen === null) return;
    target.destroyOnLeave = destroy;
    if (!target.shown) {
      // Already parked or on its way out. Only a parked screen needs a push to go.
      if (destroy && target.leaveTimer === 0) finishLeaving(target);
      return;
    }
    target.shown = false;
    const focused = root.ownerDocument.activeElement;
    target.lastFocus =
      !destroy && focused instanceof HTMLElement && screen.el.contains(focused) ? focused : null;
    screen.onHide?.();
    screen.el.classList.remove('is-entering');
    if (shell.reducedMotion()) {
      finishLeaving(target);
      return;
    }
    screen.el.classList.add('is-leaving');
    target.leaveTimer = window.setTimeout(() => finishLeaving(target), MOTION.leave);
  };

  /** Which screen the player should see in a given state. */
  const visibleFor = (snapshot: GameStateSnapshot): SlotName => {
    switch (snapshot.state) {
      case GameState.MAIN_MENU:
        return 'menu';
      case GameState.LIBRARY:
        return 'library';
      case GameState.SETTINGS:
        return 'settings';
      default:
        return 'game';
    }
  };

  let visible: SlotName | null = null;

  const showScreenFor = (snapshot: GameStateSnapshot): void => {
    const next = visibleFor(snapshot);
    // The game screen lives for the whole session, including a detour into the
    // settings from the pause menu, so that its canvas survives restarts.
    const gameAlive =
      next === 'game' || (next === 'settings' && snapshot.settingsReturnTo === GameState.PAUSED);

    // Leaving screens first, then the arriving one, so "hide" always comes before "show".
    if (next !== 'menu') conceal(slots.menu, gameAlive);
    if (next !== 'library') conceal(slots.library, true);
    if (next !== 'game') conceal(slots.game, !gameAlive);
    if (next !== 'settings') conceal(slots.settings, true);
    present(slots[next]);

    if (next === visible) return;
    const first = visible === null;
    visible = next;
    syncAmbient();
    // Not on the very first screen: taking the focus then would scroll an
    // embedding page to the game before the player has asked for it.
    if (first || shell.dialogs.count > 0) return;
    const arriving = slots[next];
    const target = arriving.lastFocus?.isConnected ? arriving.lastFocus : arriving.screen?.el;
    target?.focus({ preventScroll: true });
  };

  // --- Ambient background -----------------------------------------------------

  let surface: Surface | null = null;
  try {
    surface = new Surface(layers.ambient);
  } catch (error) {
    // No 2D canvas (a very restricted browser): the menus work without the picture.
    console.warn('The ambient background is switched off.', error);
  }
  const appStartedAt = now();
  let ambientRequest = 0;
  let ambientDrawnAt = 0;
  let pageVisible = true;
  let compact = false;
  const stageTop = services.content.theme.ui.space1;
  const stageBottom = services.content.theme.ui.space2;
  let baseGradient: CanvasGradient | null = null;
  let baseGradientHeight = -1;

  const drawAmbient = (seconds: number): void => {
    if (surface === null) return;
    surface.begin();
    const g = surface.ctx;
    const { width, height } = surface.viewport;
    // The stage colours first: an illustration that leaves gaps must not show black.
    if (stageTop !== undefined && stageBottom !== undefined) {
      if (baseGradient === null || baseGradientHeight !== height) {
        baseGradient = g.createLinearGradient(0, 0, 0, height);
        baseGradient.addColorStop(0, stageTop);
        baseGradient.addColorStop(1, stageBottom);
        baseGradientHeight = height;
      }
      g.fillStyle = baseGradient;
      g.fillRect(0, 0, width, height);
    }
    // save/restore: whatever the illustration leaves set must not leak into its next frame.
    g.save();
    try {
      services.ambient(g, width, height, seconds);
      g.restore();
    } catch (error) {
      // Decoration must never take the menus down: give up on it, once.
      console.error('The ambient background failed and was switched off.', error);
      surface.destroy();
      surface = null;
    }
  };

  const onAmbientFrame = (): void => {
    ambientRequest = window.requestAnimationFrame(onAmbientFrame);
    const time = now();
    if (time - ambientDrawnAt < 1000 / AMBIENT_FPS) return;
    ambientDrawnAt = time;
    drawAmbient((time - appStartedAt) / 1000);
  };

  /** Starts, stops or repaints the background to match what is true right now. */
  function syncAmbient(): void {
    if (ambientRequest !== 0) window.cancelAnimationFrame(ambientRequest);
    ambientRequest = 0;
    const wanted = visible !== null;
    layers.ambient.hidden = !wanted;
    if (!wanted || compact || !pageVisible || surface === null) return;
    // A game draws its own picture over the stage; on wide windows the sky still
    // shows on both sides, as a still picture that costs nothing while playing.
    if (shell.reducedMotion() || visible === 'game') {
      drawAmbient(AMBIENT_STILL_SECONDS);
      return;
    }
    ambientDrawnAt = 0;
    ambientRequest = window.requestAnimationFrame(onAmbientFrame);
  }

  if (surface !== null) {
    // A still picture is not redrawn by a frame loop, so a new size needs a push.
    cleanups.push(surface.resized.connect(() => syncAmbient()));
  }
  cleanups.push(services.settings.changed.connect(() => syncAmbient()));
  cleanups.push(
    onVisibilityChange((isVisible) => {
      pageVisible = isVisible;
      syncAmbient();
    }),
  );

  // --- Compact card ---------------------------------------------------------

  const compactReason: CompactReason = isEmbedded()
    ? 'embedded'
    : isTouchDevice()
      ? 'rotate'
      : 'enlarge';

  const checkStageHeight = (): void => {
    const height = stage.clientHeight;
    // 0 means "not laid out" (a hidden frame): that says nothing about the size.
    if (height === 0) return;
    const next = height < COMPACT_BELOW_PX;
    if (next === compact) return;
    compact = next;
    stage.classList.toggle('is-compact', compact);
    layers.compact.hidden = !compact;
    clear(layers.compact);
    if (compact) {
      layers.compact.appendChild(createCompactCard(ui, compactReason));
      // Nobody can play on a stage they cannot see.
      if (state.snapshot.state === GameState.PLAYING) state.dispatch({ type: 'PAUSE' });
    }
    syncAmbient();
  };

  let stageWatcher: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    stageWatcher = new ResizeObserver(checkStageHeight);
    stageWatcher.observe(stage);
  }
  window.addEventListener('resize', checkStageHeight);
  cleanups.push(() => {
    stageWatcher?.disconnect();
    window.removeEventListener('resize', checkStageHeight);
  });

  // --- Unexpected errors ------------------------------------------------------

  let destroyed = false;
  /** True from the first error until the player has left the error dialog. */
  let errorShown = false;
  /** True while the notice of an ABORT must not be shown, because the player has just read the error dialog. */
  let noticeAlreadyRead = false;

  /** Brings the game back to the main menu from wherever it is. */
  const returnToMenu = (): void => {
    // The settings and the library are left with BACK; a session is given up with ABORT.
    if (state.snapshot.state === GameState.SETTINGS && state.can('BACK')) {
      state.dispatch({ type: 'BACK' });
    }
    if (state.can('ABORT')) {
      noticeAlreadyRead = true;
      state.dispatch({ type: 'ABORT', message: strings.errorBody });
      noticeAlreadyRead = false;
    } else if (state.snapshot.state !== GameState.MAIN_MENU && state.can('BACK')) {
      state.dispatch({ type: 'BACK' });
    }
  };

  const reportError = (): void => {
    // One dialog is enough, however many errors a broken frame loop produces.
    if (errorShown) return;
    errorShown = true;
    // Stops the simulation, so that a faulty game does not keep failing behind the dialog.
    if (state.snapshot.state === GameState.PLAYING) state.dispatch({ type: 'PAUSE' });
    shell.dialogs.open({
      title: strings.errorTitle,
      body: strings.errorBody,
      icon: 'triangle-alert',
      tone: 'warn',
      urgent: true,
      // The only way on is the button, which also tidies up the broken session.
      dismissible: false,
      actions: [{ label: strings.errorAction, variant: 'primary', icon: 'house' }],
      onClose: () => {
        errorShown = false;
        // Not while the app itself is being taken down (the dialog is closed from code then).
        if (!destroyed) returnToMenu();
      },
    });
  };

  const onError = (event: ErrorEvent): void => {
    if (!isHarmlessError(event.message)) reportError();
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', reportError);
  cleanups.push(() => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', reportError);
  });

  // --- Keyboard -------------------------------------------------------------

  // Escape: pause while playing, resume while paused, otherwise go back. An open
  // dialog handles Escape itself and stops the event before it gets here.
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const current = state.snapshot.state;
    let handled = false;
    if (current === GameState.PLAYING) handled = state.dispatch({ type: 'PAUSE' });
    else if (current === GameState.PAUSED) handled = state.dispatch({ type: 'RESUME' });
    else if (state.can('BACK')) handled = state.dispatch({ type: 'BACK' });
    if (handled) event.preventDefault();
  };
  window.addEventListener('keydown', onKeyDown);
  cleanups.push(() => window.removeEventListener('keydown', onKeyDown));

  // --- State machine -> screens -------------------------------------------------

  /** After a mission had to be stopped, the state machine carries a message for the player. */
  const showNotice = (snapshot: GameStateSnapshot): void => {
    if (snapshot.state !== GameState.MAIN_MENU || snapshot.notice === null) return;
    if (noticeAlreadyRead) return;
    shell.dialogs.open({
      title: strings.noticeTitle,
      body: snapshot.notice,
      icon: 'info',
      actions: [{ label: strings.noticeAction, variant: 'primary' }],
    });
  };

  /**
   * Shows what belongs to a state. A screen that fails while it is being built
   * must not leave the player in front of an empty stage without a word: signals
   * swallow the errors of their listeners, so the failure is reported from here.
   */
  const follow = (snapshot: GameStateSnapshot): void => {
    try {
      showScreenFor(snapshot);
      showNotice(snapshot);
    } catch (error) {
      console.error('A screen could not be shown.', error);
      reportError();
    }
  };
  cleanups.push(state.changed.connect((change) => follow(change.snapshot)));
  follow(state.snapshot);
  checkStageHeight();

  return {
    destroy(): void {
      destroyed = true;
      if (ambientRequest !== 0) window.cancelAnimationFrame(ambientRequest);
      for (const cleanup of cleanups) cleanup();
      for (const name of Object.keys(slots) as SlotName[]) {
        const leaving = slots[name];
        window.clearTimeout(leaving.leaveTimer);
        if (leaving.screen !== null) {
          if (leaving.shown) leaving.screen.onHide?.();
          leaving.screen.destroy();
          leaving.screen = null;
        }
      }
      surface?.destroy();
      shell.destroy();
    },
  };
}
