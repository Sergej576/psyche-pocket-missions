/**
 * The game screen: everything the player sees from the moment a mission is
 * chosen until its outcome. One instance lives through the states INSTRUCTIONS,
 * PLAYING, PAUSED and OUTCOME (and the settings opened from the pause menu, which
 * only cover it), and through restarts, so the game's canvas is never replaced.
 *
 * Its layers, from bottom to top:
 *   canvas    the game draws its world here, across the whole stage
 *   overlay   handed to the game for labels and banners that should be real text
 *   panel     the game's control deck, docked at the bottom (empty: no height)
 *   HUD       pause button, objective, progress, clock, score and meters (hud.ts)
 *             (it comes before the panel in the page, so Tab reaches it first)
 *   loading   a small indicator while the game is loading (after 250 ms)
 *   briefing  the INSTRUCTIONS state (briefing.ts)
 *   pause     the PAUSED state (pause-menu.ts)
 *   outcome   the OUTCOME state (outcome.ts)
 *   fps       the optional frame-rate readout (fps-overlay.ts)
 *
 * The canvas, panel and overlay are handed to the session controller
 * (attachSurface). The HUD's bottom edge and the panel's top edge are measured
 * whenever they move and reported as insets: they become the game's view.safe,
 * the part of the canvas that nothing covers.
 *
 * Like every screen it holds no rules: it shows the layer that belongs to the
 * state machine's state and reports what the player pressed.
 */

import '@/ui/styles/session.css';

import type { Unsubscribe } from '@/engine/api';
import {
  GameState,
  type GameStateSnapshot,
  type SessionStatus,
  type SessionView,
} from '@/logic/api';
import { h, setAttr } from '@/ui/dom';
import type { Screen, ScreenFactory } from '@/ui/screen';
import { type BriefingMode, createBriefing } from './briefing';
import { createFpsOverlay } from './fps-overlay';
import { createHud } from './hud';
import { createTopicPresenter } from './info-panel';
import { createOutcome } from './outcome';
import { createPauseMenu, type PauseExit, type PauseStatus } from './pause-menu';

/** The loading indicator appears only when loading takes longer than this, in ms. */
export const LOADING_DELAY_MS = 250;

/** What the game screen shows. 'away' is the settings page opened from the pause menu. */
export type GamePhase = 'briefing' | 'review' | 'playing' | 'paused' | 'outcome' | 'away';

/** The phase that belongs to a state of the state machine. */
export function phaseOf(snapshot: GameStateSnapshot): GamePhase {
  switch (snapshot.state) {
    case GameState.INSTRUCTIONS:
      return snapshot.instructionsMode === 'review' ? 'review' : 'briefing';
    case GameState.PLAYING:
      return 'playing';
    case GameState.PAUSED:
      return 'paused';
    case GameState.OUTCOME:
      return 'outcome';
    default:
      return 'away';
  }
}

/** Builds the game screen. */
export const createGameScreen: ScreenFactory = (ui) => {
  const { services } = ui;
  const { state, sessions, settings, content, save } = services;
  const strings = content.ui.session;

  // --- Layers -------------------------------------------------------------------

  const canvas = h('canvas', {
    class: 'pm-game__canvas',
    role: 'img',
    aria: { label: strings.screen.view },
  });
  const overlay = h('div', { class: 'pm-game__overlay' });
  const panel = h('div', {
    class: 'pm-game__panel',
    role: 'group',
    aria: { label: strings.screen.controls },
  });
  const hud = createHud(ui, { onPause: () => state.dispatch({ type: 'PAUSE' }) });
  const topics = createTopicPresenter(ui, hud.toasts);
  // The mission's toasts ("Did you know?", notices) sit just above the control
  // deck instead of under the HUD: the top of the playfield is where the action
  // is in most games (the target in Laser Link, the incoming ship in Gravity
  // Assist, the asteroid in Orbit Ops).
  const toastDock = h('div', { class: 'pm-game__toasts' }, hud.toasts.el);
  const loading = h(
    'p',
    { class: 'pm-game__loading' },
    h('span', { class: 'pm-spinner', aria: { hidden: true } }),
    h('span', null, strings.screen.loading),
  );
  loading.hidden = true;
  const briefing = createBriefing(ui);
  const pause = createPauseMenu(ui);
  const outcome = createOutcome(ui);
  const fps = createFpsOverlay(ui);

  // The order in the page is the reading and Tab order (top of the screen first);
  // the style sheet stacks the layers independently of it.
  const el = h(
    'div',
    { class: 'pm-screen pm-game', data: { screen: 'game' } },
    canvas,
    overlay,
    hud.el,
    toastDock,
    panel,
    loading,
    briefing.el,
    pause.el,
    outcome.el,
    fps.el,
  );
  /** What lies under the briefing, pause and outcome layers. */
  const underneath: readonly HTMLElement[] = [canvas, overlay, panel, hud.el, toastDock];
  const pauseButton = hud.el.querySelector<HTMLElement>('[data-action="pause"]');

  // --- Insets: the part of the canvas that the HUD and the panel leave free --------

  let insetTop = -1;
  let insetBottom = -1;
  const measure = (): void => {
    // Not laid out (not in the page yet): there is nothing to measure.
    if (!el.isConnected || el.offsetHeight === 0) return;
    const top = hud.el.offsetHeight;
    const bottom = panel.offsetHeight;
    if (top === insetTop && bottom === insetBottom) return;
    insetTop = top;
    insetBottom = bottom;
    el.style.setProperty('--pm-hud-height', `${top}px`);
    el.style.setProperty('--pm-panel-height', `${bottom}px`);
    sessions.setInsets({ top, right: 0, bottom, left: 0 });
  };
  const sizeWatcher = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
  sizeWatcher?.observe(hud.el);
  sizeWatcher?.observe(panel);
  window.addEventListener('resize', measure);

  // --- The session ------------------------------------------------------------

  const bindSession = (view: SessionView | null): void => {
    hud.bind(view);
    topics.bind(view);
  };

  let loadingTimer = 0;
  const showStatus = (status: SessionStatus): void => {
    setAttr(el, 'data-status', status);
    window.clearTimeout(loadingTimer);
    loadingTimer = 0;
    if (status !== 'loading') {
      loading.hidden = true;
      return;
    }
    loadingTimer = window.setTimeout(() => {
      loadingTimer = 0;
      if (sessions.status !== 'loading') return;
      loading.hidden = false;
      ui.announce(strings.screen.loading);
    }, LOADING_DELAY_MS);
  };

  const pauseStatus = (): PauseStatus => {
    const view = sessions.current;
    const gameId = state.snapshot.gameId;
    const fallback = gameId === null ? '' : content.games[gameId].objective;
    return {
      objective: view !== null && view.objective !== '' ? view.objective : fallback,
      progress: view?.progress ?? 0,
      elapsed: view?.elapsed ?? 0,
    };
  };

  // --- Following the state machine ----------------------------------------------

  let phase: GamePhase | null = null;
  let serial = -1;
  let visible = false;
  let destroyed = false;
  /** The control that had the focus when play was paused, to give it back on resume. */
  let focusInPlay: HTMLElement | null = null;

  /** True when the focus is nowhere in particular, so that moving it disturbs nobody. */
  const focusIsFree = (): boolean => {
    const active = document.activeElement;
    return (
      active === null ||
      active === document.body ||
      active === el ||
      (active instanceof HTMLElement && el.contains(active) && active.offsetParent === null)
    );
  };

  /** Where the keyboard focus goes when a phase begins. */
  const focusPhase = (): void => {
    if (!visible) return;
    switch (phase) {
      case 'briefing':
      case 'review':
        briefing.focus();
        break;
      case 'outcome':
        outcome.focus();
        break;
      case 'playing': {
        const previous = focusInPlay;
        focusInPlay = null;
        // Back to the control the player was using, or to the top of the screen,
        // from where Tab reaches the pause button and the game's controls.
        if (previous?.isConnected && previous.offsetParent !== null) {
          previous.focus({ preventScroll: true });
        } else {
          el.focus({ preventScroll: true });
        }
        break;
      }
      default:
        break;
    }
  };

  /**
   * Opens the pause menu once the event that paused the game has been handled.
   * When the app has put something more urgent in front by then (an alert dialog,
   * such as the one after an unexpected error), the menu stays closed beneath it:
   * the player meets one dialog at a time.
   */
  const showPauseSoon = (returnTo: PauseExit | null): void => {
    void Promise.resolve().then(() => {
      if (destroyed || phase !== 'paused' || !visible) return;
      if (document.querySelector('[role="alertdialog"]') !== null) return;
      pause.open(pauseStatus(), returnTo);
    });
  };

  const sync = (snapshot: GameStateSnapshot, from: GameState | null): void => {
    const next = phaseOf(snapshot);
    const gameId = snapshot.gameId;
    // The settings from the pause menu only cover this screen: everything stays as it is.
    if (next === 'away' || gameId === null) return;
    const fresh = snapshot.sessionSerial !== serial;
    serial = snapshot.sessionSerial;
    const previous = phase;
    phase = next;
    setAttr(el, 'data-phase', next);

    if (fresh) {
      hud.toasts.clear();
      topics.closePanels();
    }

    // Briefing (and its review from the pause menu).
    if (next === 'briefing' || next === 'review') {
      const mode: BriefingMode =
        next === 'review' ? 'review' : save.record(gameId).briefingSeen ? 'returning' : 'first';
      if (fresh || !briefing.isOpen || briefing.mode !== mode) briefing.open(gameId, mode);
      hud.toasts.clear();
    } else {
      briefing.close();
    }

    // Pause menu.
    if (next === 'paused') {
      if (previous === 'playing') {
        // Not the pause button itself: with the focus on it, a game key such as
        // Space would press it and pause the game again.
        const active = document.activeElement;
        focusInPlay =
          active instanceof HTMLElement && active !== pauseButton && el.contains(active)
            ? active
            : null;
      }
      let returnTo: PauseExit | null = null;
      if (from === GameState.SETTINGS) returnTo = 'settings';
      else if (from === GameState.INSTRUCTIONS) returnTo = 'howto';
      showPauseSoon(returnTo);
    } else {
      pause.close();
    }

    // Outcome.
    if (next === 'outcome' && snapshot.outcome !== null) {
      if (!outcome.isOpen || previous !== 'outcome') {
        hud.toasts.clear();
        outcome.open(snapshot.outcome);
      }
    } else {
      outcome.close();
    }

    // What lies underneath is out of reach while a layer covers it.
    const covered = next !== 'playing';
    for (const part of underneath) setAttr(part, 'aria-hidden', covered ? 'true' : null);
    if (pauseButton !== null) pauseButton.tabIndex = covered ? -1 : 0;

    if (next !== previous && next !== 'paused') {
      if (next === 'playing' && previous === 'paused' && !focusIsFree()) return;
      focusPhase();
    }
  };

  const subscriptions: Unsubscribe[] = [
    state.changed.connect((change) => sync(change.snapshot, change.from)),
    sessions.currentChanged.connect(bindSession),
    sessions.statusChanged.connect(showStatus),
    settings.changed.connect(({ key }) => {
      if (key === 'largeText') setAttr(el, 'data-text', settings.values.largeText ? 'large' : null);
    }),
  ];
  setAttr(el, 'data-text', settings.values.largeText ? 'large' : null);
  bindSession(sessions.current);
  showStatus(sessions.status);
  sync(state.snapshot, null);
  sessions.attachSurface({ canvas, panel, overlay });

  const screen: Screen = {
    el,
    onShow(): void {
      visible = true;
      briefing.setVisible(true);
      outcome.setVisible(true);
      fps.setVisible(true);
      measure();
      // The app root focuses the screen itself when it arrives. Right after that,
      // the focus moves on to where this phase starts (unless it was put elsewhere).
      void Promise.resolve().then(() => {
        if (visible && document.activeElement === el && phase !== 'playing') focusPhase();
      });
    },
    onHide(): void {
      visible = false;
      // The menu goes with the screen (under the settings, say) and is opened
      // again when the player comes back to the paused game.
      pause.close();
      briefing.setVisible(false);
      outcome.setVisible(false);
      fps.setVisible(false);
    },
    destroy(): void {
      visible = false;
      destroyed = true;
      for (const unsubscribe of subscriptions) unsubscribe();
      window.clearTimeout(loadingTimer);
      window.removeEventListener('resize', measure);
      sizeWatcher?.disconnect();
      sessions.attachSurface(null);
      topics.destroy();
      hud.destroy();
      briefing.destroy();
      pause.destroy();
      outcome.destroy();
      fps.destroy();
    },
  };
  return screen;
};
