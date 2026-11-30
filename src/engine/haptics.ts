import type { HapticKind, Haptics } from './api';
import { vibrate } from './platform';

/**
 * Vibration pattern for each kind of feedback, in milliseconds. A single number is one buzz;
 * a list alternates buzz, pause, buzz, ... Kept short on purpose: haptics should confirm an
 * action, not rattle the phone.
 */
export const HAPTIC_PATTERNS: Readonly<Record<HapticKind, number | readonly number[]>> = {
  tap: 10,
  success: [15, 40, 30],
  warning: [30, 60, 30],
  failure: [60, 40, 120],
};

/**
 * Creates the vibration feedback helper.
 *
 * @param isEnabled Asked before every pulse, so the player's "vibration" setting takes effect
 *   immediately without re-creating anything.
 *
 * Does nothing (silently) where vibration is unsupported, e.g. iOS Safari and desktop browsers,
 * and when the browser refuses it, which it does until the player has touched the page.
 */
export function createHaptics(isEnabled: () => boolean): Haptics {
  return {
    pulse(kind: HapticKind): void {
      // Looked up defensively: plain JavaScript callers can pass a kind that does not exist.
      const pattern: number | readonly number[] | undefined = HAPTIC_PATTERNS[kind];
      if (pattern !== undefined && isEnabled()) vibrate(pattern);
    },
  };
}
