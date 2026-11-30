/**
 * Interface text of the Mission Library: the spacecraft explorer, the mission log
 * and the "About" page with the credits.
 *
 * The facts themselves are not here: the spacecraft parts come from
 * src/content/psyche/components.ts, the topics from psyche/topics.ts and the game
 * files, and the credits and the sponsor's acknowledgement from about.ts. This file
 * only holds the words around them.
 *
 * How to edit: change the text between the quotes and nothing else. A word in curly
 * braces, such as {game}, is a placeholder that the screen replaces with a value;
 * keep the braces and the name exactly as they are.
 *
 * Tone: warm, plain and confident, for readers aged 13 and up. Sentence case.
 */

import type { ComponentId, TopicCategory } from '@/content/model';

/** Text of the spacecraft explorer tab. */
export interface ExplorerStrings {
  /** Description of the drawing for screen readers while no part is selected. */
  drawing: string;
  /** The same while a part is selected. {part} is the part's full name. */
  drawingSelected: string;
  /** Small note under the drawing: it is simplified, not an exact picture. */
  caption: string;
  /** Name of the group of part buttons (read by screen readers). */
  partsLabel: string;
  /** Short names on the part buttons under the drawing. The card shows the full name. */
  parts: Readonly<Record<ComponentId, string>>;
  /** Heading of the card before any part is selected. */
  hintTitle: string;
  /** One inviting sentence under that heading. */
  hint: string;
  /** The button that opens the longer description and the sources of the selected part. */
  more: string;
  /** Heading of the list of web pages that back a part's description. */
  sources: string;
}

/** Text of the mission log tab. */
export interface MissionLogStrings {
  /** Small label above the big count ("17/85"). */
  progressHeading: string;
  /** The overall count as a sentence, for screen readers. {count} and {total} are numbers. */
  progress: string;
  /** Name of the progress bar (read by screen readers). */
  progressLabel: string;
  /** One line under the count, shown until every topic is discovered. */
  intro: string;
  /** Shown instead of `intro` once every topic is discovered. */
  complete: string;
  /** Names of the groups, by topic category. */
  categories: Readonly<Record<TopicCategory, string>>;
  /** The count next to a group heading. {count} and {total} are numbers. */
  groupCount: string;
  /** The same count as a phrase for screen readers. */
  groupCountLabel: string;
  /** Said by screen readers before a locked topic. */
  locked: string;
  /** Shown on a locked tile instead of the topic's title. {game} is the game's title. */
  lockedHint: string;
}

/** Text of the About tab. The credits themselves come from src/content/about.ts. */
export interface AboutPageStrings {
  /** A short paragraph: what this game is. */
  intro: string;
  teamHeading: string;
  creditsHeading: string;
  aiHeading: string;
  /** How AI tools were used to make the game, and how the facts were checked. */
  aiNote: string;
  artHeading: string;
  linksHeading: string;
  licensesHeading: string;
  /** Heading above the sponsor's acknowledgement (the acknowledgement itself is in about.ts). */
  acknowledgementHeading: string;
}

/** All text of the Mission Library. */
export interface LibraryStrings {
  title: string;
  /** Name of the back button (read by screen readers). */
  back: string;
  /** Name of the row of tabs (read by screen readers). */
  tabsLabel: string;
  /** Names of the three tabs, by tab id. */
  tabs: { spacecraft: string; log: string; about: string };
  /** Added for screen readers after the text of a link that opens in a new tab. */
  newTab: string;
  spacecraft: ExplorerStrings;
  log: MissionLogStrings;
  about: AboutPageStrings;
}

export const libraryStrings: LibraryStrings = {
  title: 'Mission library',
  back: 'Back',
  tabsLabel: 'Library sections',
  tabs: {
    spacecraft: 'Spacecraft',
    log: 'Mission log',
    about: 'About',
  },
  newTab: '(opens in a new tab)',

  spacecraft: {
    drawing: 'Drawing of the Psyche spacecraft, seen from above.',
    drawingSelected: 'Drawing of the Psyche spacecraft, seen from above. Highlighted: {part}.',
    caption: 'Stylized drawing · small parts simplified',
    partsLabel: 'Parts of the spacecraft',
    parts: {
      'solar-arrays': 'Solar arrays',
      'hall-thrusters': 'Thrusters',
      'xenon-tanks': 'Xenon tanks',
      antenna: 'Antenna',
      imager: 'Imager',
      spectrometer: 'Spectrometer',
      magnetometer: 'Magnetometer',
      laser: 'Laser',
      bus: 'Body',
    },
    hintTitle: 'Explore the spacecraft',
    hint: 'Tap a part of the drawing or a name above.',
    more: 'More about it',
    sources: 'Sources',
  },

  log: {
    progressHeading: 'Topics discovered',
    progress: 'Discovered {count} of {total}',
    progressLabel: 'Topics discovered in the mission log',
    intro: 'Play the missions to unlock the rest.',
    complete: 'Every topic discovered. Well done, explorer.',
    categories: {
      asteroid: 'The asteroid',
      journey: 'The journey',
      spacecraft: 'The spacecraft',
      science: 'Science',
      technology: 'Technology',
      team: 'The team',
    },
    groupCount: '{count}/{total}',
    groupCountLabel: '{count} of {total} discovered',
    locked: 'Locked topic.',
    lockedHint: 'Play {game}',
  },

  about: {
    intro:
      "Four small games about NASA's Psyche mission to a metal-rich asteroid, made by four university students as their senior design project.",
    teamHeading: 'The team',
    creditsHeading: 'Credits',
    aiHeading: 'AI-assisted',
    aiNote:
      "This game was designed and built with substantial help from AI tools (Anthropic's Claude), under the direction of the student team. Every mission fact was checked against official sources from NASA, JPL and the Psyche mission.",
    artHeading: "Artist's concept",
    linksHeading: 'Learn more',
    licensesHeading: 'Open-source licenses',
    acknowledgementHeading: 'Acknowledgment',
  },
};
