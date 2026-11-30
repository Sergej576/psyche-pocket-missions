/**
 * CRUISE CONTROL - the rules.
 *
 * A pure simulation of the long cruise from launch (October 2023) to the asteroid
 * (due in July 2029). There is no drawing, no sound and no timer in this file: the
 * view calls step() 60 times per second, reads `state` and listens to the returned
 * events. Because the rules are pure, the same seed and the same inputs always
 * give exactly the same session, and scripted players (bots.ts) can prove that the
 * game is winnable and fair before anything is drawn.
 *
 * The lesson the rules are built around:
 *   - Sunlight fades with the square of the distance, so the same solar arrays
 *     give less and less power.
 *   - The gentle electric engine needs that power and a finite tank of xenon.
 *   - Small pushes add up: speed gained early keeps paying off for years.
 *   - Regular check-ins with Earth keep the spacecraft on course.
 *
 * Every number comes from config.ts.
 */

import { FIXED_DT } from '@/engine/api';
import { createRng } from '@/engine/rng';
import { CONFIG } from './config';

// ===========================================================================
// Ids
// ===========================================================================

/**
 * Teaching moments. The simulation raises `{ type: 'teach', topic }` at most once
 * per session for each id, at the moment the explanation fits naturally. The ids
 * are keys of the game's educational topics in the content layer.
 */
export const TEACH_TOPICS = [
  'cruise-control.thrust',
  'cruise-control.laser-comm',
  'cruise-control.first-light',
  'cruise-control.check-in',
  'cruise-control.space-weather',
  'cruise-control.full-cruise',
  'cruise-control.conjunction',
  'cruise-control.sunlight',
  'cruise-control.pressure-anomaly',
  'cruise-control.backup-line',
  'cruise-control.earth-moon',
  'cruise-control.comet',
  'cruise-control.keeping-warm',
  'cruise-control.xenon',
  'cruise-control.flyby-approach',
  'cruise-control.gravity-assist',
  'cruise-control.mars-rehearsal',
  'cruise-control.small-pushes',
  'cruise-control.instrument-checks',
  'cruise-control.solar-storm',
  'cruise-control.throttle-down',
  'cruise-control.battery',
  'cruise-control.safe-mode',
  'cruise-control.course-correction',
  'cruise-control.approach',
  'cruise-control.arrival',
] as const;

/** One of the teaching moments in TEACH_TOPICS. */
export type TeachTopic = (typeof TEACH_TOPICS)[number];

/** Why an action was refused. Stable ids: the view maps them to feedback texts. */
export type RejectReason =
  /** The throttle was moved while the engine is locked (safe mode, pressure anomaly or flyby). */
  | 'engine-locked'
  /** Heaters, science or the backup line were operated during safe mode. */
  | 'controls-locked'
  /** A check-in was requested during safe mode, during a conjunction or while one is running. */
  | 'checkin-unavailable'
  /** "Switch to backup line" was pressed although there is no pressure anomaly to fix. */
  | 'no-anomaly'
  /** A level outside its range (for example throttle 7) was requested. */
  | 'invalid-input';

/** What exactly stood in the way of a refused action (second half of a 'rejected' event). */
export type RejectDetail =
  | 'safe-mode'
  | 'anomaly'
  | 'flyby'
  | 'conjunction'
  | 'in-progress'
  | 'not-started'
  | 'already-switched'
  | 'throttle'
  | 'heaters';

/** What keeps the engine switched off regardless of the throttle setting. */
export type EngineLock = 'none' | 'safe-mode' | 'anomaly' | 'flyby';

/** Why the engine is not firing (for the 'engine' event). */
export type EngineIdleReason = EngineLock | 'check-in' | 'throttle';

/**
 * Chapters of the journey, after the real mission plan: Cruise 1, the Mars
 * gravity assist, Cruise 2 and the approach.
 */
export type Phase = 'cruise-1' | 'mars-flyby' | 'cruise-2' | 'approach' | 'arrived' | 'lost';

/** How the estimated arrival compares with the schedule. */
export type EtaStatus =
  /** At the present speed the spacecraft arrives after the deadline. */
  | 'too-late'
  /** It arrives before the deadline, but later than planned. */
  | 'late'
  /** It arrives on time. */
  | 'on-time';

/** The player-operated settings. */
export type Control = 'throttle' | 'heaters' | 'science';

/** Things the HUD should warn about. Each is either active or not. */
export type WarningId =
  | 'power-deficit'
  | 'battery-low'
  | 'battery-critical'
  | 'warmth-low'
  | 'warmth-critical'
  | 'xenon-low'
  | 'xenon-reserve'
  | 'nav-stale'
  | 'nav-lost'
  | 'recorder-nearly-full'
  | 'recorder-full';

/** Reasons for which a session ends. The first two are successes. */
export type EndReason = 'default' | 'low-reserve' | 'xenon-empty' | 'frozen' | 'late';

/** What put the spacecraft into safe mode. */
export type SafeModeCause = 'battery' | 'storm';

/** How a solar storm ended for the spacecraft. */
export type StormOutcome = 'survived' | 'safe-mode' | 'already-safe';

/** Ids of the science opportunities ('routine-check' is the generic, invented kind). */
export type OpportunityId = (typeof CONFIG.science.opportunities)[number]['id'] | 'routine-check';

// ===========================================================================
// Input
// ===========================================================================

/**
 * What the player wants during one step.
 *
 * The three levels are the positions of the controls as the player has left them.
 * A level that differs from the one in force (`state.throttle` and so on) is a
 * request to change it. The simulation can change a level by itself (safe mode
 * switches the engine off), so a view should show the levels from `state` and
 * send them back unchanged until the player touches a control; holdInput() does that.
 *
 * `checkIn` and `switchLine` are one-shot actions: set them to true for a single step.
 */
export interface Input {
  /** Engine throttle step, 0 (off) to 4 (full). */
  throttle: number;
  /** Heater level: 0 off, 1 low, 2 high. */
  heaters: number;
  /** Science instruments on or off. */
  science: boolean;
  /** One-shot: start a check-in with Earth. */
  checkIn: boolean;
  /** One-shot: switch to the backup xenon line (only during the pressure anomaly). */
  switchLine: boolean;
}

/** A new input with everything off and no action requested. */
export function createInput(): Input {
  return { throttle: 0, heaters: 0, science: false, checkIn: false, switchLine: false };
}

/**
 * Fills `out` with "change nothing": the levels that are in force right now and no
 * one-shot action. Views call this every frame and then overwrite what the player
 * touched. Creates a new object only when `out` is left out.
 */
export function holdInput(state: State, out: Input = createInput()): Input {
  out.throttle = state.throttle;
  out.heaters = state.heaters;
  out.science = state.science;
  out.checkIn = false;
  out.switchLine = false;
  return out;
}

// ===========================================================================
// Events
// ===========================================================================

/**
 * Everything that can happen during a step, for sound, animation, HUD and teaching.
 * The array returned by step() is reused: read it before the next call.
 */
export type Event =
  /** An action was not allowed. Nothing changed. */
  | { type: 'rejected'; reason: RejectReason; detail: RejectDetail }
  /** A good moment for a short real-world explanation (raised once per topic). */
  | { type: 'teach'; topic: TeachTopic }
  /** A new calendar month began; `month` is its index (0 = October 2023). */
  | { type: 'month'; month: number }
  /** The journey entered a new chapter. */
  | { type: 'phase'; phase: Phase }
  /** A progress mark from CONFIG.motion.milestones was passed. */
  | { type: 'milestone'; progress: number }
  /** The estimated arrival crossed the on-time month or the deadline. */
  | { type: 'eta-status'; status: EtaStatus }
  /** A control changed. `value` is the new level (science: 1 on, 0 off). */
  | { type: 'setting'; control: Control; value: number; by: 'player' | 'safe-mode' }
  /** The engine started or stopped pushing; `reason` says why. */
  | { type: 'engine'; firing: boolean; reason: EngineIdleReason }
  /** The Sun alone can no longer power the engine above this throttle step. */
  | { type: 'solar-budget'; maxThrottle: number }
  /** A warning started (active) or ended. */
  | { type: 'warning'; id: WarningId; active: boolean }
  /** Safe mode began; `count` is how many times it has happened this session. */
  | { type: 'safe-mode-enter'; cause: SafeModeCause; count: number }
  /** Safe mode is over: the controls work again. */
  | { type: 'safe-mode-exit' }
  /** A check-in began: the engine pauses and the radio draws power. */
  | { type: 'check-in-start' }
  /** A check-in finished: fix renewed, `dataSent` units sent home, `correctionKg` of xenon burned. */
  | { type: 'check-in-complete'; dataSent: number; correctionKg: number }
  /** A running check-in was cut off and had no effect. */
  | { type: 'check-in-aborted'; cause: 'conjunction' | 'safe-mode' }
  /** A science opportunity opened; `index` points into state.opportunities. */
  | { type: 'opportunity-open'; index: number; id: OpportunityId }
  /** Enough of an opportunity is on the recorder: it counts as captured. */
  | { type: 'opportunity-captured'; index: number; id: OpportunityId }
  /** A science opportunity closed. */
  | { type: 'opportunity-close'; index: number; id: OpportunityId; captured: boolean }
  /** The xenon line pressure dropped: the engine is off until the backup line is selected. */
  | { type: 'anomaly-start' }
  /** The backup line is in use; `delayMonths` is how long the engine stood still. */
  | { type: 'anomaly-resolved'; delayMonths: number }
  /** Mars is coming up; `month` is when the flyby happens. */
  | { type: 'flyby-announce'; month: number }
  /** The engine is locked off for precise aiming. */
  | { type: 'flyby-lock' }
  /** The flyby: `bonus` speed gained for free; `full` tells whether the navigation fix was good enough. */
  | { type: 'flyby-boost'; full: boolean; bonus: number }
  /** The engine is available again after the flyby. */
  | { type: 'flyby-unlock' }
  /** A solar conjunction is coming up; `index` points into state.conjunctions. */
  | { type: 'conjunction-announce'; index: number; startMonth: number; endMonth: number }
  /** The Sun now blocks the radio path: no check-ins. */
  | { type: 'conjunction-start'; index: number; endMonth: number }
  /** The radio path is clear again. */
  | { type: 'conjunction-end'; index: number }
  /** A solar storm is on its way; `month` is when it hits; `index` points into state.storms. */
  | { type: 'storm-announce'; index: number; month: number }
  /** A solar storm hit. */
  | { type: 'storm-hit'; index: number; outcome: StormOutcome }
  /** The session is over. */
  | { type: 'ended'; result: 'success' | 'failure'; reason: EndReason };

// ===========================================================================
// State
// ===========================================================================

/** One science opportunity. */
interface OpportunityData {
  id: OpportunityId;
  /** False for the invented routine checks. */
  real: boolean;
  /** Teaching moment raised when it opens ('' for none). */
  topic: TeachTopic | '';
  startMonth: number;
  endMonth: number;
  /** Data units the window offers in total. */
  dataTotal: number;
  /** Data units of this window that reached the recorder. */
  dataCaptured: number;
  /** 'upcoming' windows are not known to the player yet. */
  status: 'upcoming' | 'open' | 'closed';
  /** True once CONFIG.science.captureFraction of the data is on the recorder. */
  captured: boolean;
}

/** One solar conjunction. */
interface ConjunctionData {
  announceMonth: number;
  startMonth: number;
  endMonth: number;
  /** 'hidden' conjunctions are not known to the player yet. */
  status: 'hidden' | 'announced' | 'active' | 'over';
}

/** One solar storm. */
interface StormData {
  announceMonth: number;
  /** The month in which it hits. */
  month: number;
  /** 'hidden' storms are not known to the player yet. */
  status: 'hidden' | 'announced' | 'over';
  /** How it ended ('pending' until it has hit). */
  outcome: StormOutcome | 'pending';
}

/** The complete state of a session. Plain data only: it can be copied with JSON. */
interface SimState {
  /** Seed of this session, as the random generator uses it (a whole number from 0 to 4294967295). */
  seed: number;
  /** True when the relaxed-pace setting is in force. */
  relaxed: boolean;
  /** Seconds of play per month of mission time in this session. */
  secondsPerMonth: number;
  /** Seconds of play simulated so far. */
  seconds: number;
  /** Mission time in months since October 2023, with fraction. */
  month: number;
  /** Index of the current calendar month (the whole part of `month`). */
  monthIndex: number;
  /** Chapter of the journey. */
  phase: Phase;

  /** Fraction of the journey flown, 0..1. */
  progress: number;
  /** Percent of the journey per month. Never decreases: there is no air to slow the spacecraft down. */
  speed: number;
  /** Arrival month if the speed stayed as it is now (see etaMonth()). */
  etaMonth: number;
  /** How that estimate compares with the schedule. */
  etaStatus: EtaStatus;

  /** Throttle step in force, 0..4. Remembered while the engine is paused or locked. */
  throttle: number;
  /** Heater level in force: 0 off, 1 low, 2 high. */
  heaters: number;
  /** Science instruments on or off. */
  science: boolean;

  /** What keeps the engine off regardless of the throttle ('none' when it is free). */
  engineLock: EngineLock;
  /** True while the engine is actually pushing. */
  engineFiring: boolean;
  /** Push being delivered right now, 0..1. */
  thrustFactor: number;

  /** Distance from the Sun in AU. */
  sunDistance: number;
  /** What the solar arrays could produce here, in kW. */
  arrayOutput: number;
  /** Solar power the spacecraft can use, in kW (the array output, capped by the power electronics). */
  solarPower: number;
  /** Power being drawn by all systems, in kW. */
  load: number;
  /** Battery charge, 0..CONFIG.battery.capacity. */
  battery: number;
  /** Highest throttle step the Sun alone can still power (with nothing but the flight systems on). */
  solarMaxThrottle: number;

  /** Xenon left in the tanks, in kg. */
  xenon: number;

  /** Navigation fix, 1 (fresh) .. 0 (lost). */
  navFix: number;
  /** Course error built up by thrusting with a stale fix. */
  courseError: number;
  /** The check-in with Earth. */
  checkIn: {
    /** True while a check-in is running. */
    active: boolean;
    /** Months until the running check-in completes. */
    monthsLeft: number;
    /** Check-ins completed so far. */
    completed: number;
    /** Month in which the last check-in completed (0 before the first: launch counts as contact). */
    lastMonth: number;
  };

  /** Warmth reserve of the electronics, 0..CONFIG.heat.max. */
  warmth: number;

  /** Data on the recorder, 0..CONFIG.science.recorderCapacity. */
  recorder: number;
  /** Data sent home so far. Only this counts for the score. */
  dataDownlinked: number;
  /** Data that was lost because the recorder was full. */
  dataLost: number;
  /** All science opportunities of this session in the order they open. */
  opportunities: OpportunityData[];
  /** Number of opportunities captured so far. */
  opportunitiesCaptured: number;

  /** The xenon line pressure anomaly. */
  anomaly: {
    status: 'upcoming' | 'active' | 'resolved';
    /** Month in which the backup line was selected (-1 before that). */
    resolvedMonth: number;
  };
  /** The Mars gravity assist. */
  flyby: {
    stage: 'upcoming' | 'announced' | 'aiming' | 'departing' | 'done';
    /** Speed gained (0 before the flyby). */
    bonus: number;
    /** True when the full bonus was earned. */
    full: boolean;
    /** Navigation fix at the moment of the flyby (-1 before it). */
    fixAtFlyby: number;
  };
  /** The solar conjunctions of this session in order. */
  conjunctions: ConjunctionData[];
  /** True while the Sun blocks the radio path. */
  inConjunction: boolean;
  /** The solar storms of this session in order. */
  storms: StormData[];
  /** Safe mode. */
  safeMode: {
    active: boolean;
    /** Months until control returns. */
    monthsLeft: number;
    /** Times the spacecraft went into safe mode. */
    count: number;
    /** What caused the current (or the last) safe mode. */
    cause: SafeModeCause | 'none';
  };

  /** Which warnings are active. */
  warnings: Record<WarningId, boolean>;
  /** Which teaching moments have been raised. */
  taught: Record<TeachTopic, boolean>;

  /** Bookkeeping for the outcome screen and the tests. */
  stats: {
    /** Months of full-throttle-equivalent thrust delivered. */
    thrustMonths: number;
    /** Xenon spent on correction burns, in kg. */
    correctionKg: number;
    /** Months the engine stood still because of the pressure anomaly. */
    anomalyDelayMonths: number;
    /** Months spent drawing on the battery. */
    deficitMonths: number;
    /** Lowest battery charge seen. */
    lowestBattery: number;
    /** Lowest warmth seen. */
    lowestWarmth: number;
  };

  /** Positions in the schedule lists (internal bookkeeping of the rules). */
  cursors: {
    /** Index of the next opportunity to open. */
    opportunityNext: number;
    /** Index of the first opportunity that has not closed yet. */
    opportunityFirst: number;
    /** Index of the conjunction that is next or active. */
    conjunction: number;
    /** Index of the storm that is next. */
    storm: number;
    /** Index of the next progress milestone. */
    milestone: number;
    /** Index of the next timed teaching moment. */
    timedTeach: number;
  };

  /** True once the session is over; step() changes nothing after that. */
  ended: boolean;
  /** 'running' until the session is over. */
  result: 'running' | 'success' | 'failure';
  /** Why the session ended ('none' while running). */
  reason: EndReason | 'none';
  /** Month of arrival, with fraction (-1 unless the spacecraft arrived). */
  arrivalMonth: number;
}

/** Makes every field of a plain-data type read-only, at every depth. */
type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

/**
 * The state of a session as everybody outside the simulation sees it: read-only
 * plain data (numbers, strings, booleans, arrays and nested plain objects).
 *
 * Entries of `opportunities`, `conjunctions` and `storms` whose status is
 * 'upcoming' or 'hidden' are the future: the player has not been told about them
 * yet, and neither views nor bots may act on them.
 */
export type State = DeepReadonly<SimState>;

/** One science opportunity as found in `state.opportunities`. */
export type OpportunityState = DeepReadonly<OpportunityData>;
/** One solar conjunction as found in `state.conjunctions`. */
export type ConjunctionState = DeepReadonly<ConjunctionData>;
/** One solar storm as found in `state.storms`. */
export type StormState = DeepReadonly<StormData>;

// ===========================================================================
// Formulas and helpers for the view (all pure)
// ===========================================================================

const ENGINE_KW: readonly number[] = CONFIG.power.engineKw;
const HEATER_KW: readonly number[] = CONFIG.power.heaterKw;
const THRUST_FACTOR: readonly number[] = CONFIG.engine.thrustFactor;
const HEATER_GAIN: readonly number[] = CONFIG.heat.heaterGain;
const MILESTONES: readonly number[] = CONFIG.motion.milestones;

/** The highest throttle step (4). */
export const MAX_THROTTLE = CONFIG.power.engineKw.length - 1;
/** The highest heater level (2). */
export const MAX_HEATERS = CONFIG.power.heaterKw.length - 1;

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/**
 * Distance from the Sun in AU after `progress` (0..1) of the journey: 1 AU at
 * launch, about 1.5 AU when passing Mars and 3 AU at the asteroid. A smooth curve
 * through those three points (a simplification of the real, looping path).
 */
export function sunDistanceAt(progress: number): number {
  const sun = CONFIG.sun;
  const p = progress < 0 ? 0 : Math.min(progress, 1);
  // distance = start + a * p + b * p * p, with a and b chosen so that the curve
  // passes through the flyby point and the arrival point.
  const q = sun.flybyProgress;
  const rise = sun.arrivalAu - sun.startAu;
  const b = (rise * q - (sun.flybyAu - sun.startAu)) / (q - q * q);
  const a = rise - b;
  return sun.startAu + a * p + b * p * p;
}

/**
 * What the solar arrays could produce, in kW, after `progress` of the journey.
 * Sunlight spreads out as it travels: twice as far from the Sun means one quarter
 * of the power. 21 kW near Earth becomes about 2.3 kW at the asteroid.
 */
export function arrayOutputAt(progress: number): number {
  const distance = sunDistanceAt(progress);
  return CONFIG.power.arrayAtOneAuKw / (distance * distance);
}

/**
 * Solar power the spacecraft can actually use, in kW, after `progress` of the
 * journey: the array output, limited by what the power electronics can pass on
 * (9.5 kW). This is the budget that all loads have to fit into.
 */
export function solarPowerAt(progress: number): number {
  const array = arrayOutputAt(progress);
  return Math.min(array, CONFIG.power.usableLimitKw);
}

/** Power the engine draws at a throttle step, in kW (0 for an unknown step). */
export function enginePowerAt(throttle: number): number {
  return ENGINE_KW[throttle] ?? 0;
}

/** Push of a throttle step as a fraction of full thrust (0 for an unknown step). */
export function thrustFactorAt(throttle: number): number {
  return THRUST_FACTOR[throttle] ?? 0;
}

/** Power the heaters draw at a level, in kW (0 for an unknown level). */
export function heaterPowerAt(level: number): number {
  return HEATER_KW[level] ?? 0;
}

/**
 * How much of the engine's push ends up as useful speed, 0.5..1. A stale
 * navigation fix means the push is not aimed exactly where it should be.
 */
export function navEfficiency(navFix: number): number {
  const min = CONFIG.navigation.minEfficiency;
  return min + (1 - min) * navFix;
}

/** Power per system in kW, for a stacked power bar. */
export interface LoadBreakdown {
  flight: number;
  engine: number;
  heaters: number;
  science: number;
  radio: number;
  /** Sum of the five parts. */
  total: number;
}

/**
 * What each system draws right now, in kW. Pass an `out` object to reuse it
 * (the view calls this every frame); without one a new object is created.
 */
export function loadBreakdown(state: State, out?: LoadBreakdown): LoadBreakdown {
  const result = out ?? { flight: 0, engine: 0, heaters: 0, science: 0, radio: 0, total: 0 };
  result.flight = CONFIG.power.flightSystemsKw;
  result.engine = state.engineFiring ? enginePowerAt(state.throttle) : 0;
  result.heaters = heaterPowerAt(state.heaters);
  result.science = state.science ? CONFIG.power.scienceKw : 0;
  result.radio = state.checkIn.active ? CONFIG.power.radioKw : 0;
  result.total = result.flight + result.engine + result.heaters + result.science + result.radio;
  return result;
}

/** Solar power minus load in kW. Negative means the battery is being drained. */
export function powerBalance(state: State): number {
  return state.solarPower - state.load;
}

/**
 * The highest throttle step that fits into the solar power together with the
 * heaters, science and radio as they are set now, so that the battery is not touched.
 */
export function maxThrottleWithinBudget(state: State): number {
  const others =
    CONFIG.power.flightSystemsKw +
    heaterPowerAt(state.heaters) +
    (state.science ? CONFIG.power.scienceKw : 0) +
    (state.checkIn.active ? CONFIG.power.radioKw : 0);
  let throttle = MAX_THROTTLE;
  while (throttle > 0 && others + enginePowerAt(throttle) > state.solarPower) throttle--;
  return throttle;
}

/** Battery charge gained (positive) or lost (negative) per month at the present loads. */
export function batteryRate(state: State): number {
  if (state.safeMode.active) {
    return state.battery < CONFIG.safeMode.batteryAfter
      ? CONFIG.safeMode.batteryAfter / CONFIG.safeMode.months
      : 0;
  }
  const balance = powerBalance(state);
  if (balance < 0) return balance * CONFIG.battery.drainPerKwMonth;
  return state.battery < CONFIG.battery.capacity ? balance * CONFIG.battery.chargePerKwMonth : 0;
}

/**
 * Warmth gained (positive) or lost (negative) per month at a given distance,
 * heater level and thrust: sunlight + heaters + engine waste heat - cooling.
 */
export function warmthRateAt(sunDistance: number, heaters: number, thrustFactor: number): number {
  const heat = CONFIG.heat;
  return (
    heat.sunWarmingAtOneAu / (sunDistance * sunDistance) +
    (HEATER_GAIN[heaters] ?? 0) +
    heat.engineWasteHeat * thrustFactor -
    heat.cooling
  );
}

/** Warmth gained or lost per month right now (ignoring the cap at the top). */
export function warmthRate(state: State): number {
  return warmthRateAt(state.sunDistance, state.heaters, state.thrustFactor);
}

/**
 * Estimated arrival month if the spacecraft coasted from here at its present
 * speed. The view shows it as a date with monthLabel(). After arrival it is the
 * arrival month itself.
 */
export function etaMonth(state: State): number {
  if (state.arrivalMonth >= 0) return state.arrivalMonth;
  return state.month + ((1 - state.progress) * 100) / state.speed;
}

/**
 * A forecast for the HUD: the arrival month if the player thrusts from now on as
 * hard as the Sun allows and checks in regularly.
 *
 * Unlike etaMonth() it looks ahead: it knows that the sunlight fades, that Mars
 * adds speed and that check-ins pause the engine. It slips later whenever time is
 * wasted and can never be won back completely, which is the lesson of the game in
 * one number. It is an estimate: real play differs a little.
 *
 * Takes a few hundred small steps, so call it a few times per second (when the
 * HUD text is refreshed), not on every frame.
 */
export function bestCaseArrivalMonth(state: State): number {
  if (state.arrivalMonth >= 0) return state.arrivalMonth;
  const nav = CONFIG.navigation;
  const forecast = CONFIG.forecast;
  // A careful player thrusts a few months, checks in, and so keeps the fix fresh.
  const duty =
    forecast.thrustMonthsPerCheckIn / (forecast.thrustMonthsPerCheckIn + nav.checkInMonths);
  const averageFix = 1 - forecast.thrustMonthsPerCheckIn / (2 * nav.fixLifetimeMonths);
  const push = CONFIG.motion.acceleration * duty * navEfficiency(Math.max(averageFix, 0));
  const step = forecast.stepMonths;

  let month = state.month;
  let progress = state.progress;
  let speed = state.speed;
  let flybyAhead = state.flyby.stage !== 'departing' && state.flyby.stage !== 'done';
  const giveUp = month + forecast.horizonMonths;
  while (month < giveUp) {
    const locked = month >= CONFIG.flyby.lockFromMonth && month < CONFIG.flyby.lockToMonth;
    if (!locked) {
      // Budget: the flight systems, and the heaters on low once the Sun no longer warms enough.
      const distance = sunDistanceAt(progress);
      const solar = Math.min(
        CONFIG.power.arrayAtOneAuKw / (distance * distance),
        CONFIG.power.usableLimitKw,
      );
      const heaters = warmthRateAt(distance, 0, 1) < 0 ? heaterPowerAt(1) : 0;
      const budget = solar - CONFIG.power.flightSystemsKw - heaters;
      let throttle = MAX_THROTTLE;
      while (throttle > 0 && enginePowerAt(throttle) > budget) throttle--;
      speed += push * thrustFactorAt(throttle) * step;
    }
    if (flybyAhead && month + step >= CONFIG.flyby.month) {
      flybyAhead = false;
      speed += CONFIG.flyby.bonus;
    }
    const gained = speed * step * 0.01;
    if (progress + gained >= 1) return month + (step * (1 - progress)) / gained;
    progress += gained;
    month += step;
  }
  return month;
}

/** Months until the battery is empty at the present drain (Infinity while it is not being drained). */
export function batteryMonthsLeft(state: State): number {
  const rate = batteryRate(state);
  return rate < 0 ? state.battery / -rate : Number.POSITIVE_INFINITY;
}

/** Months until the electronics freeze at the present loss of warmth (Infinity while it is not falling). */
export function warmthMonthsLeft(state: State): number {
  const rate = warmthRate(state);
  return rate < 0 ? state.warmth / -rate : Number.POSITIVE_INFINITY;
}

/** Months until the tank is empty at the present thrust (Infinity while the engine is not pushing). */
export function xenonMonthsLeft(state: State): number {
  const use = CONFIG.engine.xenonPerMonthKg * state.thrustFactor;
  return use > 0 ? state.xenon / use : Number.POSITIVE_INFINITY;
}

/** Calendar label of a mission month: 0 gives 'Oct 2023', 31 'May 2026', 69.9 'Jul 2029'. */
export function monthLabel(month: number): string {
  const index = month > 0 && Number.isFinite(month) ? Math.floor(month) : 0;
  const absolute = CONFIG.clock.launchMonth - 1 + index;
  const name = MONTH_NAMES[absolute % 12] ?? MONTH_NAMES[0];
  return `${name} ${CONFIG.clock.launchYear + Math.floor(absolute / 12)}`;
}

/** Xenon in kg that the next check-in would spend on its correction burn. */
export function pendingCorrectionKg(state: State): number {
  const need = state.courseError * CONFIG.navigation.correctionKgPerError;
  const available = state.xenon - CONFIG.navigation.correctionFloorKg;
  if (available <= 0) return 0;
  return Math.min(need, available);
}

/** What stops a check-in from starting right now ('none' when it can start). */
export function checkInBlocker(state: State): 'none' | 'safe-mode' | 'conjunction' | 'in-progress' {
  if (state.safeMode.active) return 'safe-mode';
  if (state.inConjunction) return 'conjunction';
  if (state.checkIn.active) return 'in-progress';
  return 'none';
}

/** Xenon below which an arrival is noted as "low reserve", in kg. */
export function lowReserveKg(): number {
  return CONFIG.engine.xenonTankKg * CONFIG.engine.lowReserveFraction;
}

/** The parts of the score. `total` is their sum, never below zero. */
export interface ScoreBreakdown {
  /** Points for arriving. */
  arrival: number;
  /** Bonus for arriving on time, reduced for every month of delay. */
  onTime: number;
  /** Points for the xenon left at arrival. */
  xenon: number;
  /** Points for science data sent home. */
  data: number;
  /** Points for captured science opportunities. */
  opportunities: number;
  /** Points lost to safe modes (zero or negative). */
  safeModes: number;
  total: number;
}

/**
 * The score as it stands. The science parts and the safe-mode penalty count up
 * during play; the arrival parts are added the moment the spacecraft arrives.
 * Pass an `out` object to reuse it.
 */
export function scoreBreakdown(state: State, out?: ScoreBreakdown): ScoreBreakdown {
  const points = CONFIG.score;
  const result = out ?? {
    arrival: 0,
    onTime: 0,
    xenon: 0,
    data: 0,
    opportunities: 0,
    safeModes: 0,
    total: 0,
  };
  const arrived = state.result === 'success';
  const monthsLate = arrived ? Math.max(0, state.arrivalMonth - CONFIG.clock.onTimeMonth) : 0;
  result.arrival = arrived ? points.arrival : 0;
  result.onTime = arrived
    ? Math.round(Math.max(0, points.onTimeBonus - points.latePenaltyPerMonth * monthsLate))
    : 0;
  result.xenon = arrived ? Math.round(state.xenon * points.perXenonKg) : 0;
  result.data = Math.round(state.dataDownlinked * points.perDataUnit);
  result.opportunities = state.opportunitiesCaptured * points.perOpportunity;
  // "+ 0" turns the -0 of "no safe mode at all" into a plain 0.
  result.safeModes = state.safeMode.count * points.perSafeMode + 0;
  result.total = Math.max(
    0,
    result.arrival +
      result.onTime +
      result.xenon +
      result.data +
      result.opportunities +
      result.safeModes,
  );
  return result;
}

/** The medal a successful session with this score earns, or null. */
export function medalFor(score: number): 'gold' | 'silver' | 'bronze' | null {
  if (score >= CONFIG.medals.gold) return 'gold';
  if (score >= CONFIG.medals.silver) return 'silver';
  if (score >= CONFIG.medals.bronze) return 'bronze';
  return null;
}

/** How a finished session went. */
export interface Outcome {
  result: 'success' | 'failure';
  /**
   * Success: 'default', or 'low-reserve' when little xenon is left for the work at
   * the asteroid. Failure: 'xenon-empty', 'frozen' or 'late'.
   */
  reasonId: EndReason;
  /** Total score (the same as breakdown.total). */
  score: number;
  breakdown: ScoreBreakdown;
  /** Medal earned; always null for a failure. */
  medal: 'gold' | 'silver' | 'bronze' | null;
  /** Fraction of the journey flown at the end, 0..1. */
  progress: number;
  /** Mission month in which the session ended, with fraction. */
  endMonth: number;
  /** Months after the on-time month that the spacecraft arrived (0 when on time or not arrived). */
  monthsLate: number;
  xenonLeftKg: number;
  /** Science data sent home. */
  dataDownlinked: number;
  /** Science data still on the recorder at the end: it never reached Earth and does not count. */
  dataStranded: number;
  opportunitiesCaptured: number;
  /** Number of opportunities that opened during the session. */
  opportunitiesOffered: number;
  safeModes: number;
  checkIns: number;
}

/**
 * Describes the outcome of a session that is over. Returns null while the
 * session is still running.
 */
export function describeOutcome(state: State): Outcome | null {
  if (!state.ended || state.result === 'running' || state.reason === 'none') return null;
  const breakdown = scoreBreakdown(state);
  const success = state.result === 'success';
  return {
    result: state.result,
    reasonId: state.reason,
    score: breakdown.total,
    breakdown,
    medal: success ? medalFor(breakdown.total) : null,
    progress: state.progress,
    endMonth: success ? state.arrivalMonth : state.month,
    monthsLate: success ? Math.max(0, state.arrivalMonth - CONFIG.clock.onTimeMonth) : 0,
    xenonLeftKg: state.xenon,
    dataDownlinked: state.dataDownlinked,
    dataStranded: state.recorder,
    opportunitiesCaptured: state.opportunitiesCaptured,
    opportunitiesOffered: state.cursors.opportunityNext,
    safeModes: state.safeMode.count,
    checkIns: state.checkIn.completed,
  };
}

// ===========================================================================
// The simulation
// ===========================================================================

/** True for a whole number between 0 and `max`. */
function isLevel(value: number, max: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= max;
}

/** Like ===, but also true for two NaN values (so that a NaN input is reported only once). */
function sameNumber(a: number, b: number): boolean {
  return a === b || (Number.isNaN(a) && Number.isNaN(b));
}

function createFlags<Key extends string>(keys: readonly Key[]): Record<Key, boolean> {
  const flags = {} as Record<Key, boolean>;
  for (const key of keys) flags[key] = false;
  return flags;
}

const WARNING_IDS: readonly WarningId[] = [
  'power-deficit',
  'battery-low',
  'battery-critical',
  'warmth-low',
  'warmth-critical',
  'xenon-low',
  'xenon-reserve',
  'nav-stale',
  'nav-lost',
  'recorder-nearly-full',
  'recorder-full',
];

/**
 * One session of Cruise Control.
 *
 *   const sim = new CruiseControlSim(seed, { relaxed: false });
 *   const events = sim.step(input, FIXED_DT);   // 60 times per second
 *   sim.state.progress, sim.state.battery, ...  // read-only plain data
 *
 * Two simulations never influence each other: everything a session knows lives
 * in the object itself.
 */
export class CruiseControlSim {
  /** The current state: read-only plain data. The simulation updates it in place. */
  readonly state: State;

  /** The same object as `state`, writable for the rules. */
  private readonly s: SimState;
  /** The event list handed out by step(); emptied and refilled on every call. */
  private readonly events: Event[] = [];
  /**
   * The levels of the previous input. A refused change is reported once, when the
   * player moves the control, and not again on every step the control stays there.
   */
  private seenThrottle: number;
  private seenHeaters: number;
  private seenScience: boolean;

  /**
   * @param seed    Decides everything random in the session: the shifts of the
   *                conjunctions, the months of the routine checks and the solar storms.
   * @param options relaxed = true slows the clock (accessibility setting "relaxed pace").
   */
  constructor(seed: number, options: { relaxed: boolean }) {
    const rng = createRng(seed);
    const science = CONFIG.science;

    // Science opportunities: the real ones from the flight log ...
    const opportunities: OpportunityData[] = [];
    for (const item of science.opportunities) {
      opportunities.push({
        id: item.id,
        real: true,
        topic: item.topic,
        startMonth: item.month,
        endMonth: item.month + item.months,
        dataTotal: item.data,
        dataCaptured: 0,
        status: 'upcoming',
        captured: false,
      });
    }
    // ... and the routine checks, each somewhere in its own slot.
    const checks = science.routineChecks;
    for (let i = 0; i < checks.count; i++) {
      const start = checks.firstMonth + i * checks.slotMonths + rng.int(0, checks.jitterMonths);
      opportunities.push({
        id: 'routine-check',
        real: false,
        topic: i === 0 ? checks.topic : '',
        startMonth: start,
        endMonth: start + checks.months,
        dataTotal: checks.data,
        dataCaptured: 0,
        status: 'upcoming',
        captured: false,
      });
    }
    opportunities.sort((a, b) => a.startMonth - b.startMonth);

    // Solar conjunctions: each base month shifted by -1, 0 or +1.
    const conjunctions: ConjunctionData[] = [];
    for (const base of CONFIG.conjunctions.baseMonths) {
      const shift = CONFIG.conjunctions.shiftMonths;
      const start = base + rng.int(-shift, shift);
      conjunctions.push({
        announceMonth: start - CONFIG.conjunctions.announceAheadMonths,
        startMonth: start,
        endMonth: start + CONFIG.conjunctions.months,
        status: 'hidden',
      });
    }

    // Solar storms: one anywhere in the range, or two with a gap between them.
    // All numbers are drawn every time so that the random sequence never depends on the count.
    const stormRules = CONFIG.storms;
    const stormCount = rng.int(stormRules.minCount, stormRules.maxCount);
    const middle = Math.floor((stormRules.firstMonth + stormRules.lastMonth) / 2);
    const halfGap = Math.ceil(stormRules.minGapMonths / 2);
    const single = rng.int(stormRules.firstMonth, stormRules.lastMonth);
    const early = rng.int(stormRules.firstMonth, middle - halfGap);
    const late = rng.int(middle + halfGap, stormRules.lastMonth);
    const storms: StormData[] = [];
    for (const month of stormCount <= 1 ? [single] : [early, late]) {
      storms.push({
        announceMonth: month - stormRules.announceAheadMonths,
        month,
        status: 'hidden',
        outcome: 'pending',
      });
    }

    const secondsPerMonth = options.relaxed
      ? CONFIG.clock.secondsPerMonthRelaxed
      : CONFIG.clock.secondsPerMonth;

    this.s = {
      seed: rng.seed,
      relaxed: options.relaxed,
      secondsPerMonth,
      seconds: 0,
      month: 0,
      monthIndex: 0,
      phase: 'cruise-1',

      progress: 0,
      speed: CONFIG.motion.startSpeed,
      etaMonth: 100 / CONFIG.motion.startSpeed,
      etaStatus: 'too-late',

      throttle: 0,
      heaters: 0,
      science: false,

      engineLock: 'none',
      engineFiring: false,
      thrustFactor: 0,

      sunDistance: sunDistanceAt(0),
      arrayOutput: arrayOutputAt(0),
      solarPower: solarPowerAt(0),
      load: CONFIG.power.flightSystemsKw,
      battery: CONFIG.battery.start,
      solarMaxThrottle: MAX_THROTTLE,

      xenon: CONFIG.engine.xenonTankKg,

      navFix: 1,
      courseError: 0,
      checkIn: { active: false, monthsLeft: 0, completed: 0, lastMonth: 0 },

      warmth: CONFIG.heat.start,

      recorder: 0,
      dataDownlinked: 0,
      dataLost: 0,
      opportunities,
      opportunitiesCaptured: 0,

      anomaly: { status: 'upcoming', resolvedMonth: -1 },
      flyby: { stage: 'upcoming', bonus: 0, full: false, fixAtFlyby: -1 },
      conjunctions,
      inConjunction: false,
      storms,
      safeMode: { active: false, monthsLeft: 0, count: 0, cause: 'none' },

      warnings: createFlags(WARNING_IDS),
      taught: createFlags(TEACH_TOPICS),

      stats: {
        thrustMonths: 0,
        correctionKg: 0,
        anomalyDelayMonths: 0,
        deficitMonths: 0,
        lowestBattery: CONFIG.battery.start,
        lowestWarmth: CONFIG.heat.start,
      },

      cursors: {
        opportunityNext: 0,
        opportunityFirst: 0,
        conjunction: 0,
        storm: 0,
        milestone: 0,
        timedTeach: 0,
      },

      ended: false,
      result: 'running',
      reason: 'none',
      arrivalMonth: -1,
    };
    this.state = this.s;
    this.seenThrottle = this.s.throttle;
    this.seenHeaters = this.s.heaters;
    this.seenScience = this.s.science;
  }

  /**
   * Advances the session by exactly `dt` seconds (the game always passes FIXED_DT)
   * and returns what happened. The returned array is reused by the next call.
   *
   * Requests in `input` that are not allowed right now change nothing and produce
   * a 'rejected' event. After the session has ended, step() changes nothing.
   */
  step(input: Input, dt: number): readonly Event[] {
    const events = this.events;
    events.length = 0;
    const s = this.s;
    // Also catches NaN. A step without time is not a step.
    if (s.ended || !(dt > 0) || dt === Number.POSITIVE_INFINITY) return events;

    this.readInput(input);

    // The rules always advance in slices of at most FIXED_DT, so a caller that
    // passes a longer dt gets the same result as one that calls step() more often.
    let left = dt;
    while (left > 0 && !s.ended) {
      const slice = Math.min(left, FIXED_DT);
      this.advance(slice);
      left -= slice;
    }
    return events;
  }

  // -------------------------------------------------------------------------
  // Player input
  // -------------------------------------------------------------------------

  private readInput(input: Input): void {
    const s = this.s;

    if (input.switchLine === true) this.trySwitchLine();
    if (input.checkIn === true) this.tryCheckIn();

    const throttle = input.throttle;
    if (throttle !== s.throttle) {
      // "moved" = the player changed the control in this very step.
      const moved = !sameNumber(throttle, this.seenThrottle);
      if (!isLevel(throttle, MAX_THROTTLE)) {
        if (moved) this.reject('invalid-input', 'throttle');
      } else if (s.engineLock !== 'none') {
        if (moved) this.reject('engine-locked', s.engineLock);
      } else {
        s.throttle = throttle;
        this.events.push({ type: 'setting', control: 'throttle', value: throttle, by: 'player' });
      }
    }
    this.seenThrottle = throttle;

    const heaters = input.heaters;
    if (heaters !== s.heaters) {
      const moved = !sameNumber(heaters, this.seenHeaters);
      if (!isLevel(heaters, MAX_HEATERS)) {
        if (moved) this.reject('invalid-input', 'heaters');
      } else if (s.safeMode.active) {
        if (moved) this.reject('controls-locked', 'safe-mode');
      } else {
        s.heaters = heaters;
        this.events.push({ type: 'setting', control: 'heaters', value: heaters, by: 'player' });
      }
    }
    this.seenHeaters = heaters;

    const science = input.science === true;
    if (science !== s.science) {
      if (s.safeMode.active) {
        if (science !== this.seenScience) this.reject('controls-locked', 'safe-mode');
      } else {
        s.science = science;
        this.events.push({
          type: 'setting',
          control: 'science',
          value: science ? 1 : 0,
          by: 'player',
        });
      }
    }
    this.seenScience = science;
  }

  private reject(reason: RejectReason, detail: RejectDetail): void {
    this.events.push({ type: 'rejected', reason, detail });
  }

  /** The backup xenon line can only be selected while the pressure anomaly is waiting for it. */
  private trySwitchLine(): void {
    const s = this.s;
    if (s.anomaly.status !== 'active') {
      this.reject(
        'no-anomaly',
        s.anomaly.status === 'resolved' ? 'already-switched' : 'not-started',
      );
      return;
    }
    if (s.safeMode.active) {
      this.reject('controls-locked', 'safe-mode');
      return;
    }
    s.anomaly.status = 'resolved';
    s.anomaly.resolvedMonth = s.month;
    s.stats.anomalyDelayMonths = s.month - CONFIG.anomaly.month;
    this.updateEngineLock();
    this.events.push({ type: 'anomaly-resolved', delayMonths: s.stats.anomalyDelayMonths });
    this.teach('cruise-control.backup-line');
  }

  /** A check-in needs a working spacecraft, a clear radio path and no check-in already running. */
  private tryCheckIn(): void {
    const s = this.s;
    if (s.safeMode.active) {
      this.reject('checkin-unavailable', 'safe-mode');
    } else if (s.inConjunction) {
      this.reject('checkin-unavailable', 'conjunction');
    } else if (s.checkIn.active) {
      this.reject('checkin-unavailable', 'in-progress');
    } else {
      s.checkIn.active = true;
      s.checkIn.monthsLeft = CONFIG.navigation.checkInMonths;
      this.events.push({ type: 'check-in-start' });
    }
  }

  // -------------------------------------------------------------------------
  // One slice of time
  // -------------------------------------------------------------------------

  private advance(seconds: number): void {
    const s = this.s;
    const months = seconds / s.secondsPerMonth;

    // 1. Everything that is due at the present mission time.
    this.runSchedule();

    // 2. Sunlight: fades with the square of the distance.
    const distance = sunDistanceAt(s.progress);
    const fade = 1 / (distance * distance);
    const array = CONFIG.power.arrayAtOneAuKw * fade;
    const solar = Math.min(array, CONFIG.power.usableLimitKw);
    s.sunDistance = distance;
    s.arrayOutput = array;
    s.solarPower = solar;

    // 3. Engine: pushes unless it is switched off, locked or paused for a check-in
    //    (the fixed dish antenna forces the whole spacecraft to turn towards Earth).
    const firing = s.throttle > 0 && s.engineLock === 'none' && !s.checkIn.active;
    if (firing !== s.engineFiring) this.setEngineFiring(firing);
    const thrust = firing ? (THRUST_FACTOR[s.throttle] ?? 0) : 0;
    s.thrustFactor = thrust;

    // 4. Power: whatever the Sun does not cover comes out of the battery.
    const load =
      CONFIG.power.flightSystemsKw +
      (firing ? (ENGINE_KW[s.throttle] ?? 0) : 0) +
      (HEATER_KW[s.heaters] ?? 0) +
      (s.science ? CONFIG.power.scienceKw : 0) +
      (s.checkIn.active ? CONFIG.power.radioKw : 0);
    s.load = load;
    const balance = solar - load;
    if (s.safeMode.active) {
      // Safe mode points the arrays at the Sun and recharges up to a fixed level.
      const target = CONFIG.safeMode.batteryAfter;
      if (s.battery < target) {
        const charged = s.battery + (target / CONFIG.safeMode.months) * months;
        s.battery = Math.min(charged, target);
      }
    } else if (balance < 0) {
      s.battery += balance * CONFIG.battery.drainPerKwMonth * months;
      s.stats.deficitMonths += months;
    } else if (s.battery < CONFIG.battery.capacity) {
      const charged = s.battery + balance * CONFIG.battery.chargePerKwMonth * months;
      s.battery = Math.min(charged, CONFIG.battery.capacity);
    }

    // 5. Warmth: sunlight, heaters and engine waste heat against the cold of space.
    const warmthBefore = s.warmth;
    const warmth =
      s.warmth +
      (CONFIG.heat.sunWarmingAtOneAu * fade +
        (HEATER_GAIN[s.heaters] ?? 0) +
        CONFIG.heat.engineWasteHeat * thrust -
        CONFIG.heat.cooling) *
        months;
    s.warmth = Math.min(warmth, CONFIG.heat.max);

    // 6. Thrust: a small push that adds up. A stale fix wastes part of it and
    //    builds up a course error that the next check-in has to correct.
    const fix = s.navFix;
    if (thrust > 0) {
      const nav = CONFIG.navigation;
      const efficiency = nav.minEfficiency + (1 - nav.minEfficiency) * fix;
      s.speed += CONFIG.motion.acceleration * thrust * efficiency * months;
      s.xenon -= CONFIG.engine.xenonPerMonthKg * thrust * months;
      const error = s.courseError + nav.courseErrorPerMonth * thrust * (1 - fix) * months;
      s.courseError = Math.min(error, nav.courseErrorMax);
      s.stats.thrustMonths += thrust * months;
    }

    // 7. The navigation fix ages.
    const aged = fix - months / CONFIG.navigation.fixLifetimeMonths;
    s.navFix = Math.max(aged, 0);

    // 8. The journey: coasting keeps the speed, so every push keeps paying off.
    const progressBefore = s.progress;
    s.progress = progressBefore + s.speed * months * 0.01;

    // 9. Science data flows into the recorder while the instruments are on.
    if (s.science) this.recordScience(months);

    // 10. Timers.
    if (s.checkIn.active) {
      s.checkIn.monthsLeft -= months;
      if (s.checkIn.monthsLeft <= 0) this.completeCheckIn();
    }
    if (s.safeMode.active) {
      s.safeMode.monthsLeft -= months;
      if (s.safeMode.monthsLeft <= 0) this.exitSafeMode();
    }

    // 11. The clock.
    s.seconds += seconds;
    s.month += months;

    // 12. Consequences.
    if (s.battery <= 0) {
      s.battery = 0;
      if (!s.safeMode.active) this.enterSafeMode('battery');
    }
    this.updateReadouts(balance, fade, warmthBefore);
    this.checkEnd(progressBefore, months);
  }

  // -------------------------------------------------------------------------
  // Scheduled events
  // -------------------------------------------------------------------------

  private runSchedule(): void {
    const s = this.s;
    const month = s.month;
    const cursors = s.cursors;

    if (month >= s.monthIndex + 1) {
      s.monthIndex += 1;
      this.events.push({ type: 'month', month: s.monthIndex });
    }

    const timed = CONFIG.teach.timed[cursors.timedTeach];
    if (timed !== undefined && month >= timed.month) {
      cursors.timedTeach += 1;
      this.teach(timed.topic);
    }

    // --- Science opportunities -------------------------------------------
    const opportunities = s.opportunities;
    const next = opportunities[cursors.opportunityNext];
    if (next !== undefined && month >= next.startMonth) {
      next.status = 'open';
      this.events.push({ type: 'opportunity-open', index: cursors.opportunityNext, id: next.id });
      if (next.topic !== '') this.teach(next.topic);
      cursors.opportunityNext += 1;
    }
    for (let i = cursors.opportunityFirst; i < cursors.opportunityNext; i++) {
      const open = opportunities[i];
      if (open !== undefined && open.status === 'open' && month >= open.endMonth) {
        open.status = 'closed';
        this.events.push({
          type: 'opportunity-close',
          index: i,
          id: open.id,
          captured: open.captured,
        });
      }
    }
    while (
      cursors.opportunityFirst < cursors.opportunityNext &&
      opportunities[cursors.opportunityFirst]?.status === 'closed'
    ) {
      cursors.opportunityFirst += 1;
    }

    // --- Xenon line pressure anomaly (April 2025) ------------------------
    // The real spacecraft shut its thruster off by itself when the pressure
    // dropped; engineers then switched to the identical backup line.
    if (s.anomaly.status === 'upcoming' && month >= CONFIG.anomaly.month) {
      s.anomaly.status = 'active';
      this.updateEngineLock();
      this.events.push({ type: 'anomaly-start' });
      this.teach('cruise-control.pressure-anomaly');
    }

    // --- Mars gravity assist (May 2026) ----------------------------------
    const flyby = s.flyby;
    if (flyby.stage === 'upcoming' && month >= CONFIG.flyby.announceMonth) {
      flyby.stage = 'announced';
      this.events.push({ type: 'flyby-announce', month: CONFIG.flyby.month });
      this.teach('cruise-control.flyby-approach');
    }
    if (flyby.stage === 'announced' && month >= CONFIG.flyby.lockFromMonth) {
      // Thrusters stay off around the flyby so that navigators can aim precisely.
      flyby.stage = 'aiming';
      this.updateEngineLock();
      this.setPhase('mars-flyby');
      this.events.push({ type: 'flyby-lock' });
    }
    if (flyby.stage === 'aiming' && month >= CONFIG.flyby.month) {
      // Mars's gravity adds speed without using any xenon. How much depends on
      // how precisely the pass could be aimed, which needs a recent fix.
      flyby.stage = 'departing';
      flyby.fixAtFlyby = s.navFix;
      flyby.full = s.navFix >= CONFIG.flyby.fixNeeded;
      flyby.bonus = flyby.full ? CONFIG.flyby.bonus : CONFIG.flyby.reducedBonus;
      s.speed += flyby.bonus;
      this.events.push({ type: 'flyby-boost', full: flyby.full, bonus: flyby.bonus });
      this.teach('cruise-control.gravity-assist');
    }
    if (flyby.stage === 'departing' && month >= CONFIG.flyby.lockToMonth) {
      flyby.stage = 'done';
      this.updateEngineLock();
      this.setPhase('cruise-2');
      this.events.push({ type: 'flyby-unlock' });
    }

    // --- Solar conjunctions ----------------------------------------------
    const conjunction = s.conjunctions[cursors.conjunction];
    if (conjunction !== undefined) {
      if (conjunction.status === 'hidden' && month >= conjunction.announceMonth) {
        conjunction.status = 'announced';
        this.events.push({
          type: 'conjunction-announce',
          index: cursors.conjunction,
          startMonth: conjunction.startMonth,
          endMonth: conjunction.endMonth,
        });
        this.teach('cruise-control.conjunction');
      }
      if (conjunction.status === 'announced' && month >= conjunction.startMonth) {
        conjunction.status = 'active';
        s.inConjunction = true;
        this.events.push({
          type: 'conjunction-start',
          index: cursors.conjunction,
          endMonth: conjunction.endMonth,
        });
        // The Sun now disturbs the radio link: a running check-in is cut off.
        if (s.checkIn.active) this.abortCheckIn('conjunction');
      }
      if (conjunction.status === 'active' && month >= conjunction.endMonth) {
        conjunction.status = 'over';
        s.inConjunction = false;
        this.events.push({ type: 'conjunction-end', index: cursors.conjunction });
        cursors.conjunction += 1;
      }
    }

    // --- Solar storms ----------------------------------------------------
    const storm = s.storms[cursors.storm];
    if (storm !== undefined) {
      if (storm.status === 'hidden' && month >= storm.announceMonth) {
        storm.status = 'announced';
        this.events.push({ type: 'storm-announce', index: cursors.storm, month: storm.month });
        this.teach('cruise-control.solar-storm');
      }
      if (storm.status === 'announced' && month >= storm.month) {
        storm.status = 'over';
        if (s.safeMode.active) {
          storm.outcome = 'already-safe';
        } else if (s.battery > CONFIG.storms.batteryNeeded) {
          storm.outcome = 'survived';
        } else {
          storm.outcome = 'safe-mode';
        }
        this.events.push({ type: 'storm-hit', index: cursors.storm, outcome: storm.outcome });
        if (storm.outcome === 'safe-mode') this.enterSafeMode('storm');
        cursors.storm += 1;
      }
    }

    // --- Approach (May 2029) ---------------------------------------------
    if (s.phase === 'cruise-2' && month >= CONFIG.clock.approachMonth) this.setPhase('approach');
  }

  // -------------------------------------------------------------------------
  // Pieces of the rules
  // -------------------------------------------------------------------------

  private recordScience(months: number): void {
    const s = this.s;
    const cursors = s.cursors;
    const opportunities = s.opportunities;

    // Flow per month: a trickle at all times plus every open opportunity.
    let flow = CONFIG.science.tricklePerMonth;
    for (let i = cursors.opportunityFirst; i < cursors.opportunityNext; i++) {
      const open = opportunities[i];
      if (open !== undefined && open.status === 'open') {
        flow += open.dataTotal / (open.endMonth - open.startMonth);
      }
    }

    // What does not fit on the recorder is lost.
    const wanted = flow * months;
    const room = CONFIG.science.recorderCapacity - s.recorder;
    const stored = wanted <= room ? 1 : room > 0 ? room / wanted : 0;
    if (stored >= 1) {
      s.recorder += wanted;
    } else {
      s.recorder = CONFIG.science.recorderCapacity;
      s.dataLost += wanted * (1 - stored);
      if (stored <= 0) return;
    }

    for (let i = cursors.opportunityFirst; i < cursors.opportunityNext; i++) {
      const open = opportunities[i];
      if (open === undefined || open.status !== 'open') continue;
      open.dataCaptured += (open.dataTotal / (open.endMonth - open.startMonth)) * months * stored;
      if (!open.captured && open.dataCaptured >= open.dataTotal * CONFIG.science.captureFraction) {
        open.captured = true;
        s.opportunitiesCaptured += 1;
        this.events.push({ type: 'opportunity-captured', index: i, id: open.id });
      }
    }
  }

  /**
   * Contact with Earth: the fix is fresh again, the recorder is emptied (science
   * data only counts once it has been sent home), and an automatic burn corrects
   * the course error. That burn costs xenon and gives no speed.
   */
  private completeCheckIn(): void {
    const s = this.s;
    s.checkIn.active = false;
    s.checkIn.monthsLeft = 0;
    s.checkIn.completed += 1;
    s.checkIn.lastMonth = s.month;
    s.navFix = 1;

    const dataSent = s.recorder;
    s.dataDownlinked += dataSent;
    s.recorder = 0;

    const need = s.courseError * CONFIG.navigation.correctionKgPerError;
    let burned = 0;
    if (need > 0) {
      const available = s.xenon - CONFIG.navigation.correctionFloorKg;
      burned = available <= 0 ? 0 : Math.min(need, available);
      s.xenon -= burned;
      s.courseError *= 1 - burned / need;
      s.stats.correctionKg += burned;
    }

    this.events.push({ type: 'check-in-complete', dataSent, correctionKg: burned });
    // One explanation at a time: the first check-in explains the check-in itself,
    // a later one with a noticeable burn explains course corrections.
    if (!s.taught['cruise-control.check-in']) {
      this.teach('cruise-control.check-in');
    } else if (burned >= CONFIG.teach.correctionKg) {
      this.teach('cruise-control.course-correction');
    }
  }

  private abortCheckIn(cause: 'conjunction' | 'safe-mode'): void {
    const s = this.s;
    s.checkIn.active = false;
    s.checkIn.monthsLeft = 0;
    this.events.push({ type: 'check-in-aborted', cause });
  }

  /**
   * The spacecraft protects itself: engine and science off, heaters low, and no
   * commands accepted until it has recovered. Not a failure, but it costs time and score.
   */
  private enterSafeMode(cause: SafeModeCause): void {
    const s = this.s;
    s.safeMode.active = true;
    s.safeMode.monthsLeft = CONFIG.safeMode.months;
    s.safeMode.count += 1;
    s.safeMode.cause = cause;
    if (s.checkIn.active) this.abortCheckIn('safe-mode');
    if (s.throttle !== 0) {
      s.throttle = 0;
      this.events.push({ type: 'setting', control: 'throttle', value: 0, by: 'safe-mode' });
    }
    if (s.science) {
      s.science = false;
      this.events.push({ type: 'setting', control: 'science', value: 0, by: 'safe-mode' });
    }
    if (s.heaters !== CONFIG.safeMode.heaters) {
      s.heaters = CONFIG.safeMode.heaters;
      this.events.push({
        type: 'setting',
        control: 'heaters',
        value: s.heaters,
        by: 'safe-mode',
      });
    }
    this.updateEngineLock();
    this.events.push({ type: 'safe-mode-enter', cause, count: s.safeMode.count });
    this.teach('cruise-control.safe-mode');
  }

  private exitSafeMode(): void {
    const s = this.s;
    s.safeMode.active = false;
    s.safeMode.monthsLeft = 0;
    if (s.battery < CONFIG.safeMode.batteryAfter) s.battery = CONFIG.safeMode.batteryAfter;
    this.updateEngineLock();
    this.events.push({ type: 'safe-mode-exit' });
  }

  private updateEngineLock(): void {
    const s = this.s;
    if (s.safeMode.active) {
      s.engineLock = 'safe-mode';
    } else if (s.anomaly.status === 'active') {
      s.engineLock = 'anomaly';
    } else if (s.flyby.stage === 'aiming' || s.flyby.stage === 'departing') {
      s.engineLock = 'flyby';
    } else {
      s.engineLock = 'none';
    }
  }

  private setEngineFiring(firing: boolean): void {
    const s = this.s;
    s.engineFiring = firing;
    let reason: EngineIdleReason = 'throttle';
    if (!firing) {
      if (s.engineLock !== 'none') reason = s.engineLock;
      else if (s.checkIn.active) reason = 'check-in';
    }
    this.events.push({ type: 'engine', firing, reason });
    if (firing) this.teach('cruise-control.thrust');
  }

  private setPhase(phase: Phase): void {
    this.s.phase = phase;
    this.events.push({ type: 'phase', phase });
  }

  private teach(topic: TeachTopic): void {
    const taught = this.s.taught;
    if (taught[topic]) return;
    taught[topic] = true;
    this.events.push({ type: 'teach', topic });
  }

  private warn(id: WarningId, active: boolean): void {
    const warnings = this.s.warnings;
    if (warnings[id] === active) return;
    warnings[id] = active;
    this.events.push({ type: 'warning', id, active });
  }

  /** Warnings, milestones, the arrival estimate and the teaching moments that depend on values. */
  private updateReadouts(balance: number, fade: number, warmthBefore: number): void {
    const s = this.s;
    const limits = CONFIG.warnings;
    const margin = limits.hysteresis;
    const warnings = s.warnings;
    const taught = s.taught;

    if (s.battery < s.stats.lowestBattery) s.stats.lowestBattery = s.battery;
    if (s.warmth < s.stats.lowestWarmth) s.stats.lowestWarmth = s.warmth;

    // Power and battery. A warning that is active stays until the value has
    // recovered by `margin`, so that it does not flicker around its threshold.
    const deficit = balance < 0 && !s.safeMode.active;
    if (deficit !== warnings['power-deficit']) {
      this.warn('power-deficit', deficit);
      if (deficit) this.teach('cruise-control.battery');
    }
    this.warn(
      'battery-low',
      s.battery < limits.batteryLow + (warnings['battery-low'] ? margin : 0),
    );
    this.warn(
      'battery-critical',
      s.battery < limits.batteryCritical + (warnings['battery-critical'] ? margin : 0),
    );

    // Warmth.
    this.warn('warmth-low', s.warmth < limits.warmthLow + (warnings['warmth-low'] ? margin : 0));
    this.warn(
      'warmth-critical',
      s.warmth < limits.warmthCritical + (warnings['warmth-critical'] ? margin : 0),
    );
    if (
      !taught['cruise-control.keeping-warm'] &&
      s.warmth < CONFIG.teach.warmthBelow &&
      s.warmth < warmthBefore
    ) {
      // The Sun no longer keeps the electronics warm by itself.
      this.teach('cruise-control.keeping-warm');
    }

    // Xenon.
    const tank = CONFIG.engine.xenonTankKg;
    this.warn('xenon-low', s.xenon < tank * limits.xenonLowFraction);
    this.warn('xenon-reserve', s.xenon < tank * CONFIG.engine.lowReserveFraction);
    if (!taught['cruise-control.xenon'] && s.xenon <= tank * (1 - CONFIG.teach.xenonUsedFraction)) {
      this.teach('cruise-control.xenon');
    }

    // Navigation.
    this.warn('nav-stale', s.navFix < limits.navStale);
    this.warn('nav-lost', s.navFix <= 0);

    // Recorder.
    const capacity = CONFIG.science.recorderCapacity;
    this.warn(
      'recorder-nearly-full',
      s.recorder >=
        capacity * limits.recorderNearlyFull - (warnings['recorder-nearly-full'] ? margin : 0),
    );
    this.warn('recorder-full', s.recorder >= capacity);

    // Sunlight.
    if (!taught['cruise-control.sunlight'] && fade <= CONFIG.teach.sunlightFraction) {
      this.teach('cruise-control.sunlight');
    }
    if (
      s.solarMaxThrottle > 0 &&
      CONFIG.power.flightSystemsKw + (ENGINE_KW[s.solarMaxThrottle] ?? 0) > s.solarPower
    ) {
      // The real engine is throttled down to about half power far from the Sun.
      s.solarMaxThrottle -= 1;
      this.events.push({ type: 'solar-budget', maxThrottle: s.solarMaxThrottle });
      this.teach('cruise-control.throttle-down');
    }

    // Journey.
    const milestone = MILESTONES[s.cursors.milestone];
    if (milestone !== undefined && s.progress >= milestone) {
      s.cursors.milestone += 1;
      this.events.push({ type: 'milestone', progress: milestone });
      if (milestone >= 0.5) this.teach('cruise-control.small-pushes');
    }
    const eta = s.month + ((1 - s.progress) * 100) / s.speed;
    s.etaMonth = eta;
    const status: EtaStatus =
      eta <= CONFIG.clock.onTimeMonth
        ? 'on-time'
        : eta <= CONFIG.clock.deadlineMonth
          ? 'late'
          : 'too-late';
    if (status !== s.etaStatus) {
      s.etaStatus = status;
      this.events.push({ type: 'eta-status', status });
    }
  }

  /** The four ways a session ends. Failures are checked first. */
  private checkEnd(progressBefore: number, months: number): void {
    const s = this.s;
    if (s.xenon <= 0) {
      // Without xenon the spacecraft cannot slip into orbit around the asteroid.
      s.xenon = 0;
      this.end('failure', 'xenon-empty');
    } else if (s.warmth <= 0) {
      s.warmth = 0;
      s.stats.lowestWarmth = 0;
      this.end('failure', 'frozen');
    } else if (s.progress >= 1) {
      // The exact moment of arrival lies inside this slice of time.
      const gained = s.progress - progressBefore;
      const fraction = gained > 0 ? (1 - progressBefore) / gained : 1;
      s.arrivalMonth = s.month - months + months * fraction;
      s.etaMonth = s.arrivalMonth;
      s.progress = 1;
      const lowReserve = s.xenon < CONFIG.engine.xenonTankKg * CONFIG.engine.lowReserveFraction;
      this.end('success', lowReserve ? 'low-reserve' : 'default');
    } else if (s.month >= CONFIG.clock.deadlineMonth) {
      this.end('failure', 'late');
    }
  }

  private end(result: 'success' | 'failure', reason: EndReason): void {
    const s = this.s;
    s.ended = true;
    s.result = result;
    s.reason = reason;
    if (s.engineFiring) {
      s.engineFiring = false;
      s.thrustFactor = 0;
    }
    if (result === 'success') {
      this.setPhase('arrived');
      this.teach('cruise-control.arrival');
    } else {
      this.setPhase('lost');
    }
    this.events.push({ type: 'ended', result, reason });
  }
}

/**
 * The same types under names that cannot be confused with anything else. Handy
 * in view code, where `Event` usually means the browser's DOM event.
 */
export type { Event as CruiseEvent, Input as CruiseInput, State as CruiseState };
/** Short name for the class, the same in every mini-game. */
export { CruiseControlSim as Sim };
