/**
 * Builds the shared logic services in the right order, so that the composition
 * root (src/main.ts) stays short:
 *
 *     const audio = createAudioEngine();
 *     const logic = createLogicServices({
 *       audio,
 *       loaders: GAME_LOADERS,
 *       content: CONTENT,
 *       messages: { loadFailed: '...', crashed: '...' },   // texts from src/content
 *     });
 *     installTestHooks(logic);
 *     // logic.state, logic.settings, logic.save, logic.sessions and logic.haptics
 *     // go into the AppServices object for the presentation layer.
 *
 * The order matters: the save store comes first because the settings are read from
 * it, haptics ask the settings whether vibration is on, and the session controller
 * needs all of the others.
 */

import { GAME_IDS, type GameId, type Medal } from '@/content/model';
import type { AudioEngine, Haptics, KeyValueStore, Unsubscribe } from '@/engine/api';
import { createHaptics } from '@/engine/haptics';
import { KeySource } from '@/engine/keyboard';
import { FixedLoop } from '@/engine/loop';
import {
  deviceTier,
  onMediaChange,
  onVisibilityChange,
  prefersReducedMotion,
  REDUCED_MOTION_QUERY,
} from '@/engine/platform';
import { PointerSource } from '@/engine/pointer';
import { randomSeed } from '@/engine/rng';
import { createStore } from '@/engine/storage';
import { Surface } from '@/engine/surface';
import { GameStateManager } from './game-state-manager';
import { SAVE_NAMESPACE, SaveStore } from './save';
import {
  type GameLoader,
  SessionController,
  type SessionFactories,
  type SessionMessages,
} from './session-controller';
import { type SettingsEnvironment, SettingsManager } from './settings-manager';

/**
 * The part of the content catalogue that the logic layer reads. The whole
 * catalogue (CONTENT from src/content) fits; logic takes the medal thresholds of
 * the games and the ids of the topics from it.
 */
export interface LogicContent {
  readonly games: Readonly<Record<GameId, { readonly medals: Readonly<Record<Medal, number>> }>>;
  readonly topics: Readonly<Record<string, unknown>>;
}

/** What createLogicServices() needs. Only the first four are passed by the real app. */
export interface LogicServicesDeps {
  /** The audio engine (createAudioEngine() in the app, createNullAudio() in tests). */
  readonly audio: AudioEngine;
  /** How to load each game: GAME_LOADERS from src/games/registry. */
  readonly loaders: Readonly<Record<GameId, GameLoader>>;
  readonly content: LogicContent;
  /** Texts shown to the player after a mission had to be stopped (from src/content). */
  readonly messages: SessionMessages;

  /** Replacements for the browser, for tests. Each one defaults to the real thing. */
  readonly store?: KeyValueStore;
  readonly environment?: SettingsEnvironment;
  readonly factories?: SessionFactories;
  readonly onVisibilityChange?: (listener: (visible: boolean) => void) => Unsubscribe;
  readonly randomSeed?: () => number;
}

/** The services that createLogicServices() builds. */
export interface LogicServices {
  readonly state: GameStateManager;
  readonly settings: SettingsManager;
  readonly save: SaveStore;
  readonly sessions: SessionController;
  /** Vibration that respects the player's haptics setting. */
  readonly haptics: Haptics;
}

/** The device as the browser reports it. */
const BROWSER_ENVIRONMENT: SettingsEnvironment = {
  deviceTier,
  prefersReducedMotion,
  onReducedMotionChange: (listener) => onMediaChange(REDUCED_MOTION_QUERY, listener),
};

/** The engine's own surface, loop and input sources. */
const ENGINE_FACTORIES: SessionFactories = {
  createSurface: (canvas, maxDpr) => new Surface(canvas, { maxDpr }),
  createLoop: ({ update, render, onError }) => new FixedLoop({ update, render }, { onError }),
  createPointerSource: (canvas) => new PointerSource(canvas),
  createKeySource: () => new KeySource(),
};

/** Creates the state machine, the settings, the save store and the session controller. */
export function createLogicServices(deps: LogicServicesDeps): LogicServices {
  const { audio, content } = deps;
  const save = new SaveStore(deps.store ?? createStore(SAVE_NAMESPACE));
  const settings = new SettingsManager(save, deps.environment ?? BROWSER_ENVIRONMENT);
  const haptics = createHaptics(() => settings.values.haptics);
  const state = new GameStateManager();

  // Filled in by the loop below, one entry per game.
  const medals = {} as Record<GameId, Readonly<Record<Medal, number>>>;
  for (const id of GAME_IDS) medals[id] = content.games[id].medals;
  // The catalogue never changes while the app runs, so its ids are collected once.
  const topicIds = new Set(Object.keys(content.topics));

  const sessions = new SessionController({
    state,
    settings,
    save,
    audio,
    haptics,
    loaders: deps.loaders,
    medals,
    isKnownTopic: (topicId) => topicIds.has(topicId),
    messages: deps.messages,
    factories: deps.factories ?? ENGINE_FACTORIES,
    onVisibilityChange: deps.onVisibilityChange ?? onVisibilityChange,
    randomSeed: deps.randomSeed ?? randomSeed,
  });

  return { state, settings, save, sessions, haptics };
}
