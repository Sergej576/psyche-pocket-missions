/**
 * Interface text of the game screen: the heads-up display (HUD), the briefing,
 * the pause menu, the Psyche Info Panel, the outcome screen and the frame-rate
 * readout. The text of each mission itself (story, goal, steps, outcomes)
 * lives in src/content/games/<id>.ts.
 *
 * How to edit: change the text between the quotes and nothing else. A word in curly
 * braces, such as {label}, is a placeholder that the screens replace with a value;
 * keep the braces and the name exactly as they are.
 *
 * Tone: warm, plain and confident, for readers aged 13 and up. Sentence case.
 * Buttons and labels are shown as written. Keep them short: a game screen is
 * read at a glance (a title of a few words, at most one short line under it).
 */

import type { TopicCategory } from '@/content/model';

/** Text of the game screen as a whole. */
export interface GameScreenStrings {
  /** Name of the game picture for screen readers, until the game gives it a better one. */
  view: string;
  /** Name of the row of game controls at the bottom of the screen (read by screen readers). */
  controls: string;
  /** Shown while a mission is still loading (only when loading takes a moment). */
  loading: string;
}

/** Text of the heads-up display shown while a mission is played. */
export interface HudStrings {
  /** Name of the whole display for screen readers. */
  label: string;
  /** Label of the pause button, which shows only an icon (read by screen readers). */
  pause: string;
  /** Read by screen readers before the objective text. */
  objective: string;
  /** Name of the progress bar under the objective (read by screen readers). */
  progress: string;
  /** Read by screen readers before the clock, e.g. "Mission time 1:35". */
  time: string;
  /** Name of the row of meters (read by screen readers). */
  meters: string;
  /** Announced when a meter runs low. {label} is the meter's name, e.g. "Xenon". */
  low: string;
  /** Announced when a meter gets critically low. {label} is the meter's name. */
  critical: string;
  /** Announced when the player reaches a milestone. {text} is the milestone. */
  milestone: string;
}

/** Text of the Psyche Info Panel and of the "New log entry" message that leads to it. */
export interface InfoStrings {
  /** The short message shown during play when a fact is found. {title} is the fact's title. */
  newEntry: string;
  /** Button in that message that opens the panel. */
  readMore: string;
  /** The single button that closes the panel. */
  gotIt: string;
  /** Button that shows the full text of the fact. */
  more: string;
  /** Button (and label) for the one cited source. */
  source: string;
  /** Button (and label) for several cited sources. */
  sources: string;
  /** Name of the drawing of the spacecraft with the part the fact is about. {part} is its name. */
  part: string;
  /** How a cited source is written. {title} is the page title, {publisher} who published it. */
  sourceLink: string;
  /** Read by screen readers after each link. */
  newTab: string;
  /** Names of the kinds of facts, shown as a small tag above the title. */
  categories: Readonly<Record<TopicCategory, string>>;
}

/**
 * Text of the briefing shown before every mission (and from the pause menu): a
 * deck of cards the player taps through, each with a "More" button for the
 * longer explanation.
 */
export interface BriefingStrings {
  /** Name of the briefing for screen readers. */
  label: string;
  /** What a card is called by screen readers (aria-roledescription). */
  card: string;
  /** Where the player is in the deck, read by screen readers. {number} and {total} are numbers. */
  position: string;
  /** Label of the back arrow before a mission (read by screen readers). */
  back: string;
  /** Label of the back arrow when the briefing was opened from the pause menu. */
  backToPause: string;
  /** The small text button at the top right that starts the mission at once. */
  skip: string;
  /** Read by screen readers after "Skip". */
  skipHint: string;
  /** The same button when the briefing was opened from the pause menu: back to the pause menu. */
  done: string;
  /** Button to the next card. */
  next: string;
  /** Label of the arrow button back to the card before (read by screen readers). */
  previous: string;
  /** The button that starts the mission, on the last card. */
  start: string;
  /** Shown on that button while the mission is still loading. */
  preparing: string;
  /** The button on the last card when the briefing was opened from the pause menu. */
  return: string;
  /** The button on each card that opens the longer explanation. */
  more: string;
  /** Read by screen readers after "More". {title} is the heading of the card. */
  moreAbout: string;
  /** The button that closes the longer explanation. */
  gotIt: string;
  /** Read by screen readers before the goal on the first card. */
  goal: string;
  /** Heading of the real story behind the mission, in the first card's explanation. */
  story: string;
  /** Heading of the honest note on what the game simplifies or invents. */
  realityCheck: string;
  /** Small label above the heading of the how-to-play cards. */
  howTo: string;
  /** Heading of the summary of the controls in the explanation of a how-to-play card. */
  controls: string;
  /** Small label above the heading of the hardware card. */
  hardware: string;
  /** Heading of the hardware card. */
  hardwareTitle: string;
  /** The line on the hardware card. {count} is the number of parts. */
  hardwareLine: string;
  /** Description of the spacecraft drawing. {part} is the highlighted part. */
  diagram: string;
}

/** Text of the pause menu. */
export interface PauseStrings {
  /** Title of the menu. */
  title: string;
  /** Label above the objective of the mission. */
  objective: string;
  /** Name of the progress bar (read by screen readers). */
  progress: string;
  /** Label before the time played so far. */
  time: string;
  resume: string;
  howTo: string;
  settings: string;
  restart: string;
  exit: string;
  /** Question that replaces the restart button for a few seconds. */
  confirmRestart: string;
  /** Question that replaces the exit button for a few seconds. */
  confirmExit: string;
  /** Answers to those questions. */
  yes: string;
  no: string;
}

/** Text of the outcome screen shown when a mission ends. */
export interface OutcomeStrings {
  /** Header of a successful mission (shown with an icon and in colour). */
  success: string;
  /** Header of a failed mission (shown with an icon and in colour). */
  failure: string;
  /** Medal names inside a sentence. */
  medals: { bronze: string; silver: string; gold: string };
  /** Label under the score the next medal needs. {medal} is a medal name. */
  nextMedal: string;
  /** Under the empty medal outline after a success without a medal. */
  noMedal: string;
  /** Under the empty medal outline after a failed mission. */
  failedMedal: string;
  /** Label of how far the mission got (after a failure). */
  progress: string;
  /** Label of the time the mission took. */
  time: string;
  /** Tag next to a score that beats the player's best. */
  newBest: string;
  /** The best score before this mission. {score} is a number. */
  previousBest: string;
  /** Button that shows the rest of the report. */
  more: string;
  /** Heading of the list of numbers the game reports. */
  report: string;
  /** Label of the advice for the next attempt. */
  tip: string;
  /** Heading of the list of learning objectives. */
  practised: string;
  /** Label of the number of facts met, and heading of their list. */
  entries: string;
  /** Button that starts the same mission again. */
  playAgain: string;
  /** Button back to the main menu. */
  missions: string;
  /** Announced when the outcome appears. {result} is the header, {title} the headline. */
  announce: string;
}

/** Text of the optional frame-rate readout (Settings, "Show frame rate"). */
export interface FpsStrings {
  /** {fps}, {average} and {worst} are numbers. */
  readout: string;
  /** Shown while no frames are being drawn. */
  idle: string;
}

/** All text of the game screen. */
export interface SessionStrings {
  screen: GameScreenStrings;
  hud: HudStrings;
  info: InfoStrings;
  briefing: BriefingStrings;
  pause: PauseStrings;
  outcome: OutcomeStrings;
  fps: FpsStrings;
}

export const sessionStrings: SessionStrings = {
  screen: {
    view: 'Mission view',
    controls: 'Mission controls',
    loading: 'Loading the mission…',
  },

  hud: {
    label: 'Mission status',
    pause: 'Pause',
    objective: 'Objective',
    progress: 'Objective progress',
    time: 'Mission time',
    meters: 'Spacecraft systems',
    low: '{label} low',
    critical: '{label} critically low',
    milestone: 'Milestone: {text}',
  },

  info: {
    newEntry: 'New log entry: {title}',
    readMore: 'Open',
    gotIt: 'Got it',
    more: 'More',
    source: 'Source',
    sources: 'Sources',
    part: 'Drawing of the Psyche spacecraft. Highlighted: {part}.',
    sourceLink: '{title}, {publisher}',
    newTab: '(opens in a new tab)',
    categories: {
      spacecraft: 'Spacecraft',
      journey: 'Journey',
      asteroid: 'Asteroid',
      science: 'Science',
      technology: 'Technology',
      team: 'Team',
    },
  },

  briefing: {
    label: 'Mission briefing',
    card: 'card',
    position: '{number} of {total}',
    back: 'Back to missions',
    backToPause: 'Back to the pause menu',
    skip: 'Skip',
    skipHint: 'the briefing and start',
    done: 'Done',
    next: 'Next',
    previous: 'Previous card',
    start: 'Start mission',
    preparing: 'Getting ready…',
    return: 'Back to mission',
    more: 'More',
    moreAbout: 'about {title}',
    gotIt: 'Got it',
    goal: 'Your goal:',
    story: 'The real mission',
    realityCheck: 'How this game differs from the real mission',
    howTo: 'How to play',
    controls: 'Controls',
    hardware: 'Hardware',
    hardwareTitle: 'Meet the hardware',
    hardwareLine: 'These {count} parts matter in this mission.',
    diagram: 'Drawing of the Psyche spacecraft. Highlighted: {part}.',
  },

  pause: {
    title: 'Paused',
    objective: 'Objective',
    progress: 'Objective progress',
    time: 'Mission time',
    resume: 'Resume',
    howTo: 'How to play',
    settings: 'Settings',
    restart: 'Restart',
    exit: 'Exit',
    confirmRestart: 'Really restart?',
    confirmExit: 'Really exit?',
    yes: 'Yes',
    no: 'No',
  },

  outcome: {
    success: 'Mission success',
    failure: 'Mission failed',
    medals: { bronze: 'bronze', silver: 'silver', gold: 'gold' },
    nextMedal: 'For {medal}',
    noMedal: 'No medal yet',
    failedMedal: 'Finish to earn a medal',
    progress: 'Done',
    time: 'Time',
    newBest: 'New best',
    previousBest: 'Old best {score}',
    more: 'More',
    report: 'Mission report',
    tip: 'Tip',
    practised: 'What you practised',
    entries: 'Log entries',
    playAgain: 'Play again',
    missions: 'Missions',
    announce: '{result}. {title}',
  },

  fps: {
    readout: '{fps} fps · avg {average} · worst {worst} ms',
    idle: '– fps',
  },
};
