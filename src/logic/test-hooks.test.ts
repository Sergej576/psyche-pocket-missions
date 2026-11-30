// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameId } from '@/content/model';
import { FixedLoop } from '@/engine/loop';
import { GameState, type TestHooks } from './api';
import { createLogicServices, type LogicServices } from './create-services';
import { createPlaceholderModule } from './placeholder-game';
import type { GameLoader } from './session-controller';
import {
  createFakeAudio,
  createGameSurface,
  createPermanentStore,
  FakeDevice,
  FakeFrames,
  FakeKeys,
  FakePointers,
  FakeSurface,
  settle,
} from './test-fakes';
import { installTestHooks } from './test-hooks';

const MEDALS = { bronze: 1500, silver: 2400, gold: 3200 };
const created: LogicServices[] = [];

function install(options: { url?: string; failing?: GameId; attach?: boolean } = {}) {
  window.history.replaceState(null, '', options.url ?? '/');
  let randomSeed = 500;
  const loaderOf = (id: GameId): GameLoader => {
    const module = createPlaceholderModule(id);
    return () =>
      id === options.failing
        ? Promise.reject(new Error('offline'))
        : Promise.resolve({ default: module });
  };
  const frames = new FakeFrames();
  const services = createLogicServices({
    audio: createFakeAudio(),
    loaders: {
      'cruise-control': loaderOf('cruise-control'),
      'gravity-assist': loaderOf('gravity-assist'),
      'laser-link': loaderOf('laser-link'),
      'orbit-ops': loaderOf('orbit-ops'),
    },
    content: {
      games: {
        'cruise-control': { medals: MEDALS },
        'gravity-assist': { medals: MEDALS },
        'laser-link': { medals: MEDALS },
        'orbit-ops': { medals: MEDALS },
      },
      topics: { 'core.mission': {} },
    },
    messages: { loadFailed: 'Could not load.', crashed: 'Had to stop.' },
    store: createPermanentStore(),
    environment: new FakeDevice(),
    factories: {
      createSurface: (canvas, maxDpr) => new FakeSurface(canvas, maxDpr),
      createLoop: ({ update, render, onError }) =>
        new FixedLoop({ update, render }, { onError, host: frames }),
      createPointerSource: () => new FakePointers(),
      createKeySource: () => new FakeKeys(),
    },
    onVisibilityChange: () => () => {},
    randomSeed: () => randomSeed++,
  });
  created.push(services);
  // The game screen of a real app attaches its surface when it mounts.
  if (options.attach !== false) services.sessions.attachSurface(createGameSurface());

  installTestHooks(services);
  const hooks = window.__PSYCHE_TEST__;
  if (!hooks) throw new Error('the hooks were not installed');
  return { hooks, frames, ...services };
}

afterEach(() => {
  for (const services of created) {
    services.sessions.destroy();
    services.settings.destroy();
  }
  created.length = 0;
  delete window.__PSYCHE_TEST__;
  window.history.replaceState(null, '', '/');
});

describe('installTestHooks', () => {
  it('runs in a build with test hooks', () => {
    // vite.config.ts defines the flag as true for every mode except production.
    expect(__TEST_HOOKS__).toBe(true);
  });

  it('puts the hooks on the window', () => {
    const { hooks } = install();
    const expected: (keyof TestHooks)[] = [
      'state',
      'dispatch',
      'startGame',
      'advance',
      'session',
      'autoplay',
      'settings',
      'setSetting',
      'resetSave',
      'stats',
    ];
    expect(Object.keys(hooks).sort()).toEqual([...expected].sort());
  });

  it('reads and drives the state machine', () => {
    const { hooks, state } = install();
    expect(hooks.state()).toBe(state.snapshot);
    expect(hooks.dispatch({ type: 'OPEN_LIBRARY', tab: 'log' })).toBe(true);
    expect(hooks.state()).toMatchObject({ state: GameState.LIBRARY, libraryTab: 'log' });
    expect(hooks.dispatch({ type: 'RESUME' })).toBe(false);
  });
});

describe('test hooks: startGame', () => {
  it('resolves when the session is ready behind the briefing', async () => {
    const { hooks } = install();
    expect(hooks.session()).toBeNull();

    await hooks.startGame('laser-link', { seed: 42 });

    expect(hooks.state()).toMatchObject({ state: GameState.INSTRUCTIONS, gameId: 'laser-link' });
    expect(hooks.session()).toEqual({
      gameId: 'laser-link',
      seed: 42,
      progress: 0,
      score: 0,
      elapsed: 0,
      ended: false,
      resources: { time: 30, attempts: 5 },
    });
  });

  it('resolves in play when the briefing is skipped', async () => {
    const { hooks } = install();
    await hooks.startGame('orbit-ops', { skipBriefing: true });
    expect(hooks.state().state).toBe(GameState.PLAYING);
    hooks.advance(1.5);
    expect(hooks.session()).toMatchObject({ elapsed: 1.5, resources: { attempts: 5 } });
    expect(hooks.session()?.resources.time).toBeCloseTo(28.5, 9);
  });

  it('uses a random seed when none is given', async () => {
    const { hooks } = install();
    await hooks.startGame('laser-link');
    expect(hooks.session()?.seed).toBe(500);
  });

  it('uses the given seed for that session only', async () => {
    const { hooks } = install();
    await hooks.startGame('laser-link', { seed: 9 });
    await hooks.startGame('laser-link');
    expect(hooks.session()?.seed).toBe(500);
  });

  it('starts from wherever the app is', async () => {
    const { hooks, state } = install();
    const detours: (() => void)[] = [
      () => state.dispatch({ type: 'OPEN_SETTINGS' }),
      () => state.dispatch({ type: 'OPEN_LIBRARY' }),
      () => state.dispatch({ type: 'BEGIN_PLAY' }),
      () => state.dispatch({ type: 'PAUSE' }),
      () => state.dispatch({ type: 'OPEN_SETTINGS' }),
      () => {
        state.dispatch({ type: 'BACK' });
        state.dispatch({ type: 'OPEN_INSTRUCTIONS' });
      },
      () => {
        state.dispatch({ type: 'BEGIN_PLAY' });
        hooks.autoplay('win');
        hooks.advance(10);
      },
    ];
    for (const detour of detours) {
      detour();
      await hooks.startGame('cruise-control', { seed: 1 });
      expect(hooks.state()).toMatchObject({
        state: GameState.INSTRUCTIONS,
        instructionsMode: 'briefing',
        gameId: 'cruise-control',
      });
      expect(hooks.session()).toMatchObject({ elapsed: 0, progress: 0 });
    }
  });

  it('rejects when the game cannot be created', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { hooks } = install({ failing: 'laser-link' });
    await expect(hooks.startGame('laser-link')).rejects.toThrow(/could not be created/);
    expect(hooks.state()).toMatchObject({ state: GameState.MAIN_MENU, notice: 'Could not load.' });
    // The hooks are still usable.
    await hooks.startGame('orbit-ops');
    expect(hooks.session()?.gameId).toBe('orbit-ops');
  });

  it('rejects when the game does not exist', async () => {
    const { hooks } = install();
    await expect(hooks.startGame('asteroid-miner' as GameId)).rejects.toThrow(/refused/);
    expect(hooks.state().state).toBe(GameState.MAIN_MENU);
  });

  it('waits for the game screen to attach its surface', async () => {
    const { hooks, sessions } = install({ attach: false });
    let ready = false;
    const starting = hooks.startGame('laser-link').then(() => {
      ready = true;
    });
    await settle();
    expect(ready).toBe(false);
    sessions.attachSurface(createGameSurface());
    await starting;
    expect(ready).toBe(true);
  });
});

describe('test hooks: playing', () => {
  it('lets the bot win in a moment', async () => {
    const { hooks, save } = install();
    await hooks.startGame('laser-link', { seed: 3, skipBriefing: true });
    hooks.autoplay('win');
    hooks.advance(5);

    expect(hooks.state()).toMatchObject({ state: GameState.OUTCOME });
    expect(hooks.state().outcome).toMatchObject({ result: 'success', seed: 3, medal: 'silver' });
    expect(hooks.session()).toMatchObject({ ended: true, progress: 1, resources: { attempts: 0 } });
    expect(save.record('laser-link').wins).toBe(1);
  });

  it('lets the bot lose', async () => {
    const { hooks } = install();
    await hooks.startGame('laser-link', { skipBriefing: true });
    hooks.autoplay('lose');
    hooks.advance(40);
    expect(hooks.state().outcome).toMatchObject({ result: 'failure', progress: 0 });
    expect(hooks.session()?.resources.time).toBe(0);
  });

  it('advances only while the game is being played', async () => {
    const { hooks } = install();
    hooks.advance(5);
    await hooks.startGame('laser-link');
    hooks.advance(5);
    expect(hooks.session()?.elapsed).toBe(0);
    hooks.dispatch({ type: 'BEGIN_PLAY' });
    hooks.dispatch({ type: 'PAUSE' });
    hooks.advance(5);
    expect(hooks.session()?.elapsed).toBe(0);
    hooks.dispatch({ type: 'RESUME' });
    hooks.advance(5);
    expect(hooks.session()?.elapsed).toBe(5);
  });

  it('reports the frame statistics of a running loop', async () => {
    const { hooks, frames } = install();
    expect(hooks.stats()).toBeNull();
    await hooks.startGame('laser-link', { skipBriefing: true });
    frames.run(70);
    expect(hooks.stats()?.fps).toBeCloseTo(60, 0);
  });
});

describe('test hooks: settings and save data', () => {
  it('reads and changes settings through the settings manager', () => {
    const { hooks, settings } = install();
    expect(hooks.settings()).toBe(settings.values);
    expect(hooks.setSetting('relaxedPace', true)).toEqual({ ok: true });
    expect(hooks.settings().relaxedPace).toBe(true);
    expect(hooks.setSetting('brightness', 500)).toMatchObject({ ok: false });
    expect(hooks.settings().brightness).toBe(100);
  });

  it('erases progress but not settings', async () => {
    const { hooks, save } = install();
    hooks.setSetting('largeText', true);
    await hooks.startGame('laser-link', { skipBriefing: true });
    hooks.autoplay('win');
    hooks.advance(5);
    expect(save.record('laser-link').plays).toBe(1);

    hooks.resetSave();

    expect(save.record('laser-link').plays).toBe(0);
    expect(save.topicsSeen).toEqual([]);
    expect(hooks.settings().largeText).toBe(true);
  });
});

describe('test hooks: a seed in the address bar', () => {
  it('is used for every session of the visit', async () => {
    const { hooks, state } = install({ url: '/?seed=42' });
    await hooks.startGame('laser-link');
    expect(hooks.session()?.seed).toBe(42);

    // Also for sessions the player starts by hand, and for restarts.
    state.dispatch({ type: 'BEGIN_PLAY' });
    state.dispatch({ type: 'PAUSE' });
    state.dispatch({ type: 'RESTART' });
    await settle();
    expect(hooks.session()?.seed).toBe(42);

    state.dispatch({ type: 'BACK' });
    state.dispatch({ type: 'START_GAME', gameId: 'orbit-ops' });
    await settle();
    expect(hooks.session()?.seed).toBe(42);
  });

  it('gives way to a seed passed to startGame, for that session', async () => {
    const { hooks } = install({ url: '/?seed=42' });
    await hooks.startGame('laser-link', { seed: 7 });
    expect(hooks.session()?.seed).toBe(7);
    await hooks.startGame('laser-link');
    expect(hooks.session()?.seed).toBe(42);
  });

  it('is ignored when it is not a number', async () => {
    for (const url of ['/?seed=', '/?seed=abc', '/?seed=%20', '/?other=1', '/?seed=Infinity']) {
      const { hooks } = install({ url });
      await hooks.startGame('laser-link');
      expect(hooks.session()?.seed, url).toBe(500);
    }
  });
});
