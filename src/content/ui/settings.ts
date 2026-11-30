/**
 * Interface text of the settings screen.
 *
 * How to edit: change the text between the quotes and nothing else. A word in curly
 * braces, such as {setting}, is a placeholder that the screen replaces with a value;
 * keep the braces and the name exactly as they are.
 *
 * Tone: warm, plain and confident, for readers aged 13 and up. Sentence case.
 * Labels are short; a hint is one short line under its setting.
 */

/** A switch: its name and an optional line that explains it. */
export interface SwitchStrings {
  label: string;
  hint: string;
}

/** A choice between a few options: its name, one line of explanation and the option names. */
export interface ChoiceStrings<K extends string> {
  label: string;
  hint: string;
  options: Readonly<Record<K, string>>;
}

/** A button that asks before it acts: the button, the question and the message afterwards. */
export interface ConfirmedActionStrings {
  /** Text of the button on the settings screen. */
  label: string;
  /** Heading of the dialog that asks first. */
  title: string;
  /** What will happen, in one to three short sentences. */
  message: string;
  /** The button in the dialog that says yes. */
  confirm: string;
  /** Short message shown after it was done. */
  done: string;
}

/** All text of the settings screen. */
export interface SettingsStrings {
  /** Screen title. */
  title: string;
  /** Name of the back button (read by screen readers). */
  back: string;
  /** Headings of the four groups of settings. */
  sections: { sound: string; display: string; play: string; advanced: string };

  masterVolume: string;
  musicVolume: string;
  sfxVolume: string;
  /** Shown under the master volume while it is at zero. */
  muteHint: string;

  brightness: string;
  quality: ChoiceStrings<'auto' | 'low' | 'high'>;
  reducedMotion: ChoiceStrings<'system' | 'on' | 'off'>;
  highContrast: SwitchStrings;
  largeText: SwitchStrings;

  relaxedPace: SwitchStrings;
  /** The vibration switch (the setting is called "haptics" in the code). */
  haptics: SwitchStrings;

  showFps: SwitchStrings;
  restoreDefaults: ConfirmedActionStrings;
  resetProgress: ConfirmedActionStrings & {
    /** One line under the button that says what it erases. */
    hint: string;
  };

  /**
   * Short message when the game refuses a value (it keeps the old one).
   * {setting} is the name of the setting, e.g. "Brightness".
   */
  refused: string;
}

export const settingsStrings: SettingsStrings = {
  title: 'Settings',
  back: 'Back',
  sections: {
    sound: 'Sound',
    display: 'Display',
    play: 'Play',
    advanced: 'Advanced',
  },

  masterVolume: 'Master volume',
  musicVolume: 'Music',
  sfxVolume: 'Sound effects',
  muteHint: 'All sound is off. Raise the master volume to hear it.',

  brightness: 'Brightness',
  quality: {
    label: 'Graphics quality',
    hint: 'Auto picks what runs smoothly on this device.',
    options: { auto: 'Auto', low: 'Low', high: 'High' },
  },
  reducedMotion: {
    label: 'Reduce motion',
    hint: 'Fewer moving effects. Follow device matches your phone or computer.',
    options: { system: 'Follow device', on: 'On', off: 'Off' },
  },
  highContrast: {
    label: 'High contrast',
    hint: 'Stronger outlines, brighter text.',
  },
  largeText: {
    label: 'Larger text',
    hint: 'Bigger text on every screen.',
  },

  relaxedPace: {
    label: 'Relaxed pace',
    hint: 'Slower action, more time to react.',
  },
  haptics: {
    label: 'Vibration',
    hint: 'Some Android phones only.',
  },

  showFps: {
    label: 'Show frame rate',
    hint: 'Frames per second, while you play.',
  },
  restoreDefaults: {
    label: 'Restore default settings',
    title: 'Restore default settings?',
    message:
      'Sound, display and play settings go back to how they were at the start. Your progress is kept.',
    confirm: 'Restore',
    done: 'Default settings restored.',
  },
  resetProgress: {
    label: 'Reset progress',
    hint: 'Clears medals, best scores and the log. Settings stay.',
    title: 'Reset progress?',
    message:
      'Your medals, best scores and the mission log will be cleared. Your settings are kept. This cannot be undone.',
    confirm: 'Reset',
    done: 'Progress reset. Every mission is ready for a fresh start.',
  },

  refused: '{setting}: that value is not supported, so nothing changed.',
};
