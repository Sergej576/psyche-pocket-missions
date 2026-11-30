/**
 * Interface text of the app shell: the app root, the words built into the shared
 * UI kit, the main menu and the "too small to play" card.
 *
 * How to edit: change the text between the quotes and nothing else. A word in curly
 * braces, such as {count}, is a placeholder that the screens replace with a value;
 * keep the braces and the name exactly as they are.
 *
 * Tone: warm, plain and confident, for readers aged 13 and up. Sentence case.
 */

/** Text of the app root: the messages shown when something goes wrong. */
export interface AppStrings {
  /** Heading of the dialog shown when the game hits an unexpected error. */
  errorTitle: string;
  /** One or two calm sentences under that heading. Must not blame the player. */
  errorBody: string;
  /** The single button of the error dialog. */
  errorAction: string;
  /** Heading of the dialog shown on the main menu after a mission had to be stopped. */
  noticeTitle: string;
  /** The single button of that dialog. */
  noticeAction: string;
  /** Shown after a mission could not be loaded or set up (network or device problem). */
  loadFailed: string;
  /** Shown after a running mission hit an error and had to stop. */
  crashed: string;
  /** Shown instead of the game if it could not start at all. */
  bootFailed: string;
}

/** Words the shared UI kit needs, whatever screen uses it. */
export interface KitStrings {
  /** Label of the close button of dialogs and sheets (read by screen readers). */
  close: string;
  /** Screen-reader label of a slider's minus button. {label} is the slider's name. */
  decrease: string;
  /** Screen-reader label of a slider's plus button. {label} is the slider's name. */
  increase: string;
  /** State word shown next to a switch that is on. */
  on: string;
  /** State word shown next to a switch that is off. */
  off: string;
  /** A percentage as it is displayed. {value} is the number. */
  percent: string;
  /**
   * Words screen readers add to a resource meter, e.g. "Xenon: 12 kg, running low".
   * `ok` is normally empty because a healthy level needs no remark.
   */
  levels: { ok: string; low: string; critical: string; empty: string };
  /** Names of the medals, also used as the description of the medal pictures. */
  medals: { bronze: string; silver: string; gold: string; none: string };
  /** Word that screen readers say before a short message, by kind of message. */
  tones: { info: string; good: string; warn: string; bad: string };
  /** Default label of the confirming button of a yes/no dialog. */
  confirm: string;
  /** Default label of the cancelling button of a yes/no dialog. */
  cancel: string;
}

/** Text of the main menu (the hub with the four mission cards). */
export interface HubStrings {
  /** Heading of the list of mission cards (read by screen readers). */
  missionsHeading: string;
  /** Short medal count next to the title. {count} and {total} are numbers. */
  tally: string;
  /** The same count as a full phrase for screen readers. */
  tallyLabel: string;
  /** One friendly line above the cards, shown until the first mission has been played. */
  firstVisitHint: string;
  /** Discreet note shown when the browser does not let the game save anything. */
  storageNote: string;
  /** Best score as a phrase for screen readers. {score} is the number. */
  bestLabel: string;
  /** Read by screen readers on the card of a mission that was never played. */
  notPlayed: string;
  /** Name of the group of buttons at the bottom (read by screen readers). */
  navLabel: string;
  /** Bottom button that opens the spacecraft explorer. */
  spacecraft: string;
  /** Bottom button that opens the mission log. */
  missionLog: string;
  /** Bottom button that opens the settings. */
  settings: string;
  /** Small link under the bottom buttons. */
  about: string;
}

/** Text of the card shown when the game area is too short to play in. */
export interface CompactStrings {
  /** Inside the game portal's small frame: points at the portal's full-screen button. */
  embedded: string;
  /** On a phone held sideways. */
  rotate: string;
  /** In a desktop browser window that is not tall enough. */
  enlarge: string;
}

/** All interface text of the app shell. */
export interface MenuStrings {
  app: AppStrings;
  kit: KitStrings;
  menu: HubStrings;
  compact: CompactStrings;
}

export const menuStrings: MenuStrings = {
  app: {
    errorTitle: 'Something went wrong',
    errorBody: 'The game ran into a problem and had to stop. You can head back and try again.',
    errorAction: 'Back to missions',
    noticeTitle: 'Mission stopped',
    noticeAction: 'OK',
    loadFailed: 'This mission could not be loaded. Check your connection and try again.',
    crashed: 'This mission ran into a problem and had to stop. Your other progress is safe.',
    bootFailed: 'The game could not start in this browser. Try reloading the page.',
  },

  kit: {
    close: 'Close',
    decrease: 'Decrease {label}',
    increase: 'Increase {label}',
    on: 'On',
    off: 'Off',
    percent: '{value}%',
    levels: {
      ok: '',
      low: 'running low',
      critical: 'critically low',
      empty: 'empty',
    },
    medals: {
      bronze: 'Bronze medal',
      silver: 'Silver medal',
      gold: 'Gold medal',
      none: 'No medal yet',
    },
    tones: {
      info: 'Note',
      good: 'Good news',
      warn: 'Heads up',
      bad: 'Problem',
    },
    confirm: 'OK',
    cancel: 'Cancel',
  },

  menu: {
    missionsHeading: 'Missions',
    tally: '{count} of {total} medals',
    tallyLabel: 'Medals earned in {count} of {total} missions',
    firstVisitHint: 'New here? Start with any mission you like.',
    storageNote: 'Progress is not saved here.',
    bestLabel: 'Best score {score}',
    notPlayed: 'Not played yet',
    navLabel: 'More to explore',
    spacecraft: 'Spacecraft',
    missionLog: 'Mission log',
    settings: 'Settings',
    about: 'About & credits',
  },

  compact: {
    embedded: 'Tap the full-screen button to play',
    rotate: 'Rotate your phone upright to play',
    enlarge: 'Make this window taller to play',
  },
};
