/**
 * Helpers for unit tests of kit components and of screens built from them.
 * Not used by the game itself.
 */

import type { KitStrings } from '@/content/ui/menu';
import { configureKit } from './context';

/**
 * The kit's built-in words for tests. They differ from the real texts on purpose,
 * so a test can tell that a word came from the configured strings.
 */
export const TEST_KIT_STRINGS: KitStrings = {
  close: 'Close (test)',
  decrease: 'Less {label}',
  increase: 'More {label}',
  on: 'On',
  off: 'Off',
  percent: '{value} %',
  levels: { ok: '', low: 'low', critical: 'critical', empty: 'empty' },
  medals: { bronze: 'Bronze', silver: 'Silver', gold: 'Gold', none: 'None' },
  tones: { info: 'Info', good: 'Good', warn: 'Warn', bad: 'Bad' },
  confirm: 'Yes',
  cancel: 'No',
};

/**
 * Connects the kit to a test: gives it TEST_KIT_STRINGS and counts tap sounds.
 * Call it in beforeEach(). Returns the list that receives one entry per tap.
 */
export function setUpKit(): { taps: number[] } {
  const taps: number[] = [];
  configureKit({
    playTap: () => {
      taps.push(taps.length + 1);
    },
    strings: TEST_KIT_STRINGS,
  });
  return { taps };
}

/** Sends a keyboard event to an element, as a real key press would (it bubbles and can be cancelled). */
export function pressKey(
  target: EventTarget,
  key: string,
  init: KeyboardEventInit = {},
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}
