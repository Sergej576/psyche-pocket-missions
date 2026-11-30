/**
 * GAME LOGIC LAYER — public contracts.
 *
 * These interfaces are the seams between the three things that are built
 * separately: the shared logic services (state machine, settings, save data,
 * session controller), the four mini-games, and the presentation layer.
 *
 * Communication rule from the design report: calls go down, signals go up.
 *   - The presentation layer CALLS these services and LISTENS to their signals.
 *   - A mini-game CALLS the SessionApi it is given and never knows which screens exist.
 *   - Logic never imports from src/ui.
 */

import type { GameId, Medal, SpacecraftDiagram } from '@/content/model';
import type {
  AudioEngine,
  Haptics,
  LoopStats,
  PointerSample,
  ReadonlySignal,
  Rng,
  Unsubscribe,
  Viewport,
} from '@/engine/api';

// ===========================================================================
// 1. Game state machine (report section 6.1.3)
// ===========================================================================

export const GameState = {
  /** Hub with the four mission cards. */
  MAIN_MENU: 'MAIN_MENU',
  /** Briefing shown before every session (UFR-09, SFR-14); also reviewable from pause. */
  INSTRUCTIONS: 'INSTRUCTIONS',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  SETTINGS: 'SETTINGS',
  OUTCOME: 'OUTCOME',
  /** Mission Library: spacecraft explorer, mission log and credits (added for the four-game hub). */
  LIBRARY: 'LIBRARY',
} as const;
export type GameState = (typeof GameState)[keyof typeof GameState];

export type LibraryTab = 'spacecraft' | 'log' | 'about';

/**
 * Everything that can ask the state machine to change state. Events that are not
 * allowed in the current state are rejected and change nothing (SNFR-09).
 *
 * Allowed transitions:
 *   MAIN_MENU    --START_GAME-->        INSTRUCTIONS (briefing; a fresh session is created)
 *   MAIN_MENU    --OPEN_SETTINGS-->     SETTINGS      (BACK returns to MAIN_MENU)
 *   MAIN_MENU    --OPEN_LIBRARY-->      LIBRARY       (BACK returns to MAIN_MENU)
 *   INSTRUCTIONS --BEGIN_PLAY-->        PLAYING       (briefing mode only)
 *   INSTRUCTIONS --BACK-->              MAIN_MENU     (briefing mode) or PAUSED (review mode)
 *   PLAYING      --PAUSE-->             PAUSED
 *   PLAYING      --SESSION_ENDED-->     OUTCOME
 *   PAUSED       --RESUME-->            PLAYING
 *   PAUSED       --OPEN_SETTINGS-->     SETTINGS      (BACK returns to PAUSED)
 *   PAUSED       --OPEN_INSTRUCTIONS--> INSTRUCTIONS  (review mode; BACK returns to PAUSED)
 *   PAUSED       --RESTART-->           INSTRUCTIONS  (briefing; a fresh session is created)
 *   PAUSED       --EXIT_TO_MENU-->      MAIN_MENU
 *   OUTCOME      --RESTART-->           INSTRUCTIONS  (briefing; a fresh session is created)
 *   OUTCOME      --EXIT_TO_MENU-->      MAIN_MENU
 *   INSTRUCTIONS | PLAYING | PAUSED | OUTCOME --ABORT--> MAIN_MENU (unrecoverable error)
 */
export type GameEvent =
  | { type: 'START_GAME'; gameId: GameId }
  | { type: 'BEGIN_PLAY' }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'OPEN_SETTINGS' }
  | { type: 'OPEN_INSTRUCTIONS' }
  | { type: 'OPEN_LIBRARY'; tab?: LibraryTab }
  | { type: 'BACK' }
  | { type: 'RESTART' }
  | { type: 'EXIT_TO_MENU' }
  | { type: 'SESSION_ENDED'; outcome: SessionOutcome }
  | { type: 'ABORT'; message: string };

export type GameEventType = GameEvent['type'];

export interface GameStateSnapshot {
  readonly state: GameState;
  /** The selected mini-game; null in MAIN_MENU, LIBRARY and menu-level SETTINGS. */
  readonly gameId: GameId | null;
  /** Counts sessions since the app started; changes whenever a fresh session must be created. */
  readonly sessionSerial: number;
  /** 'briefing' = before a new session; 'review' = opened from the pause menu. */
  readonly instructionsMode: 'briefing' | 'review';
  /** Where BACK leads from SETTINGS (MAIN_MENU or PAUSED). */
  readonly settingsReturnTo: GameState;
  readonly libraryTab: LibraryTab;
  /** Result of the finished session; only set in OUTCOME. */
  readonly outcome: SessionOutcome | null;
  /** Message to show after an ABORT; cleared by the next transition. */
  readonly notice: string | null;
}

export interface StateChange {
  readonly from: GameState;
  readonly to: GameState;
  readonly event: GameEvent;
  readonly snapshot: GameStateSnapshot;
}

export interface GameStateManagerApi {
  readonly snapshot: GameStateSnapshot;
  /** Emitted after every accepted transition. */
  readonly changed: ReadonlySignal<StateChange>;
  /** Emitted when an event is refused because it is not allowed in the current state. */
  readonly rejected: ReadonlySignal<{ state: GameState; event: GameEvent }>;
  /** True if an event of this type would be accepted right now. */
  can(type: GameEventType): boolean;
  /** Returns true when the transition happened, false when it was rejected. */
  dispatch(event: GameEvent): boolean;
}

// ===========================================================================
// 2. Settings (UC-008, SFR-12) and save data
// ===========================================================================

export interface Settings {
  /** 0..100 in steps of 5. */
  masterVolume: number;
  /** 0..100 in steps of 5. */
  musicVolume: number;
  /** 0..100 in steps of 5. */
  sfxVolume: number;
  /** Screen brightness in percent, 60..140 in steps of 5. */
  brightness: number;
  /** 'auto' picks low or high from the device and measured frame rate. */
  quality: 'auto' | 'low' | 'high';
  /** 'system' follows the device's reduce-motion preference. */
  reducedMotion: 'system' | 'on' | 'off';
  highContrast: boolean;
  largeText: boolean;
  /** Slower action and more generous time limits in the reflex-based games. */
  relaxedPace: boolean;
  haptics: boolean;
  showFps: boolean;
}

export type SettingKey = keyof Settings;

export type SettingResult = { ok: true } | { ok: false; reason: string };

export interface SettingsApi {
  /** Current values (a frozen copy). */
  readonly values: Readonly<Settings>;
  readonly defaults: Readonly<Settings>;
  /**
   * Validates and applies one setting. Unsupported values are refused and the
   * previous value is kept (UC-008 extension 4a).
   */
  set<K extends SettingKey>(key: K, value: Settings[K]): SettingResult;
  resetToDefaults(): void;
  readonly changed: ReadonlySignal<{ key: SettingKey; values: Readonly<Settings> }>;
  /** Settings as mini-games see them, with 'auto' and 'system' already resolved. */
  readonly game: Readonly<GameSettings>;
}

/** The subset of settings a mini-game reacts to. This object is live: read it every frame. */
export interface GameSettings {
  readonly quality: 'low' | 'high';
  readonly reducedMotion: boolean;
  readonly highContrast: boolean;
  readonly relaxedPace: boolean;
}

/** What is remembered about one mini-game between visits. */
export interface GameRecord {
  plays: number;
  wins: number;
  bestScore: number | null;
  /** Fastest successful session in seconds. */
  bestSeconds: number | null;
  medal: Medal | null;
  /** True once the player has gone through the whole briefing (or started a mission from it). */
  briefingSeen: boolean;
}

export interface SaveApi {
  /** False when the browser blocks storage (e.g. inside the portal iframe on Safari). */
  readonly persistent: boolean;
  record(gameId: GameId): Readonly<GameRecord>;
  /** Stores the result of a finished session and returns the updated record. */
  recordOutcome(outcome: SessionOutcome): Readonly<GameRecord>;
  markBriefingSeen(gameId: GameId): void;
  /** Topic ids the player has encountered (unlocked in the Mission Log). */
  readonly topicsSeen: readonly string[];
  markTopicSeen(topicId: string): void;
  /** Erases progress (records and topics) but keeps settings. */
  resetProgress(): void;
  readonly changed: ReadonlySignal<void>;
}

// ===========================================================================
// 3. Mini-game contract
// ===========================================================================

/** Small looping drawing used for hub cards and "how to play" steps. Draws into (0,0)-(width,height). */
export type Illustration = (
  g: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeSeconds: number,
) => void;

/** Default export of src/games/<id>/index.ts. */
export interface MiniGameModule {
  readonly id: GameId;
  /** Builds a fresh session. Must not start audio loops or timers before start() is called. */
  create(context: GameContext): MiniGame;
  /** Illustrations for the briefing, keyed by HowToStep.art. */
  readonly illustrations?: Readonly<Record<string, Illustration>>;
}

export interface RenderFrame {
  /** Interpolation factor between the last two simulation steps, 0 <= alpha < 1. */
  readonly alpha: number;
  /** Seconds of rendering time since the session was created (keeps running during the briefing, stops while paused). For cosmetic animation only. */
  readonly time: number;
  /** Seconds since the previous rendered frame (cosmetic animation only). */
  readonly dt: number;
}

export interface MiniGame {
  /**
   * Active play begins (the player left the briefing). Before this is called the
   * game must already be able to render its initial state (SFR-01).
   */
  start(): void;
  /**
   * Advance the simulation by exactly dt seconds (always FIXED_DT). Not called
   * while paused, during the briefing, or while a blocking info panel is open.
   * Keeps being called for a short outro after the session ended.
   */
  update(dt: number): void;
  /** Draw the current state. May be called without update (briefing preview, paused, resize). */
  render(frame: RenderFrame): void;
  /** The drawable area changed. Also called once before the first render. */
  resize(view: Viewport): void;
  /** Optional hooks around pausing (e.g. to silence audio loops). */
  onPause?(): void;
  onResume?(): void;
  /**
   * Test-only: let a built-in bot play towards a win or a loss. Only called
   * through the test hooks, which do not exist in production builds.
   */
  debugAutoplay?(policy: 'win' | 'lose'): void;
  /** Remove listeners, DOM nodes and audio loops created by the game. */
  destroy(): void;
}

export interface GameContext {
  readonly gameId: GameId;
  /** Seed of this session. Same seed + same inputs = same session (SNFR-08). */
  readonly seed: number;
  /** Gameplay randomness. Use ONLY this for anything that affects the rules. */
  readonly rng: Rng;
  /** Cosmetic randomness (particles, twinkles); never affects the rules. */
  readonly fxRng: Rng;
  readonly canvas: HTMLCanvasElement;
  /** 2D context, already scaled so that 1 unit = 1 CSS pixel. */
  readonly g: CanvasRenderingContext2D;
  /** Current drawable area (updated before every resize() call). */
  readonly view: Viewport;
  /**
   * Bottom control deck. The game may append its own controls here; the height
   * follows the content and view.safe shrinks accordingly.
   */
  readonly panel: HTMLElement;
  /**
   * Free layer above the canvas and below the HUD dialogs, sized like the canvas,
   * for banners or labels that should be real text. It ignores pointer input
   * except on elements where the game sets pointer-events: auto.
   */
  readonly overlay: HTMLElement;
  readonly input: GameInput;
  readonly audio: AudioEngine;
  readonly haptics: Haptics;
  /** Live object: read it when needed rather than copying it. */
  readonly settings: Readonly<GameSettings>;
  readonly session: SessionApi;
  /** True when the player has never finished the briefing of this game before (show extra hints). */
  readonly firstPlay: boolean;
  /** Best result so far, for "beat your best" displays. */
  readonly record: Readonly<GameRecord>;
}

// ---------------------------------------------------------------------------
// Input as mini-games see it (report: Input Handler, SFR-02, SNFR-09)
// ---------------------------------------------------------------------------

export interface ActionEvent {
  readonly action: string;
  /** 'press' and 'release' bracket a hold; 'change' carries a new analog value. */
  readonly phase: 'press' | 'release' | 'change';
  /** 0..1 for analog controls, otherwise 1 on press and 0 on release. */
  readonly value: number;
}

/**
 * All player input reaches a mini-game through this object, which only delivers
 * events while the session is actively being played. While paused, during the
 * briefing and after the session ended, input is discarded, and when play is
 * interrupted every held action and pointer is released (SNFR-09).
 */
export interface GameInput {
  /** True only while input is being delivered. */
  readonly enabled: boolean;
  /** Touch/mouse/pen on the playfield canvas, in CSS px relative to the canvas. */
  readonly pointerDown: ReadonlySignal<PointerSample>;
  readonly pointerMove: ReadonlySignal<PointerSample>;
  /** Also emitted with cancelled = true when a gesture is interrupted. */
  readonly pointerUp: ReadonlySignal<PointerSample>;
  /** Pointers that are currently down. */
  readonly pointers: ReadonlyMap<number, PointerSample>;

  /** Listen to a named action, whatever device produced it. */
  onAction(action: string, handler: (event: ActionEvent) => void): Unsubscribe;
  /** True while a hold-type action is pressed. */
  isHeld(action: string): boolean;
  /** Map keyboard keys (KeyboardEvent.code values) to actions, e.g. { 'thrust-left': ['ArrowLeft', 'KeyA'] }. */
  bindKeys(bindings: Readonly<Record<string, readonly string[]>>): void;

  /**
   * Entry points for the game's own DOM controls, so that buttons obey the same
   * gating as everything else. Use the ui kit helpers, which call these for you.
   */
  press(action: string): void;
  release(action: string): void;
  /** A momentary action (tap) or an analog change. */
  trigger(action: string, value?: number): void;
}

// ---------------------------------------------------------------------------
// Session services (report: Objective Tracker, SFR-03/05/06/08, SNFR-17)
// ---------------------------------------------------------------------------

/** Icons available for HUD resource meters. */
export type HudIcon =
  | 'power'
  | 'xenon'
  | 'battery'
  | 'temperature'
  | 'data'
  | 'time'
  | 'signal'
  | 'attempts'
  | 'target'
  | 'sun';

/** A resource shown as a meter in the HUD. Low values are bad. */
export interface ResourceDef {
  readonly id: string;
  /** Short label from the game's content strings. */
  readonly label: string;
  readonly icon: HudIcon;
  readonly max: number;
  readonly initial: number;
  /** Unit shown after the number, e.g. "kg". */
  readonly unit?: string;
  /** Digits after the decimal point in the readout (default 0). */
  readonly decimals?: number;
  /** 'pips' suits small whole numbers such as attempts left. Default 'bar'. */
  readonly display?: 'bar' | 'pips';
  /** Fraction of max (0..1) below which a "running low" warning is raised (SNFR-17). */
  readonly warnBelow?: number;
  /** Fraction of max (0..1) below which the urgent warning is raised (UNFR-03). */
  readonly criticalBelow?: number;
  /**
   * When set, the session fails with this reason id the moment the value reaches
   * zero: "the mission fails if a critical resource is completely depleted" (SFR-08).
   */
  readonly failWhenEmpty?: string;
}

export type ToastTone = 'info' | 'good' | 'warn' | 'bad';

export interface StatLine {
  readonly label: string;
  readonly value: string;
}

/** What a mini-game reports when it ends. */
export interface SessionResult {
  readonly score: number;
  /** Up to five lines for the outcome screen, e.g. { label: 'Xenon left', value: '312 kg' }. */
  readonly stats: readonly StatLine[];
  /** Key into the game's content outcomes (success or failure). Defaults to 'default'. */
  readonly reasonId?: string;
  /** Seconds to keep animating before the outcome screen appears (default 1.2, max 4). */
  readonly outroSeconds?: number;
}

/**
 * The only way a mini-game talks to the rest of the app ("signals go up").
 * After the session has ended every call is ignored.
 */
export interface SessionApi {
  /** Declare the HUD meters once, inside create(). */
  defineResources(resources: readonly ResourceDef[]): void;
  /** Update a meter. Values are clamped to 0..max. Warnings and depletion are handled for you. */
  setResource(id: string, value: number): void;
  getResource(id: string): number;

  /** Objective completion as a fraction 0..1, shown as a percentage (SFR-05). */
  setProgress(fraction: number): void;
  readonly progress: number;
  setScore(score: number): void;
  /** Replace the short objective text in the HUD. */
  setObjective(text: string): void;

  /** Celebrate a reached milestone with a distinct visual and audio cue (SNFR-17). */
  milestone(text: string): void;
  /**
   * Teach something: shows the topic as a toast the player can open in the Psyche
   * Info Panel (SFR-04). With blocking = true the panel opens immediately and the
   * simulation waits until it is closed. Unknown ids are ignored.
   */
  psycheEvent(topicId: string, options?: { blocking?: boolean }): void;
  /** Short non-educational message (hints, event notices). */
  toast(text: string, tone?: ToastTone): void;
  /**
   * Standard feedback for an invalid action (unavailable operation): error sound,
   * optional message, no state change (SNFR-09).
   */
  reject(text?: string): void;

  /** End the session successfully. */
  complete(result: SessionResult): void;
  /** End the session as a failure with a reason id from the game's content. */
  fail(reasonId: string, result?: Partial<SessionResult>): void;

  /** Seconds of active play so far; paused time does not count (SFR-06). */
  readonly elapsed: number;
  readonly ended: boolean;
}

/** The result of a finished session, shown on the outcome screen and stored in the save data. */
export interface SessionOutcome {
  readonly gameId: GameId;
  readonly result: 'success' | 'failure';
  /** Key into the game's content outcomes. */
  readonly reasonId: string;
  /** Mission time: seconds of active play (SFR-06). */
  readonly elapsedSeconds: number;
  /** Objective completion 0..1 at the end. */
  readonly progress: number;
  readonly score: number;
  readonly medal: Medal | null;
  readonly stats: readonly StatLine[];
  /** Topics raised during this session, in order, without duplicates. */
  readonly topics: readonly string[];
  readonly newBest: boolean;
  readonly previousBest: number | null;
  readonly seed: number;
}

// ===========================================================================
// 4. What the presentation layer sees of a running session
// ===========================================================================

export type ResourceLevel = 'ok' | 'low' | 'critical' | 'empty';

export interface ResourceState {
  readonly def: ResourceDef;
  readonly value: number;
  readonly level: ResourceLevel;
}

/** Read-only, signal-emitting view of the current session for the HUD. */
export interface SessionView {
  readonly gameId: GameId;
  readonly seed: number;
  readonly resources: readonly ResourceState[];
  readonly progress: number;
  readonly score: number;
  readonly elapsed: number;
  readonly objective: string;
  readonly ended: boolean;

  /** Emitted when the list of meters is (re)defined. */
  readonly resourcesDefined: ReadonlySignal<readonly ResourceState[]>;
  readonly resourceChanged: ReadonlySignal<ResourceState>;
  /** Emitted when a meter crosses into 'low' or 'critical'. */
  readonly warning: ReadonlySignal<{ resource: ResourceState; level: 'low' | 'critical' }>;
  readonly progressChanged: ReadonlySignal<number>;
  readonly scoreChanged: ReadonlySignal<number>;
  readonly objectiveChanged: ReadonlySignal<string>;
  /** Emitted about once per second of play with the elapsed seconds. */
  readonly clock: ReadonlySignal<number>;
  readonly milestoneReached: ReadonlySignal<string>;
  readonly toastRequested: ReadonlySignal<{ text: string; tone: ToastTone }>;
  readonly topicRaised: ReadonlySignal<{ topicId: string; blocking: boolean }>;
  readonly actionRejected: ReadonlySignal<string | undefined>;
}

/** DOM surface of the game screen, provided by the presentation layer. */
export interface GameSurface {
  readonly canvas: HTMLCanvasElement;
  readonly panel: HTMLElement;
  readonly overlay: HTMLElement;
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type SessionStatus = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Owns the lifecycle of mini-game sessions: loads the game module, creates and
 * destroys sessions as the state machine moves, runs the fixed-step loop and
 * pauses it, and gates input.
 */
export interface SessionControllerApi {
  /** Called by the game screen when it mounts (with its DOM) and unmounts (null). */
  attachSurface(surface: GameSurface | null): void;
  /** CSS px of the canvas covered by HUD bars on each side; defines Viewport.safe. */
  setInsets(insets: Insets): void;

  readonly status: SessionStatus;
  readonly statusChanged: ReadonlySignal<SessionStatus>;
  /** The live session for the HUD, or null when none exists. */
  readonly current: SessionView | null;
  readonly currentChanged: ReadonlySignal<SessionView | null>;
  /** Briefing illustrations of the loaded game. */
  readonly illustrations: Readonly<Record<string, Illustration>> | null;

  /**
   * Freeze or unfreeze the simulation without leaving PLAYING, while a blocking
   * dialog (Psyche Info Panel) is open. Input is discarded while held.
   */
  holdForModal(held: boolean): void;
  /** Loop statistics for the optional FPS readout; null when no loop is running. */
  readonly stats: LoopStats | null;
}

// ===========================================================================
// 5. Bundle handed to the presentation layer by the composition root (main.ts)
// ===========================================================================

export interface AppServices<Content> {
  readonly state: GameStateManagerApi;
  readonly settings: SettingsApi;
  readonly save: SaveApi;
  readonly sessions: SessionControllerApi;
  readonly audio: AudioEngine;
  readonly haptics: Haptics;
  /** All text and data the screens display. The presentation layer never imports src/content itself. */
  readonly content: Content;
  /** Card illustrations for the main menu, by game. */
  readonly cardArt: Readonly<Record<GameId, Illustration>>;
  /** Full-stage animated space background for menu screens. */
  readonly ambient: Illustration;
  /** Draws the selectable spacecraft diagram and hit-tests its parts (SFR-11). */
  readonly spacecraft: SpacecraftDiagram;
}

// ===========================================================================
// 6. Test hooks (exist only when the build flag __TEST_HOOKS__ is true)
// ===========================================================================

export interface TestHooks {
  state(): GameStateSnapshot;
  dispatch(event: GameEvent): boolean;
  /** Start a game with a fixed seed; resolves when the session is ready (or playing when skipBriefing is set). */
  startGame(gameId: GameId, options?: { seed?: number; skipBriefing?: boolean }): Promise<void>;
  /** Run the simulation forward synchronously by this many seconds of game time (only while PLAYING). */
  advance(seconds: number): void;
  session(): {
    gameId: GameId;
    seed: number;
    progress: number;
    score: number;
    elapsed: number;
    ended: boolean;
    resources: Record<string, number>;
  } | null;
  autoplay(policy: 'win' | 'lose'): void;
  settings(): Readonly<Settings>;
  setSetting<K extends SettingKey>(key: K, value: Settings[K]): SettingResult;
  resetSave(): void;
  stats(): LoopStats | null;
}
