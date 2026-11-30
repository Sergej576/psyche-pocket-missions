import { describe, expect, it, vi } from 'vitest';
import {
  type GameEvent,
  type GameEventType,
  GameState,
  type GameStateSnapshot,
  type SessionOutcome,
  type StateChange,
} from './api';
import { GameStateManager, INITIAL_SNAPSHOT, transition } from './game-state-manager';

const OUTCOME: SessionOutcome = Object.freeze({
  gameId: 'laser-link',
  result: 'success',
  reasonId: 'default',
  elapsedSeconds: 42,
  progress: 1,
  score: 1200,
  medal: 'silver',
  stats: [],
  topics: [],
  newBest: true,
  previousBest: null,
  seed: 7,
});

/** One well-formed event of every type. */
const SAMPLE_EVENTS: { readonly [T in GameEventType]: Extract<GameEvent, { type: T }> } = {
  START_GAME: { type: 'START_GAME', gameId: 'laser-link' },
  BEGIN_PLAY: { type: 'BEGIN_PLAY' },
  PAUSE: { type: 'PAUSE' },
  RESUME: { type: 'RESUME' },
  OPEN_SETTINGS: { type: 'OPEN_SETTINGS' },
  OPEN_INSTRUCTIONS: { type: 'OPEN_INSTRUCTIONS' },
  OPEN_LIBRARY: { type: 'OPEN_LIBRARY' },
  BACK: { type: 'BACK' },
  RESTART: { type: 'RESTART' },
  EXIT_TO_MENU: { type: 'EXIT_TO_MENU' },
  SESSION_ENDED: { type: 'SESSION_ENDED', outcome: OUTCOME },
  ABORT: { type: 'ABORT', message: 'Something went wrong.' },
};

const EVENT_TYPES = Object.keys(SAMPLE_EVENTS) as GameEventType[];

interface Scenario {
  readonly name: string;
  /** The state the path ends in. */
  readonly state: GameState;
  /** Events that lead there from a fresh manager. */
  readonly path: readonly GameEvent[];
  /**
   * Copied by hand from the list above the GameEvent type in api.ts: the event
   * types that are allowed here and where each one leads. Every type that is not
   * listed must be refused.
   */
  readonly allowed: Partial<Record<GameEventType, GameState>>;
}

const START = SAMPLE_EVENTS.START_GAME;
const BEGIN = SAMPLE_EVENTS.BEGIN_PLAY;
const PAUSE = SAMPLE_EVENTS.PAUSE;

const SCENARIOS: readonly Scenario[] = [
  {
    name: 'MAIN_MENU',
    state: GameState.MAIN_MENU,
    path: [],
    allowed: {
      START_GAME: GameState.INSTRUCTIONS,
      OPEN_SETTINGS: GameState.SETTINGS,
      OPEN_LIBRARY: GameState.LIBRARY,
    },
  },
  {
    name: 'INSTRUCTIONS (briefing)',
    state: GameState.INSTRUCTIONS,
    path: [START],
    allowed: {
      BEGIN_PLAY: GameState.PLAYING,
      BACK: GameState.MAIN_MENU,
      ABORT: GameState.MAIN_MENU,
    },
  },
  {
    name: 'INSTRUCTIONS (review from the pause menu)',
    state: GameState.INSTRUCTIONS,
    path: [START, BEGIN, PAUSE, SAMPLE_EVENTS.OPEN_INSTRUCTIONS],
    allowed: {
      BACK: GameState.PAUSED,
      ABORT: GameState.MAIN_MENU,
    },
  },
  {
    name: 'PLAYING',
    state: GameState.PLAYING,
    path: [START, BEGIN],
    allowed: {
      PAUSE: GameState.PAUSED,
      SESSION_ENDED: GameState.OUTCOME,
      ABORT: GameState.MAIN_MENU,
    },
  },
  {
    name: 'PAUSED',
    state: GameState.PAUSED,
    path: [START, BEGIN, PAUSE],
    allowed: {
      RESUME: GameState.PLAYING,
      OPEN_SETTINGS: GameState.SETTINGS,
      OPEN_INSTRUCTIONS: GameState.INSTRUCTIONS,
      RESTART: GameState.INSTRUCTIONS,
      EXIT_TO_MENU: GameState.MAIN_MENU,
      ABORT: GameState.MAIN_MENU,
    },
  },
  {
    name: 'SETTINGS (from the main menu)',
    state: GameState.SETTINGS,
    path: [SAMPLE_EVENTS.OPEN_SETTINGS],
    allowed: { BACK: GameState.MAIN_MENU },
  },
  {
    name: 'SETTINGS (from the pause menu)',
    state: GameState.SETTINGS,
    path: [START, BEGIN, PAUSE, SAMPLE_EVENTS.OPEN_SETTINGS],
    allowed: { BACK: GameState.PAUSED },
  },
  {
    name: 'OUTCOME',
    state: GameState.OUTCOME,
    path: [START, BEGIN, SAMPLE_EVENTS.SESSION_ENDED],
    allowed: {
      RESTART: GameState.INSTRUCTIONS,
      EXIT_TO_MENU: GameState.MAIN_MENU,
      ABORT: GameState.MAIN_MENU,
    },
  },
  {
    name: 'LIBRARY',
    state: GameState.LIBRARY,
    path: [SAMPLE_EVENTS.OPEN_LIBRARY],
    allowed: { BACK: GameState.MAIN_MENU },
  },
];

/** A manager that has been taken along `path`, with everything it announces from then on. */
function managerAt(path: readonly GameEvent[]): {
  manager: GameStateManager;
  changes: StateChange[];
  rejections: { state: GameState; event: GameEvent }[];
} {
  const manager = new GameStateManager();
  for (const event of path) {
    if (!manager.dispatch(event)) throw new Error(`path event ${event.type} was refused`);
  }
  const changes: StateChange[] = [];
  const rejections: { state: GameState; event: GameEvent }[] = [];
  manager.changed.connect((change) => changes.push(change));
  manager.rejected.connect((rejection) => rejections.push(rejection));
  return { manager, changes, rejections };
}

function scenario(name: string): Scenario {
  const found = SCENARIOS.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`no scenario called ${name}`);
  return found;
}

describe('GameStateManager: start', () => {
  it('starts in the main menu with nothing selected', () => {
    const manager = new GameStateManager();
    expect(manager.snapshot).toBe(INITIAL_SNAPSHOT);
    expect(manager.snapshot).toEqual({
      state: GameState.MAIN_MENU,
      gameId: null,
      sessionSerial: 0,
      instructionsMode: 'briefing',
      settingsReturnTo: GameState.MAIN_MENU,
      libraryTab: 'spacecraft',
      outcome: null,
      notice: null,
    });
  });

  it('covers every state in the scenarios below', () => {
    const covered = new Set(SCENARIOS.map((entry) => entry.state));
    expect(covered).toEqual(new Set(Object.values(GameState)));
  });
});

describe('GameStateManager: the full transition matrix', () => {
  for (const entry of SCENARIOS) {
    describe(`in ${entry.name}`, () => {
      it('is reachable', () => {
        expect(managerAt(entry.path).manager.snapshot.state).toBe(entry.state);
      });

      for (const type of EVENT_TYPES) {
        const target = entry.allowed[type];
        const event = SAMPLE_EVENTS[type];

        if (target !== undefined) {
          it(`accepts ${type} and goes to ${target}`, () => {
            const { manager, changes, rejections } = managerAt(entry.path);
            const before = manager.snapshot;

            expect(manager.can(type)).toBe(true);
            expect(manager.dispatch(event)).toBe(true);

            const after = manager.snapshot;
            expect(after.state).toBe(target);
            expect(after).not.toBe(before);
            expect(Object.isFrozen(after)).toBe(true);
            expect(changes).toEqual([{ from: entry.state, to: target, event, snapshot: after }]);
            expect(changes[0]?.snapshot).toBe(after);
            expect(rejections).toEqual([]);
          });
        } else {
          it(`refuses ${type}`, () => {
            const { manager, changes, rejections } = managerAt(entry.path);
            const before = manager.snapshot;

            expect(manager.can(type)).toBe(false);
            expect(manager.dispatch(event)).toBe(false);

            // Nothing changed: it is still the very same snapshot object.
            expect(manager.snapshot).toBe(before);
            expect(changes).toEqual([]);
            expect(rejections).toEqual([{ state: entry.state, event }]);
            expect(rejections[0]?.event).toBe(event);
          });
        }
      }
    });
  }
});

describe('GameStateManager: what a transition records', () => {
  it('selects the game and counts a new session on START_GAME', () => {
    const { manager } = managerAt([]);
    manager.dispatch({ type: 'START_GAME', gameId: 'orbit-ops' });
    expect(manager.snapshot).toMatchObject({
      state: GameState.INSTRUCTIONS,
      gameId: 'orbit-ops',
      sessionSerial: 1,
      instructionsMode: 'briefing',
    });
  });

  it('counts a new session on RESTART, from the pause menu and from the outcome', () => {
    const fromPause = managerAt(scenario('PAUSED').path).manager;
    expect(fromPause.snapshot.sessionSerial).toBe(1);
    fromPause.dispatch({ type: 'RESTART' });
    expect(fromPause.snapshot).toMatchObject({
      state: GameState.INSTRUCTIONS,
      gameId: 'laser-link',
      sessionSerial: 2,
      instructionsMode: 'briefing',
    });

    const fromOutcome = managerAt(scenario('OUTCOME').path).manager;
    fromOutcome.dispatch({ type: 'RESTART' });
    expect(fromOutcome.snapshot).toMatchObject({
      state: GameState.INSTRUCTIONS,
      gameId: 'laser-link',
      sessionSerial: 2,
      instructionsMode: 'briefing',
      outcome: null,
    });
  });

  it('changes the session count for nothing else', () => {
    for (const entry of SCENARIOS) {
      for (const type of EVENT_TYPES) {
        if (type === 'START_GAME' || type === 'RESTART') continue;
        const { manager } = managerAt(entry.path);
        const before = manager.snapshot.sessionSerial;
        manager.dispatch(SAMPLE_EVENTS[type]);
        expect(manager.snapshot.sessionSerial, `${type} in ${entry.name}`).toBe(before);
      }
    }
  });

  it('keeps counting sessions across games', () => {
    const { manager } = managerAt([]);
    manager.dispatch({ type: 'START_GAME', gameId: 'cruise-control' });
    manager.dispatch({ type: 'BACK' });
    manager.dispatch({ type: 'START_GAME', gameId: 'gravity-assist' });
    expect(manager.snapshot.sessionSerial).toBe(2);
    expect(manager.snapshot.gameId).toBe('gravity-assist');
  });

  it('refuses START_GAME for a game that does not exist', () => {
    const { manager, changes, rejections } = managerAt([]);
    const event = { type: 'START_GAME', gameId: 'asteroid-miner' } as unknown as GameEvent;
    expect(manager.dispatch(event)).toBe(false);
    expect(manager.snapshot).toBe(INITIAL_SNAPSHOT);
    expect(changes).toEqual([]);
    expect(rejections).toEqual([{ state: GameState.MAIN_MENU, event }]);
  });

  it('refuses an event type that does not exist', () => {
    const { manager, rejections } = managerAt([]);
    const event = { type: 'SELF_DESTRUCT' } as unknown as GameEvent;
    expect(manager.can('SELF_DESTRUCT' as GameEventType)).toBe(false);
    expect(manager.dispatch(event)).toBe(false);
    expect(manager.snapshot).toBe(INITIAL_SNAPSHOT);
    expect(rejections).toHaveLength(1);
  });

  it('has no game selected in the main menu, the library and menu-level settings', () => {
    const endings: readonly GameEvent[][] = [
      [START, { type: 'BACK' }],
      [START, BEGIN, PAUSE, { type: 'EXIT_TO_MENU' }],
      [START, BEGIN, SAMPLE_EVENTS.SESSION_ENDED, { type: 'EXIT_TO_MENU' }],
      [START, BEGIN, SAMPLE_EVENTS.ABORT],
    ];
    for (const path of endings) {
      const { manager } = managerAt(path);
      expect(manager.snapshot.state).toBe(GameState.MAIN_MENU);
      expect(manager.snapshot.gameId).toBeNull();
      manager.dispatch({ type: 'OPEN_SETTINGS' });
      expect(manager.snapshot.gameId).toBeNull();
      manager.dispatch({ type: 'BACK' });
      manager.dispatch({ type: 'OPEN_LIBRARY' });
      expect(manager.snapshot.gameId).toBeNull();
    }
  });

  it('keeps the game selected while it is paused, also in settings and the review', () => {
    const { manager } = managerAt(scenario('PAUSED').path);
    manager.dispatch({ type: 'OPEN_SETTINGS' });
    expect(manager.snapshot.gameId).toBe('laser-link');
    manager.dispatch({ type: 'BACK' });
    manager.dispatch({ type: 'OPEN_INSTRUCTIONS' });
    expect(manager.snapshot.gameId).toBe('laser-link');
    manager.dispatch({ type: 'BACK' });
    expect(manager.snapshot).toMatchObject({ state: GameState.PAUSED, gameId: 'laser-link' });
  });

  it('remembers where settings were opened from', () => {
    const fromMenu = managerAt([SAMPLE_EVENTS.OPEN_SETTINGS]).manager;
    expect(fromMenu.snapshot.settingsReturnTo).toBe(GameState.MAIN_MENU);

    const fromPause = managerAt(scenario('SETTINGS (from the pause menu)').path).manager;
    expect(fromPause.snapshot.settingsReturnTo).toBe(GameState.PAUSED);
    fromPause.dispatch({ type: 'BACK' });
    fromPause.dispatch({ type: 'EXIT_TO_MENU' });
    fromPause.dispatch({ type: 'OPEN_SETTINGS' });
    expect(fromPause.snapshot.settingsReturnTo).toBe(GameState.MAIN_MENU);
    fromPause.dispatch({ type: 'BACK' });
    expect(fromPause.snapshot.state).toBe(GameState.MAIN_MENU);
  });

  it('tells the briefing and the review apart', () => {
    const { manager } = managerAt(scenario('PAUSED').path);
    manager.dispatch({ type: 'OPEN_INSTRUCTIONS' });
    expect(manager.snapshot.instructionsMode).toBe('review');
    expect(manager.snapshot.sessionSerial).toBe(1);
    manager.dispatch({ type: 'BACK' });
    manager.dispatch({ type: 'RESTART' });
    expect(manager.snapshot.instructionsMode).toBe('briefing');
    expect(manager.can('BEGIN_PLAY')).toBe(true);
  });

  it('opens the library on the requested tab, or on the first one', () => {
    const { manager } = managerAt([]);
    manager.dispatch({ type: 'OPEN_LIBRARY', tab: 'about' });
    expect(manager.snapshot.libraryTab).toBe('about');
    manager.dispatch({ type: 'BACK' });
    manager.dispatch({ type: 'OPEN_LIBRARY' });
    expect(manager.snapshot.libraryTab).toBe('spacecraft');
    manager.dispatch({ type: 'BACK' });
    manager.dispatch({ type: 'OPEN_LIBRARY', tab: 'log' });
    expect(manager.snapshot.libraryTab).toBe('log');
    manager.dispatch({ type: 'BACK' });
    manager.dispatch({ type: 'OPEN_LIBRARY', tab: 'secrets' } as unknown as GameEvent);
    expect(manager.snapshot.libraryTab).toBe('spacecraft');
  });
});

describe('GameStateManager: outcome', () => {
  it('holds the outcome in OUTCOME only', () => {
    const { manager } = managerAt([START, BEGIN]);
    expect(manager.snapshot.outcome).toBeNull();
    manager.dispatch(SAMPLE_EVENTS.SESSION_ENDED);
    expect(manager.snapshot.outcome).toBe(OUTCOME);

    for (const leave of ['RESTART', 'EXIT_TO_MENU', 'ABORT'] as const) {
      const fresh = managerAt(scenario('OUTCOME').path).manager;
      expect(fresh.snapshot.outcome).toBe(OUTCOME);
      fresh.dispatch(SAMPLE_EVENTS[leave]);
      expect(fresh.snapshot.outcome, leave).toBeNull();
    }
  });

  it('never has an outcome outside OUTCOME, whatever happens', () => {
    for (const entry of SCENARIOS) {
      for (const type of EVENT_TYPES) {
        const { manager } = managerAt(entry.path);
        manager.dispatch(SAMPLE_EVENTS[type]);
        const { state, outcome } = manager.snapshot;
        expect(outcome !== null, `${type} in ${entry.name}`).toBe(state === GameState.OUTCOME);
      }
    }
  });

  it('refuses SESSION_ENDED without an outcome', () => {
    const { manager, rejections } = managerAt([START, BEGIN]);
    const event = { type: 'SESSION_ENDED', outcome: null } as unknown as GameEvent;
    expect(manager.dispatch(event)).toBe(false);
    expect(manager.snapshot.state).toBe(GameState.PLAYING);
    expect(rejections).toHaveLength(1);
  });
});

describe('GameStateManager: notice', () => {
  it('is set by ABORT and cleared by the next accepted event', () => {
    const { manager } = managerAt([START, BEGIN]);
    manager.dispatch({ type: 'ABORT', message: 'The game could not be loaded.' });
    expect(manager.snapshot).toMatchObject({
      state: GameState.MAIN_MENU,
      notice: 'The game could not be loaded.',
    });

    manager.dispatch({ type: 'OPEN_LIBRARY' });
    expect(manager.snapshot.notice).toBeNull();
  });

  it('survives an event that is refused', () => {
    const { manager } = managerAt([START, SAMPLE_EVENTS.ABORT]);
    expect(manager.dispatch({ type: 'RESUME' })).toBe(false);
    expect(manager.snapshot.notice).toBe('Something went wrong.');
  });

  it('is empty after every event except ABORT', () => {
    for (const entry of SCENARIOS) {
      for (const type of EVENT_TYPES) {
        if (type === 'ABORT') continue;
        const { manager } = managerAt(entry.path);
        if (manager.dispatch(SAMPLE_EVENTS[type])) {
          expect(manager.snapshot.notice, `${type} in ${entry.name}`).toBeNull();
        }
      }
    }
  });

  it('is empty when ABORT comes without a usable message', () => {
    const { manager } = managerAt([START]);
    manager.dispatch({ type: 'ABORT', message: '' });
    expect(manager.snapshot).toMatchObject({ state: GameState.MAIN_MENU, notice: null });
  });
});

describe('GameStateManager: snapshots are immutable', () => {
  it('freezes every snapshot and every change', () => {
    const { manager, changes } = managerAt([]);
    manager.dispatch(START);
    expect(Object.isFrozen(manager.snapshot)).toBe(true);
    expect(Object.isFrozen(changes[0])).toBe(true);
    expect(() => {
      (manager.snapshot as { state: GameState }).state = GameState.PLAYING;
    }).toThrow(TypeError);
    expect(manager.snapshot.state).toBe(GameState.INSTRUCTIONS);
  });

  it('leaves earlier snapshots as they were', () => {
    const { manager } = managerAt([]);
    const history: GameStateSnapshot[] = [manager.snapshot];
    for (const event of [START, BEGIN, PAUSE, SAMPLE_EVENTS.RESUME]) {
      manager.dispatch(event);
      history.push(manager.snapshot);
    }
    expect(history.map((entry) => entry.state)).toEqual([
      GameState.MAIN_MENU,
      GameState.INSTRUCTIONS,
      GameState.PLAYING,
      GameState.PAUSED,
      GameState.PLAYING,
    ]);
    expect(new Set(history).size).toBe(history.length);
  });
});

describe('GameStateManager: events dispatched from a listener', () => {
  it('take effect at once but are announced in order', () => {
    const manager = new GameStateManager();
    const heardByFirst: string[] = [];
    const heardBySecond: string[] = [];
    let answerInside: boolean | null = null;
    let stateInside: GameState | null = null;

    manager.changed.connect((change) => {
      heardByFirst.push(`${change.from}>${change.to}`);
      if (change.event.type === 'START_GAME') {
        answerInside = manager.dispatch({ type: 'ABORT', message: 'Could not load.' });
        stateInside = manager.snapshot.state;
      }
    });
    const snapshotStates: GameState[] = [];
    manager.changed.connect((change) => {
      heardBySecond.push(`${change.from}>${change.to}`);
      snapshotStates.push(change.snapshot.state);
    });

    expect(manager.dispatch(START)).toBe(true);

    expect(answerInside).toBe(true);
    expect(stateInside).toBe(GameState.MAIN_MENU);
    expect(manager.snapshot.state).toBe(GameState.MAIN_MENU);
    const inOrder = ['MAIN_MENU>INSTRUCTIONS', 'INSTRUCTIONS>MAIN_MENU'];
    expect(heardByFirst).toEqual(inOrder);
    expect(heardBySecond).toEqual(inOrder);
    // The snapshot that comes with a change shows the state at that moment, not the latest.
    expect(snapshotStates).toEqual([GameState.INSTRUCTIONS, GameState.MAIN_MENU]);
  });

  it('announces a refusal from a listener after the change that caused it', () => {
    const manager = new GameStateManager();
    const heard: string[] = [];
    manager.changed.connect((change) => {
      if (change.to === GameState.INSTRUCTIONS) manager.dispatch({ type: 'RESUME' });
    });
    manager.changed.connect((change) => heard.push(`changed ${change.to}`));
    manager.rejected.connect((rejection) => heard.push(`rejected ${rejection.event.type}`));

    manager.dispatch(START);
    expect(heard).toEqual(['changed INSTRUCTIONS', 'rejected RESUME']);
  });

  it('keeps working after a listener threw', () => {
    const manager = new GameStateManager();
    const heard: GameState[] = [];
    manager.changed.connect(() => {
      throw new Error('listener bug');
    });
    manager.changed.connect((change) => heard.push(change.to));

    // The signal reports the error of the first listener on the console.
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(manager.dispatch(START)).toBe(true);
    expect(manager.dispatch(BEGIN)).toBe(true);
    expect(heard).toEqual([GameState.INSTRUCTIONS, GameState.PLAYING]);
    expect(errorLog).toHaveBeenCalledTimes(2);
  });
});

describe('transition (the pure function)', () => {
  it('returns null for an event that is not allowed and changes nothing', () => {
    const copy = { ...INITIAL_SNAPSHOT };
    expect(transition(INITIAL_SNAPSHOT, { type: 'PAUSE' })).toBeNull();
    expect(INITIAL_SNAPSHOT).toEqual(copy);
  });

  it('gives the same answer for the same input', () => {
    const first = transition(INITIAL_SNAPSHOT, START);
    const second = transition(INITIAL_SNAPSHOT, START);
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
  });
});
