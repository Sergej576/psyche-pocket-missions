/**
 * Gallery stories of the settings screen and the Mission Library.
 *
 * Every story mounts the whole app (so the background, the transitions, the
 * dialogs and the toasts are the real ones) with the REAL content catalogue,
 * because these screens show the real topics, parts and credits that the team
 * and the sponsor review. Then it moves the app into the situation the story is
 * about. The address flags of mockOptionsFromUrl() work as everywhere, e.g.
 * ?story=settings&contrast=high&text=large.
 */

import { CONTENT } from '@/content';
import type { ComponentId } from '@/content/model';
import type { GameSettings, SettingKey, SettingResult, Settings, SettingsApi } from '@/logic/api';
import { mountApp } from '@/ui/app';
import {
  createMockServices,
  type MockOptions,
  type MockServices,
  mockOptionsFromUrl,
  type Story,
  type StoryMap,
} from '../mock-services';

/** Mock services with the real content catalogue, the address flags and the given options. */
function servicesWith(options: MockOptions = {}): MockServices {
  const fromUrl = mockOptionsFromUrl();
  const mocks = createMockServices({
    ...fromUrl,
    ...options,
    settings: { ...fromUrl.settings, ...options.settings },
  });
  return { ...mocks, content: CONTENT };
}

/**
 * Clicks the first element that matches, inside the app, as a finger would: with a
 * click count of 1 (a click from code has none, which reads as the keyboard).
 *
 * It waits until the page's fonts are ready first. A tap measures the layout
 * (the explorer scrolls its card into view), and the layout is only final once
 * the text has its final size.
 */
function press(root: HTMLElement, selector: string): void {
  const tap = (): void => {
    root
      .querySelector<HTMLElement>(selector)
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  };
  document.fonts.ready.then(tap, tap);
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/** Every setting moved away from its default (master volume at zero shows the mute hint). */
const EVERYTHING_CHANGED: Settings = {
  masterVolume: 0,
  musicVolume: 35,
  sfxVolume: 100,
  brightness: 120,
  quality: 'low',
  reducedMotion: 'on',
  highContrast: true,
  largeText: true,
  relaxedPace: true,
  haptics: false,
  showFps: true,
};

/** The app on the settings screen, opened from the main menu, then `then` (if given). */
function settingsStory(options: MockOptions = {}, then?: (root: HTMLElement) => void): Story {
  return (root) => {
    const services = servicesWith(options);
    mountApp(root, services);
    services.state.dispatch({ type: 'OPEN_SETTINGS' });
    then?.(root);
  };
}

/**
 * A settings service that refuses every brightness value, so that the story can
 * show what the player sees when a value is not accepted (UC-008 extension 4a).
 */
function refusingBrightness(real: SettingsApi): SettingsApi {
  return {
    get values(): Readonly<Settings> {
      return real.values;
    },
    defaults: real.defaults,
    set<K extends SettingKey>(key: K, value: Settings[K]): SettingResult {
      if (key === 'brightness')
        return { ok: false, reason: 'the gallery refuses every brightness' };
      return real.set(key, value);
    },
    resetToDefaults: () => real.resetToDefaults(),
    changed: real.changed,
    get game(): Readonly<GameSettings> {
      return real.game;
    },
  };
}

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

const PART_IDS = Object.keys(CONTENT.components) as ComponentId[];
const ALL_TOPICS = Object.keys(CONTENT.topics);
/** About a third of every game's topics, as after a few missions. */
const SOME_TOPICS = ALL_TOPICS.filter((id, index) => !id.startsWith('core.') && index % 3 === 0);

/** The app on one tab of the library, with these topics already met. */
function libraryStory(
  tab: 'spacecraft' | 'log' | 'about',
  topicsSeen: readonly string[] = [],
  then?: (root: HTMLElement) => void,
): Story {
  return (root) => {
    const services = servicesWith();
    services.mock.setTopicsSeen(topicsSeen);
    mountApp(root, services);
    services.state.dispatch({ type: 'OPEN_LIBRARY', tab });
    then?.(root);
  };
}

/** One story per spacecraft part, with that part selected: library-part-<id>. */
const partStories: Record<string, Story> = {};
for (const part of PART_IDS) {
  partStories[`library-part-${part}`] = libraryStory('spacecraft', [], (root) =>
    press(root, `[data-part="${part}"]`),
  );
}

// ---------------------------------------------------------------------------
// Stories
// ---------------------------------------------------------------------------

export const stories: StoryMap = {
  /** The settings with every value at its default. */
  settings: settingsStory(),
  /** Every setting changed (this includes high contrast, larger text and reduced motion). */
  'settings-changed': settingsStory({ settings: EVERYTHING_CHANGED }),
  /** Only the two settings that change the look of the whole game. */
  'settings-accessible': settingsStory({ settings: { highContrast: true, largeText: true } }),
  /** The player moves the brightness slider and the value is refused: it springs back, with a message. */
  'settings-refused': (root) => {
    const mocks = servicesWith();
    const services = { ...mocks, settings: refusingBrightness(mocks.settings) };
    mountApp(root, services);
    services.state.dispatch({ type: 'OPEN_SETTINGS' });
    const input = root.querySelector<HTMLInputElement>('[data-setting="brightness"] input');
    if (input === null) return;
    input.value = '120';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  },
  /** Opened from the pause menu of a mission: BACK returns there. */
  'settings-paused': (root) => {
    const services = servicesWith();
    mountApp(root, services);
    services.state.dispatch({ type: 'START_GAME', gameId: 'cruise-control' });
    services.state.dispatch({ type: 'BEGIN_PLAY' });
    services.state.dispatch({ type: 'PAUSE' });
    services.state.dispatch({ type: 'OPEN_SETTINGS' });
  },
  /** The question before the progress is erased. */
  'settings-confirm-reset': settingsStory({}, (root) =>
    press(root, '[data-action="reset-progress"]'),
  ),
  /** The question before the defaults come back. */
  'settings-confirm-restore': settingsStory({}, (root) =>
    press(root, '[data-action="restore-defaults"]'),
  ),

  /** The spacecraft explorer before anything is selected. */
  library: libraryStory('spacecraft'),
  ...partStories,
  /** A new player: only the basics are open. */
  'library-log-empty': libraryStory('log'),
  /** After a few missions. */
  'library-log-partial': libraryStory('log', SOME_TOPICS),
  /** Every topic discovered. */
  'library-log-complete': libraryStory('log', ALL_TOPICS),
  /** A part of the spacecraft with its longer description and sources opened ("More about it"). */
  'library-part-more': libraryStory('spacecraft', [], (root) => {
    press(root, '[data-part="antenna"]');
    const open = (): void => {
      const more = root.querySelector<HTMLDetailsElement>('.pm-explorer__more');
      if (more !== null) more.open = true;
    };
    document.fonts.ready.then(open, open);
  }),
  /** A topic of the mission log, opened. */
  'library-topic': libraryStory('log', SOME_TOPICS, (root) => press(root, '.pm-log__topic')),
  /** The about page with the credits and the sponsor's acknowledgement. */
  'library-about': libraryStory('about'),
};
