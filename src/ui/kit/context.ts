/**
 * What the kit needs from the app around it: the tap sound and its built-in words.
 *
 * Kit components are plain functions (`button({ ... })`) that can be called from
 * any screen and from the mini-games, so they cannot be handed the app's services
 * one by one. Instead the app root calls configureKit() once, before the first
 * screen is built. This keeps the two rules of the presentation layer intact:
 * sound goes through the audio service, and every word comes from src/content.
 */

import type { KitStrings } from '@/content/ui/menu';

/** The two things the kit borrows from the app. */
export interface KitEnvironment {
  /** Plays the short feedback for a pressed control (the app's UiContext.playTap). */
  playTap(): void;
  /** The kit's built-in words (`content.ui.menu.kit`). */
  readonly strings: KitStrings;
}

let environment: KitEnvironment | null = null;

/**
 * Connects the kit to the app. mountApp() and mountShell() call this for you;
 * unit tests and stand-alone pages call it themselves before creating components.
 */
export function configureKit(next: KitEnvironment): void {
  environment = next;
}

/**
 * The kit's built-in words. Throws when configureKit() was never called, because
 * a control without its label would be unusable with a screen reader and nobody
 * would notice.
 */
export function kitStrings(): KitStrings {
  if (environment === null) {
    throw new Error(
      'UI kit: configureKit() has not been called. The app root does it at start-up; a test or stand-alone page must call configureKit({ playTap, strings }) before it creates kit components that contain words.',
    );
  }
  return environment.strings;
}

/** Plays the tap feedback. Does nothing while the kit is not connected to an app (unit tests). */
export function playTap(): void {
  if (environment !== null) environment.playTap();
}
