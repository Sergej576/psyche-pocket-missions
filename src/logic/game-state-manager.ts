/**
 * GAME STATE MANAGER: the finite state machine of the whole app (design report 6.1.3).
 *
 * The app is always in exactly one GameState. The only way to change it is to
 * dispatch() a GameEvent, and only the transitions listed above the GameEvent type
 * in api.ts are allowed. Everything else is refused and changes nothing, which is
 * what stops a stray tap from, say, resuming a game that has already ended
 * (SNFR-09).
 *
 * This file is pure: no DOM, no timers, no audio. It only decides WHICH state the
 * app is in. Other services react to the `changed` signal: the session controller
 * starts and pauses the mini-game, the presentation layer swaps screens.
 */

import { isGameId } from '@/content/model';
import type { ReadonlySignal } from '@/engine/api';
import { Signal } from '@/engine/signal';
import {
  type GameEvent,
  type GameEventType,
  GameState,
  type GameStateManagerApi,
  type GameStateSnapshot,
  type LibraryTab,
  type SessionOutcome,
  type StateChange,
} from './api';

/** The Mission Library tab that opens when OPEN_LIBRARY names none (or an unknown one). */
const DEFAULT_LIBRARY_TAB: LibraryTab = 'spacecraft';

/** The state of the app right after loading: the main menu, with no game selected. */
export const INITIAL_SNAPSHOT: GameStateSnapshot = Object.freeze({
  state: GameState.MAIN_MENU,
  gameId: null,
  sessionSerial: 0,
  instructionsMode: 'briefing',
  settingsReturnTo: GameState.MAIN_MENU,
  libraryTab: DEFAULT_LIBRARY_TAB,
  outcome: null,
  notice: null,
});

function isLibraryTab(value: unknown): value is LibraryTab {
  return value === 'spacecraft' || value === 'log' || value === 'about';
}

/**
 * Called for an event type the table below does not know. The `never` parameter
 * makes the compiler complain HERE when a new event type is added to GameEvent but
 * not to the table. At run time it can only be reached with a made-up type (the
 * test hooks accept untyped data), and that is refused like any other event that
 * is not allowed.
 */
function unknownEventType(_type: never): null {
  return null;
}

/**
 * The transition table: the state an event of this type leads to from `current`,
 * or null when it is not allowed there. Keep it identical to the list in api.ts.
 */
function targetOf(current: GameStateSnapshot, type: GameEventType): GameState | null {
  const { state } = current;
  switch (type) {
    case 'START_GAME':
      return state === GameState.MAIN_MENU ? GameState.INSTRUCTIONS : null;
    case 'OPEN_LIBRARY':
      return state === GameState.MAIN_MENU ? GameState.LIBRARY : null;
    case 'OPEN_SETTINGS':
      return state === GameState.MAIN_MENU || state === GameState.PAUSED
        ? GameState.SETTINGS
        : null;
    case 'BEGIN_PLAY':
      // The review opened from the pause menu has no "start" button: play is already under way.
      return state === GameState.INSTRUCTIONS && current.instructionsMode === 'briefing'
        ? GameState.PLAYING
        : null;
    case 'BACK':
      if (state === GameState.INSTRUCTIONS) {
        return current.instructionsMode === 'briefing' ? GameState.MAIN_MENU : GameState.PAUSED;
      }
      if (state === GameState.SETTINGS) return current.settingsReturnTo;
      if (state === GameState.LIBRARY) return GameState.MAIN_MENU;
      return null;
    case 'PAUSE':
      return state === GameState.PLAYING ? GameState.PAUSED : null;
    case 'SESSION_ENDED':
      return state === GameState.PLAYING ? GameState.OUTCOME : null;
    case 'RESUME':
      return state === GameState.PAUSED ? GameState.PLAYING : null;
    case 'OPEN_INSTRUCTIONS':
      return state === GameState.PAUSED ? GameState.INSTRUCTIONS : null;
    case 'RESTART':
      return state === GameState.PAUSED || state === GameState.OUTCOME
        ? GameState.INSTRUCTIONS
        : null;
    case 'EXIT_TO_MENU':
      return state === GameState.PAUSED || state === GameState.OUTCOME ? GameState.MAIN_MENU : null;
    case 'ABORT':
      return state === GameState.INSTRUCTIONS ||
        state === GameState.PLAYING ||
        state === GameState.PAUSED ||
        state === GameState.OUTCOME
        ? GameState.MAIN_MENU
        : null;
    default:
      return unknownEventType(type);
  }
}

/**
 * The state machine as a pure function: the snapshot that `event` leads to from
 * `current`, or null when the event is refused. Neither argument is changed.
 *
 * An event is refused when its type is not allowed in the current state, and also
 * when its payload is unusable (START_GAME for a game that does not exist,
 * SESSION_ENDED without an outcome).
 */
export function transition(current: GameStateSnapshot, event: GameEvent): GameStateSnapshot | null {
  const to = targetOf(current, event.type);
  if (to === null) return null;

  let { gameId, sessionSerial, instructionsMode, settingsReturnTo, libraryTab } = current;
  // Both start out empty on every transition: an outcome exists only in OUTCOME,
  // and the notice of an ABORT is shown until the next accepted event.
  let outcome: SessionOutcome | null = null;
  let notice: string | null = null;

  switch (event.type) {
    case 'START_GAME':
      if (!isGameId(event.gameId)) return null;
      gameId = event.gameId;
      sessionSerial += 1;
      instructionsMode = 'briefing';
      break;
    case 'RESTART':
      sessionSerial += 1;
      instructionsMode = 'briefing';
      break;
    case 'OPEN_INSTRUCTIONS':
      instructionsMode = 'review';
      break;
    case 'OPEN_SETTINGS':
      settingsReturnTo = current.state;
      break;
    case 'OPEN_LIBRARY':
      libraryTab = isLibraryTab(event.tab) ? event.tab : DEFAULT_LIBRARY_TAB;
      break;
    case 'SESSION_ENDED':
      if (typeof event.outcome !== 'object' || event.outcome === null) return null;
      outcome = event.outcome;
      break;
    case 'ABORT':
      if (typeof event.message === 'string' && event.message !== '') notice = event.message;
      break;
    default:
      // BEGIN_PLAY, PAUSE, RESUME, BACK and EXIT_TO_MENU only change the state.
      break;
  }

  // No game is selected in the main menu (and therefore in the screens opened from it).
  if (to === GameState.MAIN_MENU) gameId = null;

  return Object.freeze({
    state: to,
    gameId,
    sessionSerial,
    instructionsMode,
    settingsReturnTo,
    libraryTab,
    outcome,
    notice,
  });
}

/**
 * Owns the current GameStateSnapshot and announces every change.
 *
 *     const state = new GameStateManager();
 *     state.changed.connect(({ from, to }) => console.info(`${from} -> ${to}`));
 *     state.dispatch({ type: 'START_GAME', gameId: 'laser-link' });   // true
 *     state.dispatch({ type: 'RESUME' });                              // false: not paused
 *
 * Three promises that listeners can rely on:
 * - `snapshot` is never modified. Every accepted event replaces it with a new
 *   frozen object, so `before !== manager.snapshot` is a reliable "did it change?".
 * - dispatch() answers at once: when it returns true, `snapshot` is already the new one.
 * - Changes are announced in the order they happened. A listener may dispatch
 *   another event while it handles a change; that event takes effect immediately,
 *   but its announcement waits until every listener has heard about the current
 *   one. Inside a listener, use the `snapshot` that comes with the change to see the
 *   state as it was at that moment, and `manager.snapshot` to see the latest.
 */
export class GameStateManager implements GameStateManagerApi {
  readonly changed: ReadonlySignal<StateChange>;
  readonly rejected: ReadonlySignal<{ state: GameState; event: GameEvent }>;

  private readonly changedSignal = new Signal<StateChange>();
  private readonly rejectedSignal = new Signal<{ state: GameState; event: GameEvent }>();
  private current: GameStateSnapshot = INITIAL_SNAPSHOT;
  /** Announcements that are still to be made, oldest first. */
  private readonly announcements: Array<() => void> = [];
  private announcing = false;

  constructor() {
    this.changed = this.changedSignal;
    this.rejected = this.rejectedSignal;
  }

  get snapshot(): GameStateSnapshot {
    return this.current;
  }

  can(type: GameEventType): boolean {
    return targetOf(this.current, type) !== null;
  }

  dispatch(event: GameEvent): boolean {
    const from = this.current;
    const next = transition(from, event);
    if (next === null) {
      this.announce(() => this.rejectedSignal.emit({ state: from.state, event }));
      return false;
    }
    this.current = next;
    const change: StateChange = Object.freeze({
      from: from.state,
      to: next.state,
      event,
      snapshot: next,
    });
    this.announce(() => this.changedSignal.emit(change));
    return true;
  }

  /**
   * Makes an announcement, or queues it when one is being made right now (a
   * listener dispatched another event). Without the queue, listeners that were
   * connected later would hear about the second change before the first.
   */
  private announce(announcement: () => void): void {
    this.announcements.push(announcement);
    if (this.announcing) return;
    this.announcing = true;
    try {
      for (
        let next = this.announcements.shift();
        next !== undefined;
        next = this.announcements.shift()
      ) {
        next();
      }
    } finally {
      this.announcing = false;
    }
  }
}
