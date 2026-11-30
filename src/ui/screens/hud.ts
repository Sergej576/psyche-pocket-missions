/**
 * The heads-up display (HUD) of a running mission.
 *
 *   top bar   the pause button on the far left; the objective on one line above a
 *             slim progress bar with the percentage (SFR-05); the play clock and,
 *             once the game has set one, the score on the right
 *   tray      one meter per resource the game defined (no tray when it defined none)
 *   feed      below the HUD: milestone banners (the game screen docks the toast lane
 *             above the control deck)
 *
 * The HUD only shows what the SessionView of the running session tells it. It is
 * updated very often, so every number is compared first and the page is touched
 * only when the text on screen really changes (setText, and the kit meter and
 * progress bar do the same).
 *
 * Its height decides where the game's safe area starts: the game screen measures
 * `el` and reports it as the top inset. The feed hangs below the HUD and does
 * not count.
 */

import type { HudStrings } from '@/content/ui/session';
import type { Unsubscribe } from '@/engine/api';
import { formatClock, formatNumber } from '@/engine/math';
import type { ResourceState, SessionView } from '@/logic/api';
import { clear, h, setAttr, setText } from '@/ui/dom';
import {
  createToastLane,
  fill,
  icon,
  iconButton,
  type Meter,
  MOTION,
  meterForResource,
  progressBar,
  srOnly,
  type ToastLane,
} from '@/ui/kit';
import type { UiContext } from '@/ui/screen';

/** How long a milestone banner stays, in ms. */
export const MILESTONE_MS = 1600;
/** How long a meter that just entered 'low' or 'critical' pulses, in ms. */
export const ALERT_MS = 1800;
/** How long the reason for a refused action stays on screen, in ms. */
export const REJECT_TOAST_MS = 3000;

/** What the game screen needs from the HUD. */
export interface Hud {
  /** The HUD itself. Its height is the top inset of the game. */
  readonly el: HTMLElement;
  /** The toast lane below the HUD, for the mission's messages and "Did you know?" facts. */
  readonly toasts: ToastLane;
  /** Shows the values of this session, or keeps the last ones when it is null. */
  bind(view: SessionView | null): void;
  destroy(): void;
}

export interface HudOptions {
  /** The pause button was pressed. */
  onPause(): void;
}

/** A screen-reader announcement and how urgently it is read. */
export interface Announcement {
  readonly text: string;
  readonly urgency: 'polite' | 'assertive';
}

/**
 * What to announce when a meter crosses into a warning level: "Xenon low"
 * politely, "Xenon critically low" at once (it interrupts what is being read).
 */
export function warningAnnouncement(
  strings: Pick<HudStrings, 'low' | 'critical'>,
  label: string,
  level: 'low' | 'critical',
): Announcement {
  return level === 'critical'
    ? { text: fill(strings.critical, { label }), urgency: 'assertive' }
    : { text: fill(strings.low, { label }), urgency: 'polite' };
}

/**
 * Columns of the meter tray for a number of meters: one row of up to four, and
 * never wider than half the screen for a single meter. (The style sheet turns four
 * columns into two rows of two on the narrowest phones.)
 */
export function trayColumns(count: number): number {
  if (count <= 0) return 0;
  if (count <= 2) return 2;
  if (count === 3) return 3;
  return 4;
}

/** Text of the HUD clock: whole seconds of play as m:ss (fractions are cut off, as on a stopwatch). */
export function clockText(elapsedSeconds: number): string {
  return formatClock(elapsedSeconds);
}

/** One meter of the tray. */
interface TrayMeter {
  readonly meter: Meter;
  /** Timer that ends the warning pulse; 0 when none runs. */
  alertTimer: number;
}

/** Builds the HUD. Call bind() with the session to show. */
export function createHud(ui: UiContext, options: HudOptions): Hud {
  const { services } = ui;
  const strings = services.content.ui.session.hud;
  const reducedMotion = (): boolean => services.settings.game.reducedMotion;

  // --- Top bar ----------------------------------------------------------------

  const pause = iconButton({
    icon: 'pause',
    label: strings.pause,
    className: 'pm-hud__pause',
    attrs: { 'data-action': 'pause' },
    onPress: () => options.onPause(),
  });

  const objectiveText = h('span', { class: 'pm-hud__goal-text' });
  const progress = progressBar({
    label: strings.progress,
    showValue: true,
    weight: 'thin',
    className: 'pm-hud__progress',
  });
  const objective = h(
    'div',
    { class: 'pm-hud__objective' },
    h('p', { class: 'pm-hud__goal' }, srOnly(`${strings.objective}:`), objectiveText),
    progress.el,
  );

  const clockValue = h('span', { class: 'pm-hud__value' });
  const clock = h(
    'p',
    { class: 'pm-hud__clock' },
    icon('clock', 16),
    srOnly(strings.time),
    clockValue,
  );
  const scoreName = srOnly('');
  const scoreValue = h('span', { class: 'pm-hud__value' });
  const score = h('p', { class: 'pm-hud__score' }, icon('star', 16), scoreName, scoreValue);
  score.hidden = true;

  const bar = h(
    'div',
    { class: 'pm-hud__bar' },
    pause,
    objective,
    h('div', { class: 'pm-hud__readouts' }, clock, score),
  );

  // --- Meter tray -------------------------------------------------------------

  const tray = h('div', { class: 'pm-hud__tray', role: 'group', aria: { label: strings.meters } });
  tray.hidden = true;
  const meters = new Map<string, TrayMeter>();

  // --- Feed: milestone banner and toasts ----------------------------------------

  const milestoneText = h('span', { class: 'pm-hud__milestone-text' });
  const milestone = h(
    'p',
    { class: 'pm-hud__milestone', aria: { hidden: true } },
    icon('sparkles', 20),
    milestoneText,
  );
  milestone.hidden = true;
  const toasts = createToastLane({
    // One at a time over the game: two stacked toasts would hide too much of the playfield.
    maxVisible: 1,
    reducedMotion,
    announce: (text, urgency) => ui.announce(text, urgency),
  });
  toasts.el.classList.add('pm-hud__toasts');
  const feed = h('div', { class: 'pm-hud__feed' }, milestone, toasts.el);

  const el = h(
    'section',
    { class: 'pm-hud', aria: { label: strings.label }, data: { meters: 0 } },
    bar,
    tray,
    feed,
  );

  // --- Showing values ---------------------------------------------------------

  let subscriptions: Unsubscribe[] = [];
  /** The objective of the game's content, shown until the game sets its own. */
  let defaultObjective = '';
  let milestoneTimer = 0;
  let milestoneLeaveTimer = 0;

  const showObjective = (text: string): void => {
    setText(objectiveText, text === '' ? defaultObjective : text);
  };

  const showClock = (seconds: number): void => {
    setText(clockValue, clockText(seconds));
  };

  /** The whole number on screen: a score that changes by fractions is not formatted anew. */
  let shownScore = Number.NaN;
  const showScore = (value: number): void => {
    score.hidden = false;
    const rounded = Math.round(value);
    if (rounded === shownScore) return;
    shownScore = rounded;
    setText(scoreValue, formatNumber(rounded));
  };

  const stopAlert = (entry: TrayMeter): void => {
    window.clearTimeout(entry.alertTimer);
    entry.alertTimer = 0;
    entry.meter.el.classList.remove('is-alerting');
  };

  const buildMeters = (states: readonly ResourceState[]): void => {
    for (const entry of meters.values()) stopAlert(entry);
    meters.clear();
    clear(tray);
    for (const state of states) {
      const meter = meterForResource(state);
      meter.el.classList.add('pm-hud__meter');
      meter.el.setAttribute('data-meter', state.def.id);
      meters.set(state.def.id, { meter, alertTimer: 0 });
      tray.appendChild(meter.el);
    }
    tray.hidden = states.length === 0;
    setAttr(tray, 'data-columns', String(trayColumns(states.length)));
    setAttr(el, 'data-meters', String(states.length));
  };

  const updateMeter = (state: ResourceState): void => {
    meters.get(state.def.id)?.meter.update(state.value, state.level);
  };

  const onWarning = (warning: { resource: ResourceState; level: 'low' | 'critical' }): void => {
    const { resource, level } = warning;
    const entry = meters.get(resource.def.id);
    if (entry !== undefined) {
      entry.meter.update(resource.value, resource.level);
      stopAlert(entry);
      if (!reducedMotion()) {
        // Taking the class off and on again restarts the pulse.
        void entry.meter.el.offsetWidth;
        entry.meter.el.classList.add('is-alerting');
        entry.alertTimer = window.setTimeout(() => stopAlert(entry), ALERT_MS);
      }
    }
    const announcement = warningAnnouncement(strings, resource.def.label, level);
    ui.announce(announcement.text, announcement.urgency);
  };

  const hideMilestone = (): void => {
    window.clearTimeout(milestoneTimer);
    window.clearTimeout(milestoneLeaveTimer);
    milestoneTimer = 0;
    milestoneLeaveTimer = 0;
    milestone.hidden = true;
    milestone.classList.remove('is-leaving');
  };

  const showMilestone = (text: string): void => {
    hideMilestone();
    setText(milestoneText, text);
    milestone.hidden = false;
    // Restarts the entrance when a second milestone follows the first at once.
    milestone.classList.remove('is-entering');
    void milestone.offsetWidth;
    milestone.classList.add('is-entering');
    ui.announce(fill(strings.milestone, { text }));
    milestoneTimer = window.setTimeout(() => {
      milestoneTimer = 0;
      if (reducedMotion()) {
        hideMilestone();
        return;
      }
      milestone.classList.add('is-leaving');
      milestoneLeaveTimer = window.setTimeout(hideMilestone, MOTION.leave);
    }, MILESTONE_MS);
  };

  const onRejected = (text: string | undefined): void => {
    if (text) toasts.show({ text, tone: 'warn', duration: REJECT_TOAST_MS });
  };

  const bind = (view: SessionView | null): void => {
    for (const unsubscribe of subscriptions) unsubscribe();
    subscriptions = [];
    // Without a session the last values stay: the HUD is hidden then anyway, and
    // keeping the meters keeps its height (the game's safe area) steady.
    if (view === null) return;
    hideMilestone();

    const game = services.content.games[view.gameId];
    defaultObjective = game.objective;
    setText(scoreName, game.scoreLabel);
    showObjective(view.objective);
    progress.set(view.progress);
    showClock(view.elapsed);
    shownScore = Number.NaN;
    showScore(view.score);
    score.hidden = view.score === 0;
    buildMeters(view.resources);

    subscriptions = [
      view.resourcesDefined.connect(buildMeters),
      view.resourceChanged.connect(updateMeter),
      view.warning.connect(onWarning),
      view.progressChanged.connect((fraction) => progress.set(fraction)),
      view.scoreChanged.connect(showScore),
      view.objectiveChanged.connect(showObjective),
      view.clock.connect(showClock),
      view.milestoneReached.connect(showMilestone),
      view.toastRequested.connect(({ text, tone }) => toasts.show({ text, tone })),
      view.actionRejected.connect(onRejected),
    ];
  };

  return {
    el,
    toasts,
    bind,
    destroy(): void {
      for (const unsubscribe of subscriptions) unsubscribe();
      subscriptions = [];
      hideMilestone();
      for (const entry of meters.values()) stopAlert(entry);
      toasts.destroy();
    },
  };
}
