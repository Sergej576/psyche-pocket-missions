// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameId } from '@/content/model';
import { FixedLoop } from '@/engine/loop';
import { GameState } from './api';
import { createLogicServices, type LogicServices, type LogicServicesDeps } from './create-services';
import { GameStateManager } from './game-state-manager';
import { createPlaceholderModule } from './placeholder-game';
import { SAVE_NAMESPACE, SaveStore } from './save';
import { type GameLoader, SessionController } from './session-controller';
import { SettingsManager } from './settings-manager';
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

const MEDALS = { bronze: 1500, silver: 2400, gold: 3200 };
const CONTENT = {
  games: {
    'cruise-control': { medals: MEDALS },
    'gravity-assist': { medals: { bronze: 1, silver: 2, gold: 3 } },
    'laser-link': { medals: MEDALS },
    'orbit-ops': { medals: MEDALS },
  },
  topics: { 'core.mission': {}, 'laser-link.aim-ahead': {} },
};
const MESSAGES = { loadFailed: 'Could not load.', crashed: 'Had to stop.' };

const placeholderLoader = (id: GameId): GameLoader => {
  const module = createPlaceholderModule(id);
  return () => Promise.resolve({ default: module });
};
const LOADERS: Record<GameId, GameLoader> = {
  'cruise-control': placeholderLoader('cruise-control'),
  'gravity-assist': placeholderLoader('gravity-assist'),
  'laser-link': placeholderLoader('laser-link'),
  'orbit-ops': placeholderLoader('orbit-ops'),
};

const created: LogicServices[] = [];

/** Services on fakes: nothing here needs a real canvas, clock or storage. */
function createWithFakes(overrides: Partial<LogicServicesDeps> = {}) {
  const frames = new FakeFrames();
  const audio = createFakeAudio();
  const store = createPermanentStore();
  const services = createLogicServices({
    audio,
    loaders: LOADERS,
    content: CONTENT,
    messages: MESSAGES,
    store,
    environment: new FakeDevice(),
    factories: {
      createSurface: (canvas, maxDpr) => new FakeSurface(canvas, maxDpr),
      createLoop: ({ update, render, onError }) =>
        new FixedLoop({ update, render }, { onError, host: frames }),
      createPointerSource: () => new FakePointers(),
      createKeySource: () => new FakeKeys(),
    },
    onVisibilityChange: () => () => {},
    randomSeed: () => 12345,
    ...overrides,
  });
  created.push(services);
  return { ...services, audio, store, frames };
}

afterEach(() => {
  for (const services of created) {
    services.sessions.destroy();
    services.settings.destroy();
  }
  created.length = 0;
  window.localStorage.clear();
});

describe('createLogicServices', () => {
  it('builds the four services and haptics', () => {
    const services = createWithFakes();
    expect(services.state).toBeInstanceOf(GameStateManager);
    expect(services.settings).toBeInstanceOf(SettingsManager);
    expect(services.save).toBeInstanceOf(SaveStore);
    expect(services.sessions).toBeInstanceOf(SessionController);
    expect(typeof services.haptics.pulse).toBe('function');
    expect(services.state.snapshot.state).toBe(GameState.MAIN_MENU);
    expect(services.sessions.status).toBe('idle');
  });

  it('reads the settings from the store and applies them to the audio engine', () => {
    const store = createPermanentStore();
    store.set('settings', JSON.stringify({ masterVolume: 40, musicVolume: 0, sfxVolume: 100 }));
    const { settings, audio } = createWithFakes({ store });
    expect(settings.values).toMatchObject({ masterVolume: 40, musicVolume: 0, sfxVolume: 100 });
    expect(audio.log).toEqual(['volumes 0.4 0 1', 'music hub']);
  });

  it('saves settings and progress into the same store, under separate keys', () => {
    const { settings, save, store } = createWithFakes();
    settings.set('largeText', true);
    save.markTopicSeen('core.mission');
    expect(JSON.parse(store.get('settings') ?? '{}')).toMatchObject({ largeText: true });
    expect(JSON.parse(store.get('progress') ?? '{}')).toMatchObject({ topics: ['core.mission'] });
    expect(save.persistent).toBe(true);
  });

  it('makes haptics follow the vibration setting', () => {
    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    try {
      const { settings, haptics } = createWithFakes();
      haptics.pulse('tap');
      expect(vibrate).toHaveBeenCalledTimes(1);
      settings.set('haptics', false);
      haptics.pulse('tap');
      expect(vibrate).toHaveBeenCalledTimes(1);
      settings.set('haptics', true);
      haptics.pulse('success');
      expect(vibrate).toHaveBeenCalledTimes(2);
    } finally {
      Reflect.deleteProperty(navigator, 'vibrate');
    }
  });

  it('plays a whole session of a game, from the menu to the saved result', async () => {
    const { state, sessions, save, store, frames } = createWithFakes();
    sessions.attachSurface(createGameSurface());
    state.dispatch({ type: 'START_GAME', gameId: 'laser-link' });
    await settle();
    expect(sessions.status).toBe('ready');
    expect(sessions.current?.seed).toBe(12345);
    expect(Object.keys(sessions.illustrations ?? {})).toEqual(['step-1', 'step-2', 'step-3']);

    state.dispatch({ type: 'BEGIN_PLAY' });
    sessions.debugAutoplay('win');
    // The bot needs two seconds; then comes the outro of 1.2 seconds.
    frames.run(1 + 120 + 72);

    expect(state.snapshot.state).toBe(GameState.OUTCOME);
    // Thresholds from the content: 5 x 300 + 28 x 60 = 3180 is silver for this game.
    expect(state.snapshot.outcome).toMatchObject({
      result: 'success',
      score: 3180,
      medal: 'silver',
    });
    expect(save.record('laser-link')).toMatchObject({ plays: 1, wins: 1, medal: 'silver' });
    expect(save.topicsSeen).toEqual(['core.mission']);
    expect(JSON.parse(store.get('progress') ?? '{}').records['laser-link'].bestScore).toBe(3180);
  });

  it('takes the medal thresholds of each game from the content', async () => {
    const { state, sessions } = createWithFakes();
    sessions.attachSurface(createGameSurface());
    // The same play in a game with much lower thresholds earns gold.
    state.dispatch({ type: 'START_GAME', gameId: 'gravity-assist' });
    await settle();
    state.dispatch({ type: 'BEGIN_PLAY' });
    sessions.debugAutoplay('win');
    sessions.debugAdvance(5);
    expect(state.snapshot.outcome).toMatchObject({ score: 3180, medal: 'gold' });
  });

  it('knows the topics of the content, and only those', async () => {
    const seen: string[] = [];
    const { state, sessions } = createWithFakes({
      loaders: {
        ...LOADERS,
        'orbit-ops': () =>
          Promise.resolve({
            default: {
              id: 'orbit-ops',
              create: ({ session }) => ({
                start() {
                  for (const id of ['laser-link.aim-ahead', 'constructor', 'toString', 'nope']) {
                    session.psycheEvent(id);
                  }
                },
                update() {},
                render() {},
                resize() {},
                destroy() {},
              }),
            },
          }),
      },
    });
    sessions.attachSurface(createGameSurface());
    state.dispatch({ type: 'START_GAME', gameId: 'orbit-ops' });
    await settle();
    sessions.current?.topicRaised.connect((topic) => seen.push(topic.topicId));
    state.dispatch({ type: 'BEGIN_PLAY' });
    expect(seen).toEqual(['laser-link.aim-ahead']);
  });

  it('works with the real browser pieces when no replacements are given', () => {
    const audio = createFakeAudio();
    const services = createLogicServices({
      audio,
      loaders: LOADERS,
      content: CONTENT,
      messages: MESSAGES,
    });
    created.push(services);

    // The default store is the browser's localStorage under the game's namespace.
    services.settings.set('showFps', true);
    expect(services.save.persistent).toBe(true);
    const stored = window.localStorage.getItem(`${SAVE_NAMESPACE}:settings`);
    expect(JSON.parse(stored ?? '{}')).toMatchObject({ showFps: true });

    // The default visibility watcher is the engine's: hiding the page silences the game.
    audio.log.length = 0;
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      expect(audio.log).toEqual(['suspend']);
    } finally {
      Reflect.deleteProperty(document, 'visibilityState');
      document.dispatchEvent(new Event('visibilitychange'));
    }
    expect(audio.log).toEqual(['suspend', 'resume']);
  });
});
