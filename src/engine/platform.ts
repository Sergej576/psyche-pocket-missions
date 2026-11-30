/**
 * Questions about the device and browser the game runs on: touch or mouse, iPhone
 * or Android, installed or in a tab, is the page visible, what time is it.
 *
 * All browser sniffing lives in this one file, so the rest of the code asks
 * `isIOS()` instead of reading `navigator.userAgent` itself. Every function is
 * safe to call outside a browser (unit tests run in Node, where `window` and
 * `document` do not exist) and then gives the answer of an ordinary desktop
 * browser with a visible page.
 *
 * Except for now(), these functions look things up in the browser each time they
 * are called. Ask once at startup, or when something changes, and not every frame.
 */

import type { Unsubscribe } from './api';

/** Navigator fields that exist in some browsers but are missing from TypeScript's DOM types. */
interface NavigatorExtras {
  /** Rough amount of memory in GB. Chrome and other Chromium browsers only. */
  readonly deviceMemory?: number;
  /** True for a web app that was started from the iOS home screen. Safari only. */
  readonly standalone?: boolean;
}

/** Media query for the system setting "reduce motion". Pair it with onMediaChange(). */
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** Media query for the system setting "increase contrast". Pair it with onMediaChange(). */
export const MORE_CONTRAST_QUERY = '(prefers-contrast: more)';

/** Rough class of device performance, used to pick default graphics settings. */
export type DeviceTier = 'low' | 'high';

/** At or below this many processor cores a device counts as 'low'. */
const LOW_TIER_MAX_CORES = 4;
/** At or below this many GB of memory a device counts as 'low'. */
const LOW_TIER_MAX_MEMORY_GB = 3;

const IOS_DEVICE_PATTERN = /iPad|iPhone|iPod/;
const MAC_PATTERN = /Macintosh/;
const ANDROID_PATTERN = /Android/;

function doNothing(): void {
  // What "stop listening" does when there was nothing to listen to.
}

function getNavigator(): (Navigator & NavigatorExtras) | null {
  return typeof navigator === 'undefined' ? null : navigator;
}

function getUserAgent(): string {
  const nav = getNavigator();
  return nav !== null && typeof nav.userAgent === 'string' ? nav.userAgent : '';
}

function hasMatchMedia(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function';
}

/**
 * True when the device has a touch screen, including laptops that also have a
 * mouse. Use it to decide whether on-screen controls are needed and whether hints
 * say "tap" or "click"; input itself always goes through the pointer source, which
 * handles touch and mouse alike.
 */
export function isTouchDevice(): boolean {
  const nav = getNavigator();
  if (nav !== null && nav.maxTouchPoints > 0) return true;
  // Some environments deliver touch events without reporting touch points. The
  // phone emulation of browser test tools is one, so our own end-to-end tests
  // depend on this second check.
  return typeof window !== 'undefined' && 'ontouchstart' in window;
}

/**
 * True on iPhone, iPod touch and iPad, in any browser (on iOS every browser is
 * Safari underneath). Needed for iOS-only workarounds, such as audio that must
 * be unlocked by a tap and the missing vibration support.
 */
export function isIOS(): boolean {
  const userAgent = getUserAgent();
  if (IOS_DEVICE_PATTERN.test(userAgent)) return true;
  // Since iPadOS 13 an iPad introduces itself as a Mac, so that web sites send it
  // their desktop version. Real Macs have no touch screen, which tells them apart.
  const nav = getNavigator();
  return MAC_PATTERN.test(userAgent) && nav !== null && nav.maxTouchPoints > 1;
}

/** True on Android phones and tablets, in any browser. */
export function isAndroid(): boolean {
  return ANDROID_PATTERN.test(getUserAgent());
}

/**
 * True when the game runs as an installed app (added to the home screen) instead
 * of in a browser tab. There is then no browser toolbar, and no need to suggest
 * installing.
 */
export function isStandalone(): boolean {
  if (matchesMedia('(display-mode: standalone)')) return true;
  // Safari on iOS also has its own, older flag for apps started from the home screen.
  const nav = getNavigator();
  return nav !== null && nav.standalone === true;
}

/**
 * True when the page is shown inside an iframe, for example on the game portal.
 * Embedded pages are more restricted: storage may be blocked, and fullscreen and
 * vibration need the embedding page's permission.
 */
export function isEmbedded(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    // Being refused a look at the outer page proves that there is one.
    return true;
  }
}

/**
 * True when the CSS media query currently matches, for example
 * `matchesMedia('(orientation: portrait)')`. False where media queries do not
 * exist (Node) and for queries the browser does not know.
 */
export function matchesMedia(query: string): boolean {
  return hasMatchMedia() && window.matchMedia(query).matches;
}

/**
 * True when the user asked the system for less animation. Games should then skip
 * screen shake, flashes and large moving backgrounds (accessibility).
 */
export function prefersReducedMotion(): boolean {
  return matchesMedia(REDUCED_MOTION_QUERY);
}

/** True when the user asked the system for higher contrast. */
export function prefersMoreContrast(): boolean {
  return matchesMedia(MORE_CONTRAST_QUERY);
}

/**
 * Calls `callback` whenever the answer of a media query changes, with the new
 * answer. It is not called for the current state: read that with matchesMedia().
 * Returns a function that stops listening.
 *
 *     applyMotionSetting(prefersReducedMotion());
 *     const stop = onMediaChange(REDUCED_MOTION_QUERY, applyMotionSetting);
 */
export function onMediaChange(query: string, callback: (matches: boolean) => void): Unsubscribe {
  if (!hasMatchMedia()) return doNothing;
  const list = window.matchMedia(query);
  const handleChange = (event: MediaQueryListEvent): void => {
    callback(event.matches);
  };
  list.addEventListener('change', handleChange);
  return () => list.removeEventListener('change', handleChange);
}

/**
 * A rough guess at how powerful the device is, for choosing DEFAULT graphics
 * settings (the player can always change them). 'low' means four or fewer
 * processor cores, or 3 GB of memory or less; 'high' is everything else,
 * including every device that does not tell. iPhones and iPads are never judged
 * by their core count (see the comment inside), so they count as 'high'.
 */
export function deviceTier(): DeviceTier {
  const nav = getNavigator();
  // Outside a browser there is no device to judge. Always answering 'high' also
  // keeps unit tests from depending on the machine they happen to run on.
  if (typeof window === 'undefined' || nav === null) return 'high';

  const memory = nav.deviceMemory;
  if (typeof memory === 'number' && memory <= LOW_TIER_MAX_MEMORY_GB) return 'low';

  // Safari does not report the real number of cores (measured: 8 on an 18-core
  // Mac). Every iPhone, old or new, answers with the same small number, which
  // would put the fastest phones into the 'low' class. On iOS the count therefore
  // says nothing and is treated as unknown.
  const cores = nav.hardwareConcurrency;
  if (typeof cores === 'number' && cores > 0 && cores <= LOW_TIER_MAX_CORES && !isIOS()) {
    return 'low';
  }
  return 'high';
}

/** True when the page can currently be seen: false in a background tab or a minimised window. */
export function isPageVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

/**
 * Calls `callback(false)` when the page is hidden (other tab, home button, screen
 * lock) and `callback(true)` when it is shown again. The game pauses and silences
 * its audio on false. Returns a function that stops listening.
 *
 * It only reports changes, and each change once. Besides the standard
 * `visibilitychange` event it listens to `pagehide` and `pageshow`, which also
 * fire when a page is put into, or taken out of, the browser's back/forward
 * cache. Window `blur` is deliberately not used: it also fires when the player
 * merely taps the address bar or an iframe, while the game is still in view.
 */
export function onVisibilityChange(callback: (visible: boolean) => void): Unsubscribe {
  if (typeof document === 'undefined' || typeof window === 'undefined') return doNothing;

  let visible = isPageVisible();
  const report = (nowVisible: boolean): void => {
    if (nowVisible === visible) return;
    visible = nowVisible;
    callback(nowVisible);
  };
  const handleChange = (): void => report(isPageVisible());
  const handlePageHide = (): void => report(false);

  // Remembered so that the listeners are later removed from these same objects.
  const page = document;
  const view = window;
  page.addEventListener('visibilitychange', handleChange);
  view.addEventListener('pagehide', handlePageHide);
  view.addEventListener('pageshow', handleChange);
  return () => {
    page.removeEventListener('visibilitychange', handleChange);
    view.removeEventListener('pagehide', handlePageHide);
    view.removeEventListener('pageshow', handleChange);
  };
}

/**
 * The current time in milliseconds, for measuring how long something took. Only
 * the difference between two calls means anything; the starting point is arbitrary.
 *
 * This is the one clock the project may read directly. Game rules never use it:
 * they count the fixed steps of the loop, which is what keeps them repeatable.
 */
export function now(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

/**
 * True when the browser offers vibration. Safari does not, so this is false on
 * every iPhone and iPad. Chrome also answers true on a desktop computer, where
 * calling vibrate() simply has no effect.
 */
export function canVibrate(): boolean {
  const nav = getNavigator();
  return nav !== null && typeof nav.vibrate === 'function';
}

/**
 * Vibrates the device: one duration in milliseconds, or a list that alternates
 * vibration and pause. Never throws. Returns false where vibration is missing or
 * the browser refused (for instance before the player's first tap).
 *
 * Games should not call this directly but use the Haptics helper, which respects
 * the player's vibration setting.
 */
export function vibrate(pattern: number | readonly number[]): boolean {
  const nav = getNavigator();
  if (nav === null || typeof nav.vibrate !== 'function') return false;
  try {
    // The browser only reads the list, so passing our read-only one is safe.
    return nav.vibrate(pattern as number | number[]);
  } catch {
    return false;
  }
}
