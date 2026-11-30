/**
 * TEST HOOKS: a remote control for automated tests (and for trying things out in
 * the browser console during development).
 *
 * When the build flag __TEST_HOOKS__ is true (the dev server and the e2e build),
 * installTestHooks() puts an object on `window.__PSYCHE_TEST__` that can start a
 * game with a fixed seed, fast-forward the simulation, let a bot play and read the
 * state. Playwright tests use it to finish a three-minute game in milliseconds.
 *
 * In the production build the flag is the constant `false`. Everything in this
 * file sits inside `if (__TEST_HOOKS__)`, so the bundler removes all of it: players
 * never receive this code.
 */

import type { GameId } from '@/content/model';
import {
  GameState,
  type GameStateManagerApi,
  type SaveApi,
  type SessionControllerApi,
  type SettingsApi,
  type TestHooks,
} from './api';

/** What the hooks need: the logic services (the result of createLogicServices() fits). */
export interface TestHookDeps {
  readonly state: GameStateManagerApi;
  readonly settings: SettingsApi;
  readonly save: SaveApi;
  readonly sessions: SessionControllerApi & {
    setNextSeed(seed: number): void;
    debugAdvance(seconds: number): void;
    debugAutoplay(policy: 'win' | 'lose'): void;
  };
}

declare global {
  interface Window {
    /** Present only in builds made with __TEST_HOOKS__ (never in production). */
    __PSYCHE_TEST__?: TestHooks;
  }
}

/**
 * Installs `window.__PSYCHE_TEST__` in test builds; does nothing in production.
 *
 * For manual testing, a seed in the address bar (`?seed=42`) makes every session
 * of that visit use this seed, so a run can be repeated exactly. A seed passed to
 * startGame() wins over it for that one session.
 */
export function installTestHooks(deps: TestHookDeps): void {
  if (__TEST_HOOKS__) {
    const { state, settings, save, sessions } = deps;

    const seedText = new URLSearchParams(window.location.search).get('seed');
    const urlSeed = seedText === null || seedText.trim() === '' ? Number.NaN : Number(seedText);
    if (Number.isFinite(urlSeed)) {
      // setNextSeed() covers one session. The controller hears about state changes
      // before this listener does and uses the seed up; this arms it for the next.
      sessions.setNextSeed(urlSeed);
      state.changed.connect(() => sessions.setNextSeed(urlSeed));
    }

    /** Goes back to the main menu from wherever the app is, using only allowed events. */
    const returnToMenu = (): void => {
      // The longest way home has two steps (for example PLAYING -> PAUSED -> MAIN_MENU).
      for (let step = 0; step < 3 && state.snapshot.state !== GameState.MAIN_MENU; step++) {
        if (state.can('EXIT_TO_MENU')) state.dispatch({ type: 'EXIT_TO_MENU' });
        else if (state.can('BACK')) state.dispatch({ type: 'BACK' });
        else if (state.can('PAUSE')) state.dispatch({ type: 'PAUSE' });
      }
    };

    const hooks: TestHooks = {
      state: () => state.snapshot,
      dispatch: (event) => state.dispatch(event),

      startGame(gameId: GameId, options = {}): Promise<void> {
        return new Promise<void>((resolve, reject) => {
          returnToMenu();
          if (options.seed !== undefined) sessions.setNextSeed(options.seed);

          const stopWaiting = sessions.statusChanged.connect((status) => {
            if (status === 'loading') return;
            stopWaiting();
            if (status !== 'ready') {
              reject(new Error(`startGame("${gameId}"): the session could not be created.`));
              return;
            }
            if (options.skipBriefing === true) state.dispatch({ type: 'BEGIN_PLAY' });
            resolve();
          });
          if (!state.dispatch({ type: 'START_GAME', gameId })) {
            stopWaiting();
            reject(
              new Error(
                `startGame("${gameId}"): START_GAME was refused in state ${state.snapshot.state}.`,
              ),
            );
          }
        });
      },

      advance: (seconds) => sessions.debugAdvance(seconds),

      session() {
        const view = sessions.current;
        if (view === null) return null;
        const resources: Record<string, number> = {};
        for (const resource of view.resources) resources[resource.def.id] = resource.value;
        return {
          gameId: view.gameId,
          seed: view.seed,
          progress: view.progress,
          score: view.score,
          elapsed: view.elapsed,
          ended: view.ended,
          resources,
        };
      },

      autoplay: (policy) => sessions.debugAutoplay(policy),
      settings: () => settings.values,
      setSetting: (key, value) => settings.set(key, value),
      resetSave: () => save.resetProgress(),
      stats: () => sessions.stats,
    };
    window.__PSYCHE_TEST__ = hooks;
  }
}
