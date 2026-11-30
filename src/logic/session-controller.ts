/**
 * SESSION CONTROLLER: owns the life of mini-game sessions (design report 6.1.2/6.1.3).
 *
 * The state machine only decides WHICH state the app is in. This class makes that
 * state real for the mini-game:
 *
 *   START_GAME / RESTART   throw away the old session, load the game module and
 *                          create a fresh game (SFR-01, SFR-09)
 *   BEGIN_PLAY             start the game: input on, simulation on
 *   PAUSE / RESUME         freeze and continue, without losing anything (SFR-10)
 *   the game ends          keep animating for a short outro, save the result and
 *                          tell the state machine (SFR-06, SFR-08)
 *   EXIT_TO_MENU / ABORT   throw the session away
 *
 * It is the only place where the fixed-step loop is started and stopped, where
 * input is switched on and off, and where a game's mistakes are caught: whatever
 * a game throws ends in an ABORT with a friendly message, never in a frozen screen.
 *
 * Everything it works with is handed in through the constructor (state machine,
 * settings, save data, audio, and factories for the engine's surface, loop and
 * input sources), so unit tests can run it with fakes and without a browser.
 */

import type { GameId, Medal } from '@/content/model';
import {
  type AudioEngine,
  FIXED_DT,
  type Haptics,
  type LoopStats,
  type ReadonlySignal,
  type Unsubscribe,
  type Viewport,
} from '@/engine/api';
import { createRng } from '@/engine/rng';
import { Signal } from '@/engine/signal';
import {
  type GameContext,
  GameState,
  type GameStateManagerApi,
  type GameStateSnapshot,
  type GameSurface,
  type Illustration,
  type Insets,
  type MiniGame,
  type MiniGameModule,
  type SaveApi,
  type SessionControllerApi,
  type SessionOutcome,
  type SessionStatus,
  type SessionView,
  type SettingKey,
  type SettingsApi,
  type StateChange,
} from './api';
import { InputHandler, type KeyInput, type PointerInput } from './input-handler';
import { ObjectiveTracker, type SessionEnd } from './objective-tracker';

// ---------------------------------------------------------------------------
// What the controller is given
// ---------------------------------------------------------------------------

/** Loads one game module. The registry gives each game a dynamic import() here. */
export type GameLoader = () => Promise<{ readonly default: MiniGameModule }>;

/**
 * The two messages the controller can leave for the player. They are shown on the
 * main menu after an ABORT and, like all text, come from src/content.
 */
export interface SessionMessages {
  /** A game could not be loaded or set up. */
  readonly loadFailed: string;
  /** A running game hit an error and had to stop. */
  readonly crashed: string;
}

/** The part of the engine's Surface that the controller uses. */
export interface SurfaceLike {
  readonly ctx: CanvasRenderingContext2D;
  readonly viewport: Viewport;
  readonly resized: ReadonlySignal<Viewport>;
  setInsets(insets: Insets): void;
  setMaxDpr(maxDpr: number): void;
  begin(): void;
  destroy(): void;
}

/** The part of the engine's FixedLoop that the controller uses. */
export interface LoopLike {
  /** One object that the loop keeps up to date. */
  readonly stats: LoopStats;
  start(): void;
  stop(): void;
  /** Runs this many simulation steps right now, without drawing. */
  advance(steps: number): void;
}

/** What a loop calls back. */
export interface LoopHandlers {
  update(dt: number): void;
  render(alpha: number, frameSeconds: number): void;
  /** update or render threw; the loop has already stopped itself. */
  onError(error: unknown): void;
}

/** An input source that can be shut down. */
interface Destroyable {
  destroy(): void;
}

/**
 * Creates the engine objects a session needs. The composition root passes the
 * real ones (see create-services.ts); tests pass fakes.
 */
export interface SessionFactories {
  createSurface(canvas: HTMLCanvasElement, maxDpr: number): SurfaceLike;
  createLoop(handlers: LoopHandlers): LoopLike;
  createPointerSource(canvas: HTMLCanvasElement): PointerInput & Destroyable;
  createKeySource(): KeyInput & Destroyable;
}

/** Everything a SessionController depends on. */
export interface SessionControllerDeps {
  readonly state: GameStateManagerApi;
  readonly settings: SettingsApi & { reportSlowFrames(): void };
  readonly save: SaveApi;
  readonly audio: AudioEngine;
  readonly haptics: Haptics;
  readonly loaders: Readonly<Record<GameId, GameLoader>>;
  /** Minimum score for each medal, by game (from the games' content). */
  readonly medals: Readonly<Record<GameId, Readonly<Record<Medal, number>>>>;
  /** True for topic ids that exist in the content catalogue. */
  isKnownTopic(topicId: string): boolean;
  readonly messages: SessionMessages;
  readonly factories: SessionFactories;
  /** The engine's onVisibilityChange(): false when the page is hidden, true when it is back. */
  onVisibilityChange(listener: (visible: boolean) => void): Unsubscribe;
  /** The engine's randomSeed(). */
  randomSeed(): number;
}

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

/** Highest pixel density the canvas is drawn at, by graphics quality. */
export const MAX_DPR: Readonly<Record<'low' | 'high', number>> = { low: 1.5, high: 2 };
/** With quality 'auto', a frame rate that stays under this value lowers the quality... */
export const SLOW_FPS = 40;
/** ...once it has done so for this many seconds of play in a row. */
export const SLOW_SECONDS = 4;
/** While paused the music plays at this fraction of the player's music volume. */
export const PAUSED_MUSIC_FACTOR = 0.5;

// ---------------------------------------------------------------------------
// Internal bookkeeping
// ---------------------------------------------------------------------------

/** The session the state machine has asked for, whether it exists yet or not. */
interface SessionRequest {
  readonly gameId: GameId;
  readonly seed: number;
  /** The game's module, once it has been loaded. */
  module: MiniGameModule | null;
  /** BEGIN_PLAY was accepted: the game is to run (as soon as it exists). */
  playing: boolean;
  /** The state machine is in PAUSED, or in a screen that was opened from it. */
  paused: boolean;
}

/** The game screen's DOM together with the engine surface made for its canvas. */
interface AttachedSurface {
  readonly dom: GameSurface;
  readonly surface: SurfaceLike;
  readonly stopWatching: Unsubscribe;
}

/** A session that exists: a created game and everything that belongs to it. */
interface LiveSession {
  readonly request: SessionRequest;
  readonly attached: AttachedSurface;
  readonly tracker: ObjectiveTracker;
  readonly input: InputHandler;
  readonly pointerSource: PointerInput & Destroyable;
  readonly keySource: KeyInput & Destroyable;
  readonly game: MiniGame;
  readonly loop: LoopLike;
  /** The one RenderFrame of this session, updated in place for every frame. */
  readonly frame: { alpha: number; time: number; dt: number };
  /** What the panel and the overlay held before the game added its own elements. */
  readonly panelBefore: ReadonlySet<ChildNode>;
  readonly overlayBefore: ReadonlySet<ChildNode>;
  /** False once the session has been destroyed; callbacks that are still under way check it. */
  alive: boolean;
  /** game.start() has been called. */
  started: boolean;
  /** game.onPause() has been called and game.onResume() not yet. */
  paused: boolean;
  /** Set when the game has ended and its outro is playing. */
  ending: { readonly outcome: SessionOutcome; stepsLeft: number } | null;
  /** The outcome has been saved and handed to the state machine. */
  finished: boolean;
  /** update() calls reach the game. */
  simulating: boolean;
  loopRunning: boolean;
  /** Seconds of play in a row with a low frame rate. */
  slowSeconds: number;
}

function isSameSurface(a: GameSurface, b: GameSurface): boolean {
  return a.canvas === b.canvas && a.panel === b.panel && a.overlay === b.overlay;
}

function childrenOf(container: HTMLElement): ReadonlySet<ChildNode> {
  return new Set(Array.from(container.childNodes));
}

/** Removes whatever was added to `container` since `before` was taken. */
function removeAddedChildren(container: HTMLElement, before: ReadonlySet<ChildNode>): void {
  for (const node of Array.from(container.childNodes)) {
    if (!before.has(node)) node.remove();
  }
}

/**
 * Implements SessionControllerApi.
 *
 * For the presentation layer:
 * - Call attachSurface() when the game screen mounts and attachSurface(null) when
 *   it unmounts. The order relative to START_GAME does not matter: a session is
 *   created as soon as both the game module and a surface are there.
 * - A game is tied to the canvas it was created on. Keep the surface attached from
 *   the briefing until the session is over, also while the settings or the
 *   instructions are shown over a paused game. Detaching it during the briefing
 *   only makes the session wait for the next surface, and on the outcome screen it
 *   is harmless, but under a game that is being played (or is paused) it ends the
 *   session with an ABORT.
 * - `status` goes idle -> loading -> ready (and to error just before an ABORT).
 *   Enable the briefing's start button on 'ready'. BEGIN_PLAY before that is not
 *   lost: the game starts the moment it is ready.
 * - `illustrations` is set before 'ready' is announced, and earlier when the game
 *   module was loaded before.
 * - holdForModal(true) and holdForModal(false) must come in pairs. Holds are
 *   counted, so two dialogs on top of each other work. A new session starts
 *   without holds, whatever was left over from the one before.
 *
 * Audio that this class takes care of (nobody else should):
 * - the three volume settings, including half music volume while paused. NOTE:
 *   AudioEngine.setVolumes() applies the loudness curve itself, so it is given
 *   plain fractions (percent / 100).
 * - the music outside play: 'hub' in the menus and the briefing, silence on the
 *   outcome screen. During play the game chooses its own track in start().
 * - suspending all sound while the page is hidden.
 */
export class SessionController implements SessionControllerApi {
  readonly statusChanged: ReadonlySignal<SessionStatus>;
  readonly currentChanged: ReadonlySignal<SessionView | null>;

  private readonly state: GameStateManagerApi;
  private readonly settings: SettingsApi & { reportSlowFrames(): void };
  private readonly save: SaveApi;
  private readonly audio: AudioEngine;
  private readonly haptics: Haptics;
  private readonly loaders: Readonly<Record<GameId, GameLoader>>;
  private readonly medals: Readonly<Record<GameId, Readonly<Record<Medal, number>>>>;
  private readonly isKnownTopic: (topicId: string) => boolean;
  private readonly messages: SessionMessages;
  private readonly factories: SessionFactories;
  private readonly randomSeed: () => number;

  private readonly statusChangedSignal = new Signal<SessionStatus>();
  private readonly currentChangedSignal = new Signal<SessionView | null>();
  private readonly disconnectors: Unsubscribe[];
  /** Game modules that have been loaded, so a restart does not load again. */
  private readonly modules = new Map<GameId, MiniGameModule>();

  private currentStatus: SessionStatus = 'idle';
  private currentIllustrations: Readonly<Record<string, Illustration>> | null = null;
  private attached: AttachedSurface | null = null;
  /** Why the last attachSurface() could not make a drawing surface, if it could not. */
  private surfaceError: unknown = null;
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private request: SessionRequest | null = null;
  private session: LiveSession | null = null;
  private holdCount = 0;
  /** Seed for the next session, set through the test hooks. */
  private nextSeed: number | null = null;
  /** Message of an ABORT that the state machine could not take yet. */
  private pendingAbort: string | null = null;
  /** True while debugAdvance() runs steps that no frame stands behind. */
  private fastForwarding = false;

  constructor(deps: SessionControllerDeps) {
    this.state = deps.state;
    this.settings = deps.settings;
    this.save = deps.save;
    this.audio = deps.audio;
    this.haptics = deps.haptics;
    this.loaders = deps.loaders;
    this.medals = deps.medals;
    this.isKnownTopic = (topicId) => deps.isKnownTopic(topicId);
    this.messages = deps.messages;
    this.factories = deps.factories;
    this.randomSeed = () => deps.randomSeed();
    this.statusChanged = this.statusChangedSignal;
    this.currentChanged = this.currentChangedSignal;

    // Connected here, before any screen exists: the controller hears about every
    // state change first, so the screens always find the session up to date.
    this.disconnectors = [
      deps.state.changed.connect(this.onStateChanged),
      deps.settings.changed.connect(this.onSettingChanged),
      deps.onVisibilityChange(this.onVisibilityChanged),
    ];
    this.applyVolumes();
    this.audio.setMusic('hub');
  }

  // -------------------------------------------------------------------------
  // SessionControllerApi
  // -------------------------------------------------------------------------

  get status(): SessionStatus {
    return this.currentStatus;
  }

  get current(): SessionView | null {
    return this.session === null ? null : this.session.tracker;
  }

  get illustrations(): Readonly<Record<string, Illustration>> | null {
    return this.currentIllustrations;
  }

  get stats(): LoopStats | null {
    const session = this.session;
    return session?.loopRunning ? session.loop.stats : null;
  }

  attachSurface(dom: GameSurface | null): void {
    if (this.attached !== null) {
      // The same elements again (a screen may build the object anew for every call): nothing to do.
      if (dom !== null && isSameSurface(this.attached.dom, dom)) return;
      this.detachSurface(this.attached);
    }
    this.surfaceError = null;
    if (dom === null) return;

    let surface: SurfaceLike;
    try {
      surface = this.factories.createSurface(dom.canvas, this.maxDpr());
    } catch (error) {
      // No 2D context: seen on phones that have run out of canvas memory.
      this.surfaceError = error;
      if (this.request !== null) this.abortWith(this.messages.loadFailed, error);
      return;
    }
    surface.setInsets(this.insets);
    this.attached = { dom, surface, stopWatching: surface.resized.connect(this.onResized) };
    this.createSessionIfPossible();
  }

  setInsets(insets: Insets): void {
    this.insets = {
      top: insets.top,
      right: insets.right,
      bottom: insets.bottom,
      left: insets.left,
    };
    // The surface announces `resized` if this changed anything, which reaches the
    // game through onResized(). Reporting the same insets again costs nothing.
    if (this.attached !== null) this.attached.surface.setInsets(this.insets);
  }

  holdForModal(held: boolean): void {
    if (held) this.holdCount += 1;
    else if (this.holdCount > 0) this.holdCount -= 1;
    const session = this.session;
    if (session !== null) this.guard(session, () => this.applyRunState(session));
  }

  // -------------------------------------------------------------------------
  // For the test hooks (not part of SessionControllerApi)
  // -------------------------------------------------------------------------

  /** The next session that is requested uses this seed instead of a random one. */
  setNextSeed(seed: number): void {
    this.nextSeed = seed;
  }

  /**
   * Simulates `seconds` of game time right now, without waiting for frames. Does
   * what play would do, including the outro and the SESSION_ENDED at its end; does
   * nothing while the simulation stands still (briefing, pause, modal).
   */
  debugAdvance(seconds: number): void {
    const session = this.session;
    if (session === null) return;
    this.fastForwarding = true;
    try {
      session.loop.advance(Math.round(seconds / FIXED_DT));
    } finally {
      this.fastForwarding = false;
    }
  }

  /** Lets the game's built-in bot play, if the game has one. */
  debugAutoplay(policy: 'win' | 'lose'): void {
    const session = this.session;
    if (session !== null) this.guard(session, () => session.game.debugAutoplay?.(policy));
  }

  /** Shuts the controller down: destroys the session and stops listening to everything. */
  destroy(): void {
    for (const disconnect of this.disconnectors) disconnect();
    this.disconnectors.length = 0;
    this.destroySession();
    this.request = null;
    if (this.attached !== null) {
      this.attached.stopWatching();
      this.attached.surface.destroy();
      this.attached = null;
    }
    this.statusChangedSignal.clear();
    this.currentChangedSignal.clear();
  }

  // -------------------------------------------------------------------------
  // Following the state machine
  // -------------------------------------------------------------------------

  private readonly onStateChanged = (change: StateChange): void => {
    const { event } = change;
    switch (event.type) {
      case 'START_GAME':
      case 'RESTART':
        this.requestSession(change.snapshot);
        break;
      case 'BEGIN_PLAY':
        if (this.request !== null) this.request.playing = true;
        this.followRequest();
        break;
      case 'PAUSE':
        if (this.request !== null) this.request.paused = true;
        this.followRequest();
        break;
      case 'RESUME':
        if (this.request !== null) this.request.paused = false;
        this.followRequest();
        break;
      case 'SESSION_ENDED':
        this.audio.setMusic(null);
        break;
      case 'EXIT_TO_MENU':
      case 'ABORT':
        this.closeSession();
        break;
      case 'BACK':
        // Leaving the briefing without playing. (Every other BACK returns to the
        // pause menu or moves between menu screens, where nothing changes here.)
        if (change.from === GameState.INSTRUCTIONS && change.to === GameState.MAIN_MENU) {
          this.closeSession();
        }
        break;
      default:
        // OPEN_SETTINGS, OPEN_INSTRUCTIONS and OPEN_LIBRARY: a paused session simply stays paused.
        break;
    }
    if (this.pendingAbort !== null) this.requestAbort(this.pendingAbort);
  };

  /** A new session was asked for: forget the old one and get the new one under way. */
  private requestSession(snapshot: GameStateSnapshot): void {
    this.destroySession();
    this.request = null;
    this.pendingAbort = null;
    this.currentIllustrations = null;
    const { gameId } = snapshot;
    // Cannot happen: START_GAME and RESTART always lead to a state with a game.
    if (gameId === null) return;

    const seed = this.nextSeed ?? this.randomSeed();
    this.nextSeed = null;
    const request: SessionRequest = { gameId, seed, module: null, playing: false, paused: false };
    this.request = request;
    this.setStatus('loading');
    this.audio.setMusic('hub');
    this.applyVolumes();
    if (this.surfaceError !== null) {
      this.abortWith(this.messages.loadFailed, this.surfaceError);
      return;
    }

    const cached = this.modules.get(gameId);
    // Known already: the briefing can show the illustrations without waiting.
    if (cached !== undefined) this.currentIllustrations = cached.illustrations ?? null;
    // Creating always waits for this promise, also for a cached module. A screen
    // that swaps its canvas while it handles the same state change is then done
    // before the game is created.
    const loading = cached !== undefined ? Promise.resolve(cached) : this.loadModule(gameId);
    loading.then(
      (module) => {
        // The player may have left or restarted while the module was on its way.
        if (this.request !== request) return;
        request.module = module;
        this.currentIllustrations = module.illustrations ?? null;
        this.createSessionIfPossible();
      },
      (error: unknown) => {
        if (this.request === request) this.abortWith(this.messages.loadFailed, error);
      },
    );
  }

  private loadModule(gameId: GameId): Promise<MiniGameModule> {
    // Inside then(): a loader that is missing or throws at once is reported like a failed download.
    return Promise.resolve()
      .then(() => this.loaders[gameId]())
      .then((loaded) => {
        const module = loaded.default;
        if (typeof module !== 'object' || module === null || typeof module.create !== 'function') {
          throw new Error(`The module of "${gameId}" does not default-export a MiniGameModule.`);
        }
        this.modules.set(gameId, module);
        return module;
      });
  }

  /** EXIT_TO_MENU, ABORT and leaving the briefing: no session is wanted any more. */
  private closeSession(): void {
    this.destroySession();
    this.request = null;
    this.pendingAbort = null;
    this.currentIllustrations = null;
    this.setStatus('idle');
    this.audio.setMusic('hub');
    this.applyVolumes();
  }

  /**
   * Brings the session in line with what the state machine asked for (playing?
   * paused?). Safe to call at any time and any number of times: only what is not
   * yet as requested is done.
   */
  private followRequest(): void {
    const session = this.session;
    if (session !== null) {
      this.guard(session, () => {
        const { request, game } = session;
        const starting = request.playing && !session.started;
        if (starting) {
          session.started = true;
          game.start();
        }
        if (request.paused && !session.paused) {
          session.paused = true;
          // Simulation off and input released first, then the game is told.
          this.applyRunState(session);
          game.onPause?.();
        } else if (!request.paused && session.paused) {
          session.paused = false;
          game.onResume?.();
        }
        this.applyRunState(session);
        if (starting) this.audio.sfx('game.start');
      });
    }
    // Ducks the music for a pause and brings it back afterwards.
    this.applyVolumes();
  }

  // -------------------------------------------------------------------------
  // Surface
  // -------------------------------------------------------------------------

  private detachSurface(attached: AttachedSurface): void {
    this.attached = null;
    const session = this.session;
    if (session !== null) {
      if (session.finished) {
        // The outcome is saved and on screen; the game behind it is not needed any more.
        this.destroySession();
        this.request = null;
        this.currentIllustrations = null;
        this.setStatus('idle');
      } else if (session.started) {
        // A game that is under way cannot move to another canvas.
        this.abortWith(
          this.messages.crashed,
          new Error('The game surface was detached while a session was being played.'),
        );
      } else {
        // Still in the briefing: back to waiting for a surface.
        this.destroySession();
        this.setStatus('loading');
      }
    }
    attached.stopWatching();
    attached.surface.destroy();
  }

  private readonly onResized = (view: Viewport): void => {
    const session = this.session;
    if (session === null) return;
    this.guard(session, () => {
      session.game.resize(view);
      // A stopped loop draws nothing: redraw once so that the picture fits again.
      if (!session.loopRunning) this.renderFrame(session, 0);
    });
  };

  private maxDpr(): number {
    return MAX_DPR[this.settings.game.quality];
  }

  // -------------------------------------------------------------------------
  // Creating and destroying a session
  // -------------------------------------------------------------------------

  private createSessionIfPossible(): void {
    const request = this.request;
    const attached = this.attached;
    if (request === null || request.module === null || attached === null) return;
    if (this.session !== null) return;

    let session: LiveSession;
    try {
      session = this.createSession(request, request.module, attached);
    } catch (error) {
      this.abortWith(this.messages.loadFailed, error);
      return;
    }
    this.session = session;
    // Holds belong to the session they were made for: a new session starts without any.
    this.holdCount = 0;
    this.currentChangedSignal.emit(session.tracker);
    this.setStatus('ready');
    // Starts the loop, and the game too if BEGIN_PLAY arrived while it was loading.
    if (session.alive) this.followRequest();
  }

  private createSession(
    request: SessionRequest,
    module: MiniGameModule,
    attached: AttachedSurface,
  ): LiveSession {
    const { dom, surface } = attached;
    const { gameId } = request;
    const rng = createRng(request.seed);
    const record = this.save.record(gameId);
    const tracker = new ObjectiveTracker({
      gameId,
      // The seed as the generator normalised it: this exact number replays the session.
      seed: rng.seed,
      medals: this.medals[gameId],
      record,
      isKnownTopic: this.isKnownTopic,
    });
    this.connectFeedback(tracker);

    const pointerSource = this.factories.createPointerSource(dom.canvas);
    const keySource = this.factories.createKeySource();
    const input = new InputHandler(pointerSource, keySource);
    const panelBefore = childrenOf(dom.panel);
    const overlayBefore = childrenOf(dom.overlay);

    const context: GameContext = {
      gameId,
      seed: rng.seed,
      rng,
      fxRng: rng.fork('fx'),
      canvas: dom.canvas,
      g: surface.ctx,
      get view(): Viewport {
        return surface.viewport;
      },
      panel: dom.panel,
      overlay: dom.overlay,
      input,
      audio: this.audio,
      haptics: this.haptics,
      settings: this.settings.game,
      session: tracker,
      firstPlay: !record.briefingSeen,
      record,
    };

    let game: MiniGame | null = null;
    try {
      game = module.create(context);
      if (tracker.ended) throw new Error(`The game "${gameId}" ended its session inside create().`);
      const session: LiveSession = {
        request,
        attached,
        tracker,
        input,
        pointerSource,
        keySource,
        game,
        loop: this.factories.createLoop({
          update: (dt) => this.step(session, dt),
          render: (alpha, frameSeconds) => this.draw(session, alpha, frameSeconds),
          onError: (error) => {
            if (session.alive) this.abortWith(this.messages.crashed, error);
          },
        }),
        frame: { alpha: 0, time: 0, dt: 0 },
        panelBefore,
        overlayBefore,
        alive: true,
        started: false,
        paused: false,
        ending: null,
        finished: false,
        simulating: false,
        loopRunning: false,
        slowSeconds: 0,
      };
      tracker.sessionEnded.connect((end) => this.onSessionEnded(session, end));
      game.resize(surface.viewport);
      // Drawn at once, not with the first frame of the loop: the player sees the
      // starting state behind the briefing even where frames are slow to come (SFR-01).
      this.renderFrame(session, 0);
      return session;
    } catch (error) {
      if (game !== null) this.destroyGame(game);
      input.destroy();
      pointerSource.destroy();
      keySource.destroy();
      tracker.dispose();
      removeAddedChildren(dom.panel, panelBefore);
      removeAddedChildren(dom.overlay, overlayBefore);
      throw error;
    }
  }

  /** The sounds, vibrations and bookkeeping that every game gets for free. */
  private connectFeedback(tracker: ObjectiveTracker): void {
    tracker.warning.connect(({ level }) => {
      this.audio.sfx(level === 'critical' ? 'warn.critical' : 'warn.low');
      this.haptics.pulse('warning');
    });
    tracker.milestoneReached.connect(() => this.audio.sfx('game.milestone'));
    tracker.actionRejected.connect(() => {
      this.audio.sfx('ui.error');
      this.haptics.pulse('warning');
    });
    tracker.topicRaised.connect(({ topicId }) => {
      this.audio.sfx('info.fact');
      this.save.markTopicSeen(topicId);
    });
  }

  private destroySession(): void {
    const session = this.session;
    if (session === null) return;
    this.session = null;
    session.alive = false;
    session.simulating = false;
    session.loopRunning = false;
    session.loop.stop();
    // While the game still exists, so that it hears the release of whatever is held.
    session.input.setEnabled(false);
    this.destroyGame(session.game);
    session.input.destroy();
    session.pointerSource.destroy();
    session.keySource.destroy();
    session.tracker.dispose();
    // A game removes its own elements in destroy(); this catches what it forgot.
    removeAddedChildren(session.attached.dom.panel, session.panelBefore);
    removeAddedChildren(session.attached.dom.overlay, session.overlayBefore);
    this.currentChangedSignal.emit(null);
  }

  private destroyGame(game: MiniGame): void {
    try {
      game.destroy();
    } catch (error) {
      console.error('SessionController: a game threw an error in destroy().', error);
    }
  }

  // -------------------------------------------------------------------------
  // Running a session
  // -------------------------------------------------------------------------

  /**
   * Switches simulation, input and the loop to what the session's flags call for.
   * Every change of a flag is followed by a call of this method.
   *
   *   loop        runs unless paused or finished (it also draws the briefing)
   *   simulation  runs during play, unless a modal holds it
   *   input       like the simulation, but off as soon as the game has ended
   */
  private applyRunState(session: LiveSession): void {
    const stopped = session.paused || session.finished || !session.alive;
    session.simulating = session.started && !stopped && this.holdCount === 0;
    session.input.setEnabled(session.simulating && session.ending === null);
    if (stopped === !session.loopRunning) return;
    session.loopRunning = !stopped;
    if (stopped) session.loop.stop();
    else session.loop.start();
  }

  /** One fixed step of the loop. */
  private step(session: LiveSession, dt: number): void {
    if (!session.simulating) return;
    if (session.ending === null) {
      // Before the update, so that the game sees the time including this step.
      session.tracker.tick(dt);
      // Fast-forwarded steps say nothing about how smoothly the game runs.
      if (!this.fastForwarding) this.watchFrameRate(session, dt);
    } else {
      session.ending.stepsLeft -= 1;
    }
    session.game.update(dt);
    // Read again: this update may have ended, paused or held the session.
    const ending = session.ending;
    if (ending !== null && ending.stepsLeft <= 0 && session.simulating) {
      this.finishSession(session, ending.outcome);
    }
  }

  /** One frame of the loop. */
  private draw(session: LiveSession, alpha: number, frameSeconds: number): void {
    if (!session.alive) return;
    // A simulation that stands still (briefing, modal) keeps its last alpha, or a
    // game that blends between two steps would show its picture trembling.
    if (session.simulating) session.frame.alpha = alpha;
    this.renderFrame(session, frameSeconds);
  }

  private renderFrame(session: LiveSession, frameSeconds: number): void {
    const { frame } = session;
    const { surface } = session.attached;
    frame.dt = frameSeconds;
    frame.time += frameSeconds;
    surface.begin();
    // save/restore around the game: whatever it leaves behind in the context
    // (a clip, a transform, a shadow) cannot leak into the next frame or session.
    surface.ctx.save();
    try {
      session.game.render(frame);
    } finally {
      surface.ctx.restore();
    }
  }

  /** With quality 'auto': notices a frame rate that stays low and reports it once. */
  private watchFrameRate(session: LiveSession, dt: number): void {
    const { fps } = session.loop.stats;
    // An fps of 0 means "not measured yet". After the report 'auto' means 'low',
    // so the condition cannot become true a second time during this visit.
    const slow =
      fps > 0 &&
      fps < SLOW_FPS &&
      this.settings.values.quality === 'auto' &&
      this.settings.game.quality === 'high';
    session.slowSeconds = slow ? session.slowSeconds + dt : 0;
    if (session.slowSeconds >= SLOW_SECONDS) {
      session.slowSeconds = 0;
      this.settings.reportSlowFrames();
    }
  }

  /** Runs something that calls into the game; an error there stops the session. */
  private guard(session: LiveSession, action: () => void): void {
    try {
      action();
    } catch (error) {
      if (session.alive) this.abortWith(this.messages.crashed, error);
    }
  }

  // -------------------------------------------------------------------------
  // The end of a session
  // -------------------------------------------------------------------------

  /** The game called complete() or fail(): input stops now, the rest after the outro. */
  private onSessionEnded(session: LiveSession, end: SessionEnd): void {
    if (!session.alive) return;
    session.ending = {
      outcome: end.outcome,
      stepsLeft: Math.round(end.outroSeconds / FIXED_DT),
    };
    this.guard(session, () => this.applyRunState(session));
  }

  private finishSession(session: LiveSession, outcome: SessionOutcome): void {
    session.finished = true;
    // Stops the loop, which is safe from inside its own update.
    this.applyRunState(session);
    this.save.recordOutcome(outcome);
    const succeeded = outcome.result === 'success';
    this.audio.sfx(succeeded ? 'game.success' : 'game.failure');
    this.haptics.pulse(succeeded ? 'success' : 'failure');
    if (!this.state.dispatch({ type: 'SESSION_ENDED', outcome })) {
      // The loop has stopped, so staying here would leave a frozen screen.
      this.abortWith(
        this.messages.crashed,
        new Error(`SESSION_ENDED was refused in state ${this.state.snapshot.state}.`),
      );
    }
  }

  /**
   * The way out of every failure: log the cause for developers, throw the session
   * away and send the player back to the menu with a friendly message.
   */
  private abortWith(message: string, error: unknown): void {
    console.error('SessionController: the session had to be stopped.', error);
    this.destroySession();
    this.request = null;
    this.currentIllustrations = null;
    this.setStatus('error');
    this.requestAbort(message);
  }

  private requestAbort(message: string): void {
    if (this.state.can('ABORT')) {
      this.pendingAbort = null;
      this.state.dispatch({ type: 'ABORT', message });
    } else {
      // ABORT is not allowed in SETTINGS (opened from the pause menu): it is sent
      // after the next state change, when the player comes back from there.
      this.pendingAbort = message;
    }
  }

  private setStatus(status: SessionStatus): void {
    if (status === this.currentStatus) return;
    this.currentStatus = status;
    this.statusChangedSignal.emit(status);
  }

  // -------------------------------------------------------------------------
  // Settings, audio and the page
  // -------------------------------------------------------------------------

  private readonly onSettingChanged = (change: { key: SettingKey }): void => {
    switch (change.key) {
      case 'masterVolume':
      case 'musicVolume':
      case 'sfxVolume':
        this.applyVolumes();
        break;
      case 'quality':
        // A new pixel density makes the surface announce `resized`, see onResized().
        if (this.attached !== null) this.attached.surface.setMaxDpr(this.maxDpr());
        break;
      default:
        break;
    }
  };

  private applyVolumes(): void {
    const { masterVolume, musicVolume, sfxVolume } = this.settings.values;
    const paused = this.request?.paused === true;
    this.audio.setVolumes({
      master: masterVolume / 100,
      music: (musicVolume / 100) * (paused ? PAUSED_MUSIC_FACTOR : 1),
      sfx: sfxVolume / 100,
    });
  }

  private readonly onVisibilityChanged = (visible: boolean): void => {
    if (visible) {
      // Sound comes back; play does not. The player resumes from the pause menu.
      this.audio.resume();
      return;
    }
    this.audio.suspend();
    if (this.state.can('PAUSE')) this.state.dispatch({ type: 'PAUSE' });
  };
}
