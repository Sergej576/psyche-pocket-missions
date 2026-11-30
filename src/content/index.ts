/**
 * CONTENT / DATA LAYER - the whole catalogue in one object.
 *
 * The composition root (src/main.ts) hands `CONTENT` to the presentation layer as
 * `services.content`; the screens never import content files themselves (design
 * report, section 6.1.1). Game modules import their own file directly, for
 * example `import { cruiseControlContent } from '@/content/games/cruise-control'`.
 *
 * Where the text lives:
 *   about.ts              title lines, credits, the sponsor's acknowledgement, links
 *   psyche/components.ts  the nine selectable spacecraft parts
 *   psyche/topics.ts      core topics about the asteroid, the mission and the journey
 *   psyche/sources.ts     official pages cited by the shared content
 *   games/<id>.ts         briefing, outcomes, topics and labels of one game
 *   ui/                   the words of the menus, the HUD and the settings
 *   theme.ts              colours, glass materials and fonts
 *   theme-css.ts          the same as CSS custom properties
 *
 * src/content/content.test.ts checks the catalogue as a whole (sources, lengths,
 * reading level, wording). Run it after every change to the text:
 *   npx vitest run src/content
 */

import { ABOUT } from './about';
import { cruiseControlContent } from './games/cruise-control';
import { gravityAssistContent } from './games/gravity-assist';
import { laserLinkContent } from './games/laser-link';
import { orbitOpsContent } from './games/orbit-ops';
import type { GameContent, GameId, Source, Topic } from './model';
import { COMPONENTS } from './psyche/components';
import { SOURCES } from './psyche/sources';
import { CORE_TOPICS } from './psyche/topics';
import { FONTS, UI_COLORS, WORLD_COLORS } from './theme';
import { themeCssVariables } from './theme-css';
import { type AppContent, uiStrings } from './ui';

/** The four games' content by id, in menu order. */
const GAMES: Readonly<Record<GameId, GameContent>> = {
  'cruise-control': cruiseControlContent,
  'gravity-assist': gravityAssistContent,
  'laser-link': laserLinkContent,
  'orbit-ops': orbitOpsContent,
};

/**
 * Everything the screens display. Topics and sources of the four games are merged
 * with the shared ones; the integrity test guarantees that no id is used twice.
 */
export const CONTENT: AppContent = {
  theme: { ui: UI_COLORS, world: WORLD_COLORS, fonts: FONTS, css: themeCssVariables() },
  about: ABOUT,
  games: GAMES,
  components: COMPONENTS,
  topics: {
    ...CORE_TOPICS,
    ...cruiseControlContent.topics,
    ...gravityAssistContent.topics,
    ...laserLinkContent.topics,
    ...orbitOpsContent.topics,
  },
  sources: {
    ...SOURCES,
    ...cruiseControlContent.sources,
    ...gravityAssistContent.sources,
    ...laserLinkContent.sources,
    ...orbitOpsContent.sources,
  },
  ui: uiStrings,
};

/** A topic together with its id, as returned by topicsOfGame(). */
export interface TopicEntry {
  readonly id: string;
  readonly topic: Topic;
}

// Lookup tables built once. A Set and a Map (instead of reading the plain objects
// directly) make sure that a word such as "constructor" is never mistaken for an id.
const TOPIC_IDS: readonly string[] = Object.keys(CONTENT.topics);
const TOPIC_ID_SET: ReadonlySet<string> = new Set(TOPIC_IDS);
const SOURCE_BY_ID: ReadonlyMap<string, Source> = new Map(Object.entries(CONTENT.sources));

/** The ids of all topics: core topics first, then each game's in menu order. */
export function topicIds(): readonly string[] {
  return TOPIC_IDS;
}

/**
 * True when `id` names a topic of the catalogue. Use it before raising or storing
 * a topic id that comes from outside, for example from saved data.
 */
export function isTopicId(id: unknown): id is string {
  return typeof id === 'string' && TOPIC_ID_SET.has(id);
}

/** The topics owned by one game, in the order they are written in its content file. */
export function topicsOfGame(gameId: GameId): readonly TopicEntry[] {
  return Object.entries(CONTENT.games[gameId].topics).map(([id, topic]) => ({ id, topic }));
}

/** The source with this id, or undefined when no such source exists. */
export function sourceOf(id: string): Source | undefined {
  return SOURCE_BY_ID.get(id);
}
