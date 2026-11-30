/**
 * Transition durations in milliseconds, for code that has to wait for a CSS
 * transition to finish (for example before removing a closed dialog).
 *
 * They mirror the --pm-dur-* tokens at the top of styles/base.css: change both
 * together.
 */
export const MOTION = {
  /** Pressed state of a control. */
  press: 120,
  /** Elements leaving the screen. */
  leave: 200,
  /** Screens, dialogs and sheets arriving. */
  enter: 280,
} as const;
