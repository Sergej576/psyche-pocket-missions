/**
 * A complete in-memory fake of the services the presentation layer talks to, for
 * the UI gallery and for unit tests of screens.
 *
 * Nothing here is saved, no game is loaded and no sound is played. The fakes obey
 * the same contracts as the real services (src/logic/api.ts), and add a `mock`
 * object with handles that stories use to put the fakes into a certain situation:
 *
 *     const mocks = createMockServices();
 *     mocks.mock.setRecord('laser-link', { plays: 3, medal: 'gold', bestScore: 910 });
 *     mocks.mock.session.setResource('xenon', 12);
 */

import { createSpacecraftDiagram } from '@/content/art';
import { GAME_IDS, type GameId } from '@/content/model';
import type { AppContent } from '@/content/ui';
import { createNullAudio } from '@/engine/audio-null';
import { Signal } from '@/engine/signal';
import {
  type AppServices,
  type GameEvent,
  type GameEventType,
  type GameRecord,
  type GameSettings,
  GameState,
  type GameStateManagerApi,
  type GameStateSnapshot,
  type GameSurface,
  type Insets,
  type ResourceDef,
  type ResourceLevel,
  type ResourceState,
  type SaveApi,
  type SessionControllerApi,
  type SessionOutcome,
  type SessionStatus,
  type SessionView,
  type SettingKey,
  type SettingResult,
  type Settings,
  type SettingsApi,
  type StateChange,
  type ToastTone,
} from '@/logic/api';
import { createMockAmbient, MOCK_CARD_ART } from './mock-art';
import { createMockContent, type MockContentOptions } from './mock-content';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** One gallery page. It mounts something into `root`, using the mock services. */
export type Story = (root: HTMLElement, mocks: MockServices) => void;

/** A story file exports its stories under this name: `export const stories: StoryMap = { ... }`. */
export type StoryMap = Readonly<Record<string, Story>>;

/** The fake session with handles to drive it. */
export interface MockSession {
  /** The read-only view the HUD receives (also `services.sessions.current`). */
  readonly view: SessionView;
  setResource(id: string, value: number): void;
  setProgress(fraction: number): void;
  setScore(score: number): void;
  setElapsed(seconds: number): void;
  setObjective(text: string): void;
  milestone(text: string): void;
  toast(text: string, tone?: ToastTone): void;
  raiseTopic(topicId: string, blocking?: boolean): void;
  rejectAction(text?: string): void;
  /** Replaces the meters, as a game does in create(). */
  defineResources(resources: readonly ResourceDef[]): void;
}

/** Handles for stories. */
export interface MockControls {
  /** Overwrites parts of the save record of one game and emits `save.changed`. */
  setRecord(gameId: GameId, record: Partial<GameRecord>): void;
  /** Pretends that the browser does (true) or does not (false) allow saving. */
  setPersistent(persistent: boolean): void;
  /** Marks topics as seen in the Mission Log. */
  setTopicsSeen(topicIds: readonly string[]): void;
  /** Jumps straight to a state, without the transition rules (for stories that start mid-game). */
  setState(snapshot: Partial<GameStateSnapshot>): void;
  /** Changes what `services.sessions.status` reports. */
  setSessionStatus(status: SessionStatus): void;
  readonly session: MockSession;
  /** The surface the game screen attached, or null. */
  readonly surface: GameSurface | null;
  /** The insets the game screen reported last. */
  readonly insets: Readonly<Insets>;
  /** A finished session to show on the outcome screen. */
  outcome(gameId: GameId, result: 'success' | 'failure'): SessionOutcome;
}

export interface MockServices extends AppServices<AppContent> {
  readonly mock: MockControls;
}

export interface MockOptions extends MockContentOptions {
  /** Settings that differ from the defaults. */
  settings?: Partial<Settings>;
  /** Whether the fake browser allows saving. Default true. */
  persistent?: boolean;
}

// ---------------------------------------------------------------------------
// State machine (permissive: it accepts every event that has a sensible target)
// ---------------------------------------------------------------------------

const GAME_STATES: readonly GameState[] = [
  GameState.INSTRUCTIONS,
  GameState.PLAYING,
  GameState.PAUSED,
  GameState.OUTCOME,
];

interface FakeState extends GameStateManagerApi {
  set(snapshot: Partial<GameStateSnapshot>): void;
}

function createFakeState(): FakeState {
  const changed = new Signal<StateChange>();
  const rejected = new Signal<{ state: GameState; event: GameEvent }>();
  let snapshot: GameStateSnapshot = {
    state: GameState.MAIN_MENU,
    gameId: null,
    sessionSerial: 0,
    instructionsMode: 'briefing',
    settingsReturnTo: GameState.MAIN_MENU,
    libraryTab: 'spacecraft',
    outcome: null,
    notice: null,
  };

  /** The snapshot an event leads to, or null when there is nowhere for it to go. */
  const next = (event: GameEvent): GameStateSnapshot | null => {
    const base: GameStateSnapshot = { ...snapshot, notice: null };
    switch (event.type) {
      case 'START_GAME':
        return {
          ...base,
          state: GameState.INSTRUCTIONS,
          gameId: event.gameId,
          sessionSerial: snapshot.sessionSerial + 1,
          instructionsMode: 'briefing',
          outcome: null,
        };
      case 'RESTART':
        return {
          ...base,
          state: GameState.INSTRUCTIONS,
          sessionSerial: snapshot.sessionSerial + 1,
          instructionsMode: 'briefing',
          outcome: null,
        };
      case 'BEGIN_PLAY':
      case 'RESUME':
        return { ...base, state: GameState.PLAYING };
      case 'PAUSE':
        return { ...base, state: GameState.PAUSED };
      case 'OPEN_SETTINGS':
        return {
          ...base,
          state: GameState.SETTINGS,
          settingsReturnTo:
            snapshot.state === GameState.PAUSED ? GameState.PAUSED : GameState.MAIN_MENU,
        };
      case 'OPEN_INSTRUCTIONS':
        return { ...base, state: GameState.INSTRUCTIONS, instructionsMode: 'review' };
      case 'OPEN_LIBRARY':
        return { ...base, state: GameState.LIBRARY, libraryTab: event.tab ?? 'spacecraft' };
      case 'BACK':
        if (snapshot.state === GameState.SETTINGS) {
          return { ...base, state: snapshot.settingsReturnTo };
        }
        if (snapshot.state === GameState.LIBRARY) {
          return { ...base, state: GameState.MAIN_MENU };
        }
        if (snapshot.state === GameState.INSTRUCTIONS) {
          return snapshot.instructionsMode === 'review'
            ? { ...base, state: GameState.PAUSED }
            : { ...base, state: GameState.MAIN_MENU, gameId: null };
        }
        return null;
      case 'EXIT_TO_MENU':
        return { ...base, state: GameState.MAIN_MENU, gameId: null, outcome: null };
      case 'SESSION_ENDED':
        return { ...base, state: GameState.OUTCOME, outcome: event.outcome };
      case 'ABORT':
        if (GAME_STATES.indexOf(snapshot.state) === -1) return null;
        return {
          ...base,
          state: GameState.MAIN_MENU,
          gameId: null,
          outcome: null,
          notice: event.message,
        };
    }
  };

  return {
    get snapshot(): GameStateSnapshot {
      return snapshot;
    },
    changed,
    rejected,
    can(type: GameEventType): boolean {
      if (type === 'ABORT') return GAME_STATES.indexOf(snapshot.state) !== -1;
      if (type !== 'BACK') return true;
      return (
        snapshot.state === GameState.SETTINGS ||
        snapshot.state === GameState.LIBRARY ||
        snapshot.state === GameState.INSTRUCTIONS
      );
    },
    dispatch(event: GameEvent): boolean {
      const target = next(event);
      if (target === null) {
        rejected.emit({ state: snapshot.state, event });
        return false;
      }
      const from = snapshot.state;
      snapshot = target;
      changed.emit({ from, to: target.state, event, snapshot: target });
      return true;
    },
    set(partial: Partial<GameStateSnapshot>): void {
      const from = snapshot.state;
      snapshot = { ...snapshot, ...partial };
      // Any event will do: listeners look at the snapshot, not at the event.
      changed.emit({ from, to: snapshot.state, event: { type: 'BACK' }, snapshot });
    },
  };
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const DEFAULT_SETTINGS: Readonly<Settings> = {
  masterVolume: 80,
  musicVolume: 60,
  sfxVolume: 80,
  brightness: 100,
  quality: 'auto',
  reducedMotion: 'system',
  highContrast: false,
  largeText: false,
  relaxedPace: false,
  haptics: true,
  showFps: false,
};

function systemPrefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function createFakeSettings(overrides: Partial<Settings>): SettingsApi {
  const changed = new Signal<{ key: SettingKey; values: Readonly<Settings> }>();
  let values: Settings = { ...DEFAULT_SETTINGS, ...overrides };

  // "Live": games and screens read these every time, so they are getters.
  const game: GameSettings = {
    get quality(): 'low' | 'high' {
      return values.quality === 'low' ? 'low' : 'high';
    },
    get reducedMotion(): boolean {
      if (values.reducedMotion === 'system') return systemPrefersReducedMotion();
      return values.reducedMotion === 'on';
    },
    get highContrast(): boolean {
      return values.highContrast;
    },
    get relaxedPace(): boolean {
      return values.relaxedPace;
    },
  };

  return {
    get values(): Readonly<Settings> {
      return values;
    },
    defaults: DEFAULT_SETTINGS,
    set<K extends SettingKey>(key: K, value: Settings[K]): SettingResult {
      if (typeof value !== typeof DEFAULT_SETTINGS[key]) {
        return { ok: false, reason: `The mock refuses this value for "${key}".` };
      }
      values = { ...values, [key]: value };
      changed.emit({ key, values });
      return { ok: true };
    },
    resetToDefaults(): void {
      values = { ...DEFAULT_SETTINGS };
      for (const key of Object.keys(values) as SettingKey[]) changed.emit({ key, values });
    },
    changed,
    game,
  };
}

// ---------------------------------------------------------------------------
// Save data
// ---------------------------------------------------------------------------

function emptyRecord(): GameRecord {
  return {
    plays: 0,
    wins: 0,
    bestScore: null,
    bestSeconds: null,
    medal: null,
    briefingSeen: false,
  };
}

interface FakeSave extends SaveApi {
  setRecord(gameId: GameId, record: Partial<GameRecord>): void;
  setPersistent(persistent: boolean): void;
  setTopicsSeen(topicIds: readonly string[]): void;
}

function createFakeSave(startPersistent: boolean): FakeSave {
  const changed = new Signal<void>();
  const records = new Map<GameId, GameRecord>();
  let persistent = startPersistent;
  let topicsSeen: string[] = [];

  const recordOf = (gameId: GameId): GameRecord => {
    let record = records.get(gameId);
    if (record === undefined) {
      record = emptyRecord();
      records.set(gameId, record);
    }
    return record;
  };

  return {
    get persistent(): boolean {
      return persistent;
    },
    record: recordOf,
    recordOutcome(outcome: SessionOutcome): Readonly<GameRecord> {
      const record = recordOf(outcome.gameId);
      record.plays += 1;
      if (outcome.result === 'success') {
        record.wins += 1;
        record.bestScore = Math.max(record.bestScore ?? 0, outcome.score);
        record.bestSeconds = Math.min(record.bestSeconds ?? Infinity, outcome.elapsedSeconds);
        record.medal = outcome.medal ?? record.medal;
      }
      changed.emit();
      return record;
    },
    markBriefingSeen(gameId: GameId): void {
      recordOf(gameId).briefingSeen = true;
      changed.emit();
    },
    get topicsSeen(): readonly string[] {
      return topicsSeen;
    },
    markTopicSeen(topicId: string): void {
      if (topicsSeen.indexOf(topicId) !== -1) return;
      topicsSeen = [...topicsSeen, topicId];
      changed.emit();
    },
    resetProgress(): void {
      records.clear();
      topicsSeen = [];
      changed.emit();
    },
    changed,
    setRecord(gameId: GameId, record: Partial<GameRecord>): void {
      Object.assign(recordOf(gameId), record);
      changed.emit();
    },
    setPersistent(next: boolean): void {
      persistent = next;
      changed.emit();
    },
    setTopicsSeen(topicIds: readonly string[]): void {
      topicsSeen = [...topicIds];
      changed.emit();
    },
  };
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

/** The meters of the fake session: one of every display kind, at different levels. */
const DEFAULT_RESOURCES: readonly ResourceDef[] = [
  { id: 'power', label: 'Power', icon: 'power', max: 100, initial: 72, unit: '%', warnBelow: 0.3 },
  {
    id: 'xenon',
    label: 'Xenon',
    icon: 'xenon',
    max: 1085,
    initial: 310,
    unit: 'kg',
    warnBelow: 0.3,
    criticalBelow: 0.12,
    failWhenEmpty: 'xenon-empty',
  },
  {
    id: 'heat',
    label: 'Heat',
    icon: 'temperature',
    max: 100,
    initial: 54,
    unit: '%',
    warnBelow: 0.25,
  },
];

function levelOf(def: ResourceDef, value: number): ResourceLevel {
  if (value <= 0) return 'empty';
  const fraction = value / def.max;
  if (def.criticalBelow !== undefined && fraction < def.criticalBelow) return 'critical';
  if (def.warnBelow !== undefined && fraction < def.warnBelow) return 'low';
  return 'ok';
}

function createFakeSession(): MockSession {
  const resourcesDefined = new Signal<readonly ResourceState[]>();
  const resourceChanged = new Signal<ResourceState>();
  const warning = new Signal<{ resource: ResourceState; level: 'low' | 'critical' }>();
  const progressChanged = new Signal<number>();
  const scoreChanged = new Signal<number>();
  const objectiveChanged = new Signal<string>();
  const clock = new Signal<number>();
  const milestoneReached = new Signal<string>();
  const toastRequested = new Signal<{ text: string; tone: ToastTone }>();
  const topicRaised = new Signal<{ topicId: string; blocking: boolean }>();
  const actionRejected = new Signal<string | undefined>();

  let resources: ResourceState[] = [];
  let progress = 0.42;
  let score = 620;
  let elapsed = 95;
  let objective = 'Reach asteroid Psyche';

  const define = (defs: readonly ResourceDef[]): void => {
    resources = defs.map((def) => ({ def, value: def.initial, level: levelOf(def, def.initial) }));
    resourcesDefined.emit(resources);
  };
  define(DEFAULT_RESOURCES);

  const view: SessionView = {
    gameId: 'cruise-control',
    seed: 20231013,
    get resources(): readonly ResourceState[] {
      return resources;
    },
    get progress(): number {
      return progress;
    },
    get score(): number {
      return score;
    },
    get elapsed(): number {
      return elapsed;
    },
    get objective(): string {
      return objective;
    },
    ended: false,
    resourcesDefined,
    resourceChanged,
    warning,
    progressChanged,
    scoreChanged,
    objectiveChanged,
    clock,
    milestoneReached,
    toastRequested,
    topicRaised,
    actionRejected,
  };

  return {
    view,
    defineResources: define,
    setResource(id: string, value: number): void {
      const index = resources.findIndex((resource) => resource.def.id === id);
      const previous = resources[index];
      if (previous === undefined) return;
      const clamped = Math.min(previous.def.max, Math.max(0, value));
      const state: ResourceState = {
        def: previous.def,
        value: clamped,
        level: levelOf(previous.def, clamped),
      };
      resources = resources.slice();
      resources[index] = state;
      resourceChanged.emit(state);
      if (state.level !== previous.level && (state.level === 'low' || state.level === 'critical')) {
        warning.emit({ resource: state, level: state.level });
      }
    },
    setProgress(fraction: number): void {
      progress = Math.min(1, Math.max(0, fraction));
      progressChanged.emit(progress);
    },
    setScore(value: number): void {
      score = value;
      scoreChanged.emit(score);
    },
    setElapsed(seconds: number): void {
      elapsed = seconds;
      clock.emit(elapsed);
    },
    setObjective(text: string): void {
      objective = text;
      objectiveChanged.emit(objective);
    },
    milestone: (text) => milestoneReached.emit(text),
    toast: (text, tone = 'info') => toastRequested.emit({ text, tone }),
    raiseTopic: (topicId, blocking = false) => topicRaised.emit({ topicId, blocking }),
    rejectAction: (text) => actionRejected.emit(text),
  };
}

interface FakeSessions extends SessionControllerApi {
  setStatus(status: SessionStatus): void;
  readonly surface: GameSurface | null;
  readonly insets: Readonly<Insets>;
}

function createFakeSessions(session: MockSession): FakeSessions {
  const statusChanged = new Signal<SessionStatus>();
  const currentChanged = new Signal<SessionView | null>();
  let status: SessionStatus = 'ready';
  let surface: GameSurface | null = null;
  let insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

  return {
    attachSurface(next: GameSurface | null): void {
      surface = next;
    },
    setInsets(next: Insets): void {
      insets = { ...next };
    },
    get status(): SessionStatus {
      return status;
    },
    statusChanged,
    current: session.view,
    currentChanged,
    illustrations: null,
    holdForModal(): void {
      // The fake has no simulation to freeze.
    },
    stats: { fps: 60, averageFps: 59.4, worstFrameMs: 21 },
    setStatus(next: SessionStatus): void {
      status = next;
      statusChanged.emit(status);
    },
    get surface(): GameSurface | null {
      return surface;
    },
    get insets(): Readonly<Insets> {
      return insets;
    },
  };
}

// ---------------------------------------------------------------------------
// The bundle
// ---------------------------------------------------------------------------

/**
 * Reads mock options from the page address, so that every story can be looked at
 * under each setting without a story of its own:
 *
 *   &contrast=high   high-contrast setting on
 *   &text=large      large-text setting on
 *   &motion=reduced  reduced motion on (or `full` to force it off)
 *   &brightness=70   brightness in percent (60 to 140)
 *   &storage=off     the browser refuses to save
 *   &long=1          longest allowed titles and taglines on the mission cards
 */
export function mockOptionsFromUrl(search: string = window.location.search): MockOptions {
  const params = new URLSearchParams(search);
  const settings: Partial<Settings> = {};
  if (params.get('contrast') === 'high') settings.highContrast = true;
  if (params.get('text') === 'large') settings.largeText = true;
  if (params.get('motion') === 'reduced') settings.reducedMotion = 'on';
  if (params.get('motion') === 'full') settings.reducedMotion = 'off';
  const brightness = Number(params.get('brightness'));
  if (brightness >= 60 && brightness <= 140) settings.brightness = brightness;
  return {
    settings,
    persistent: params.get('storage') !== 'off',
    longText: params.get('long') === '1',
  };
}

/** Creates a fresh set of fake services. */
export function createMockServices(options: MockOptions = {}): MockServices {
  const content = createMockContent(options);
  const state = createFakeState();
  const settings = createFakeSettings(options.settings ?? {});
  const save = createFakeSave(options.persistent ?? true);
  const session = createFakeSession();
  const sessions = createFakeSessions(session);

  const outcome = (gameId: GameId, result: 'success' | 'failure'): SessionOutcome => ({
    gameId,
    result,
    reasonId: 'default',
    elapsedSeconds: 187,
    progress: result === 'success' ? 1 : 0.64,
    score: result === 'success' ? 940 : 410,
    medal: result === 'success' ? 'silver' : null,
    stats: [
      { label: 'Xenon left', value: '212 kg' },
      { label: 'Lowest power', value: '18%' },
      { label: 'Facts found', value: '2 of 3' },
    ],
    topics: Object.keys(content.games[gameId].topics),
    newBest: result === 'success',
    previousBest: 720,
    seed: session.view.seed,
  });

  return {
    state,
    settings,
    save,
    sessions,
    audio: createNullAudio(),
    haptics: {
      pulse(): void {
        // No vibration in the gallery.
      },
    },
    content,
    cardArt: MOCK_CARD_ART,
    ambient: createMockAmbient(),
    spacecraft: createSpacecraftDiagram(),
    mock: {
      setRecord: save.setRecord,
      setPersistent: save.setPersistent,
      setTopicsSeen: save.setTopicsSeen,
      setState: state.set,
      setSessionStatus: sessions.setStatus,
      session,
      get surface(): GameSurface | null {
        return sessions.surface;
      },
      get insets(): Readonly<Insets> {
        return sessions.insets;
      },
      outcome,
    },
  };
}

/** Save records of a player who has been here before: two medals, one loss, one game untouched. */
export function applyReturningPlayer(mocks: MockServices): void {
  const [first, second, third] = GAME_IDS;
  mocks.mock.setRecord(first, {
    plays: 6,
    wins: 4,
    bestScore: 1240,
    bestSeconds: 204,
    medal: 'gold',
    briefingSeen: true,
  });
  mocks.mock.setRecord(second, {
    plays: 3,
    wins: 2,
    bestScore: 640,
    bestSeconds: 131,
    medal: 'silver',
    briefingSeen: true,
  });
  mocks.mock.setRecord(third, { plays: 2, wins: 0, briefingSeen: true });
  mocks.mock.setTopicsSeen(['core.metal-rich', 'core.launch', 'cruise-control.sunlight']);
}
