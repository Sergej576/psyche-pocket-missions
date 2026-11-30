/**
 * LASER LINK - the rules of the game as a pure simulation.
 *
 * What the player does: the Psyche spacecraft fires a stream of laser pulses at a
 * ground telescope that keeps moving along one axis (-1 .. +1). A pulse needs the
 * stage's light-time to arrive, so it only hits when it was aimed at the place where
 * the telescope WILL be. Hits build a lock and download a file; four files of four
 * real DSOC milestones have to be downloaded in at most six passes.
 *
 * Why the rules are what they are (the ids name entries of the fact sheets, see
 * config.ts):
 *   - Aim ahead: light needs time, and the receiver has moved on when it arrives
 *     (fact: dsoc-aim-where-receiver-will-be).
 *   - Small receiver: a laser beam is far narrower than a radio beam and has to be
 *     aimed very precisely (fact: dsoc-pointing-difficulty). The receiver stands
 *     for the Hale Telescope at Palomar (fact: dsoc-ground-hardware).
 *   - Lock: the real transceiver first had to lock on to a beacon from Earth before
 *     data could flow (fact: dsoc-ground-hardware).
 *   - Less data per pulse in the later stages: the data rate fell with the square
 *     of the distance (fact: dsoc-data-rate-falls-with-distance).
 *   - Pointing drift: tiny vibrations of the spacecraft knock the beam off target
 *     (fact: dsoc-pointing-difficulty).
 *   - Clouds: a laser link needs fairly clear skies (fact: dsoc-laser-vs-radio).
 *   - Passes: the demonstration worked in separate sessions with the ground
 *     telescope, 65 in all (fact: dsoc-conclusion-sept-2025).
 *
 * What this file is: rules only. No drawing, no sound, no timers, no Math.random().
 * Time moves only when step() is called, and all randomness comes from the session
 * seed. The same seed and the same inputs therefore always give the same game,
 * which is what lets the bots in bots.ts prove that the game is winnable and fair
 * (course requirement: deterministic rules).
 *
 * How the view uses it:
 *
 *   const sim = new LaserLinkSim(seed, { relaxed });
 *   // 60 times per second:
 *   const events = sim.step({ aimDelta: dragThisStep }, FIXED_DT);
 *   for (const event of events) { ...sound, animation, HUD... }
 *   draw(sim.state);   // plain data, read-only for the view
 *
 * Every number that can be tuned lives in config.ts.
 */

import type { Medal } from '@/content/model';
import { FIXED_DT, type Rng } from '@/engine/api';
import { clamp, TAU } from '@/engine/math';
import { createRng } from '@/engine/rng';
import { CONFIG, type StageConfig } from './config';

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

/** What the player wants to do during one step. */
export interface Input {
  /**
   * How far the player dragged the aim during this step, in axis units (the whole
   * axis is 2 units wide, from -1 to +1). 0 means "no drag". The aim stops at the
   * ends of the axis. A value that is not a finite number is rejected.
   */
  aimDelta: number;
}

/** Options of a session. */
export interface SimOptions {
  /** Relaxed pace (accessibility setting): wider receivers and longer passes. */
  relaxed: boolean;
}

// ---------------------------------------------------------------------------
// State (plain data only)
// ---------------------------------------------------------------------------

/**
 * Where the session is:
 * - 'acquire': a pass has been announced and the link opens in a moment. The
 *   receiver is already moving and the aim can be placed, but nothing is fired.
 * - 'pass': the link is open: pulses fly and the pass clock runs.
 * - 'over': the session has ended (see State.result).
 */
export type Phase = 'acquire' | 'pass' | 'over';

/** One sine wave: amplitude x sin(2 PI x (frequency x time + phase)). */
export interface Wave {
  /** Largest swing to either side, in axis units. */
  amplitude: number;
  /** Swings per second. */
  frequency: number;
  /** Starting point within one swing, 0 .. 1. */
  phase: number;
}

/** A stretch of the pass during which clouds hide the beam from the ground telescope. */
export interface CloudInterval {
  /** Pass time (seconds after the link opened) at which the cloud arrives. */
  start: number;
  /** Pass time at which the sky is clear again. */
  end: number;
}

/**
 * Everything that is decided when a pass begins: the stage's numbers plus the seeded
 * motion of this particular pass. The helper functions (receiverX, leadTarget, ...)
 * take this object, so the view and the bots evaluate exactly the motion the rules use.
 */
export interface PassPlan {
  /** 1 for the first pass of the session, up to CONFIG.session.passes. */
  passNumber: number;
  /** Index into CONFIG.stages (0 = "First light"). */
  stage: number;
  /** Length of the pass in seconds. */
  duration: number;
  /** Seconds a pulse travels before it arrives. */
  lightTime: number;
  /** Half the width of the receiver (already widened in relaxed mode). */
  halfWidth: number;
  /** The receiver never moves faster than this, in axis units per second. */
  maxSpeed: number;
  /** Data units one received pulse delivers without lock. */
  unitsPerPulse: number;
  /** Size of the file that has to be downloaded during this pass. */
  fileUnits: number;
  /** Receiver motion: main wave, second wave, slow drift wave. */
  motion: Wave[];
  /** Largest pointing drift of the spacecraft in this pass (0 = none). */
  pointingAmplitude: number;
  /** Pointing drift of the spacecraft: two slow waves. */
  pointing: Wave[];
  /** Cloud schedule of this pass in time order (empty for stages without clouds). */
  clouds: CloudInterval[];
}

/**
 * One laser pulse on its way to the receiver. How far it has come is not stored
 * (it changes all the time): ask pulseTravel(state, pulse).
 */
export interface PulseInFlight {
  /** Position on the axis this pulse will arrive at (where the spacecraft really fired). */
  x: number;
  /** Pass time at which it was fired; it arrives one light-time later. */
  firedAt: number;
}

/**
 * The pulses in flight, oldest first, in fixed storage that is reused for the whole
 * session ("ring buffer"). Use pulseAt(state, i) for i = 0 .. count - 1 to read them
 * and pulseTravel(state, pulse) to place them on the screen.
 */
export interface PulseRing {
  /** Number of slots (enough for the longest light-time). */
  capacity: number;
  /** Slot of the oldest pulse in flight. */
  head: number;
  /** How many pulses are in flight. */
  count: number;
  /** The storage itself. Slots outside head .. head + count - 1 hold stale values. */
  slots: PulseInFlight[];
}

/** What happened to one of the four files. */
export interface FileRecord {
  /** True once the file has been downloaded completely. */
  complete: boolean;
  /** Passes spent on this file so far (1 = it worked at the first attempt). */
  attempts: number;
  /** Seconds the successful pass took. */
  seconds: number;
  /** Seconds of the successful pass that were left over and banked as a bonus. */
  bankedSeconds: number;
  /** Average lock level (0 .. 1) during the successful pass. */
  averageLock: number;
  /** Points earned with this file (file + time bonus + lock bonus). */
  points: number;
}

/** Counters over the whole session, for the outcome screen and for the balance tests. */
export interface Stats {
  pulsesFired: number;
  pulsesReceived: number;
  /** Pulses that arrived beside the receiver. */
  pulsesOffTarget: number;
  /** Pulses that would have hit but were swallowed by a cloud. */
  pulsesClouded: number;
  /** How often a full lock was reached, and how often a full lock was lost again. */
  locksGained: number;
  locksLost: number;
  /** Passes that ended with the file incomplete. */
  passesFailed: number;
  /** Seconds with the link open, and seconds of those spent at full lock. */
  linkSeconds: number;
  lockedSeconds: number;
  /** Sum of lock level x seconds while the link was open (average = lockSum / linkSeconds). */
  lockSum: number;
}

/**
 * Reason ids of a finished session; the content layer holds one outcome text per id.
 * - 'flawless': all four files, each at the first attempt (two passes left over).
 * - 'all-files': all four files, but at least one pass was wasted on the way.
 * - 'passes-exhausted': the passes ran out while files were still missing.
 */
export type OutcomeReason = 'flawless' | 'all-files' | 'passes-exhausted';

/** Every reason id a session can end with, by result. */
export const OUTCOME_REASONS: {
  readonly success: readonly OutcomeReason[];
  readonly failure: readonly OutcomeReason[];
} = {
  success: ['flawless', 'all-files'],
  failure: ['passes-exhausted'],
};

/**
 * Ids of the teaching moments. They start with the game id because the content
 * layer stores each game's topics under "<game-id>.<topic>".
 */
export type TeachTopic =
  | 'laser-link.dsoc'
  | 'laser-link.first-light'
  | 'laser-link.point-ahead'
  | 'laser-link.cat-video'
  | 'laser-link.ground-stations'
  | 'laser-link.laser-vs-radio'
  | 'laser-link.distance'
  | 'laser-link.pointing'
  | 'laser-link.record-distance'
  | 'laser-link.clouds'
  | 'laser-link.demo-complete';

/** All teaching topics in the order a complete session normally raises them. */
export const TEACH_TOPICS: readonly TeachTopic[] = [
  'laser-link.dsoc',
  'laser-link.first-light',
  'laser-link.point-ahead',
  'laser-link.cat-video',
  'laser-link.ground-stations',
  'laser-link.laser-vs-radio',
  'laser-link.distance',
  'laser-link.pointing',
  'laser-link.record-distance',
  'laser-link.clouds',
  'laser-link.demo-complete',
];

/**
 * The complete state of a session. Plain data only (numbers, strings, booleans,
 * arrays and plain objects), so it can be copied with structuredClone() or
 * JSON.stringify() at any time. The view reads it and never writes to it.
 */
export interface State {
  /** The seed actually in use (a whole number from 0 to 4294967295). */
  seed: number;
  /** True in relaxed mode. */
  relaxed: boolean;
  /** False until the first step() call, which announces the first pass. */
  started: boolean;
  phase: Phase;
  /** 'playing' until the session is over. */
  result: 'playing' | 'success' | 'failure';
  /** Why the session ended; null while it is running. */
  reasonId: OutcomeReason | null;
  /** Seconds of play since the session began (lead-ins included). */
  time: number;

  /** Index of the stage being played (0 .. 3). Equals filesDone until the session ends. */
  stage: number;
  /** Files downloaded completely (0 .. 4). */
  filesDone: number;
  /** Passes not used up yet, INCLUDING the one in progress. */
  passesLeft: number;
  /** Number of the pass in progress (1 .. CONFIG.session.passes). */
  passNumber: number;
  /** Attempt at the current stage (1 = first try). */
  attempt: number;

  /** The plan of the pass in progress (stage numbers, receiver motion, clouds). */
  pass: PassPlan;
  /**
   * Seconds since the link opened. NEGATIVE during the lead-in ('acquire' phase),
   * counting up to 0; the receiver motion is continuous across 0.
   */
  passTime: number;

  /** Where the player is aiming: -1 .. +1. */
  aim: number;
  /** The spacecraft's own pointing drift at this moment (0 in stages 1 and 2). */
  pointingOffset: number;
  /** Where pulses really go right now: aim + pointingOffset. Can lie slightly beyond +/-1. */
  firePosition: number;
  /** Centre of the receiver at this moment. */
  receiverX: number;

  /** Lock level 0 .. 1. Received pulses raise it; it falls after a short time without hits. */
  lock: number;
  /** True from the moment the lock level reaches 1 until the lock is lost. */
  locked: boolean;
  /** True while pulses are being received (the last hit is less than the hold time ago). */
  receiving: boolean;
  /** Pass time of the most recent received pulse (0 before the first one). */
  lastHitAt: number;

  /** Data units of the current file downloaded so far in this pass. */
  data: number;
  /** data as a fraction of the file size, 0 .. 1. */
  fileFraction: number;
  /** Objective completion 0 .. 1: (files complete + fraction of the current file) / 4. */
  progress: number;
  /** Points so far (always a whole number). */
  score: number;
  /** Seconds banked by finishing files early, summed over all files. */
  bankedSeconds: number;

  /** Sum of lock level x seconds in the current pass (for the pass's average lock). */
  lockSeconds: number;
  /** Number of pulses fired so far in the current pass; pulse k is fired at k / pulsesPerSecond. */
  nextPulse: number;
  /** Quarter marks of the current file already announced (0 .. 3). */
  quarter: number;
  /** True once the 'time-warning' of the current pass has been sent. */
  timeWarned: boolean;
  /** Off-target pulses in a row that landed behind the moving receiver. */
  trailingMisses: number;

  /** Cloud status of the current pass. */
  cloud: {
    /** Index into pass.clouds of the cloud that is next or currently overhead. */
    index: number;
    /** True from the announcement of that cloud until it has passed. */
    warned: boolean;
    /** True while that cloud hides the beam. */
    active: boolean;
  };

  /** The pulses in flight. */
  pulses: PulseRing;
  /** One record per stage. */
  files: FileRecord[];
  stats: Stats;
  /** Teaching topics already raised in this session (each is raised once). */
  taught: Record<TeachTopic, boolean>;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/** Why an input was refused. */
export type RejectReason =
  /** The session has ended; the aim can no longer be moved. */
  | 'session-over'
  /** aimDelta was not a finite number. */
  | 'invalid-aim'
  /** step() was called with a time step that is not a positive, finite number. */
  | 'invalid-timestep';

/** Every reason an input can be refused with. */
export const REJECT_REASONS: readonly RejectReason[] = [
  'session-over',
  'invalid-aim',
  'invalid-timestep',
];

/** Why a pulse was not received. */
export type MissCause =
  /** It arrived beside the receiver. */
  | 'off-target'
  /** It was on target, but a cloud hid it from the ground telescope. */
  | 'cloud';

/** An input was refused. Nothing changed because of it. */
export interface RejectedEvent {
  type: 'rejected';
  reason: RejectReason;
}

/** A pass was announced: the lead-in begins. Sent for first tries and for replays. */
export interface StageIntroEvent {
  type: 'stage-intro';
  /** Index into CONFIG.stages. */
  stage: number;
  passNumber: number;
  /** 1 = first try at this stage; higher = replay with new motion. */
  attempt: number;
  /** Passes not used up yet, including the announced one. */
  passesLeft: number;
}

/** The lead-in is over: the link is open and the pass clock runs. */
export interface PassStartEvent {
  type: 'pass-start';
  stage: number;
  passNumber: number;
}

/** The spacecraft fired a pulse towards x (about 15 times per second). */
export interface PulseFiredEvent {
  type: 'pulse-fired';
  x: number;
}

/** A pulse arrived on the receiver. */
export interface PulseReceivedEvent {
  type: 'pulse-received';
  /** Where it arrived. */
  x: number;
  /** Distance from the receiver's centre (negative = left of it). */
  offset: number;
  /** Data units it delivered. */
  data: number;
  /** Lock level after this hit. */
  lock: number;
}

/** A pulse arrived but was not received. */
export interface PulseMissedEvent {
  type: 'pulse-missed';
  x: number;
  /** Distance from the receiver's centre (negative = left of it). */
  offset: number;
  cause: MissCause;
  /**
   * True when the pulse landed BEHIND the moving receiver: it was aimed at where the
   * receiver was, so the player has to lead more. False when it landed ahead (too
   * much lead) and for pulses lost to clouds.
   */
  trailing: boolean;
}

/** The lock level reached 1: every pulse now delivers double data. */
export interface LockGainedEvent {
  type: 'lock-gained';
}

/** A full lock was lost because no pulse arrived for too long. */
export interface LockLostEvent {
  type: 'lock-lost';
}

/** A cloud will hide the beam soon. */
export interface CloudWarningEvent {
  type: 'cloud-warning';
  /** Seconds until it arrives. */
  startsIn: number;
  /** How long it will stay, in seconds. */
  duration: number;
}

/** A cloud now hides the beam: pulses arriving from now on are lost. */
export interface CloudStartEvent {
  type: 'cloud-start';
  duration: number;
}

/** The sky is clear again. */
export interface CloudEndEvent {
  type: 'cloud-end';
}

/** The current file passed 25 %, 50 % or 75 %. */
export interface FileProgressEvent {
  type: 'file-progress';
  quarter: 1 | 2 | 3;
}

/** The pass is about to end and the file is not complete yet. */
export interface TimeWarningEvent {
  type: 'time-warning';
  secondsLeft: number;
}

/** The pass that was just announced is the last one of the session. */
export interface LastPassEvent {
  type: 'last-pass';
}

/** The file of the current stage is complete; the pass ends at once. */
export interface FileCompleteEvent {
  type: 'file-complete';
  stage: number;
  /** Seconds of the pass that were left, banked as a bonus. */
  bankedSeconds: number;
  /** Average lock level 0 .. 1 during the pass. */
  averageLock: number;
  /** Points earned with this file. */
  points: number;
}

/** The pass ended with the file incomplete. The partial download is discarded. */
export interface PassFailedEvent {
  type: 'pass-failed';
  stage: number;
  /** How much of the file had arrived, 0 .. 1. */
  fraction: number;
  /** Passes left after this one. */
  passesLeft: number;
}

/** A good moment for a short real-world explanation. Each topic is sent once per session. */
export interface TeachEvent {
  type: 'teach';
  topic: TeachTopic;
}

/** The session has ended. */
export interface SessionOverEvent {
  type: 'session-over';
  result: 'success' | 'failure';
  reason: OutcomeReason;
  score: number;
}

/** Everything that can happen during a step. Switch on `type`. */
export type Event =
  | RejectedEvent
  | StageIntroEvent
  | PassStartEvent
  | PulseFiredEvent
  | PulseReceivedEvent
  | PulseMissedEvent
  | LockGainedEvent
  | LockLostEvent
  | CloudWarningEvent
  | CloudStartEvent
  | CloudEndEvent
  | FileProgressEvent
  | TimeWarningEvent
  | LastPassEvent
  | FileCompleteEvent
  | PassFailedEvent
  | TeachEvent
  | SessionOverEvent;

/** Same as Input, under a name that cannot be confused with another game's input. */
export type LaserLinkInput = Input;
/** Same as State, under a name that cannot be confused with another game's state. */
export type LaserLinkState = State;
/** Same as Event, for files that also use the browser's own `Event` type. */
export type LaserLinkEvent = Event;

// ---------------------------------------------------------------------------
// Sine waves that give the same bits in every browser
// ---------------------------------------------------------------------------

/**
 * Times closer together than this count as "the same moment". Adding 1/60 many
 * times never gives exactly a round number, so every time comparison in the rules
 * allows this much slack.
 */
const TIME_EPSILON = 1e-9;

/** The same kind of slack for the lock level, which is built from many small steps. */
const LEVEL_EPSILON = 1e-9;

/** And for amounts of data: the sum of hundreds of pulses is never exact either. */
const DATA_EPSILON = 1e-6;

// Coefficients of the sine series: x - x^3/3! + x^5/5! - ...
const SINE_3 = -1 / 6;
const SINE_5 = 1 / 120;
const SINE_7 = -1 / 5040;
const SINE_9 = 1 / 362880;
const SINE_11 = -1 / 39916800;
const SINE_13 = 1 / 6227020800;
const SINE_15 = -1 / 1307674368000;

/**
 * The sine of an angle given in TURNS: sinTurns(0.25) is 1, sinTurns(0.5) is 0.
 *
 * It is computed with additions and multiplications only (accurate to about eleven
 * digits, and never outside -1 .. 1). Math.sin() is allowed to differ in its last
 * digit between browsers, and one different digit can turn a hit into a miss; with
 * this function the same seed plays out identically on every device.
 */
export function sinTurns(turns: number): number {
  // Drop whole turns: -0.5 <= rest < 0.5.
  let rest = turns - Math.floor(turns + 0.5);
  // Fold the outer quarters back, using sin(half turn - x) = sin(x).
  if (rest > 0.25) rest = 0.5 - rest;
  else if (rest < -0.25) rest = -0.5 - rest;
  const angle = rest * TAU;
  const square = angle * angle;
  // The sine series up to x^15, evaluated from the inside out.
  let sum = SINE_13 + square * SINE_15;
  sum = SINE_11 + square * sum;
  sum = SINE_9 + square * sum;
  sum = SINE_7 + square * sum;
  sum = SINE_5 + square * sum;
  sum = SINE_3 + square * sum;
  return angle * (1 + square * sum);
}

/** The cosine of an angle given in turns; see sinTurns(). */
export function cosTurns(turns: number): number {
  return sinTurns(turns + 0.25);
}

/** Value of a sum of waves at a time. */
function sumWaves(waves: readonly Wave[], time: number): number {
  let total = 0;
  for (let i = 0; i < waves.length; i++) {
    const wave = waves[i] as Wave;
    total += wave.amplitude * sinTurns(wave.frequency * time + wave.phase);
  }
  return total;
}

/** How fast a sum of waves is changing at a time (its slope). */
function slopeOfWaves(waves: readonly Wave[], time: number): number {
  let total = 0;
  for (let i = 0; i < waves.length; i++) {
    const wave = waves[i] as Wave;
    total += wave.amplitude * TAU * wave.frequency * cosTurns(wave.frequency * time + wave.phase);
  }
  return total;
}

// ---------------------------------------------------------------------------
// Stage descriptors
// ---------------------------------------------------------------------------

/** Number of stages, which is also the number of files to download (4). */
export const STAGE_COUNT: number = CONFIG.stages.length;

/**
 * The descriptor of a stage: real-world labels (title, date, distance, data rate,
 * file) and gameplay numbers. Indexes outside 0 .. 3 give the nearest stage.
 */
export function stageInfo(index: number): StageConfig {
  const last = CONFIG.stages.length - 1;
  const safe = index >= 0 ? (index <= last ? Math.floor(index) : last) : 0;
  return CONFIG.stages[safe] as StageConfig;
}

/**
 * The real one-way light-time of a stage in seconds, for the HUD ("in reality the
 * light was on its way for 101 seconds").
 *
 * Where NASA quoted a figure it is returned as it is (stages 1 and 2). For the
 * other stages it is CALCULATED here as distance / speed of light; label such
 * values "about" when showing them.
 */
export function realLightSeconds(stage: StageConfig): number {
  if (stage.quotedLightSeconds !== null) return stage.quotedLightSeconds;
  return (stage.distanceMillionKm * 1e6) / CONFIG.lightSpeedKmPerSecond;
}

// ---------------------------------------------------------------------------
// Pass plans: the seeded part of the game
// ---------------------------------------------------------------------------

function wave(): Wave {
  return { amplitude: 0, frequency: 0, phase: 0 };
}

function setWave(
  target: Wave[],
  index: number,
  amplitude: number,
  frequency: number,
  phase: number,
): void {
  const item = target[index] as Wave;
  item.amplitude = amplitude;
  item.frequency = frequency;
  item.phase = phase;
}

/** An empty plan with all storage in place, ready for planPass(). */
function emptyPassPlan(): PassPlan {
  return {
    passNumber: 0,
    stage: 0,
    duration: 0,
    lightTime: 0,
    halfWidth: 0,
    maxSpeed: 0,
    unitsPerPulse: 0,
    fileUnits: 0,
    motion: [wave(), wave(), wave()],
    pointingAmplitude: 0,
    pointing: [wave(), wave()],
    clouds: [],
  };
}

/** Picks the three waves of a receiver motion; see planMotion(). */
function drawMotion(waves: Wave[], rng: Rng, maxSpeed: number): void {
  const shape = CONFIG.motion;
  const reach = rng.range(shape.reachMin, shape.reachMax);
  const secondShare = rng.range(shape.secondShareMin, shape.secondShareMax);
  const driftShare = rng.range(shape.driftShareMin, shape.driftShareMax);
  const secondRatio = rng.range(shape.secondRatioMin, shape.secondRatioMax);
  const driftRatio = rng.range(shape.driftRatioMin, shape.driftRatioMax);

  const main = reach * (1 - secondShare - driftShare);
  const second = reach * secondShare;
  const drift = reach * driftShare;
  // Top speed of one wave = amplitude x 2 PI x frequency.
  const frequency = maxSpeed / (TAU * (main + second * secondRatio + drift * driftRatio));

  setWave(waves, 0, main, frequency, rng.next());
  setWave(waves, 1, second, frequency * secondRatio, rng.next());
  setWave(waves, 2, drift, frequency * driftRatio, rng.next());
}

/**
 * The longest time (in seconds, between `from` and `to`) that a motion stays slower
 * than `slow`. Checked every tenth of a second, which is fine for waves this slow.
 */
function longestRest(waves: readonly Wave[], slow: number, from: number, to: number): number {
  const stride = 0.1;
  let longest = 0;
  let current = 0;
  for (let time = from; time <= to; time += stride) {
    if (Math.abs(slopeOfWaves(waves, time)) < slow) {
      current += stride;
      if (current > longest) longest = current;
    } else {
      current = 0;
    }
  }
  return longest;
}

/**
 * Receiver motion: two slow sine waves plus an even slower one that shifts the
 * centre.
 *
 * - The amplitudes add up to at most 0.85, so the receiver can never leave that range.
 * - The swing rate is set so that the three top speeds added together equal the
 *   stage's speed limit: the limit is a guarantee, not an average.
 * - A receiver that sits still can be hit without leading it, which would hide the
 *   lesson of the game. Two waves can cancel each other for a while, so a motion
 *   that rests for too long is thrown away and drawn again.
 */
function planMotion(waves: Wave[], rng: Rng, maxSpeed: number, lightTime: number): void {
  const shape = CONFIG.motion;
  const from = -CONFIG.pass.leadInSeconds;
  // The same window in normal and relaxed mode, so both modes get the same motion.
  const to = Math.max(CONFIG.pass.seconds, CONFIG.pass.relaxedSeconds) + lightTime;
  const slow = maxSpeed * shape.restSpeedFraction;
  for (let attempt = 0; attempt < shape.maxTries; attempt++) {
    drawMotion(waves, rng, maxSpeed);
    if (longestRest(waves, slow, from, to) <= shape.maxRestSeconds) return;
  }
  // Practically unreachable (most motions pass at the first try); the last one is kept.
}

/** Pointing drift of the spacecraft: two slow waves whose amplitudes add up to `amplitude`. */
function planPointing(waves: Wave[], rng: Rng, amplitude: number): void {
  const shape = CONFIG.pointing;
  const primaryPeriod = rng.range(shape.primaryPeriodMin, shape.primaryPeriodMax);
  const secondaryPeriod = rng.range(shape.secondaryPeriodMin, shape.secondaryPeriodMax);
  setWave(waves, 0, amplitude * shape.primaryShare, 1 / primaryPeriod, rng.next());
  setWave(waves, 1, amplitude * (1 - shape.primaryShare), 1 / secondaryPeriod, rng.next());
}

/** Cloud schedule: clouds of about two seconds with clear sky in between. */
function planClouds(clouds: CloudInterval[], rng: Rng, cloudy: boolean, duration: number): void {
  clouds.length = 0;
  if (!cloudy) return;
  const shape = CONFIG.clouds;
  let start = rng.range(shape.firstStartMin, shape.firstStartMax);
  // A cloud is only scheduled when it fits into the pass completely.
  while (start + shape.maxSeconds < duration) {
    const end = start + rng.range(shape.minSeconds, shape.maxSeconds);
    clouds.push({ start, end });
    start = end + rng.range(shape.gapMin, shape.gapMax);
  }
}

/**
 * Fills `out` with the plan of one pass and returns it.
 *
 * The plan depends only on (seed, passNumber, stage, relaxed): the motion of pass 3
 * is the same whatever happened in passes 1 and 2. A replayed stage gets new motion
 * because its pass number is different. Relaxed mode changes the width and the
 * length of the pass but not the motion, the drift or the clouds it shares with
 * normal mode.
 */
export function planPass(
  out: PassPlan,
  seed: number,
  passNumber: number,
  stageIndex: number,
  relaxed: boolean,
): PassPlan {
  const stage = stageInfo(stageIndex);
  // One independent random stream per pass and per purpose, so that changing how
  // one part is drawn can never change another part.
  const rng = createRng(seed).fork(`laser-link/pass-${passNumber}`);

  out.passNumber = passNumber;
  out.stage = CONFIG.stages.indexOf(stage);
  out.duration = relaxed ? CONFIG.pass.relaxedSeconds : CONFIG.pass.seconds;
  out.lightTime = stage.lightTime;
  out.halfWidth = relaxed ? stage.halfWidth * CONFIG.receiver.relaxedWidthFactor : stage.halfWidth;
  out.maxSpeed = stage.maxSpeed;
  out.unitsPerPulse = stage.unitsPerPulse;
  out.fileUnits = stage.fileUnits;
  out.pointingAmplitude = stage.pointingAmplitude;

  planMotion(out.motion, rng.fork('motion'), stage.maxSpeed, stage.lightTime);
  planPointing(out.pointing, rng.fork('pointing'), stage.pointingAmplitude);
  planClouds(out.clouds, rng.fork('clouds'), stage.cloudy, out.duration);
  return out;
}

/** A new plan object for one pass; see planPass(). For previews and tests. */
export function createPassPlan(
  seed: number,
  passNumber: number,
  stageIndex: number,
  relaxed: boolean,
): PassPlan {
  return planPass(emptyPassPlan(), seed, passNumber, stageIndex, relaxed);
}

// ---------------------------------------------------------------------------
// Pure helpers shared by the rules, the view and the bots
// ---------------------------------------------------------------------------

/**
 * Centre of the receiver (the ground telescope) at a pass time.
 *
 * `pass` is the plan of the current pass (state.pass); it holds the seeded motion
 * of the stage being played. `time` is in seconds since the link opened and may be
 * negative (lead-in) or lie in the future.
 */
export function receiverX(pass: PassPlan, time: number): number {
  return sumWaves(pass.motion, time);
}

/** Speed of the receiver at a pass time in axis units per second (negative = moving left). */
export function receiverVelocity(pass: PassPlan, time: number): number {
  return slopeOfWaves(pass.motion, time);
}

/**
 * Where a pulse fired at `time` has to go in order to hit: the receiver's position
 * one light-time later. This is the lesson of the game: aim where the telescope
 * WILL be when the light arrives, not where it is now
 * (fact: dsoc-aim-where-receiver-will-be).
 *
 * The view shows it as a ghost marker (see ghostVisible). It does not include the
 * spacecraft's pointing drift, which the player corrects by watching firePosition.
 */
export function leadTarget(pass: PassPlan, time: number): number {
  return sumWaves(pass.motion, time + pass.lightTime);
}

/** How far ahead of the receiver the lead target is right now (negative = to the left). */
export function leadDistance(pass: PassPlan, time: number): number {
  return leadTarget(pass, time) - receiverX(pass, time);
}

/**
 * The spacecraft's own pointing drift at a pass time: pulses really go to
 * aim + pointingOffset. Always 0 in stages without drift.
 */
export function pointingOffset(pass: PassPlan, time: number): number {
  if (pass.pointingAmplitude === 0) return 0;
  return sumWaves(pass.pointing, time);
}

/**
 * True when a cloud hides the beam from the ground telescope at that pass time.
 * Laser light does not pass through clouds, radio waves do (fact: dsoc-laser-vs-radio).
 */
export function isClouded(pass: PassPlan, time: number): boolean {
  const clouds = pass.clouds;
  for (let i = 0; i < clouds.length; i++) {
    const cloud = clouds[i] as CloudInterval;
    if (time >= cloud.start && time < cloud.end) return true;
  }
  return false;
}

/**
 * The cloud that is overhead or comes next in the current pass, or null when no
 * further cloud is scheduled. state.cloud tells whether it has been announced
 * (`warned`) and whether it hides the beam right now (`active`).
 */
export function currentCloud(state: State): CloudInterval | null {
  if (state.phase === 'over') return null;
  return state.pass.clouds[state.cloud.index] ?? null;
}

/** Lock level gained with every received pulse. */
function lockPerHit(): number {
  return 1 / (CONFIG.lock.buildSeconds * CONFIG.pulses.perSecond);
}

/**
 * Data units one received pulse delivers at a lock level (0 .. 1): the stage's base
 * value, doubled at full lock. A steady link is worth twice as much as lucky hits.
 * The base value shrinks from stage to stage, because the real link got slower with
 * distance (fact: dsoc-data-rate-falls-with-distance).
 */
export function dataPerPulse(pass: PassPlan, lock: number): number {
  return pass.unitsPerPulse * (1 + clamp(lock, 0, 1));
}

/** The most data units per second this pass can deliver: every pulse received at full lock. */
export function bestDataRate(pass: PassPlan): number {
  return CONFIG.pulses.perSecond * dataPerPulse(pass, 1);
}

/**
 * Data units per second needed from now on to complete the file before the pass
 * ends. Compare it with bestDataRate(): when it is higher, the file can no longer
 * be completed in this pass. 0 outside a pass.
 */
export function requiredDataRate(state: State): number {
  if (state.phase !== 'pass') return 0;
  const left = state.pass.duration - state.passTime;
  if (left <= 0) return 0;
  return (state.pass.fileUnits - state.data) / left;
}

/**
 * How many pulses in a row still have to be received to complete the file,
 * starting from the given download and lock level.
 */
export function hitsToFinish(pass: PassPlan, data: number, lock: number): number {
  const step = lockPerHit();
  let remaining = pass.fileUnits - data;
  let level = clamp(lock, 0, 1);
  let hits = 0;
  // While the lock is still building, every hit is worth a little more than the last.
  while (remaining > DATA_EPSILON && level < 1) {
    level = level + step >= 1 - LEVEL_EPSILON ? 1 : level + step;
    remaining -= pass.unitsPerPulse * (1 + level);
    hits += 1;
  }
  if (remaining > DATA_EPSILON) {
    hits += Math.ceil((remaining - DATA_EPSILON) / (pass.unitsPerPulse * 2));
  }
  return hits;
}

/**
 * Best case for the current pass: the seconds that would be left over if every
 * pulse from now on were received. Negative means the file cannot be completed in
 * this pass any more. 0 outside a pass.
 */
export function bestCaseSpareSeconds(state: State): number {
  if (state.phase !== 'pass') return 0;
  const pass = state.pass;
  const ring = state.pulses;
  // Pulses already in flight may hit; otherwise the next pulse still needs one light-time.
  let firstArrival = pass.lightTime;
  if (ring.count > 0) {
    const oldest = ring.slots[ring.head] as PulseInFlight;
    firstArrival = Math.max(0, oldest.firedAt + pass.lightTime - state.passTime);
  }
  const hits = hitsToFinish(pass, state.data, state.lock);
  const finishAt = state.passTime + firstArrival + Math.max(0, hits - 1) / CONFIG.pulses.perSecond;
  return pass.duration - finishAt;
}

/** Seconds until the link opens: counts down during the lead-in, 0 afterwards. */
export function secondsUntilLinkOpens(state: State): number {
  return state.phase === 'acquire' ? Math.max(0, -state.passTime) : 0;
}

/** Seconds of the current pass that are left (the full pass length during the lead-in). */
export function secondsLeftInPass(state: State): number {
  if (state.phase === 'over') return 0;
  return clamp(state.pass.duration - state.passTime, 0, state.pass.duration);
}

/**
 * The i-th pulse in flight, oldest first (i = 0 .. state.pulses.count - 1). Other
 * values of i give the oldest pulse's slot; check the count first.
 *
 *   for (let i = 0; i < state.pulses.count; i++) {
 *     const pulse = pulseAt(state, i);
 *     drawPulse(pulse.x, pulseTravel(state, pulse));
 *   }
 */
export function pulseAt(state: State, index: number): PulseInFlight {
  const ring = state.pulses;
  const offset = index >= 0 && index < ring.count ? Math.floor(index) : 0;
  return ring.slots[(ring.head + offset) % ring.capacity] as PulseInFlight;
}

/**
 * How much of its way a pulse has covered: 0 = just fired, 1 = arriving at the
 * receiver. For drawing the pulse between the spacecraft and the receiver.
 *
 * `ahead` (seconds, default 0) looks a little into the future: pass the time since
 * the last simulation step (alpha x FIXED_DT) to move the pulses smoothly between steps.
 */
export function pulseTravel(state: State, pulse: PulseInFlight, ahead = 0): number {
  return clamp((state.passTime + ahead - pulse.firedAt) / state.pass.lightTime, 0, 1);
}

/**
 * Whether the view should draw the lead-target ghost marker: always in relaxed
 * mode, and in stage 1 for players who have never finished the briefing before.
 */
export function ghostVisible(state: State, firstPlay: boolean): boolean {
  if (state.phase === 'over') return false;
  return state.relaxed || (firstPlay && state.stage === 0);
}

// ---------------------------------------------------------------------------
// Outcome
// ---------------------------------------------------------------------------

/** The medal a score earns. Medals are only given for a successful session. */
export function medalFor(score: number, success: boolean): Medal | null {
  if (!success) return null;
  if (score >= CONFIG.medals.gold) return 'gold';
  if (score >= CONFIG.medals.silver) return 'silver';
  if (score >= CONFIG.medals.bronze) return 'bronze';
  return null;
}

/** The result of a finished session. */
export interface Outcome {
  result: 'success' | 'failure';
  /** Key of the outcome text in the content layer. */
  reasonId: OutcomeReason;
  score: number;
  medal: Medal | null;
  /** Objective completion 0 .. 1 at the end. */
  progress: number;
  /** Seconds of play, lead-ins included. */
  seconds: number;
  filesReceived: number;
  passesUsed: number;
  /** Unused passes (each is worth a bonus after a success). */
  passesLeft: number;
  /** Seconds banked by finishing files early. */
  bankedSeconds: number;
  /** Share of the pulses that arrived on the receiver and were received, 0 .. 1. */
  hitRate: number;
  /** Average lock level 0 .. 1 over all the time the link was open. */
  averageLock: number;
  /** Pulses lost to clouds. */
  pulsesClouded: number;
  /** A copy of the four file records. */
  files: FileRecord[];
}

/**
 * Describes how the session ended, for the outcome screen and the save data.
 * Returns null while the session is still running.
 */
export function describeOutcome(state: State): Outcome | null {
  if (state.phase !== 'over' || state.result === 'playing' || state.reasonId === null) return null;
  const stats = state.stats;
  const arrived = stats.pulsesReceived + stats.pulsesOffTarget + stats.pulsesClouded;
  const files: FileRecord[] = [];
  for (let i = 0; i < state.files.length; i++) files.push({ ...(state.files[i] as FileRecord) });
  return {
    result: state.result,
    reasonId: state.reasonId,
    score: state.score,
    medal: medalFor(state.score, state.result === 'success'),
    progress: state.progress,
    seconds: state.time,
    filesReceived: state.filesDone,
    passesUsed: CONFIG.session.passes - state.passesLeft,
    passesLeft: state.passesLeft,
    bankedSeconds: state.bankedSeconds,
    hitRate: arrived > 0 ? stats.pulsesReceived / arrived : 0,
    averageLock: stats.linkSeconds > 0 ? stats.lockSum / stats.linkSeconds : 0,
    pulsesClouded: stats.pulsesClouded,
    files,
  };
}

// ---------------------------------------------------------------------------
// The simulation
// ---------------------------------------------------------------------------

/**
 * Hands out reusable event objects, so that step() creates nothing while the game
 * runs (creating objects 60 times per second makes phones stutter when the browser
 * cleans them up).
 */
class Recycler<T> {
  private readonly items: T[] = [];
  private readonly create: () => T;
  private used = 0;
  private stamp = -1;

  constructor(create: () => T) {
    this.create = create;
  }

  /**
   * The next free object. `stamp` is the number of the current step() call: the
   * first request of a new step makes all objects available again. A new object is
   * only created when a step needs more of this kind than any step before.
   */
  take(stamp: number): T {
    if (this.stamp !== stamp) {
      this.stamp = stamp;
      this.used = 0;
    }
    let item = this.items[this.used];
    if (item === undefined) {
      item = this.create();
      this.items.push(item);
    }
    this.used += 1;
    return item;
  }
}

function createFileRecords(): FileRecord[] {
  const files: FileRecord[] = [];
  for (let i = 0; i < CONFIG.stages.length; i++) {
    files.push({
      complete: false,
      attempts: 0,
      seconds: 0,
      bankedSeconds: 0,
      averageLock: 0,
      points: 0,
    });
  }
  return files;
}

function createPulseRing(): PulseRing {
  let longest = 0;
  for (let i = 0; i < CONFIG.stages.length; i++) {
    longest = Math.max(longest, (CONFIG.stages[i] as StageConfig).lightTime);
  }
  // One pulse is fired at each end of a light-time, plus one slot to spare.
  const capacity = Math.ceil(longest * CONFIG.pulses.perSecond) + 2;
  const slots: PulseInFlight[] = [];
  for (let i = 0; i < capacity; i++) slots.push({ x: 0, firedAt: 0 });
  return { capacity, head: 0, count: 0, slots };
}

/**
 * One session of Laser Link.
 *
 * Create it with a seed, call step() once per fixed time step and read `state`.
 * A session always ends: every pass has a fixed length and there are only six.
 */
export class LaserLinkSim {
  /**
   * The complete game state. Plain data; changed in place by step(), read-only for
   * everyone else.
   */
  readonly state: State;

  private readonly events: Event[] = [];
  /** Number of step() calls so far; tells the event recyclers when a new step begins. */
  private stamp = 0;
  private readonly pulseInterval: number;
  private readonly lockStep: number;
  private readonly lockFallPerSecond: number;

  private readonly rejectedPool = new Recycler<RejectedEvent>(() => ({
    type: 'rejected',
    reason: 'invalid-aim',
  }));
  private readonly stageIntroPool = new Recycler<StageIntroEvent>(() => ({
    type: 'stage-intro',
    stage: 0,
    passNumber: 0,
    attempt: 0,
    passesLeft: 0,
  }));
  private readonly passStartPool = new Recycler<PassStartEvent>(() => ({
    type: 'pass-start',
    stage: 0,
    passNumber: 0,
  }));
  private readonly firedPool = new Recycler<PulseFiredEvent>(() => ({ type: 'pulse-fired', x: 0 }));
  private readonly receivedPool = new Recycler<PulseReceivedEvent>(() => ({
    type: 'pulse-received',
    x: 0,
    offset: 0,
    data: 0,
    lock: 0,
  }));
  private readonly missedPool = new Recycler<PulseMissedEvent>(() => ({
    type: 'pulse-missed',
    x: 0,
    offset: 0,
    cause: 'off-target',
    trailing: false,
  }));
  private readonly lockGainedPool = new Recycler<LockGainedEvent>(() => ({ type: 'lock-gained' }));
  private readonly lockLostPool = new Recycler<LockLostEvent>(() => ({ type: 'lock-lost' }));
  private readonly cloudWarningPool = new Recycler<CloudWarningEvent>(() => ({
    type: 'cloud-warning',
    startsIn: 0,
    duration: 0,
  }));
  private readonly cloudStartPool = new Recycler<CloudStartEvent>(() => ({
    type: 'cloud-start',
    duration: 0,
  }));
  private readonly cloudEndPool = new Recycler<CloudEndEvent>(() => ({ type: 'cloud-end' }));
  private readonly fileProgressPool = new Recycler<FileProgressEvent>(() => ({
    type: 'file-progress',
    quarter: 1,
  }));
  private readonly timeWarningPool = new Recycler<TimeWarningEvent>(() => ({
    type: 'time-warning',
    secondsLeft: 0,
  }));
  private readonly lastPassPool = new Recycler<LastPassEvent>(() => ({ type: 'last-pass' }));
  private readonly fileCompletePool = new Recycler<FileCompleteEvent>(() => ({
    type: 'file-complete',
    stage: 0,
    bankedSeconds: 0,
    averageLock: 0,
    points: 0,
  }));
  private readonly passFailedPool = new Recycler<PassFailedEvent>(() => ({
    type: 'pass-failed',
    stage: 0,
    fraction: 0,
    passesLeft: 0,
  }));
  private readonly teachPool = new Recycler<TeachEvent>(() => ({
    type: 'teach',
    topic: 'laser-link.dsoc',
  }));
  private readonly sessionOverPool = new Recycler<SessionOverEvent>(() => ({
    type: 'session-over',
    result: 'failure',
    reason: 'passes-exhausted',
    score: 0,
  }));

  /**
   * @param seed    Decides the receiver motion, the pointing drift and the clouds
   *                of every pass. Any number works; the same seed gives the same session.
   * @param options relaxed = wider receivers and longer passes.
   */
  constructor(seed: number, options: SimOptions) {
    this.pulseInterval = 1 / CONFIG.pulses.perSecond;
    this.lockStep = lockPerHit();
    this.lockFallPerSecond = 1 / CONFIG.lock.fallSeconds;

    const usedSeed = createRng(seed).seed;
    const relaxed = options.relaxed === true;
    const pass = planPass(emptyPassPlan(), usedSeed, 1, 0, relaxed);
    const start = -CONFIG.pass.leadInSeconds;

    this.state = {
      seed: usedSeed,
      relaxed,
      started: false,
      phase: 'acquire',
      result: 'playing',
      reasonId: null,
      time: 0,

      stage: 0,
      filesDone: 0,
      passesLeft: CONFIG.session.passes,
      passNumber: 1,
      attempt: 1,

      pass,
      passTime: start,

      aim: 0,
      pointingOffset: pointingOffset(pass, start),
      firePosition: pointingOffset(pass, start),
      receiverX: receiverX(pass, start),

      lock: 0,
      locked: false,
      receiving: false,
      lastHitAt: 0,

      data: 0,
      fileFraction: 0,
      progress: 0,
      score: 0,
      bankedSeconds: 0,

      lockSeconds: 0,
      nextPulse: 0,
      quarter: 0,
      timeWarned: false,
      trailingMisses: 0,

      cloud: { index: 0, warned: false, active: false },

      pulses: createPulseRing(),
      files: createFileRecords(),
      stats: {
        pulsesFired: 0,
        pulsesReceived: 0,
        pulsesOffTarget: 0,
        pulsesClouded: 0,
        locksGained: 0,
        locksLost: 0,
        passesFailed: 0,
        linkSeconds: 0,
        lockedSeconds: 0,
        lockSum: 0,
      },
      taught: {
        'laser-link.dsoc': false,
        'laser-link.first-light': false,
        'laser-link.point-ahead': false,
        'laser-link.cat-video': false,
        'laser-link.ground-stations': false,
        'laser-link.laser-vs-radio': false,
        'laser-link.distance': false,
        'laser-link.pointing': false,
        'laser-link.record-distance': false,
        'laser-link.clouds': false,
        'laser-link.demo-complete': false,
      },
    };
    (this.state.files[0] as FileRecord).attempts = 1;
  }

  /**
   * Advances the session by exactly `dt` seconds (the game always passes FIXED_DT)
   * and returns what happened.
   *
   * The returned array and the event objects in it are REUSED by the next call:
   * handle the events at once and do not keep them. Steps longer than FIXED_DT are
   * split internally, so the rules behave the same for any step size. Time stops
   * when the session is over.
   *
   * Inputs that are not allowed change nothing and are answered with a 'rejected' event.
   */
  step(input: Input, dt: number): readonly Event[] {
    this.clearEvents();
    const state = this.state;

    if (!(dt > 0) || !Number.isFinite(dt)) {
      this.reject('invalid-timestep');
      return this.events;
    }

    const delta = input.aimDelta;
    if (state.phase === 'over') {
      if (delta !== 0) this.reject('session-over');
      return this.events;
    }

    if (!state.started) {
      state.started = true;
      this.announcePass();
      // Real background: what the DSOC demonstration was (fact: dsoc-what-it-is).
      this.teach('laser-link.dsoc');
    }

    if (!Number.isFinite(delta)) {
      this.reject('invalid-aim');
    } else if (delta !== 0) {
      state.aim = clamp(state.aim + delta, -1, 1);
    }

    let remaining = dt;
    const largest = FIXED_DT * (1 + 1e-6);
    while (remaining > TIME_EPSILON && this.running()) {
      const slice = remaining > largest ? FIXED_DT : remaining;
      this.tick(slice);
      remaining -= slice;
    }
    return this.events;
  }

  /** False once the session has ended (tick() can end it in the middle of a step). */
  private running(): boolean {
    return this.state.phase !== 'over';
  }

  // -------------------------------------------------------------------------
  // One slice of time
  // -------------------------------------------------------------------------

  private tick(dt: number): void {
    const state = this.state;
    const pass = state.pass;
    state.time += dt;
    state.passTime += dt;

    if (state.phase === 'acquire') {
      if (state.passTime < -TIME_EPSILON) {
        this.refreshView();
        return;
      }
      // The link opens. Snap the clock so that every pass starts at exactly 0.
      if (state.passTime < 0) state.passTime = 0;
      state.phase = 'pass';
      const started = this.passStartPool.take(this.stamp);
      started.stage = state.stage;
      started.passNumber = state.passNumber;
      this.events.push(started);
    }

    const now = state.passTime;
    state.stats.linkSeconds += dt;

    // 1. Pulses that have been on their way for one light-time arrive.
    const ring = state.pulses;
    while (ring.count > 0) {
      const pulse = ring.slots[ring.head] as PulseInFlight;
      const arrival = pulse.firedAt + pass.lightTime;
      if (arrival > now + TIME_EPSILON) break;
      ring.head = (ring.head + 1) % ring.capacity;
      ring.count -= 1;
      this.arrive(pulse.x, arrival);
      // A completed file ends the pass at once (state.pass then describes the next pass).
      if (state.phase !== 'pass') return;
    }

    // 2. The pass is over when its time is up.
    if (now >= pass.duration - TIME_EPSILON) {
      this.failPass();
      return;
    }

    // 3. The spacecraft fires: pulse k leaves at k / pulsesPerSecond.
    while (state.nextPulse * this.pulseInterval <= now + TIME_EPSILON) {
      this.fire(state.nextPulse * this.pulseInterval);
    }

    // 4. Clouds drift over the ground telescope.
    this.updateClouds(now);

    // 5. Without hits the lock holds for a moment and then falls away quickly.
    if ((state.lock > 0 || state.receiving) && now - state.lastHitAt > CONFIG.lock.holdSeconds) {
      state.receiving = false;
      if (state.locked) {
        state.locked = false;
        state.stats.locksLost += 1;
        this.events.push(this.lockLostPool.take(this.stamp));
      }
      state.lock = Math.max(0, state.lock - this.lockFallPerSecond * dt);
    }
    state.lockSeconds += state.lock * dt;
    state.stats.lockSum += state.lock * dt;
    if (state.locked) state.stats.lockedSeconds += dt;

    // 6. Warn once when the pass is about to end.
    const left = pass.duration - now;
    if (!state.timeWarned && left <= CONFIG.pass.warningSeconds + TIME_EPSILON) {
      state.timeWarned = true;
      const warning = this.timeWarningPool.take(this.stamp);
      warning.secondsLeft = left;
      this.events.push(warning);
    }

    this.refreshView();

    // 7. The moment the spacecraft's drift becomes visible is the moment to explain it
    // (not in the first seconds of a pass, when the stage has just been introduced).
    // Real background: tiny vibrations knock a narrow beam off target
    // (fact: dsoc-pointing-difficulty).
    if (
      pass.pointingAmplitude > 0 &&
      !state.taught['laser-link.pointing'] &&
      now >= CONFIG.teach.pointingNoticeAfterSeconds &&
      Math.abs(state.pointingOffset) >= pass.pointingAmplitude * CONFIG.teach.pointingNoticeFraction
    ) {
      this.teach('laser-link.pointing');
    }
  }

  /** Recomputes the values the view reads every frame. */
  private refreshView(): void {
    const state = this.state;
    const pass = state.pass;
    const now = state.passTime;
    state.receiverX = receiverX(pass, now);
    state.pointingOffset = pointingOffset(pass, now);
    state.firePosition = state.aim + state.pointingOffset;
    state.fileFraction = state.data / pass.fileUnits;
    state.progress = (state.filesDone + state.fileFraction) / CONFIG.stages.length;
  }

  // -------------------------------------------------------------------------
  // Pulses
  // -------------------------------------------------------------------------

  /** The spacecraft fires one pulse to where it is really pointing. */
  private fire(firedAt: number): void {
    const state = this.state;
    const ring = state.pulses;
    state.nextPulse += 1;
    // Cannot happen (the ring is sized for the longest light-time), but a full ring
    // must never overwrite a pulse that is still in flight.
    if (ring.count >= ring.capacity) return;

    const x = state.aim + pointingOffset(state.pass, firedAt);
    const slot = ring.slots[(ring.head + ring.count) % ring.capacity] as PulseInFlight;
    slot.x = x;
    slot.firedAt = firedAt;
    ring.count += 1;
    state.stats.pulsesFired += 1;

    const fired = this.firedPool.take(this.stamp);
    fired.x = x;
    this.events.push(fired);
  }

  /**
   * A pulse arrives at position x. It is received when the receiver's centre is
   * within the half-width at this very moment and no cloud is in the way.
   */
  private arrive(x: number, arrival: number): void {
    const state = this.state;
    const pass = state.pass;
    const offset = x - receiverX(pass, arrival);
    const onTarget = Math.abs(offset) <= pass.halfWidth;

    if (!onTarget || isClouded(pass, arrival)) {
      const missed = this.missedPool.take(this.stamp);
      missed.x = x;
      missed.offset = offset;
      missed.cause = onTarget ? 'cloud' : 'off-target';
      missed.trailing = false;
      this.events.push(missed);
      if (onTarget) {
        state.stats.pulsesClouded += 1;
        return;
      }
      state.stats.pulsesOffTarget += 1;
      // A pulse that lands behind the moving receiver was aimed at where the receiver
      // WAS. A run of those is the moment to explain "aim ahead"
      // (fact: dsoc-aim-where-receiver-will-be).
      missed.trailing = offset * receiverVelocity(pass, arrival) < 0;
      state.trailingMisses = missed.trailing ? state.trailingMisses + 1 : 0;
      if (state.trailingMisses >= CONFIG.teach.trailingMisses) this.teach('laser-link.point-ahead');
      return;
    }

    // Received: the hit strengthens the lock first and then delivers its data.
    // (Many small steps never add up to exactly 1, hence the tiny allowance.)
    state.trailingMisses = 0;
    const raised = state.lock + this.lockStep;
    state.lock = raised >= 1 - LEVEL_EPSILON ? 1 : raised;
    state.lastHitAt = arrival;
    state.receiving = true;
    const gained = pass.unitsPerPulse * (1 + state.lock);
    state.data = Math.min(pass.fileUnits, state.data + gained);
    state.stats.pulsesReceived += 1;

    const received = this.receivedPool.take(this.stamp);
    received.x = x;
    received.offset = offset;
    received.data = gained;
    received.lock = state.lock;
    this.events.push(received);

    // Real background: DSOC's "first light" on Nov. 14, 2023 (fact: dsoc-first-light-nov-2023).
    if (state.stage === 0) this.teach('laser-link.first-light');

    if (!state.locked && state.lock >= 1) {
      state.locked = true;
      state.stats.locksGained += 1;
      this.events.push(this.lockGainedPool.take(this.stamp));
      // Real background: the spacecraft locked on to a beacon from Table Mountain and
      // the Hale Telescope caught its light (fact: dsoc-ground-hardware).
      if (state.stage >= 1) this.teach('laser-link.ground-stations');
    }

    while (state.quarter < 3 && state.data >= (pass.fileUnits * (state.quarter + 1)) / 4) {
      state.quarter += 1;
      const progress = this.fileProgressPool.take(this.stamp);
      progress.quarter = state.quarter as 1 | 2 | 3;
      this.events.push(progress);
      // Halfway through a file is a calm moment for an explanation. The topics that
      // normally wait for a special moment (a run of misses, a full lock, a visible
      // drift) are raised here at the latest, so a complete session shows them all.
      if (state.quarter === 2) {
        if (state.stage === 0) this.teach('laser-link.point-ahead');
        // Real background: lasers carry far more data than radio (fact: dsoc-laser-vs-radio).
        if (state.stage === 1) this.teach('laser-link.laser-vs-radio');
        if (state.stage === 2) this.teach('laser-link.pointing');
      } else if (state.quarter === 3 && state.stage === 1) {
        this.teach('laser-link.ground-stations');
      }
    }

    if (state.data >= pass.fileUnits - DATA_EPSILON) this.completeFile(arrival);
  }

  // -------------------------------------------------------------------------
  // Clouds
  // -------------------------------------------------------------------------

  private updateClouds(now: number): void {
    const state = this.state;
    const clouds = state.pass.clouds;
    const status = state.cloud;
    while (status.index < clouds.length) {
      const cloud = clouds[status.index] as CloudInterval;
      if (!status.warned && now >= cloud.start - CONFIG.clouds.warnSeconds - TIME_EPSILON) {
        status.warned = true;
        const warning = this.cloudWarningPool.take(this.stamp);
        warning.startsIn = Math.max(0, cloud.start - now);
        warning.duration = cloud.end - cloud.start;
        this.events.push(warning);
        // Real background: laser links need fairly clear skies (fact: dsoc-laser-vs-radio).
        this.teach('laser-link.clouds');
      }
      if (!status.active && now >= cloud.start - TIME_EPSILON) {
        status.active = true;
        const started = this.cloudStartPool.take(this.stamp);
        started.duration = cloud.end - cloud.start;
        this.events.push(started);
      }
      if (!status.active || now < cloud.end - TIME_EPSILON) return;
      status.active = false;
      status.warned = false;
      status.index += 1;
      this.events.push(this.cloudEndPool.take(this.stamp));
    }
  }

  // -------------------------------------------------------------------------
  // Passes, files and the end of the session
  // -------------------------------------------------------------------------

  /** The file is complete: bank the remaining seconds, score it and move on. */
  private completeFile(arrival: number): void {
    const state = this.state;
    const pass = state.pass;
    const rules = CONFIG.score;
    const banked = Math.max(0, pass.duration - arrival);
    const averageLock = arrival > 0 ? clamp(state.lockSeconds / arrival, 0, 1) : 0;
    const points =
      rules.perFile +
      Math.round(rules.perBankedSecond * banked) +
      Math.round(rules.lockBonus * averageLock);

    const record = state.files[state.stage] as FileRecord;
    record.complete = true;
    record.seconds = arrival;
    record.bankedSeconds = banked;
    record.averageLock = averageLock;
    record.points = points;

    state.data = pass.fileUnits;
    state.filesDone += 1;
    state.bankedSeconds += banked;
    state.score += points;
    state.passesLeft -= 1;

    const complete = this.fileCompletePool.take(this.stamp);
    complete.stage = state.stage;
    complete.bankedSeconds = banked;
    complete.averageLock = averageLock;
    complete.points = points;
    this.events.push(complete);

    if (state.filesDone >= CONFIG.stages.length) {
      this.finish(
        'success',
        state.passesLeft === CONFIG.session.passes - CONFIG.stages.length
          ? 'flawless'
          : 'all-files',
      );
      return;
    }
    // Files are still missing: without a pass left the session is lost, even though
    // this pass was a success.
    if (state.passesLeft <= 0) {
      this.finish('failure', 'passes-exhausted');
      return;
    }
    state.stage += 1;
    state.attempt = 1;
    this.beginPass();
  }

  /** The pass ran out of time: it is used up and the partial download is discarded. */
  private failPass(): void {
    const state = this.state;
    state.passesLeft -= 1;
    state.stats.passesFailed += 1;

    const failed = this.passFailedPool.take(this.stamp);
    failed.stage = state.stage;
    failed.fraction = state.data / state.pass.fileUnits;
    failed.passesLeft = state.passesLeft;
    this.events.push(failed);

    state.data = 0;
    if (state.passesLeft <= 0) {
      this.finish('failure', 'passes-exhausted');
      return;
    }
    state.attempt += 1;
    this.beginPass();
  }

  /** Plans the next pass (new seeded motion) and starts its lead-in. */
  private beginPass(): void {
    const state = this.state;
    state.passNumber += 1;
    planPass(state.pass, state.seed, state.passNumber, state.stage, state.relaxed);
    (state.files[state.stage] as FileRecord).attempts = state.attempt;

    state.phase = 'acquire';
    state.passTime = -CONFIG.pass.leadInSeconds;
    state.data = 0;
    state.lock = 0;
    state.locked = false;
    state.receiving = false;
    state.lastHitAt = 0;
    state.lockSeconds = 0;
    state.nextPulse = 0;
    state.quarter = 0;
    state.timeWarned = false;
    state.trailingMisses = 0;
    state.cloud.index = 0;
    state.cloud.warned = false;
    state.cloud.active = false;
    state.pulses.head = 0;
    state.pulses.count = 0;

    this.refreshView();
    this.announcePass();
  }

  /** Sends the events that introduce the pass in state.pass. */
  private announcePass(): void {
    const state = this.state;
    const intro = this.stageIntroPool.take(this.stamp);
    intro.stage = state.stage;
    intro.passNumber = state.passNumber;
    intro.attempt = state.attempt;
    intro.passesLeft = state.passesLeft;
    this.events.push(intro);

    if (state.passesLeft === 1) this.events.push(this.lastPassPool.take(this.stamp));
    // Every new stage is a real milestone of the demonstration.
    // Stage 2: the cat video of Dec. 11, 2023 (fact: dsoc-cat-video-dec-2023).
    if (state.stage === 1) this.teach('laser-link.cat-video');
    // Stage 3: 140 million miles away the link was much slower
    // (facts: dsoc-april-2024-140-million-miles, dsoc-data-rate-falls-with-distance).
    if (state.stage === 2) this.teach('laser-link.distance');
    // Stage 4: the distance record of Dec. 3, 2024 (fact: dsoc-farthest-records-2024).
    if (state.stage === 3) this.teach('laser-link.record-distance');
  }

  private finish(result: 'success' | 'failure', reason: OutcomeReason): void {
    const state = this.state;
    state.phase = 'over';
    state.result = result;
    state.reasonId = reason;
    state.lock = 0;
    state.locked = false;
    state.receiving = false;
    state.cloud.warned = false;
    state.cloud.active = false;
    state.pulses.head = 0;
    state.pulses.count = 0;
    // After a success the last file stays complete on screen; after a failure the
    // partial download has already been discarded.
    state.fileFraction = state.data / state.pass.fileUnits;
    state.progress = state.filesDone / CONFIG.stages.length;
    if (result === 'success') state.score += CONFIG.score.perUnusedPass * state.passesLeft;

    const over = this.sessionOverPool.take(this.stamp);
    over.result = result;
    over.reason = reason;
    over.score = state.score;
    this.events.push(over);
    // Real background: how the demonstration ended in 2025 (fact: dsoc-conclusion-sept-2025).
    if (result === 'success') this.teach('laser-link.demo-complete');
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  private clearEvents(): void {
    // pop() keeps the array's storage; `length = 0` would throw it away in some
    // browsers and make the next push() create a new one.
    const events = this.events;
    while (events.length > 0) events.pop();
    this.stamp += 1;
  }

  private reject(reason: RejectReason): void {
    const rejected = this.rejectedPool.take(this.stamp);
    rejected.reason = reason;
    this.events.push(rejected);
  }

  /** Raises a teaching topic unless this session has raised it before. */
  private teach(topic: TeachTopic): void {
    const taught = this.state.taught;
    if (taught[topic]) return;
    taught[topic] = true;
    const event = this.teachPool.take(this.stamp);
    event.topic = topic;
    this.events.push(event);
  }
}
