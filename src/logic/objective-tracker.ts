/**
 * OBJECTIVE TRACKER: the scoreboard of one mini-game session (design report 6.1.2).
 *
 * One tracker is created per session and shows two faces:
 *
 *   SessionApi   what the mini-game CALLS: "xenon is now 312", "progress is 40%",
 *                "the player reached Mars", "the session is over".
 *   SessionView  what the HUD OBSERVES: the current values, plus a signal for
 *                every kind of change.
 *
 * In between it applies the rules that are the same for every game: meters stay
 * within 0..max, a "running low" warning is raised once and not on every flicker,
 * a meter marked failWhenEmpty ends the session when it runs out (SFR-08), a topic
 * is taught once per session, and nothing can change after the session has ended.
 *
 * This file is pure: no DOM, no audio, no clock of its own. The session controller
 * tells it how much play time has passed by calling tick().
 */

import type { GameId, Medal } from '@/content/model';
import type { ReadonlySignal } from '@/engine/api';
import { clamp, clamp01 } from '@/engine/math';
import { Signal } from '@/engine/signal';
import type {
  GameRecord,
  ResourceDef,
  ResourceLevel,
  ResourceState,
  SessionApi,
  SessionOutcome,
  SessionResult,
  SessionView,
  StatLine,
  ToastTone,
} from './api';

/** Seconds the game keeps animating after it ended, when the game does not say. */
export const DEFAULT_OUTRO_SECONDS = 1.2;
/** Longest outro a game may ask for, in seconds. */
export const MAX_OUTRO_SECONDS = 4;
/** The outcome screen has room for this many stat lines; further lines are dropped. */
export const MAX_STAT_LINES = 5;
/**
 * After a warning, the meter must climb this far above the threshold (as a fraction
 * of its maximum: 0.05 is five percentage points) before the same warning can be
 * given again. Without it a value that hovers around the threshold would beep on
 * every wobble.
 */
export const WARNING_REARM_MARGIN = 0.05;

/** The outcome text that every game's content must provide. */
const DEFAULT_REASON_ID = 'default';
const TOAST_TONES: readonly ToastTone[] = ['info', 'good', 'warn', 'bad'];
/**
 * Tolerance for comparisons that would otherwise trip over floating-point rounding:
 * sixty steps of 1/60 s do not add up to exactly 1, and 0.15 + 0.05 is not exactly 0.2.
 */
const ROUNDING_EPSILON = 1e-9;

/** What a tracker needs to know about its session. */
export interface ObjectiveTrackerOptions {
  readonly gameId: GameId;
  /** Seed of the session, repeated in the outcome so that a session can be replayed. */
  readonly seed: number;
  /** Minimum score for each medal, from the game's content. */
  readonly medals: Readonly<Record<Medal, number>>;
  /** The saved record as it was when the session began: the score to beat. */
  readonly record: Readonly<GameRecord>;
  /** True for topic ids that exist in the content catalogue. */
  isKnownTopic(topicId: string): boolean;
}

/** Payload of ObjectiveTracker.sessionEnded. */
export interface SessionEnd {
  readonly outcome: SessionOutcome;
  /** Seconds to keep simulating and drawing before the outcome screen appears (0..4). */
  readonly outroSeconds: number;
}

/**
 * How alarming a meter value is: 0 = fine, 1 = below warnBelow, 2 = below
 * criticalBelow. An empty meter gets the highest rank its thresholds allow.
 */
type AlertRank = 0 | 1 | 2;

/** One HUD meter with the bookkeeping for its warnings. */
interface Meter {
  readonly def: ResourceDef;
  /** Position in the `resources` list. */
  readonly index: number;
  state: ResourceState;
  rank: AlertRank;
  /** False after the "low" warning was given, until the value has recovered. */
  lowArmed: boolean;
  /** The same for the "critical" warning. */
  criticalArmed: boolean;
}

function alertRank(def: ResourceDef, value: number): AlertRank {
  const fraction = value / def.max;
  if (def.criticalBelow !== undefined && fraction < def.criticalBelow) return 2;
  if (def.warnBelow !== undefined && fraction < def.warnBelow) return 1;
  return 0;
}

function levelOf(value: number, rank: AlertRank): ResourceLevel {
  if (value <= 0) return 'empty';
  if (rank === 2) return 'critical';
  return rank === 1 ? 'low' : 'ok';
}

/** True once `fraction` is far enough above `threshold` for the warning to be given again. */
function hasRecovered(fraction: number, threshold: number): boolean {
  return fraction >= Math.min(1, threshold + WARNING_REARM_MARGIN) - ROUNDING_EPSILON;
}

/**
 * The medal a score earns: the best one whose threshold it reaches, or null.
 * Medals are only awarded for successful sessions; the caller checks that.
 */
export function medalFor(score: number, thresholds: Readonly<Record<Medal, number>>): Medal | null {
  if (score >= thresholds.gold) return 'gold';
  if (score >= thresholds.silver) return 'silver';
  if (score >= thresholds.bronze) return 'bronze';
  return null;
}

/**
 * The state of one session, and the meeting point of the game and the HUD.
 *
 * For game authors (you only see the SessionApi half, as `context.session`):
 * - Call defineResources() once inside create(). A definition without an id, with
 *   an id used twice, or without a positive `max` is a programming mistake and
 *   throws, so that it is noticed at once.
 * - Everything else is forgiving: values are clamped, a meter or topic that does
 *   not exist is ignored (meters with a console warning), and so is every call
 *   after the session ended.
 * - A meter with `failWhenEmpty` ends the session by itself when it reaches zero;
 *   that outcome has no stat lines. Call fail() yourself first if you want some.
 *
 * For the HUD (the SessionView half):
 * - `resources` is the same array for as long as the meters are not redefined;
 *   its entries are replaced by new frozen objects as values change, so keeping an
 *   entry and comparing it with a later one is safe.
 * - `objective` is '' until the game sets one: show the objective from the game's
 *   content until then.
 */
export class ObjectiveTracker implements SessionApi, SessionView {
  readonly gameId: GameId;
  readonly seed: number;

  readonly resourcesDefined: ReadonlySignal<readonly ResourceState[]>;
  readonly resourceChanged: ReadonlySignal<ResourceState>;
  readonly warning: ReadonlySignal<{ resource: ResourceState; level: 'low' | 'critical' }>;
  readonly progressChanged: ReadonlySignal<number>;
  readonly scoreChanged: ReadonlySignal<number>;
  readonly objectiveChanged: ReadonlySignal<string>;
  readonly clock: ReadonlySignal<number>;
  readonly milestoneReached: ReadonlySignal<string>;
  readonly toastRequested: ReadonlySignal<{ text: string; tone: ToastTone }>;
  readonly topicRaised: ReadonlySignal<{ topicId: string; blocking: boolean }>;
  readonly actionRejected: ReadonlySignal<string | undefined>;
  /**
   * Emitted exactly once, by the complete() or fail() call that ends the session
   * (or by a failWhenEmpty meter running out). It is the last thing a tracker emits.
   */
  readonly sessionEnded: ReadonlySignal<SessionEnd>;

  private readonly resourcesDefinedSignal = new Signal<readonly ResourceState[]>();
  private readonly resourceChangedSignal = new Signal<ResourceState>();
  private readonly warningSignal = new Signal<{
    resource: ResourceState;
    level: 'low' | 'critical';
  }>();
  private readonly progressChangedSignal = new Signal<number>();
  private readonly scoreChangedSignal = new Signal<number>();
  private readonly objectiveChangedSignal = new Signal<string>();
  private readonly clockSignal = new Signal<number>();
  private readonly milestoneReachedSignal = new Signal<string>();
  private readonly toastRequestedSignal = new Signal<{ text: string; tone: ToastTone }>();
  private readonly topicRaisedSignal = new Signal<{ topicId: string; blocking: boolean }>();
  private readonly actionRejectedSignal = new Signal<string | undefined>();
  private readonly sessionEndedSignal = new Signal<SessionEnd>();

  private readonly medals: Readonly<Record<Medal, number>>;
  private readonly record: Readonly<GameRecord>;
  private readonly isKnownTopic: (topicId: string) => boolean;

  private meters = new Map<string, Meter>();
  private states: ResourceState[] = [];
  private currentProgress = 0;
  private currentScore = 0;
  private currentObjective = '';
  /**
   * Play time, kept as whole seconds plus the part of a second on top. Adding
   * thousands of small steps into one number would let rounding errors grow until
   * a second is announced a step late; this way they cannot build up.
   */
  private wholeSeconds = 0;
  private partSeconds = 0;
  /** Topics raised so far, in order. */
  private readonly topics: string[] = [];
  private hasEnded = false;
  /** Ids of meters that do not exist but were used anyway (each is reported once). */
  private readonly reportedUnknown = new Set<string>();

  constructor(options: ObjectiveTrackerOptions) {
    this.gameId = options.gameId;
    this.seed = options.seed;
    this.medals = options.medals;
    this.record = options.record;
    this.isKnownTopic = options.isKnownTopic;

    this.resourcesDefined = this.resourcesDefinedSignal;
    this.resourceChanged = this.resourceChangedSignal;
    this.warning = this.warningSignal;
    this.progressChanged = this.progressChangedSignal;
    this.scoreChanged = this.scoreChangedSignal;
    this.objectiveChanged = this.objectiveChangedSignal;
    this.clock = this.clockSignal;
    this.milestoneReached = this.milestoneReachedSignal;
    this.toastRequested = this.toastRequestedSignal;
    this.topicRaised = this.topicRaisedSignal;
    this.actionRejected = this.actionRejectedSignal;
    this.sessionEnded = this.sessionEndedSignal;
  }

  // -------------------------------------------------------------------------
  // Current values (shared by SessionApi and SessionView)
  // -------------------------------------------------------------------------

  get resources(): readonly ResourceState[] {
    return this.states;
  }

  get progress(): number {
    return this.currentProgress;
  }

  get score(): number {
    return this.currentScore;
  }

  get objective(): string {
    return this.currentObjective;
  }

  get elapsed(): number {
    return this.wholeSeconds + this.partSeconds;
  }

  get ended(): boolean {
    return this.hasEnded;
  }

  // -------------------------------------------------------------------------
  // Meters
  // -------------------------------------------------------------------------

  defineResources(resources: readonly ResourceDef[]): void {
    if (this.hasEnded) return;
    const meters = new Map<string, Meter>();
    const states: ResourceState[] = [];
    for (const given of resources) {
      const label = `ObjectiveTracker.defineResources: meter "${String(given.id)}"`;
      if (typeof given.id !== 'string' || given.id === '') {
        throw new Error('ObjectiveTracker.defineResources: every meter needs a non-empty id.');
      }
      if (meters.has(given.id)) throw new Error(`${label} is defined twice.`);
      if (!Number.isFinite(given.max) || given.max <= 0) {
        throw new Error(`${label} needs a "max" greater than zero.`);
      }
      if (!Number.isFinite(given.initial)) {
        throw new Error(`${label} needs a number as its "initial" value.`);
      }
      // A private frozen copy: the game cannot change the rules of a meter afterwards.
      const def: ResourceDef = Object.freeze({ ...given });
      const value = clamp(def.initial, 0, def.max);
      const rank = alertRank(def, value);
      const state: ResourceState = Object.freeze({ def, value, level: levelOf(value, rank) });
      meters.set(def.id, {
        def,
        index: states.length,
        state,
        rank,
        // A meter that starts out low does not warn until it has recovered once.
        lowArmed: rank < 1,
        criticalArmed: rank < 2,
      });
      states.push(state);
    }
    this.meters = meters;
    this.states = states;
    this.resourcesDefinedSignal.emit(states);
  }

  setResource(id: string, value: number): void {
    if (this.hasEnded) return;
    const meter = this.meters.get(id);
    if (meter === undefined) {
      this.reportUnknownMeter(id);
      return;
    }
    // NaN would spread into the HUD; the meter keeps its last good value instead.
    if (typeof value !== 'number' || Number.isNaN(value)) return;
    const { def } = meter;
    const next = clamp(value, 0, def.max);
    if (next === meter.state.value) return;

    const rank = alertRank(def, next);
    const state: ResourceState = Object.freeze({ def, value: next, level: levelOf(next, rank) });
    meter.state = state;
    this.states[meter.index] = state;
    const warning = this.updateWarnings(meter, next / def.max, rank);
    this.resourceChangedSignal.emit(state);

    if (next === 0 && def.failWhenEmpty !== undefined) {
      // Running out IS the message here; a warning beep on top of it would only be noise.
      this.fail(def.failWhenEmpty);
      return;
    }
    if (warning !== null) this.warningSignal.emit({ resource: state, level: warning });
  }

  getResource(id: string): number {
    const meter = this.meters.get(id);
    if (meter === undefined) {
      this.reportUnknownMeter(id);
      return 0;
    }
    return meter.state.value;
  }

  // -------------------------------------------------------------------------
  // Progress, score and objective
  // -------------------------------------------------------------------------

  setProgress(fraction: number): void {
    if (this.hasEnded || typeof fraction !== 'number' || Number.isNaN(fraction)) return;
    const next = clamp01(fraction);
    if (next === this.currentProgress) return;
    this.currentProgress = next;
    this.progressChangedSignal.emit(next);
  }

  setScore(score: number): void {
    if (this.hasEnded || !Number.isFinite(score) || score === this.currentScore) return;
    this.currentScore = score;
    this.scoreChangedSignal.emit(score);
  }

  setObjective(text: string): void {
    if (this.hasEnded || typeof text !== 'string' || text === this.currentObjective) return;
    this.currentObjective = text;
    this.objectiveChangedSignal.emit(text);
  }

  // -------------------------------------------------------------------------
  // Messages
  // -------------------------------------------------------------------------

  milestone(text: string): void {
    if (this.hasEnded) return;
    this.milestoneReachedSignal.emit(text);
  }

  psycheEvent(topicId: string, options?: { blocking?: boolean }): void {
    if (this.hasEnded) return;
    // Each topic is taught at most once per session, however often the game raises it.
    if (this.topics.includes(topicId) || !this.isKnownTopic(topicId)) return;
    this.topics.push(topicId);
    this.topicRaisedSignal.emit({ topicId, blocking: options?.blocking === true });
  }

  toast(text: string, tone: ToastTone = 'info'): void {
    if (this.hasEnded) return;
    this.toastRequestedSignal.emit({ text, tone: TOAST_TONES.includes(tone) ? tone : 'info' });
  }

  reject(text?: string): void {
    if (this.hasEnded) return;
    this.actionRejectedSignal.emit(text);
  }

  // -------------------------------------------------------------------------
  // Ending
  // -------------------------------------------------------------------------

  /**
   * Ends the session successfully. The result's score becomes the session's score
   * (announced like setScore() would) before the outcome is put together.
   */
  complete(result: SessionResult): void {
    this.end('success', result.reasonId, result);
  }

  fail(reasonId: string, result?: Partial<SessionResult>): void {
    this.end('failure', reasonId, result ?? {});
  }

  // -------------------------------------------------------------------------
  // For the session controller
  // -------------------------------------------------------------------------

  /**
   * Counts `dt` seconds of active play. The controller calls it for every simulated
   * step, so paused time never counts (SFR-06). Emits `clock` whenever another
   * whole second is complete.
   */
  tick(dt: number): void {
    if (this.hasEnded || !Number.isFinite(dt) || dt <= 0) return;
    let part = this.partSeconds + dt;
    if (part < 1 - ROUNDING_EPSILON) {
      this.partSeconds = part;
      return;
    }
    const whole = Math.floor(part + ROUNDING_EPSILON);
    part -= whole;
    // What is left of a sum such as 60 x 1/60 is rounding noise, not time.
    this.partSeconds = part < ROUNDING_EPSILON ? 0 : part;
    this.wholeSeconds += whole;
    this.clockSignal.emit(this.wholeSeconds);
  }

  /**
   * Shuts the tracker down when its session is thrown away (restart, exit, error):
   * every listener is disconnected and every later call is ignored, so a game that
   * is already destroyed cannot reach the HUD any more. No outcome is produced.
   */
  dispose(): void {
    this.hasEnded = true;
    this.resourcesDefinedSignal.clear();
    this.resourceChangedSignal.clear();
    this.warningSignal.clear();
    this.progressChangedSignal.clear();
    this.scoreChangedSignal.clear();
    this.objectiveChangedSignal.clear();
    this.clockSignal.clear();
    this.milestoneReachedSignal.clear();
    this.toastRequestedSignal.clear();
    this.topicRaisedSignal.clear();
    this.actionRejectedSignal.clear();
    this.sessionEndedSignal.clear();
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /**
   * Works out whether the new value of a meter calls for a warning, and keeps the
   * "armed" flags that prevent the same warning from repeating.
   *
   * A warning is due when the value crosses DOWN into a more alarming rank while
   * that rank is armed. Giving a warning disarms it; it is armed again only after
   * the value has recovered to WARNING_REARM_MARGIN above the threshold.
   */
  private updateWarnings(
    meter: Meter,
    fraction: number,
    rank: AlertRank,
  ): 'low' | 'critical' | null {
    const { def } = meter;
    if (def.warnBelow !== undefined && hasRecovered(fraction, def.warnBelow)) {
      meter.lowArmed = true;
    }
    if (def.criticalBelow !== undefined && hasRecovered(fraction, def.criticalBelow)) {
      meter.criticalArmed = true;
    }

    let warning: 'low' | 'critical' | null = null;
    if (rank > meter.rank) {
      if (rank === 2) {
        if (meter.criticalArmed) warning = 'critical';
        meter.criticalArmed = false;
        // Whoever has heard "critical" needs no "low" for the same dip.
        meter.lowArmed = false;
      } else {
        if (meter.lowArmed) warning = 'low';
        meter.lowArmed = false;
      }
    }
    meter.rank = rank;
    return warning;
  }

  private end(
    result: 'success' | 'failure',
    reasonId: string | undefined,
    given: Partial<SessionResult>,
  ): void {
    if (this.hasEnded) return;
    if (given.score !== undefined) this.setScore(given.score);
    this.hasEnded = true;

    const score = this.currentScore;
    const previousBest = this.record.bestScore;
    const succeeded = result === 'success';
    const stats: readonly StatLine[] = Object.freeze(
      (given.stats ?? [])
        .slice(0, MAX_STAT_LINES)
        .map((line) => Object.freeze({ label: String(line.label), value: String(line.value) })),
    );
    const outcome: SessionOutcome = Object.freeze({
      gameId: this.gameId,
      result,
      reasonId: typeof reasonId === 'string' && reasonId !== '' ? reasonId : DEFAULT_REASON_ID,
      // Rounded to milliseconds: nobody needs "75.50000000000001 s" on the outcome screen.
      elapsedSeconds: Math.round(this.elapsed * 1000) / 1000,
      progress: this.currentProgress,
      score,
      medal: succeeded ? medalFor(score, this.medals) : null,
      stats,
      topics: Object.freeze([...this.topics]),
      // Only a success can be a new best, because only successes are saved as records.
      newBest: succeeded && (previousBest === null || score > previousBest),
      previousBest,
      seed: this.seed,
    });

    const wanted = given.outroSeconds;
    const outroSeconds =
      typeof wanted === 'number' && !Number.isNaN(wanted)
        ? clamp(wanted, 0, MAX_OUTRO_SECONDS)
        : DEFAULT_OUTRO_SECONDS;
    this.sessionEndedSignal.emit(Object.freeze({ outcome, outroSeconds }));
  }

  private reportUnknownMeter(id: string): void {
    if (this.reportedUnknown.has(id)) return;
    this.reportedUnknown.add(id);
    console.warn(
      `ObjectiveTracker: the game "${this.gameId}" used the meter "${id}", which it never defined with defineResources().`,
    );
  }
}
