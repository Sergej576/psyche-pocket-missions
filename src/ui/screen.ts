/**
 * PRESENTATION LAYER — the contract between the app root and its screens.
 *
 * A screen is a plain object with a root element. The app root (app.ts) decides
 * which screen is visible, from the state machine's snapshot; a screen never
 * shows or hides itself and never talks to another screen.
 *
 * "Calls go down, signals go up": a screen CALLS the services it gets through its
 * UiContext (for example `ui.services.state.dispatch({ type: 'OPEN_SETTINGS' })`)
 * and LISTENS to their signals. It contains no game rules.
 */

import type { AppContent } from '@/content/ui';
import type { AppServices } from '@/logic/api';
import type { ConfirmOptions, DialogHandle, DialogOptions, ToastLane } from './kit';

/** One screen of the app. Create it with a ScreenFactory. */
export interface Screen {
  /** Root element. The app root puts it into the right layer and animates it in and out. */
  readonly el: HTMLElement;
  /**
   * The screen has become the visible one: start what only makes sense while
   * the player can see it (animated drawings, timers). Called after the element
   * is in the page, and again whenever the screen is uncovered.
   */
  onShow?(): void;
  /** The screen was covered by another one or is about to be destroyed: stop that work again. */
  onHide?(): void;
  /** Remove every listener and timer the screen created. The app root removes the element. */
  destroy(): void;
}

/** The toast lane as screens see it. */
export type Toasts = Pick<ToastLane, 'show' | 'clear'>;

/** Everything a screen needs from the app around it. */
export interface UiContext {
  /** State machine, settings, save data, sessions, audio and all content. */
  readonly services: AppServices<AppContent>;
  /** Short messages that leave by themselves. */
  readonly toasts: Toasts;
  /**
   * Tells screen readers something that sighted players see happen ("Paused",
   * "Mission complete"). 'assertive' interrupts what is being read and is for
   * urgent news only. Default 'polite'.
   */
  announce(text: string, urgency?: 'polite' | 'assertive'): void;
  /** Opens a dialog or bottom sheet above everything else. */
  openDialog(options: DialogOptions): DialogHandle;
  /** Asks a yes/no question in a dialog (never window.confirm, which the portal's frame blocks). */
  confirm(options: ConfirmOptions): Promise<boolean>;
  /**
   * Plays the feedback for a pressed control. Kit buttons call it by themselves;
   * call it for custom controls that are not built from the kit.
   */
  playTap(): void;
}

/** Builds a screen. Each screen module exports one, e.g. createMainMenu. */
export type ScreenFactory = (ui: UiContext) => Screen;
