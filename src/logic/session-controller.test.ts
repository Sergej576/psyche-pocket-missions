// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameId } from '@/content/model';
import { FIXED_DT, type Viewport } from '@/engine/api';
import { FixedLoop } from '@/engine/loop';
import { createRng } from '@/engine/rng';
import { createMemoryStore } from '@/engine/storage';
import {
  type GameContext,
  GameState,
  type GameStateManagerApi,
  type GameSurface,
  type MiniGame,
  type MiniGameModule,
  type RenderFrame,
  type SessionStatus,
  type SessionView,
} from './api';
import { GameStateManager } from './game-state-manager';
import { SaveStore } from './save';
import {
  type GameLoader,
  MAX_DPR,
  PAUSED_MUSIC_FACTOR,
  SessionController,
  SLOW_FPS,
  SLOW_SECONDS,
} from './session-controller';
import { SettingsManager } from './settings-manager';
import {
  createFakeAudio,
  createGameSurface,
  FakeDevice,
  FakeFrames,
  FakeKeys,
  FakePointers,
  FakeSurface,
  settle,
} from './test-fakes';

const MESSAGES = {
  loadFailed: 'This mission could not be loaded.',
  crashed: 'This mission had to stop.',
};
const MEDALS = { bronze: 100, silver: 200, gold: 300 };
const KNOWN_TOPICS = ['core.mission', 'laser-link.aim-ahead'];
/** Steps of the default outro (1.2 s). */
const OUTRO_STEPS = 72;

/** Hooks a test can put into the fake game. Each one may throw to play a broken game. */
interface Script {
  create?(game: TestGame): void;
  start?(game: TestGame): void;
  update?(game: TestGame, dt: number): void;
  render?(game: TestGame, frame: RenderFrame): void;
  resize?(game: TestGame, view: Viewport): void;
  pause?(game: TestGame): void;
  resume?(game: TestGame): void;
  destroy?(game: TestGame): void;
}

/** A game that does nothing by itself and writes down everything that happens to it. */
class TestGame implements MiniGame {
  /** Lifecycle calls, in order. */
  readonly calls: string[] = [];
  /** Input that was delivered to the game. */
  readonly heard: string[] = [];
  /** Both of the above in one list, to check what came first. */
  readonly timeline: string[] = [];
  /** A copy of every RenderFrame it was asked to draw. */
  readonly frames: RenderFrame[] = [];
  /** session.elapsed as seen inside each update. */
  readonly elapsedInUpdate: number[] = [];
  updates = 0;
  readonly button = document.createElement('button');
  readonly banner = document.createElement('p');

  constructor(
    readonly context: GameContext,
    private readonly script: Script,
  ) {
    const { session, input, panel, overlay } = context;
    session.defineResources([
      {
        id: 'power',
        label: 'Power',
        icon: 'power',
        max: 100,
        initial: 100,
        warnBelow: 0.3,
        criticalBelow: 0.1,
      },
    ]);
    // Like a forgetful game, it never removes these two again.
    panel.appendChild(this.button);
    overlay.appendChild(this.banner);
    input.bindKeys({ thrust: ['ArrowUp'] });
    input.pointerDown.connect((sample) => this.hear(`down ${sample.id}`));
    input.pointerUp.connect((sample) =>
      this.hear(`up ${sample.id}${sample.cancelled ? ' cancelled' : ''}`),
    );
    input.onAction('thrust', (event) => this.hear(`thrust ${event.phase}`));
    this.script.create?.(this);
  }

  private hear(what: string): void {
    this.heard.push(what);
    this.timeline.push(what);
  }

  private called(what: string): void {
    this.calls.push(what);
    this.timeline.push(what);
  }

  start(): void {
    this.called('start');
    // Like every real game, it chooses its own music when play begins.
    this.context.audio.setMusic('pulse');
    this.script.start?.(this);
  }

  update(dt: number): void {
    this.updates++;
    this.elapsedInUpdate.push(this.context.session.elapsed);
    this.script.update?.(this, dt);
  }

  render(frame: RenderFrame): void {
    this.frames.push({ ...frame });
    this.script.render?.(this, frame);
  }

  resize(view: Viewport): void {
    this.called(`resize ${view.width}x${view.height}`);
    this.script.resize?.(this, view);
  }

  onPause(): void {
    this.called('pause');
    this.script.pause?.(this);
  }

  onResume(): void {
    this.called('resume');
    this.script.resume?.(this);
  }

  debugAutoplay(policy: 'win' | 'lose'): void {
    this.called(`autoplay ${policy}`);
  }

  destroy(): void {
    this.called('destroy');
    this.script.destroy?.(this);
  }
}

interface HarnessOptions {
  /** What the fake game of each id does; games without a script do nothing. */
  scripts?: Partial<Record<GameId, Script>>;
  /** Replaces the loader of single games. */
  loaders?: Partial<Record<GameId, GameLoader>>;
  /** Called with the device before the settings are created. */
  device?: (device: FakeDevice) => void;
  /** Makes createSurface() fail, as on a phone that is out of canvas memory. */
  brokenSurface?: boolean;
  /** The test is about a failure, so errors on the console are expected. */
  expectErrors?: boolean;
  /** Makes the state machine refuse SESSION_ENDED, which it never does by itself during play. */
  refuseSessionEnded?: boolean;
}

/**
 * The console.error spies of the harnesses of the running test that expect no
 * errors. Signals catch what their listeners throw and report it on the console, so
 * without this check a crash inside a listener could go unnoticed.
 */
let quietConsoles: ReturnType<typeof vi.spyOn>[] = [];

afterEach(() => {
  const consoles = quietConsoles;
  quietConsoles = [];
  for (const errorLog of consoles) expect(errorLog).not.toHaveBeenCalled();
});

function createHarness(options: HarnessOptions = {}) {
  const frames = new FakeFrames();
  const surfaces: FakeSurface[] = [];
  const pointerSources: FakePointers[] = [];
  const keySources: FakeKeys[] = [];
  const games: TestGame[] = [];
  /** Ids of the games whose module was loaded, in order. */
  const loads: GameId[] = [];
  const audio = createFakeAudio();
  const haptics = { pulse: vi.fn() };
  const save = new SaveStore(createMemoryStore());
  const device = new FakeDevice();
  options.device?.(device);
  const settings = new SettingsManager(save, device);
  const reportSlowFrames = vi.spyOn(settings, 'reportSlowFrames');
  const state = new GameStateManager();
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  if (!options.expectErrors) quietConsoles.push(errorLog);

  const moduleOf = (id: GameId): MiniGameModule => ({
    id,
    create: (context) => {
      const game = new TestGame(context, options.scripts?.[id] ?? {});
      games.push(game);
      return game;
    },
    illustrations: { 'step-1': () => {} },
  });
  const loaderOf = (id: GameId): GameLoader => {
    const module = moduleOf(id);
    return () => {
      loads.push(id);
      return Promise.resolve({ default: module });
    };
  };
  const loaders: Record<GameId, GameLoader> = {
    'cruise-control': loaderOf('cruise-control'),
    'gravity-assist': loaderOf('gravity-assist'),
    'laser-link': loaderOf('laser-link'),
    'orbit-ops': loaderOf('orbit-ops'),
    ...options.loaders,
  };

  let visibilityListener: (visible: boolean) => void = () => {};
  let nextRandomSeed = 1000;
  const stubbornState: GameStateManagerApi = {
    changed: state.changed,
    rejected: state.rejected,
    get snapshot() {
      return state.snapshot;
    },
    can: (type) => state.can(type),
    dispatch: (event) => event.type !== 'SESSION_ENDED' && state.dispatch(event),
  };
  const controller = new SessionController({
    state: options.refuseSessionEnded ? stubbornState : state,
    settings,
    save,
    audio,
    haptics,
    loaders,
    medals: {
      'cruise-control': MEDALS,
      'gravity-assist': MEDALS,
      'laser-link': MEDALS,
      'orbit-ops': MEDALS,
    },
    isKnownTopic: (id) => KNOWN_TOPICS.includes(id),
    messages: MESSAGES,
    factories: {
      createSurface: (canvas, maxDpr) => {
        if (options.brokenSurface) throw new Error('no 2D context');
        const surface = new FakeSurface(canvas, maxDpr);
        surfaces.push(surface);
        return surface;
      },
      // The engine's real loop, fed with frames by the test.
      createLoop: ({ update, render, onError }) =>
        new FixedLoop({ update, render }, { onError, host: frames }),
      createPointerSource: () => {
        const source = new FakePointers();
        pointerSources.push(source);
        return source;
      },
      createKeySource: () => {
        const source = new FakeKeys();
        keySources.push(source);
        return source;
      },
    },
    onVisibilityChange: (listener) => {
      visibilityListener = listener;
      return () => {
        visibilityListener = () => {};
      };
    },
    randomSeed: () => nextRandomSeed++,
  });

  const statuses: SessionStatus[] = [];
  controller.statusChanged.connect((status) => statuses.push(status));
  const views: (SessionView | null)[] = [];
  controller.currentChanged.connect((view) => views.push(view));

  const dom = createGameSurface();

  const last = <T>(items: readonly T[], what: string): T => {
    const item = items[items.length - 1];
    if (item === undefined) throw new Error(`no ${what} yet`);
    return item;
  };

  return {
    controller,
    state,
    settings,
    save,
    audio,
    haptics,
    device,
    frames,
    dom,
    games,
    loads,
    statuses,
    views,
    surfaces,
    pointerSources,
    keySources,
    errorLog,
    reportSlowFrames,
    /** The game, surface and input sources that were created last. */
    get game(): TestGame {
      return last(games, 'game');
    },
    get surface(): FakeSurface {
      return last(surfaces, 'surface');
    },
    get pointers(): FakePointers {
      return last(pointerSources, 'pointer source');
    },
    get keys(): FakeKeys {
      return last(keySources, 'key source');
    },
    setPageVisible(visible: boolean): void {
      visibilityListener(visible);
    },
    /** MAIN_MENU -> a ready session behind the briefing, with the surface attached. */
    async openBriefing(gameId: GameId = 'laser-link'): Promise<void> {
      state.dispatch({ type: 'START_GAME', gameId });
      controller.attachSurface(dom);
      await settle();
    },
    /** MAIN_MENU -> a game that is being played. */
    async play(gameId: GameId = 'laser-link'): Promise<void> {
      await this.openBriefing(gameId);
      state.dispatch({ type: 'BEGIN_PLAY' });
    },
  };
}

type Harness = ReturnType<typeof createHarness>;

/** A script whose game wins with the given score in its `afterUpdates`-th update. */
function winningAfter(afterUpdates: number, score = 250, outroSeconds?: number): Script {
  return {
    update(game) {
      if (game.updates === afterUpdates) {
        game.context.session.complete({ score, stats: [], outroSeconds });
      }
    },
  };
}

function musicLog(h: Harness): string[] {
  return h.audio.log.filter((line) => line.startsWith('music'));
}

function lastVolumes(h: Harness): string | undefined {
  return h.audio.log.filter((line) => line.startsWith('volumes')).pop();
}

describe('SessionController: at start-up', () => {
  it('is idle, plays the hub music and applies the volume settings', () => {
    const h = createHarness();
    expect(h.controller.status).toBe('idle');
    expect(h.controller.current).toBeNull();
    expect(h.controller.illustrations).toBeNull();
    expect(h.controller.stats).toBeNull();
    // Fractions, not gains: the audio engine applies the loudness curve itself.
    expect(h.audio.log).toEqual(['volumes 0.8 0.6 0.9', 'music hub']);
  });

  it('creates nothing until a game is started', () => {
    const h = createHarness();
    h.controller.attachSurface(h.dom);
    h.state.dispatch({ type: 'OPEN_SETTINGS' });
    h.state.dispatch({ type: 'BACK' });
    h.state.dispatch({ type: 'OPEN_LIBRARY' });
    h.state.dispatch({ type: 'BACK' });
    expect(h.games).toEqual([]);
    expect(h.loads).toEqual([]);
    expect(h.statuses).toEqual([]);
  });
});

describe('SessionController: the briefing', () => {
  it('loads the game and creates a session that is visible behind the briefing', async () => {
    const h = createHarness();
    h.state.dispatch({ type: 'START_GAME', gameId: 'laser-link' });
    expect(h.controller.status).toBe('loading');
    expect(h.controller.current).toBeNull();

    h.controller.attachSurface(h.dom);
    await settle();

    expect(h.loads).toEqual(['laser-link']);
    expect(h.statuses).toEqual(['loading', 'ready']);
    expect(h.games).toHaveLength(1);
    expect(h.controller.current).toBe(h.game.context.session);
    expect(h.views).toEqual([h.controller.current]);
    expect(h.controller.illustrations).toHaveProperty('step-1');

    // resize() once before the first render, and the first picture drawn at once (SFR-01).
    expect(h.game.calls).toEqual(['resize 360x640']);
    expect(h.game.frames).toEqual([{ alpha: 0, time: 0, dt: 0 }]);
    expect(h.surface.begins).toBe(1);
    expect(h.surface.ctx.calls).toMatchObject({ save: 1, restore: 1 });
  });

  it('hands the game a complete context', async () => {
    const h = createHarness();
    h.save.markBriefingSeen('laser-link');
    h.controller.setNextSeed(77);
    await h.openBriefing('laser-link');

    const { context } = h.game;
    expect(context.gameId).toBe('laser-link');
    expect(context.seed).toBe(77);
    expect(context.rng.seed).toBe(77);
    expect(context.rng.next()).toBe(createRng(77).next());
    expect(context.fxRng.seed).not.toBe(77);
    expect(context.canvas).toBe(h.dom.canvas);
    expect(context.panel).toBe(h.dom.panel);
    expect(context.overlay).toBe(h.dom.overlay);
    expect(context.g).toBe(h.surface.ctx);
    expect(context.view).toBe(h.surface.viewport);
    expect(context.audio).toBe(h.audio);
    expect(context.haptics).toBe(h.haptics);
    expect(context.settings).toBe(h.settings.game);
    expect(context.input.enabled).toBe(false);
    expect(context.firstPlay).toBe(false);
    expect(context.record).toBe(h.save.record('laser-link'));
    expect(context.session.ended).toBe(false);
    expect(h.controller.current?.gameId).toBe('laser-link');
    expect(h.controller.current?.seed).toBe(77);
  });

  it('tells a first-time player apart', async () => {
    const h = createHarness();
    await h.openBriefing('orbit-ops');
    expect(h.game.context.firstPlay).toBe(true);
  });

  it('keeps context.view up to date', async () => {
    const h = createHarness();
    await h.openBriefing();
    h.surface.resizeTo(414, 896);
    expect(h.game.context.view).toBe(h.surface.viewport);
    expect(h.game.context.view.width).toBe(414);
  });

  it('draws the briefing preview without simulating and without delivering input', async () => {
    const h = createHarness();
    await h.openBriefing();
    h.frames.run(30);

    expect(h.game.updates).toBe(0);
    expect(h.game.frames.length).toBe(31);
    // Rendering time runs on during the briefing; alpha stands still.
    expect(h.game.frames[30]?.time).toBeCloseTo(29 / 60, 6);
    expect(h.game.frames.every((frame) => frame.alpha === 0)).toBe(true);
    expect(h.controller.current?.elapsed).toBe(0);

    h.pointers.touch(1, 10, 10);
    h.keys.keyDown('ArrowUp');
    h.game.context.input.press('thrust');
    expect(h.game.heard).toEqual([]);
    expect(h.game.calls).not.toContain('start');
  });

  it('works when the surface was attached before the game was chosen', async () => {
    const h = createHarness();
    h.controller.attachSurface(h.dom);
    h.state.dispatch({ type: 'START_GAME', gameId: 'orbit-ops' });
    await settle();
    expect(h.statuses).toEqual(['loading', 'ready']);
    expect(h.game.context.gameId).toBe('orbit-ops');
  });

  it('works when the surface is attached long after the module has loaded', async () => {
    const h = createHarness();
    h.state.dispatch({ type: 'START_GAME', gameId: 'orbit-ops' });
    await settle();
    expect(h.games).toEqual([]);
    expect(h.controller.status).toBe('loading');
    // The briefing can already show the pictures of a loaded game.
    expect(h.controller.illustrations).toHaveProperty('step-1');

    h.controller.attachSurface(h.dom);
    expect(h.controller.status).toBe('ready');
    expect(h.games).toHaveLength(1);
  });

  it('ignores the same surface being attached again', async () => {
    const h = createHarness();
    await h.openBriefing();
    h.controller.attachSurface(h.dom);
    // Also when the screen wraps the same three elements in a new object.
    h.controller.attachSurface({ ...h.dom });
    await settle();
    expect(h.games).toHaveLength(1);
    expect(h.surfaces).toHaveLength(1);
    expect(h.statuses).toEqual(['loading', 'ready']);
  });

  it('lets a screen attach its surface from inside every announcement', async () => {
    // A screen that re-renders on each change and attaches its surface every time.
    const h = createHarness();
    const attach = (): void => h.controller.attachSurface({ ...h.dom });
    h.state.changed.connect(attach);
    h.controller.statusChanged.connect(attach);
    h.controller.currentChanged.connect(attach);

    h.state.dispatch({ type: 'START_GAME', gameId: 'laser-link' });
    await settle();
    h.state.dispatch({ type: 'BEGIN_PLAY' });
    h.frames.run(3);

    expect(h.games).toHaveLength(1);
    expect(h.game.updates).toBe(2);
    expect(h.statuses).toEqual(['loading', 'ready']);
  });

  it('throws the session away when the player leaves the briefing', async () => {
    const h = createHarness();
    await h.openBriefing();
    const game = h.game;

    h.state.dispatch({ type: 'BACK' });

    expect(game.calls).toContain('destroy');
    expect(h.controller.status).toBe('idle');
    expect(h.controller.current).toBeNull();
    expect(h.controller.illustrations).toBeNull();
    expect(h.views).toEqual([game.context.session, null]);
    expect(h.frames.waiting).toBe(false);
  });

  it('ignores a module that arrives after the player has chosen another game', async () => {
    let deliver: (loaded: { default: MiniGameModule }) => void = () => {};
    const slow: MiniGameModule = {
      id: 'laser-link',
      create: () => {
        throw new Error('the slow game must never be created');
      },
      illustrations: { 'slow-step': () => {} },
    };
    const h = createHarness({
      loaders: {
        'laser-link': () =>
          new Promise((resolve) => {
            deliver = resolve;
          }),
      },
    });
    h.controller.attachSurface(h.dom);
    h.state.dispatch({ type: 'START_GAME', gameId: 'laser-link' });
    await settle();
    h.state.dispatch({ type: 'BACK' });
    h.state.dispatch({ type: 'START_GAME', gameId: 'orbit-ops' });
    await settle();
    expect(h.controller.status).toBe('ready');

    deliver({ default: slow });
    await settle();

    expect(h.games).toHaveLength(1);
    expect(h.game.context.gameId).toBe('orbit-ops');
    expect(h.controller.illustrations).toHaveProperty('step-1');
    expect(h.controller.illustrations).not.toHaveProperty('slow-step');
    expect(h.controller.status).toBe('ready');
  });

  it('creates nothing when the player leaves before the module has arrived', async () => {
    const h = createHarness();
    h.controller.attachSurface(h.dom);
    h.state.dispatch({ type: 'START_GAME', gameId: 'laser-link' });
    h.state.dispatch({ type: 'BACK' });
    h.state.dispatch({ type: 'START_GAME', gameId: 'orbit-ops' });
    await settle();

    expect(h.games).toHaveLength(1);
    expect(h.game.context.gameId).toBe('orbit-ops');
    expect(h.statuses).toEqual(['loading', 'idle', 'loading', 'ready']);
  });
});

describe('SessionController: play', () => {
  it('starts the game on BEGIN_PLAY', async () => {
    const h = createHarness();
    await h.openBriefing();
    h.audio.log.length = 0;

    h.state.dispatch({ type: 'BEGIN_PLAY' });

    expect(h.game.calls).toEqual(['resize 360x640', 'start']);
    expect(h.game.context.input.enabled).toBe(true);
    expect(h.audio.log).toContain('sfx game.start');
    // The music during play is the game's own choice (made in start()), and nobody else's.
    expect(musicLog(h)).toEqual(['music pulse']);
  });

  it('simulates in fixed steps and counts play time', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(1); // the first frame after a start only draws
    h.frames.run(60);

    expect(h.game.updates).toBe(60);
    expect(h.controller.current?.elapsed).toBeCloseTo(1, 9);
    // The time already includes the step that is being simulated.
    expect(h.game.elapsedInUpdate[0]).toBeCloseTo(FIXED_DT, 12);
    expect(h.game.elapsedInUpdate[59]).toBeCloseTo(1, 9);
  });

  it('delivers input while playing', async () => {
    const h = createHarness();
    await h.play();
    h.pointers.touch(1, 10, 10);
    h.pointers.lift(1);
    h.keys.keyDown('ArrowUp');
    h.keys.keyUp('ArrowUp');
    expect(h.game.heard).toEqual(['down 1', 'up 1', 'thrust press', 'thrust release']);
  });

  it('passes the loop statistics on while the loop runs', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(70);
    expect(h.controller.stats?.fps).toBeCloseTo(60, 0);
    h.state.dispatch({ type: 'PAUSE' });
    expect(h.controller.stats).toBeNull();
  });

  it('gives the game every frame with its own time and interpolation', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(1);
    // Frames 25 ms apart: one and a half steps each, so alpha moves.
    h.frames.run(4, 25);
    const drawn = h.game.frames.slice(-4);
    expect(drawn.map((frame) => Math.round(frame.dt * 1e6) / 1e6)).toEqual([
      0.025, 0.025, 0.025, 0.025,
    ]);
    expect(drawn[3]?.time).toBeCloseTo(0.1, 9);
    expect(drawn.map((frame) => Math.round(frame.alpha * 100) / 100)).toEqual([0.5, 0, 0.5, 0]);
    expect(h.surface.ctx.calls.save).toBe(h.surface.ctx.calls.restore);
    expect(h.surface.begins).toBe(h.game.frames.length);
  });

  it('starts as soon as it can when BEGIN_PLAY comes before the game is ready', async () => {
    const h = createHarness();
    h.state.dispatch({ type: 'START_GAME', gameId: 'laser-link' });
    h.state.dispatch({ type: 'BEGIN_PLAY' });
    expect(h.games).toEqual([]);

    h.controller.attachSurface(h.dom);
    await settle();

    expect(h.statuses).toEqual(['loading', 'ready']);
    expect(h.game.calls).toEqual(['resize 360x640', 'start']);
    expect(h.game.context.input.enabled).toBe(true);
    h.frames.run(3);
    expect(h.game.updates).toBe(2);
  });

  it('starts a game only once', async () => {
    const h = createHarness();
    await h.play();
    h.state.dispatch({ type: 'PAUSE' });
    h.state.dispatch({ type: 'RESUME' });
    expect(h.game.calls.filter((call) => call === 'start')).toHaveLength(1);
  });
});

describe('SessionController: pause and resume', () => {
  it('freezes the simulation, stops the loop and tells the game', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(11);
    expect(h.game.updates).toBe(10);
    const framesBefore = h.game.frames.length;

    h.state.dispatch({ type: 'PAUSE' });

    expect(h.game.calls).toEqual(['resize 360x640', 'start', 'pause']);
    expect(h.frames.waiting).toBe(false);
    h.frames.run(30);
    expect(h.game.updates).toBe(10);
    expect(h.game.frames.length).toBe(framesBefore);
    expect(h.controller.current?.elapsed).toBeCloseTo(10 / 60, 9);
  });

  it('releases everything that is held, so nothing stays stuck', async () => {
    const h = createHarness();
    await h.play();
    h.pointers.touch(1, 50, 60);
    h.keys.keyDown('ArrowUp');
    h.game.heard.length = 0;

    h.state.dispatch({ type: 'PAUSE' });

    expect(h.game.heard).toEqual(['up 1 cancelled', 'thrust release']);
    expect(h.game.context.input.enabled).toBe(false);
    expect(h.game.context.input.pointers.size).toBe(0);
    expect(h.game.context.input.isHeld('thrust')).toBe(false);
    // The releases reached the game before it was told about the pause.
    expect(h.game.timeline.slice(-3)).toEqual(['up 1 cancelled', 'thrust release', 'pause']);

    // Input during the pause goes nowhere, and neither does the late release.
    h.pointers.touch(2, 1, 1);
    h.keys.keyUp('ArrowUp');
    h.game.context.input.trigger('thrust');
    expect(h.game.heard).toEqual(['up 1 cancelled', 'thrust release']);
  });

  it('continues exactly where it stopped', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(11);
    h.state.dispatch({ type: 'PAUSE' });
    const paused = h.controller.current;

    h.state.dispatch({ type: 'RESUME' });

    expect(h.game.calls).toEqual(['resize 360x640', 'start', 'pause', 'resume']);
    expect(h.controller.current).toBe(paused);
    expect(h.game.context.input.enabled).toBe(true);
    h.frames.run(6);
    // Again the first frame after the start of the loop only draws.
    expect(h.game.updates).toBe(15);
    expect(h.controller.current?.elapsed).toBeCloseTo(15 / 60, 9);
  });

  it('does not bring back what was held before the pause', async () => {
    const h = createHarness();
    await h.play();
    h.pointers.touch(1, 50, 60);
    h.keys.keyDown('ArrowUp');
    h.state.dispatch({ type: 'PAUSE' });
    h.state.dispatch({ type: 'RESUME' });
    h.game.heard.length = 0;

    h.pointers.drag(1, 70, 80);
    h.pointers.lift(1);
    h.keys.keyDown('ArrowUp', true);
    h.keys.keyUp('ArrowUp');

    expect(h.game.heard).toEqual([]);
  });

  it('plays the music at half volume while paused', async () => {
    const h = createHarness();
    await h.play();
    expect(lastVolumes(h)).toBe('volumes 0.8 0.6 0.9');
    h.state.dispatch({ type: 'PAUSE' });
    expect(lastVolumes(h)).toBe(`volumes 0.8 ${0.6 * PAUSED_MUSIC_FACTOR} 0.9`);
    h.state.dispatch({ type: 'OPEN_SETTINGS' });
    h.settings.set('musicVolume', 100);
    // Changing the volume in the settings keeps the music ducked.
    expect(lastVolumes(h)).toBe('volumes 0.8 0.5 0.9');
    h.state.dispatch({ type: 'BACK' });
    h.state.dispatch({ type: 'RESUME' });
    expect(lastVolumes(h)).toBe('volumes 0.8 1 0.9');
  });

  it('simply stays paused in the settings and in the review of the instructions', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(5);
    h.state.dispatch({ type: 'PAUSE' });
    const callsWhenPaused = [...h.game.calls];
    const updates = h.game.updates;

    h.state.dispatch({ type: 'OPEN_SETTINGS' });
    h.frames.run(5);
    h.state.dispatch({ type: 'BACK' });
    h.state.dispatch({ type: 'OPEN_INSTRUCTIONS' });
    h.frames.run(5);
    h.state.dispatch({ type: 'BACK' });

    expect(h.state.snapshot.state).toBe(GameState.PAUSED);
    expect(h.game.calls).toEqual(callsWhenPaused);
    expect(h.game.updates).toBe(updates);
    expect(h.games).toHaveLength(1);
    expect(h.controller.status).toBe('ready');
    expect(h.game.context.input.enabled).toBe(false);

    h.state.dispatch({ type: 'RESUME' });
    h.frames.run(3);
    expect(h.game.updates).toBe(updates + 2);
  });

  it('redraws one frame when the screen changes size during a pause', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(5);
    h.state.dispatch({ type: 'PAUSE' });
    const frames = h.game.frames.length;
    const time = h.game.frames[frames - 1]?.time;

    h.surface.resizeTo(640, 360);

    expect(h.game.calls[h.game.calls.length - 1]).toBe('resize 640x360');
    expect(h.game.frames.length).toBe(frames + 1);
    // A frame that takes no time: cosmetic animation does not move during a pause.
    expect(h.game.frames[frames]).toMatchObject({ dt: 0, time });
    expect(h.frames.waiting).toBe(false);
  });

  it('resizes without an extra frame while the loop is running', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(5);
    const frames = h.game.frames.length;
    h.surface.resizeTo(640, 360);
    expect(h.game.calls[h.game.calls.length - 1]).toBe('resize 640x360');
    expect(h.game.frames.length).toBe(frames);
  });
});

describe('SessionController: the end of a session', () => {
  it('plays the outro, saves the outcome and reports it to the state machine', async () => {
    const h = createHarness({ scripts: { 'laser-link': winningAfter(10) } });
    await h.play();
    h.controller.setNextSeed(5);
    h.frames.run(1);
    h.frames.run(10);

    // The game has ended: input is off at once, the rest waits for the outro.
    expect(h.controller.current?.ended).toBe(true);
    expect(h.game.context.input.enabled).toBe(false);
    expect(h.state.snapshot.state).toBe(GameState.PLAYING);
    expect(h.save.record('laser-link').plays).toBe(0);

    h.frames.run(OUTRO_STEPS - 1);
    expect(h.state.snapshot.state).toBe(GameState.PLAYING);
    expect(h.game.updates).toBe(10 + OUTRO_STEPS - 1);
    h.audio.log.length = 0;

    h.frames.run(1);

    expect(h.game.updates).toBe(10 + OUTRO_STEPS);
    expect(h.state.snapshot.state).toBe(GameState.OUTCOME);
    expect(h.state.snapshot.outcome).toMatchObject({
      gameId: 'laser-link',
      result: 'success',
      score: 250,
      medal: 'silver',
      newBest: true,
      elapsedSeconds: 0.167,
    });
    expect(h.save.record('laser-link')).toMatchObject({
      plays: 1,
      wins: 1,
      bestScore: 250,
      medal: 'silver',
    });
    expect(h.audio.log).toEqual(['sfx game.success', 'music null']);
    expect(h.haptics.pulse).toHaveBeenLastCalledWith('success');

    // The loop has stopped; the last picture stays on the canvas.
    expect(h.frames.waiting).toBe(false);
    const updates = h.game.updates;
    h.frames.run(10);
    expect(h.game.updates).toBe(updates);
    expect(h.controller.stats).toBeNull();
    // The session is still there for the outcome screen.
    expect(h.controller.current).toBe(h.game.context.session);
    expect(h.game.calls).not.toContain('destroy');
  });

  it('reports a failure with its own sound', async () => {
    const h = createHarness({
      scripts: {
        'laser-link': {
          update(game) {
            if (game.updates === 3) game.context.session.fail('beam-lost', { outroSeconds: 0 });
          },
        },
      },
    });
    await h.play();
    h.frames.run(4);

    expect(h.state.snapshot.state).toBe(GameState.OUTCOME);
    expect(h.state.snapshot.outcome).toMatchObject({ result: 'failure', reasonId: 'beam-lost' });
    expect(h.save.record('laser-link')).toMatchObject({ plays: 1, wins: 0, bestScore: null });
    expect(h.audio.log).toContain('sfx game.failure');
    expect(h.haptics.pulse).toHaveBeenLastCalledWith('failure');
  });

  it('ends at once when the game asks for no outro', async () => {
    const h = createHarness({ scripts: { 'laser-link': winningAfter(4, 50, 0) } });
    await h.play();
    h.frames.run(5);
    expect(h.game.updates).toBe(4);
    expect(h.state.snapshot.state).toBe(GameState.OUTCOME);
  });

  it('honours the length of the outro the game asks for', async () => {
    const h = createHarness({ scripts: { 'laser-link': winningAfter(1, 50, 0.5) } });
    await h.play();
    h.frames.run(2 + 29);
    expect(h.state.snapshot.state).toBe(GameState.PLAYING);
    h.frames.run(1);
    expect(h.state.snapshot.state).toBe(GameState.OUTCOME);
    expect(h.game.updates).toBe(1 + 30);
  });

  it('ends a game that finishes from an input handler', async () => {
    const h = createHarness({
      scripts: {
        'laser-link': {
          create(game) {
            game.context.input.pointerDown.connect(() =>
              game.context.session.complete({ score: 10, stats: [], outroSeconds: 0 }),
            );
          },
        },
      },
    });
    await h.play();
    h.frames.run(3);
    h.pointers.touch(1);
    expect(h.state.snapshot.state).toBe(GameState.PLAYING);
    h.frames.run(1);
    expect(h.state.snapshot.state).toBe(GameState.OUTCOME);
  });

  it('does not count the outro as play time', async () => {
    const h = createHarness({ scripts: { 'laser-link': winningAfter(30) } });
    await h.play();
    h.frames.run(1 + 30 + OUTRO_STEPS);
    expect(h.state.snapshot.outcome?.elapsedSeconds).toBe(0.5);
  });

  it('pauses and resumes during the outro without losing the outcome', async () => {
    const h = createHarness({ scripts: { 'laser-link': winningAfter(5) } });
    await h.play();
    h.frames.run(1 + 5 + 20);
    h.state.dispatch({ type: 'PAUSE' });
    h.frames.run(200);
    expect(h.state.snapshot.state).toBe(GameState.PAUSED);

    h.state.dispatch({ type: 'RESUME' });
    // The game has ended, so its input stays off.
    expect(h.game.context.input.enabled).toBe(false);
    h.frames.run(1 + OUTRO_STEPS - 20);
    expect(h.state.snapshot.state).toBe(GameState.OUTCOME);
    expect(h.save.record('laser-link').plays).toBe(1);
  });

  it('redraws one frame when the screen changes size on the outcome screen', async () => {
    const h = createHarness({ scripts: { 'laser-link': winningAfter(1, 50, 0) } });
    await h.play();
    h.frames.run(2);
    const frames = h.game.frames.length;
    h.surface.resizeTo(414, 896);
    expect(h.game.frames.length).toBe(frames + 1);
  });

  it('is silent on the outcome screen and back to the hub music in the menu', async () => {
    const h = createHarness({ scripts: { 'laser-link': winningAfter(1, 50, 0) } });
    await h.play();
    expect(musicLog(h)).toEqual(['music hub', 'music hub', 'music pulse']);
    h.audio.log.length = 0;
    h.frames.run(2);
    expect(musicLog(h)).toEqual(['music null']);
    h.state.dispatch({ type: 'EXIT_TO_MENU' });
    expect(musicLog(h)).toEqual(['music null', 'music hub']);
  });
});

describe('SessionController: restart', () => {
  it('replaces the session by a fresh one after the outcome', async () => {
    const h = createHarness({ scripts: { 'laser-link': winningAfter(8, 120, 0) } });
    await h.play();
    h.frames.run(9);
    const first = h.game;
    const firstView = h.controller.current;
    expect(h.state.snapshot.state).toBe(GameState.OUTCOME);
    h.statuses.length = 0;
    h.views.length = 0;

    h.state.dispatch({ type: 'RESTART' });
    expect(h.controller.status).toBe('loading');
    expect(first.calls[first.calls.length - 1]).toBe('destroy');
    // The module is known from the first round, so the briefing has its pictures at once.
    expect(h.controller.illustrations).toHaveProperty('step-1');
    await settle();

    expect(h.statuses).toEqual(['loading', 'ready']);
    expect(h.games).toHaveLength(2);
    const second = h.game;
    expect(second).not.toBe(first);
    expect(h.views).toEqual([null, second.context.session]);
    expect(h.controller.current).not.toBe(firstView);

    // Everything is new: seed, tracker, input, record...
    expect(second.context.seed).not.toBe(first.context.seed);
    expect(second.context.session).not.toBe(first.context.session);
    expect(second.context.input).not.toBe(first.context.input);
    expect(h.controller.current).toMatchObject({ elapsed: 0, progress: 0, score: 0, ended: false });
    expect(second.context.record).toMatchObject({ plays: 1, bestScore: 120 });
    expect(second.context.input.enabled).toBe(false);
    expect(second.updates).toBe(0);
    // ...except the settings (SFR-09) and the surface it draws on.
    expect(second.context.settings).toBe(first.context.settings);
    expect(second.context.canvas).toBe(first.context.canvas);
    expect(h.surfaces).toHaveLength(1);
    // The module is loaded once, however often the game is restarted.
    expect(h.loads).toEqual(['laser-link']);
  });

  it('restarts from the pause menu too', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(20);
    h.state.dispatch({ type: 'PAUSE' });
    const first = h.game;

    h.state.dispatch({ type: 'RESTART' });
    await settle();

    expect(first.calls).toContain('destroy');
    expect(h.games).toHaveLength(2);
    expect(h.controller.current?.elapsed).toBe(0);
    expect(h.save.record('laser-link').plays).toBe(0);
    // Back in the briefing: hub music at full volume, and the preview is being drawn.
    expect(musicLog(h).pop()).toBe('music hub');
    expect(lastVolumes(h)).toBe('volumes 0.8 0.6 0.9');
    expect(h.frames.waiting).toBe(true);

    h.state.dispatch({ type: 'BEGIN_PLAY' });
    h.frames.run(4);
    expect(h.game.updates).toBe(3);
  });

  it('shuts the old session down completely', async () => {
    const h = createHarness();
    const ours = document.createElement('span');
    h.dom.panel.appendChild(ours);
    await h.play();
    const first = h.game;
    const firstPointers = h.pointers;
    const firstKeys = h.keys;
    firstPointers.touch(1);
    first.heard.length = 0;
    h.state.dispatch({ type: 'PAUSE' });
    h.state.dispatch({ type: 'RESTART' });

    // The old game heard its releases, then was destroyed and cut off.
    expect(first.heard).toEqual(['up 1 cancelled']);
    expect(firstPointers.destroyed).toBe(true);
    expect(firstKeys.destroyed).toBe(true);
    expect(first.context.session.ended).toBe(true);
    // What the game left in the panel and the overlay is gone; our own element is not.
    expect(Array.from(h.dom.panel.childNodes)).toEqual([ours]);
    expect(h.dom.overlay.childNodes.length).toBe(0);

    await settle();
    expect(Array.from(h.dom.panel.childNodes)).toEqual([ours, h.game.button]);

    // Calls from the dead game reach nobody.
    const heard = vi.fn();
    h.controller.current?.milestoneReached.connect(heard);
    first.context.session.milestone('ghost');
    first.context.input.trigger('thrust');
    expect(heard).not.toHaveBeenCalled();
  });

  it('gives every session its own seed, or the one set for it', async () => {
    const h = createHarness();
    await h.play();
    const first = h.game.context.seed;
    h.state.dispatch({ type: 'PAUSE' });
    h.controller.setNextSeed(424242);
    h.state.dispatch({ type: 'RESTART' });
    await settle();
    expect(h.game.context.seed).toBe(424242);

    h.state.dispatch({ type: 'BEGIN_PLAY' });
    h.state.dispatch({ type: 'PAUSE' });
    h.state.dispatch({ type: 'RESTART' });
    await settle();
    const third = h.game.context.seed;
    expect(third).not.toBe(424242);
    expect(third).not.toBe(first);
  });

  it('uses the seed as the generator normalises it', async () => {
    const h = createHarness();
    h.controller.setNextSeed(-1);
    await h.openBriefing();
    expect(h.game.context.seed).toBe(4294967295);
    expect(h.controller.current?.seed).toBe(4294967295);
  });
});

describe('SessionController: leaving a session', () => {
  it('destroys the session on EXIT_TO_MENU', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(5);
    h.state.dispatch({ type: 'PAUSE' });
    const game = h.game;

    h.state.dispatch({ type: 'EXIT_TO_MENU' });

    expect(game.calls[game.calls.length - 1]).toBe('destroy');
    expect(h.controller.status).toBe('idle');
    expect(h.controller.current).toBeNull();
    expect(h.controller.illustrations).toBeNull();
    expect(h.frames.waiting).toBe(false);
    expect(musicLog(h).pop()).toBe('music hub');
    expect(lastVolumes(h)).toBe('volumes 0.8 0.6 0.9');
    // An abandoned session is not a played one.
    expect(h.save.record('laser-link').plays).toBe(0);

    h.controller.attachSurface(null);
    expect(h.surface.destroyed).toBe(true);
    expect(h.state.snapshot.notice).toBeNull();
  });

  it('destroys the session when somebody else aborts', async () => {
    const h = createHarness();
    await h.play();
    const game = h.game;
    h.pointers.touch(1);
    h.keys.keyDown('ArrowUp');

    h.state.dispatch({ type: 'ABORT', message: 'Stopped from outside.' });

    // The game was told to let go of everything before it was destroyed.
    expect(game.timeline.slice(-3)).toEqual(['up 1 cancelled', 'thrust release', 'destroy']);
    expect(h.controller.status).toBe('idle');
    expect(h.state.snapshot.notice).toBe('Stopped from outside.');
  });

  it('can start another game afterwards', async () => {
    const h = createHarness();
    await h.play('laser-link');
    h.state.dispatch({ type: 'PAUSE' });
    h.state.dispatch({ type: 'EXIT_TO_MENU' });

    await h.play('cruise-control');

    expect(h.loads).toEqual(['laser-link', 'cruise-control']);
    expect(h.game.context.gameId).toBe('cruise-control');
    h.frames.run(3);
    expect(h.game.updates).toBe(2);
  });
});

describe('SessionController: feedback every game gets', () => {
  it('sounds and vibrates the warnings', async () => {
    const h = createHarness();
    await h.play();
    h.audio.log.length = 0;

    h.game.context.session.setResource('power', 25);
    expect(h.audio.log).toEqual(['sfx warn.low']);
    expect(h.haptics.pulse).toHaveBeenLastCalledWith('warning');

    h.game.context.session.setResource('power', 5);
    expect(h.audio.log).toEqual(['sfx warn.low', 'sfx warn.critical']);
    expect(h.haptics.pulse).toHaveBeenCalledTimes(2);
  });

  it('celebrates milestones', async () => {
    const h = createHarness();
    await h.play();
    h.audio.log.length = 0;
    h.game.context.session.milestone('Halfway');
    expect(h.audio.log).toEqual(['sfx game.milestone']);
  });

  it('answers a rejected action', async () => {
    const h = createHarness();
    await h.play();
    h.audio.log.length = 0;
    h.game.context.session.reject('Not now');
    expect(h.audio.log).toEqual(['sfx ui.error']);
    expect(h.haptics.pulse).toHaveBeenLastCalledWith('warning');
  });

  it('chimes for a topic and unlocks it in the mission log', async () => {
    const h = createHarness();
    await h.play();
    h.audio.log.length = 0;
    h.game.context.session.psycheEvent('laser-link.aim-ahead');
    h.game.context.session.psycheEvent('laser-link.aim-ahead');
    h.game.context.session.psycheEvent('not.a.topic');
    expect(h.audio.log).toEqual(['sfx info.fact']);
    expect(h.save.topicsSeen).toEqual(['laser-link.aim-ahead']);
  });
});

describe('SessionController: holding for a modal', () => {
  it('freezes the simulation and input but keeps drawing, without changing the state', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(6);
    h.pointers.touch(1);
    h.game.heard.length = 0;
    const frames = h.game.frames.length;

    h.controller.holdForModal(true);

    expect(h.state.snapshot.state).toBe(GameState.PLAYING);
    expect(h.game.heard).toEqual(['up 1 cancelled']);
    expect(h.game.context.input.enabled).toBe(false);
    expect(h.game.calls).not.toContain('pause');
    h.frames.run(10);
    expect(h.game.updates).toBe(5);
    expect(h.game.frames.length).toBe(frames + 10);
    expect(h.controller.current?.elapsed).toBeCloseTo(5 / 60, 9);

    h.controller.holdForModal(false);
    expect(h.game.context.input.enabled).toBe(true);
    h.frames.run(4);
    expect(h.game.updates).toBe(9);
  });

  it('keeps the picture still while held', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(1);
    h.frames.run(1, 25);
    const alphaBefore = h.game.frames[h.game.frames.length - 1]?.alpha;
    expect(alphaBefore).toBeCloseTo(0.5, 6);

    h.controller.holdForModal(true);
    h.frames.run(3, 25);

    const held = h.game.frames.slice(-3);
    expect(held.map((frame) => frame.alpha)).toEqual([alphaBefore, alphaBefore, alphaBefore]);
    // Cosmetic time still runs: only the rules stand still.
    expect(held[2]?.time).toBeGreaterThan(held[0]?.time ?? 0);
  });

  it('counts nested holds', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(3);

    h.controller.holdForModal(true);
    h.controller.holdForModal(true);
    h.controller.holdForModal(false);
    h.frames.run(5);
    expect(h.game.updates).toBe(2);
    expect(h.game.context.input.enabled).toBe(false);

    h.controller.holdForModal(false);
    h.frames.run(5);
    expect(h.game.updates).toBe(7);
    expect(h.game.context.input.enabled).toBe(true);
  });

  it('ignores a release that has no hold', async () => {
    const h = createHarness();
    await h.play();
    h.controller.holdForModal(false);
    h.controller.holdForModal(false);
    h.controller.holdForModal(true);
    h.frames.run(5);
    expect(h.game.updates).toBe(0);
    h.controller.holdForModal(false);
    h.frames.run(5);
    expect(h.game.updates).toBe(5);
  });

  it('stays frozen through a pause and a resume until the hold is released', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(3);
    h.controller.holdForModal(true);
    h.state.dispatch({ type: 'PAUSE' });
    h.state.dispatch({ type: 'RESUME' });
    h.frames.run(5);
    expect(h.game.updates).toBe(2);
    expect(h.game.context.input.enabled).toBe(false);

    h.controller.holdForModal(false);
    h.frames.run(5);
    expect(h.game.updates).toBe(7);
  });

  it('does not resume a paused game when a hold is released', async () => {
    const h = createHarness();
    await h.play();
    h.controller.holdForModal(true);
    h.state.dispatch({ type: 'PAUSE' });
    h.controller.holdForModal(false);
    expect(h.game.context.input.enabled).toBe(false);
    expect(h.frames.waiting).toBe(false);
  });

  it('forgets holds together with the session they were made for', async () => {
    const h = createHarness();
    await h.play();
    h.controller.holdForModal(true);
    h.state.dispatch({ type: 'PAUSE' });
    h.state.dispatch({ type: 'RESTART' });
    await settle();
    h.state.dispatch({ type: 'BEGIN_PLAY' });
    h.frames.run(4);
    expect(h.game.updates).toBe(3);
    // The dialog of the old session closes late: nothing to release any more.
    h.controller.holdForModal(false);
    h.frames.run(2);
    expect(h.game.updates).toBe(5);
  });

  it('does not finish in the very step in which a hold or a pause begins', async () => {
    // The last step of the outro opens a dialog (or pauses) from inside update().
    for (const interruption of ['hold', 'pause'] as const) {
      const h: Harness = createHarness({
        scripts: {
          'laser-link': {
            update(game) {
              if (game.updates === 1) {
                game.context.session.complete({ score: 5, stats: [], outroSeconds: 2 * FIXED_DT });
              }
              if (game.updates !== 3) return;
              if (interruption === 'hold') h.controller.holdForModal(true);
              else h.state.dispatch({ type: 'PAUSE' });
            },
          },
        },
      });
      await h.play();
      h.frames.run(6);
      expect(h.game.updates, interruption).toBe(3);
      expect(h.state.snapshot.state, interruption).toBe(
        interruption === 'hold' ? GameState.PLAYING : GameState.PAUSED,
      );
      expect(h.save.record('laser-link').plays, interruption).toBe(0);

      if (interruption === 'hold') h.controller.holdForModal(false);
      else h.state.dispatch({ type: 'RESUME' });
      h.frames.run(3);
      expect(h.state.snapshot.state, interruption).toBe(GameState.OUTCOME);
      expect(h.save.record('laser-link').plays, interruption).toBe(1);
    }
  });

  it('waits with the end of the outro while held', async () => {
    const h = createHarness({ scripts: { 'laser-link': winningAfter(2, 50, 0.1) } });
    await h.play();
    h.frames.run(3);
    h.controller.holdForModal(true);
    h.frames.run(60);
    expect(h.state.snapshot.state).toBe(GameState.PLAYING);
    h.controller.holdForModal(false);
    h.frames.run(6);
    expect(h.state.snapshot.state).toBe(GameState.OUTCOME);
  });

  it('accepts holds when there is no session', () => {
    const h = createHarness();
    expect(() => {
      h.controller.holdForModal(true);
      h.controller.holdForModal(false);
    }).not.toThrow();
  });
});

describe('SessionController: a hidden page', () => {
  it('pauses a game that is being played and suspends the sound', async () => {
    const h = createHarness();
    await h.play();
    h.pointers.touch(1);
    h.audio.log.length = 0;

    h.setPageVisible(false);

    expect(h.state.snapshot.state).toBe(GameState.PAUSED);
    expect(h.audio.log[0]).toBe('suspend');
    expect(h.game.calls).toContain('pause');
    expect(h.game.heard).toContain('up 1 cancelled');
    expect(h.frames.waiting).toBe(false);
  });

  it('brings back the sound, but not the play, when the page is shown again', async () => {
    const h = createHarness();
    await h.play();
    h.setPageVisible(false);
    h.audio.log.length = 0;

    h.setPageVisible(true);

    expect(h.audio.log).toEqual(['resume']);
    expect(h.state.snapshot.state).toBe(GameState.PAUSED);
    expect(h.game.calls).not.toContain('resume');
  });

  it('only suspends the sound in every other state', async () => {
    const h = createHarness();
    h.setPageVisible(false);
    expect(h.state.snapshot.state).toBe(GameState.MAIN_MENU);

    h.setPageVisible(true);
    await h.openBriefing();
    h.setPageVisible(false);
    expect(h.state.snapshot.state).toBe(GameState.INSTRUCTIONS);
    expect(h.audio.log.filter((line) => line === 'suspend')).toHaveLength(2);
    expect(h.audio.log.filter((line) => line === 'resume')).toHaveLength(1);
  });
});

describe('SessionController: when things go wrong', () => {
  async function expectAbortedWith(h: Harness, message: string): Promise<void> {
    await settle();
    expect(h.state.snapshot.state).toBe(GameState.MAIN_MENU);
    expect(h.state.snapshot.notice).toBe(message);
    expect(h.controller.status).toBe('idle');
    expect(h.controller.current).toBeNull();
    expect(h.frames.waiting).toBe(false);
    expect(h.errorLog).toHaveBeenCalled();
  }

  it('aborts with a friendly message when the module cannot be loaded', async () => {
    let attempts = 0;
    const h = createHarness({
      expectErrors: true,
      loaders: {
        'laser-link': () => {
          attempts++;
          return Promise.reject(new Error('network down'));
        },
      },
    });
    await h.openBriefing('laser-link');

    await expectAbortedWith(h, MESSAGES.loadFailed);
    expect(h.statuses).toEqual(['loading', 'error', 'idle']);
    expect(h.games).toEqual([]);

    // A failed load is not remembered: the next try asks again.
    await h.openBriefing('laser-link');
    expect(attempts).toBe(2);
  });

  it('aborts when a loader throws or delivers something that is not a game', async () => {
    const broken = createHarness({
      expectErrors: true,
      loaders: {
        'laser-link': () => {
          throw new Error('loader bug');
        },
        'orbit-ops': () => Promise.resolve({ default: {} as MiniGameModule }),
      },
    });
    await broken.openBriefing('laser-link');
    await expectAbortedWith(broken, MESSAGES.loadFailed);
    await broken.openBriefing('orbit-ops');
    await expectAbortedWith(broken, MESSAGES.loadFailed);
  });

  it('aborts and cleans up when create() throws', async () => {
    const h = createHarness({
      expectErrors: true,
      scripts: {
        'laser-link': {
          create() {
            throw new Error('bug in create');
          },
        },
      },
    });
    await h.openBriefing('laser-link');

    await expectAbortedWith(h, MESSAGES.loadFailed);
    expect(h.statuses).toEqual(['loading', 'error', 'idle']);
    expect(h.views).toEqual([]);
    expect(h.pointers.destroyed).toBe(true);
    expect(h.keys.destroyed).toBe(true);
    // The half-built game left a button behind; it is gone.
    expect(h.dom.panel.childNodes.length).toBe(0);
    expect(h.dom.overlay.childNodes.length).toBe(0);

    // Another game still works.
    await h.play('orbit-ops');
    h.frames.run(3);
    expect(h.game.updates).toBe(2);
  });

  it('aborts when the game ends its session inside create()', async () => {
    const h = createHarness({
      expectErrors: true,
      scripts: {
        'laser-link': {
          create(game) {
            game.context.session.fail('too-early');
          },
        },
      },
    });
    await h.openBriefing('laser-link');
    await expectAbortedWith(h, MESSAGES.loadFailed);
    expect(h.game.calls).toContain('destroy');
    expect(h.save.record('laser-link').plays).toBe(0);
  });

  it('aborts when the first resize or render throws', async () => {
    for (const hook of ['resize', 'render'] as const) {
      const h = createHarness({
        expectErrors: true,
        scripts: {
          'laser-link': {
            [hook]() {
              throw new Error(`bug in ${hook}`);
            },
          },
        },
      });
      await h.openBriefing('laser-link');
      await expectAbortedWith(h, MESSAGES.loadFailed);
      expect(h.game.calls).toContain('destroy');
    }
  });

  it('aborts when start() throws', async () => {
    const h = createHarness({
      expectErrors: true,
      scripts: {
        'laser-link': {
          start() {
            throw new Error('bug in start');
          },
        },
      },
    });
    await h.play('laser-link');
    await expectAbortedWith(h, MESSAGES.crashed);
    expect(h.game.calls).toContain('destroy');
  });

  it('aborts when update() throws, and never leaves the app frozen', async () => {
    const h = createHarness({
      expectErrors: true,
      scripts: {
        'laser-link': {
          update(game) {
            if (game.updates === 5) throw new Error('bug in update');
          },
        },
      },
    });
    await h.play('laser-link');
    h.frames.run(10);

    await expectAbortedWith(h, MESSAGES.crashed);
    expect(h.statuses).toEqual(['loading', 'ready', 'error', 'idle']);
    expect(h.game.updates).toBe(5);
    expect(h.game.calls[h.game.calls.length - 1]).toBe('destroy');
    expect(h.game.context.input.enabled).toBe(false);
    expect(h.save.record('laser-link').plays).toBe(0);

    // The player can start again right away.
    await h.play('orbit-ops');
    h.frames.run(3);
    expect(h.game.updates).toBe(2);
  });

  it('aborts when render() throws during play', async () => {
    const h = createHarness({
      expectErrors: true,
      scripts: {
        'laser-link': {
          render(game) {
            if (game.frames.length === 4) throw new Error('bug in render');
          },
        },
      },
    });
    await h.play('laser-link');
    h.frames.run(10);
    await expectAbortedWith(h, MESSAGES.crashed);
    // The context was restored although the game threw in the middle of drawing.
    expect(h.surface.ctx.calls.save).toBe(h.surface.ctx.calls.restore);
  });

  it('aborts when onPause(), onResume() or a later resize throws', async () => {
    for (const hook of ['pause', 'resume'] as const) {
      const h = createHarness({
        expectErrors: true,
        scripts: {
          'laser-link': {
            [hook]() {
              throw new Error(`bug in ${hook}`);
            },
          },
        },
      });
      await h.play('laser-link');
      h.state.dispatch({ type: 'PAUSE' });
      h.state.dispatch({ type: 'RESUME' });
      await expectAbortedWith(h, MESSAGES.crashed);
    }

    const h = createHarness({
      expectErrors: true,
      scripts: {
        'laser-link': {
          resize(game) {
            if (game.calls.length > 1) throw new Error('bug in resize');
          },
        },
      },
    });
    await h.play('laser-link');
    h.surface.resizeTo(100, 100);
    await expectAbortedWith(h, MESSAGES.crashed);
  });

  it('aborts when the simulated steps of the test hooks throw', async () => {
    const h = createHarness({
      expectErrors: true,
      scripts: {
        'laser-link': {
          update() {
            throw new Error('bug in update');
          },
        },
      },
    });
    await h.play('laser-link');
    h.controller.debugAdvance(1);
    await expectAbortedWith(h, MESSAGES.crashed);
  });

  it('survives a game that throws in destroy()', async () => {
    const h = createHarness({
      expectErrors: true,
      scripts: {
        'laser-link': {
          destroy() {
            throw new Error('bug in destroy');
          },
        },
      },
    });
    await h.play('laser-link');
    h.state.dispatch({ type: 'PAUSE' });
    expect(() => h.state.dispatch({ type: 'EXIT_TO_MENU' })).not.toThrow();
    expect(h.controller.status).toBe('idle');
    expect(h.errorLog).toHaveBeenCalled();
    expect(h.state.snapshot.notice).toBeNull();
    expect(h.dom.panel.childNodes.length).toBe(0);
  });

  it('waits with the abort while the state machine cannot take it', async () => {
    // In SETTINGS (opened from the pause menu) an ABORT is not allowed.
    const h = createHarness({
      expectErrors: true,
      scripts: {
        'laser-link': {
          render(game) {
            if (game.context.view.width === 100) throw new Error('bug in render');
          },
        },
      },
    });
    await h.play('laser-link');
    h.state.dispatch({ type: 'PAUSE' });
    h.state.dispatch({ type: 'OPEN_SETTINGS' });
    const refused = vi.fn();
    h.state.rejected.connect(refused);

    h.surface.resizeTo(100, 100);

    // The broken session is gone at once; the state machine follows when it can.
    expect(h.state.snapshot.state).toBe(GameState.SETTINGS);
    expect(h.controller.status).toBe('error');
    expect(h.controller.current).toBeNull();
    expect(h.game.calls).toContain('destroy');
    expect(refused).not.toHaveBeenCalled();

    h.state.dispatch({ type: 'BACK' });

    await expectAbortedWith(h, MESSAGES.crashed);
  });

  it('aborts when no drawing surface can be made', async () => {
    const late = createHarness({
      expectErrors: true,
      brokenSurface: true,
    });
    late.state.dispatch({ type: 'START_GAME', gameId: 'laser-link' });
    late.controller.attachSurface(late.dom);
    await expectAbortedWith(late, MESSAGES.loadFailed);

    // The same when the surface was attached before a game was chosen.
    const early = createHarness({
      expectErrors: true,
      brokenSurface: true,
    });
    early.controller.attachSurface(early.dom);
    expect(early.state.snapshot.state).toBe(GameState.MAIN_MENU);
    early.state.dispatch({ type: 'START_GAME', gameId: 'laser-link' });
    await expectAbortedWith(early, MESSAGES.loadFailed);
  });

  it('sends the player to the menu if the state machine refuses the end of a session', async () => {
    // A safety net: the loop has stopped by then, so staying would mean a frozen screen.
    const h = createHarness({
      expectErrors: true,
      refuseSessionEnded: true,
      scripts: { 'laser-link': winningAfter(1, 50, 0) },
    });
    await h.play('laser-link');
    h.frames.run(2);
    await expectAbortedWith(h, MESSAGES.crashed);
    expect(h.game.calls).toContain('destroy');
  });

  it('logs the cause for developers', async () => {
    const cause = new Error('bug in update');
    const h = createHarness({
      expectErrors: true,
      scripts: {
        'laser-link': {
          update() {
            throw cause;
          },
        },
      },
    });
    await h.play('laser-link');
    h.frames.run(2);
    expect(h.errorLog).toHaveBeenCalledWith(expect.stringContaining('SessionController'), cause);
  });
});

describe('SessionController: the surface', () => {
  it('passes insets on and resizes the game with the new viewport', async () => {
    const h = createHarness();
    await h.play();
    h.controller.setInsets({ top: 56, right: 0, bottom: 120, left: 0 });

    expect(h.surface.viewport.safe).toEqual({ x: 0, y: 56, width: 360, height: 464 });
    expect(h.game.calls[h.game.calls.length - 1]).toBe('resize 360x640');
    expect(h.game.context.view.safe.height).toBe(464);

    // The same insets again: nothing to do.
    const calls = h.game.calls.length;
    h.controller.setInsets({ top: 56, right: 0, bottom: 120, left: 0 });
    expect(h.game.calls.length).toBe(calls);
  });

  it('remembers insets that were set before the surface was attached', async () => {
    const h = createHarness();
    h.controller.setInsets({ top: 40, right: 0, bottom: 90, left: 0 });
    await h.openBriefing();
    expect(h.game.context.view.safe).toEqual({ x: 0, y: 40, width: 360, height: 510 });
  });

  it('goes back to waiting when the surface is detached during the briefing', async () => {
    const h = createHarness();
    h.controller.setNextSeed(31);
    await h.openBriefing();
    const first = h.game;

    h.controller.attachSurface(null);

    expect(first.calls).toContain('destroy');
    expect(h.surfaces[0]?.destroyed).toBe(true);
    expect(h.controller.status).toBe('loading');
    expect(h.controller.current).toBeNull();
    expect(h.state.snapshot.state).toBe(GameState.INSTRUCTIONS);

    h.controller.attachSurface(createGameSurface());
    expect(h.controller.status).toBe('ready');
    expect(h.games).toHaveLength(2);
    // It is the same session request, so it keeps its seed.
    expect(h.game.context.seed).toBe(31);
    expect(h.loads).toEqual(['laser-link']);
  });

  it('moves a session that has not started to a new surface', async () => {
    const h = createHarness();
    await h.openBriefing();
    const other = createGameSurface();
    h.controller.attachSurface(other);
    expect(h.games).toHaveLength(2);
    expect(h.game.context.canvas).toBe(other.canvas);
    expect(h.surfaces[0]?.destroyed).toBe(true);
    expect(h.controller.status).toBe('ready');
  });

  it('lets the surface go on the outcome screen without any fuss', async () => {
    const h = createHarness({ scripts: { 'laser-link': winningAfter(1, 50, 0) } });
    await h.play();
    h.frames.run(2);
    expect(h.state.snapshot.state).toBe(GameState.OUTCOME);
    const game = h.game;

    h.controller.attachSurface(null);

    expect(h.state.snapshot.state).toBe(GameState.OUTCOME);
    expect(h.state.snapshot.outcome?.score).toBe(50);
    expect(game.calls).toContain('destroy');
    expect(h.controller.status).toBe('idle');
    expect(h.controller.current).toBeNull();

    // Attaching a surface again does not bring the finished session back...
    h.controller.attachSurface(createGameSurface());
    expect(h.games).toHaveLength(1);
    // ...but a restart works as usual.
    h.state.dispatch({ type: 'RESTART' });
    await settle();
    expect(h.controller.status).toBe('ready');
    expect(h.games).toHaveLength(2);
    expect(h.game.calls).not.toContain('start');
  });

  it('ends a paused game too when its surface is taken away', async () => {
    const h = createHarness({ expectErrors: true });
    await h.play();
    h.state.dispatch({ type: 'PAUSE' });
    h.controller.attachSurface(null);
    expect(h.state.snapshot.state).toBe(GameState.MAIN_MENU);
    expect(h.state.snapshot.notice).toBe(MESSAGES.crashed);
  });

  it('ends a game that is being played when its surface is taken away', async () => {
    const h = createHarness({ expectErrors: true });
    await h.play();
    h.frames.run(5);

    h.controller.attachSurface(null);

    expect(h.state.snapshot.state).toBe(GameState.MAIN_MENU);
    expect(h.state.snapshot.notice).toBe(MESSAGES.crashed);
    expect(h.game.calls).toContain('destroy');
    expect(h.surface.destroyed).toBe(true);
    expect(h.controller.status).toBe('idle');
  });
});

describe('SessionController: graphics quality', () => {
  it('draws at up to 2x on high quality and 1.5x on low', async () => {
    expect(MAX_DPR).toEqual({ low: 1.5, high: 2 });

    const high = createHarness();
    await high.openBriefing();
    expect(high.surface.maxDpr).toBe(2);

    const low = createHarness({ device: (device) => (device.tier = 'low') });
    await low.openBriefing();
    expect(low.surface.maxDpr).toBe(1.5);
  });

  it('follows the setting while a game is open', async () => {
    const h = createHarness();
    await h.play();
    h.state.dispatch({ type: 'PAUSE' });
    h.state.dispatch({ type: 'OPEN_SETTINGS' });
    const frames = h.game.frames.length;

    h.settings.set('quality', 'low');

    expect(h.surface.maxDpr).toBe(1.5);
    // The new pixel density reaches the game, and the paused picture is redrawn.
    expect(h.game.context.view.dpr).toBe(1.5);
    expect(h.game.frames.length).toBe(frames + 1);

    h.settings.set('quality', 'high');
    expect(h.surface.maxDpr).toBe(2);
  });

  it('lowers the quality once when the frame rate stays low during play', async () => {
    expect(SLOW_FPS).toBe(40);
    expect(SLOW_SECONDS).toBe(4);
    const h = createHarness();
    await h.play();
    h.frames.run(1);

    // 30 ms per frame is about 33 frames per second.
    h.frames.run(Math.round(4500 / 30), 30);
    expect(h.reportSlowFrames).not.toHaveBeenCalled();
    expect(h.settings.game.quality).toBe('high');

    h.frames.run(Math.round(1000 / 30), 30);
    expect(h.reportSlowFrames).toHaveBeenCalledTimes(1);
    expect(h.settings.game.quality).toBe('low');
    expect(h.settings.values.quality).toBe('auto');
    expect(h.surface.maxDpr).toBe(1.5);

    h.frames.run(Math.round(10_000 / 30), 30);
    expect(h.reportSlowFrames).toHaveBeenCalledTimes(1);
  });

  it('is patient with short dips', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(1);
    for (let round = 0; round < 4; round++) {
      h.frames.run(Math.round(3000 / 30), 30);
      h.frames.run(150);
    }
    expect(h.reportSlowFrames).not.toHaveBeenCalled();
  });

  it('leaves an explicit choice alone', async () => {
    const h = createHarness();
    h.settings.set('quality', 'high');
    await h.play();
    h.frames.run(Math.round(12_000 / 30), 30);
    expect(h.reportSlowFrames).not.toHaveBeenCalled();
    expect(h.surface.maxDpr).toBe(2);
  });

  it('does not judge the frame rate by fast-forwarded steps', async () => {
    const h = createHarness();
    await h.play();
    h.frames.run(1);
    // Two slow seconds, so that the measured frame rate is low...
    h.frames.run(Math.round(2000 / 30), 30);
    // ...and then a minute of game time in no time at all.
    h.controller.debugAdvance(60);
    expect(h.reportSlowFrames).not.toHaveBeenCalled();
    expect(h.settings.game.quality).toBe('high');

    // Real frames count again afterwards.
    h.frames.run(Math.round(5000 / 30), 30);
    expect(h.reportSlowFrames).toHaveBeenCalledTimes(1);
  });

  it('measures play only, not the briefing', async () => {
    const h = createHarness();
    await h.openBriefing();
    h.frames.run(Math.round(12_000 / 30), 30);
    expect(h.reportSlowFrames).not.toHaveBeenCalled();
  });
});

describe('SessionController: volume settings', () => {
  it('applies a changed volume at once', () => {
    const h = createHarness();
    h.settings.set('masterVolume', 50);
    expect(lastVolumes(h)).toBe('volumes 0.5 0.6 0.9');
    h.settings.set('sfxVolume', 0);
    expect(lastVolumes(h)).toBe('volumes 0.5 0.6 0');
    h.settings.resetToDefaults();
    expect(lastVolumes(h)).toBe('volumes 0.8 0.6 0.9');
  });

  it('does not touch the volumes for other settings', () => {
    const h = createHarness();
    h.audio.log.length = 0;
    h.settings.set('haptics', false);
    h.settings.set('brightness', 120);
    expect(h.audio.log).toEqual([]);
  });
});

describe('SessionController: for the test hooks', () => {
  it('simulates game time without waiting for frames', async () => {
    const h = createHarness();
    await h.play();
    h.controller.debugAdvance(2);
    expect(h.game.updates).toBe(120);
    expect(h.controller.current?.elapsed).toBeCloseTo(2, 9);
    h.controller.debugAdvance(0.1);
    expect(h.game.updates).toBe(126);
  });

  it('includes the outro and the end of the session', async () => {
    const h = createHarness({ scripts: { 'laser-link': winningAfter(30) } });
    await h.play();
    h.controller.debugAdvance(10);
    expect(h.state.snapshot.state).toBe(GameState.OUTCOME);
    expect(h.state.snapshot.outcome?.elapsedSeconds).toBe(0.5);
    expect(h.game.updates).toBe(30 + OUTRO_STEPS);
    expect(h.save.record('laser-link').plays).toBe(1);
  });

  it('does nothing while the simulation stands still', async () => {
    const h = createHarness();
    h.controller.debugAdvance(1);
    await h.openBriefing();
    h.controller.debugAdvance(1);
    expect(h.game.updates).toBe(0);
    h.state.dispatch({ type: 'BEGIN_PLAY' });
    h.state.dispatch({ type: 'PAUSE' });
    h.controller.debugAdvance(1);
    expect(h.game.updates).toBe(0);
  });

  it('passes autoplay on to the game', async () => {
    const h = createHarness();
    h.controller.debugAutoplay('win');
    await h.play();
    h.controller.debugAutoplay('win');
    h.controller.debugAutoplay('lose');
    expect(h.game.calls.slice(-2)).toEqual(['autoplay win', 'autoplay lose']);
  });

  it('gives the same session for the same seed and the same input', async () => {
    /** A game whose score depends on nothing but its random numbers. */
    const drifting = (): Script => {
      let score = 0;
      return {
        update(game) {
          const { session, rng } = game.context;
          score += Math.floor(rng.next() * 10);
          session.setScore(score);
          if (game.updates === 200) session.complete({ score, stats: [] });
        },
      };
    };
    const outcomes = [];
    for (const seed of [9, 9, 10]) {
      const h = createHarness({ scripts: { 'laser-link': drifting() } });
      h.controller.setNextSeed(seed);
      await h.play();
      h.controller.debugAdvance(10);
      outcomes.push(h.state.snapshot.outcome);
    }
    expect(outcomes[0]).toEqual(outcomes[1]);
    expect(outcomes[0]?.score).not.toBe(outcomes[2]?.score);
  });
});

describe('SessionController: destroy', () => {
  it('shuts everything down and stops listening', async () => {
    const h = createHarness();
    await h.play();
    const game = h.game;

    h.controller.destroy();

    expect(game.calls).toContain('destroy');
    expect(h.surface.destroyed).toBe(true);
    expect(h.controller.current).toBeNull();
    expect(h.frames.waiting).toBe(false);

    h.audio.log.length = 0;
    h.state.dispatch({ type: 'PAUSE' });
    h.settings.set('masterVolume', 10);
    h.setPageVisible(false);
    expect(h.audio.log).toEqual([]);
  });
});

describe('SessionController: screens that react to the same state change', () => {
  it('is up to date before any screen hears about a change', async () => {
    const h = createHarness();
    const seen: string[] = [];
    h.state.changed.connect((change) => {
      seen.push(`${change.event.type}: ${h.controller.status}`);
    });
    await h.play();
    h.state.dispatch({ type: 'PAUSE' });
    h.state.dispatch({ type: 'EXIT_TO_MENU' });
    expect(seen).toEqual([
      'START_GAME: loading',
      'BEGIN_PLAY: ready',
      'PAUSE: ready',
      'EXIT_TO_MENU: idle',
    ]);
  });

  it('creates the game once when a screen swaps its canvas on restart', async () => {
    const h = createHarness();
    let surface: GameSurface = h.dom;
    // A game screen that is rebuilt for every session.
    h.state.changed.connect((change) => {
      if (change.event.type !== 'RESTART') return;
      h.controller.attachSurface(null);
      surface = createGameSurface();
      h.controller.attachSurface(surface);
    });
    await h.play();
    h.state.dispatch({ type: 'PAUSE' });

    h.state.dispatch({ type: 'RESTART' });
    await settle();

    expect(h.games).toHaveLength(2);
    expect(h.game.context.canvas).toBe(surface.canvas);
    expect(h.statuses).toEqual(['loading', 'ready', 'loading', 'ready']);
  });

  it('lets a screen begin play from inside the ready announcement', async () => {
    const h = createHarness();
    h.controller.statusChanged.connect((status) => {
      if (status === 'ready') h.state.dispatch({ type: 'BEGIN_PLAY' });
    });
    await h.openBriefing();
    expect(h.game.calls.filter((call) => call === 'start')).toHaveLength(1);
    expect(h.state.snapshot.state).toBe(GameState.PLAYING);
    h.frames.run(3);
    expect(h.game.updates).toBe(2);
  });
});
