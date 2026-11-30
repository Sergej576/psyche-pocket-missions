/**
 * GRAVITY ASSIST: the rules of the game as a pure simulation.
 *
 * Five flybys of Mars. In each one the player nudges the spacecraft sideways with
 * a very gentle engine so that it passes BEHIND the moving planet at the right
 * height, and Mars's gravity then swings it to a higher speed around the Sun for
 * free. This file knows nothing about screens, sound or clocks: it only turns
 * (state, input, dt) into the next state plus a list of events. That is what makes
 * the rules repeatable (same seed and same inputs give the same game, SNFR-08) and
 * lets the bots in bots.ts prove the game is winnable before anything is drawn.
 *
 * COORDINATES. Mars sits at (0, 0) and does not move (fine for the few hours of
 * an encounter). x points right and y points DOWN, like the screen, in km. The
 * spacecraft starts near the bottom and flies up (vy is negative). "Left" and
 * "right" are the player's left and right.
 *
 * AIM. The one number that decides a flyby is the AIM OFFSET: how far from Mars's
 * centre the spacecraft would pass if gravity did not bend its path (navigators
 * call it the impact parameter). Here it is signed: positive means "passes behind
 * Mars" (the trailing side), negative "passes in front". Everything the player is
 * shown (altitude, turn, boost, stars) follows from the aim offset and the speed.
 *
 * WHAT IS REAL AND WHAT IS NOT. The gravity is real (Mars's mass and size, real
 * km and km/s), and so are the speed, altitude and boost of stage 5. Three things
 * are simplified so that a flyby fits into half a minute of play:
 *  - The engine is about 2,200 times stronger than the real one and time is
 *    compressed (CONFIG.thrust, CONFIG.timeScale). The real team needed a
 *    correction months ahead; here the last 200,000 km stand in for those months.
 *  - The engine pushes ACROSS the direction of flight, to the player's left or
 *    right. It only turns the path and never changes the speed, so every bit of
 *    speed gained comes from Mars.
 *  - Mars's direction of travel is taken at the fixed angle `alpha` from the
 *    spacecraft's ACTUAL incoming direction, as if the nudges only moved the aim
 *    point and never turned the approach path. For the real mission that is true
 *    to a fraction of a degree; here the path turns a few degrees, and without
 *    this rule the "best boost" of a stage would depend on how the player got there.
 */

import { clamp, clamp01, DEG_TO_RAD, RAD_TO_DEG } from '@/engine/math';
import { createRng, hashString } from '@/engine/rng';
import { CONFIG, type StageConfig, type StageId } from './config';

// ---------------------------------------------------------------------------
// Constants derived from CONFIG (never changed at run time)
// ---------------------------------------------------------------------------

const MU = CONFIG.mars.gmKm3S2;
const MARS_SPEED = CONFIG.mars.orbitalSpeedKmS;
const ACCEL = CONFIG.thrust.accelKmS2;
const STAGES: readonly StageConfig[] = CONFIG.stages;

/** Kilometres in one mile (exact by definition). */
const KM_PER_MILE = 1.609344;
const SECONDS_PER_HOUR = 3600;

/** Aim offsets smaller than this (km) are treated as "straight at the centre of Mars". */
const HEAD_ON_AIM_KM = 0.01;

/** The largest step the simulation accepts, in seconds. The game always uses 1/60. */
const MAX_STEP_SECONDS = 0.25;

/** Radius of Mars in km. */
export const MARS_RADIUS_KM: number = CONFIG.mars.radiusKm;

/** Distance from Mars's centre (km) below which a pass counts as hitting the atmosphere. */
export const ATMOSPHERE_RADIUS_KM: number = MARS_RADIUS_KM + CONFIG.mars.atmosphereAltitudeKm;

/**
 * The "hands off" distance from Mars's centre in km. Closer than this the
 * engine is locked: so near the planet a gentle push can no longer move the
 * flyby point, so real navigators finish their corrections long before.
 */
export const HANDS_OFF_DISTANCE_KM: number = CONFIG.handsOffRadii * MARS_RADIUS_KM;

/** Distance from Mars's centre (km) at which a finished flyby is judged. */
export const EXIT_DISTANCE_KM: number = CONFIG.exitRadii * MARS_RADIUS_KM;

/** Number of flybys in a session. */
export const STAGE_COUNT: number = STAGES.length;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type { StageId } from './config';

/**
 * What the player wants during one step. Both are "hold" controls: true for as
 * long as the button is down. Holding both cancels out (no thrust, no xenon used).
 */
export interface Input {
  /** Nudge the path to the player's left. */
  thrustLeft: boolean;
  /** Nudge the path to the player's right. */
  thrustRight: boolean;
}

/** Where a flyby attempt is in its life. */
export type Phase =
  /** Flying towards Mars; the engine may be used. */
  | 'approach'
  /** Past the hands-off point: no more thrust, time runs faster. */
  | 'swing-by'
  /** The stage result is on screen; the next approach starts by itself. */
  | 'result'
  /** The session is over (see describeOutcome). */
  | 'done';

/** How a flyby ended. */
export type StageOutcome = 'passed' | 'atmosphere' | 'weak-boost' | 'wrong-side';

/** What a predicted flyby would be worth, from worst to best. */
export type ForecastRating =
  | 'atmosphere'
  | 'wrong-side'
  | 'weak-boost'
  | 'one-star'
  | 'two-stars'
  | 'three-stars';

/** Stable ids of the reasons why a thrust request can be refused. */
export const REJECT_REASONS = ['hands-off', 'no-xenon', 'stage-over', 'session-over'] as const;
/** Why a thrust request was refused. */
export type RejectReason = (typeof REJECT_REASONS)[number];

/**
 * Stable ids of the teaching moments. Every id is raised at most once per
 * session, at the moment described next to it. The texts live in the content
 * layer (src/content/games/gravity-assist.ts) under the same ids.
 */
export const TEACH_TOPICS = [
  /** The engine fires for the first time: small pushes, made early. */
  'gravity-assist.early-nudges',
  /** The first "hands off" point is reached: too late for corrections. */
  'gravity-assist.hands-off',
  /** A flyby is passed for the first time: this is a gravity assist. */
  'gravity-assist.what-is-it',
  /** Stage 2 starts aimed in front of Mars, or a flyby fails on the wrong side. */
  'gravity-assist.pass-behind',
  /** Stage 3 starts with a very rough navigation estimate. */
  'gravity-assist.navigation',
  /** Stage 4 starts with a tiny xenon allowance, or the xenon runs low. */
  'gravity-assist.no-propellant',
  /** A flyby hits the atmosphere, or bends too far because it passed too low. */
  'gravity-assist.too-close',
  /** Stage 5, the real flyby of May 15, 2026, starts. */
  'gravity-assist.real-numbers',
  /** Closest approach of a clean stage 5 flyby: Mars as a dress rehearsal. */
  'gravity-assist.rehearsal',
] as const;
/** Id of a teaching moment. */
export type TeachTopic = (typeof TEACH_TOPICS)[number];

/** Position (km) and velocity (km/s) of the spacecraft relative to Mars. */
export interface ShipKinematics {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

/** The spacecraft as stored in the state. */
export interface ShipState extends ShipKinematics {
  /** Distance from Mars's centre in km. */
  distanceKm: number;
  /** Height above the surface in km. */
  altitudeKm: number;
  /** Speed relative to Mars in km/s. */
  speedKmS: number;
  /** Distance still to fly before closest approach, in km (0 once it is behind). */
  toGoKm: number;
  /** Engine during the last step: -1 pushing left, 1 pushing right, 0 off. */
  thrust: -1 | 0 | 1;
}

/** The numbers a flyby calculation needs to know about a stage. */
export interface FlybyGeometry {
  /** Speed relative to Mars far from the planet, km/s. */
  readonly vInfKmS: number;
  /** Cosine of the angle between Mars's travel direction and the incoming path. */
  readonly cosAlpha: number;
  /** Sine of that angle. */
  readonly sinAlpha: number;
  /** Best possible boost of the stage in km/s (what 100 % means). */
  readonly bestBoostKmS: number;
}

/** One flyby attempt: its random draw and the numbers the HUD needs. */
export interface Stage extends FlybyGeometry {
  /** 1 to 5. */
  number: number;
  id: StageId;
  /** 1 for the first try at this stage, 2 for the first replay, ... */
  attempt: number;
  vInfKmS: number;
  /** Angle between Mars's travel direction and the incoming path, radians. */
  alphaRad: number;
  /** The same in degrees. */
  alphaDeg: number;
  cosAlpha: number;
  sinAlpha: number;
  /**
   * 1 when Mars travels towards the right of the screen, -1 towards the left.
   * "Behind Mars" is the opposite side: the left when this is 1.
   */
  marsSide: 1 | -1;
  /** Distance from Mars at the start, km. */
  startDistanceKm: number;
  /** Aim offset at the start, km (positive = behind Mars). */
  startAimKm: number;
  /** Distance to fly before closest approach at the start, km. */
  startToGoKm: number;
  /** Xenon for this attempt, in hours of thrust. */
  xenonAllowance: number;
  /** Navigation uncertainty at the start: the shown aim is at most this far off, km. */
  navStartHalfWidthKm: number;
  /**
   * HIDDEN from the player and the bots: where inside the uncertainty the shown
   * estimate sits (-1 to 1). The shown aim is the true aim + navBias x half-width.
   */
  navBias: number;
  /** Aim offset with the best boost, km. */
  bestAimKm: number;
  /** Closest-approach altitude with the best boost, km. */
  bestAltitudeKm: number;
  bestBoostKmS: number;
  /** Aim offset the HUD presents as the target (the best one, or the real one in stage 5), km. */
  targetAimKm: number;
  /** Closest-approach altitude of that target, km. */
  targetAltitudeKm: number;
  /** Aiming closer to Mars than this (on either side) ends in the atmosphere, km. */
  atmosphereAimKm: number;
}

/** Everything that follows from one aim offset: the result of a flyby calculation. */
export interface Flyby {
  /** Signed aim offset in km: positive passes behind Mars, negative in front. */
  aimKm: number;
  /** Closest distance from Mars's centre, km. */
  periapsisKm: number;
  /** Closest-approach altitude above the surface, km (negative: would hit the ground). */
  altitudeKm: number;
  /** True when the pass is behind Mars (the trailing side). */
  trailing: boolean;
  /** Angle by which gravity bends the path, radians. */
  turnRad: number;
  /** Speed relative to Mars at closest approach, km/s. */
  periapsisSpeedKmS: number;
  /** Change of speed around the Sun in km/s; negative means slowed down. */
  boostKmS: number;
  /** The same in km/h. */
  boostKmh: number;
  /** The same in mph. */
  boostMph: number;
  /** Boost as a share of the stage's best possible boost (at most 1, negative when slowed down). */
  fraction: number;
  /** True when the pass dips below the atmosphere limit. */
  atmosphere: boolean;
  /** Stars this flyby would earn: 0 (failed) to 3. */
  stars: 0 | 1 | 2 | 3;
  rating: ForecastRating;
}

/** What the player is shown: a flyby forecast and how far off it may still be. */
export interface Estimate extends Flyby {
  /** The true aim offset is within this many km of `aimKm` (the ribbon's half-width). */
  halfWidthKm: number;
  /** Fewest stars any path inside the ribbon would earn (0: the flyby could still fail). */
  worstStars: 0 | 1 | 2 | 3;
  /** True while some path inside the ribbon dips into the atmosphere. */
  atmosphereRisk: boolean;
}

/** The record of one finished flyby attempt. */
export interface StageResult {
  /** 1 to 5. */
  stage: number;
  id: StageId;
  attempt: number;
  outcome: StageOutcome;
  passed: boolean;
  /** 0 to 3. */
  stars: number;
  /** Achieved boost / best possible boost of the stage (at most 1). */
  fraction: number;
  boostKmh: number;
  boostMph: number;
  bestBoostKmh: number;
  /** Closest approach above the surface in km (negative: path led into the ground). */
  altitudeKm: number;
  /** True when the pass was behind Mars. */
  trailing: boolean;
  /** How far gravity bent the path, in degrees. */
  turnDeg: number;
  /** Share of the xenon allowance left over, 0 to 1. */
  xenonLeft: number;
  /** Points earned by this flyby (0 when failed). */
  score: number;
  /** Play seconds from the start of the approach to the judgement. */
  seconds: number;
}

/** One-shot cues that were already given in the current attempt. */
export interface Cues {
  /** The "hands off soon" warning was raised. */
  handsOffSoon: boolean;
  /** 0, or 1 / 2 once corrections cost twice / four times as much as at the start. */
  leverage: number;
  /** 0, or 1 / 2 / 3 once the uncertainty fell to a half / a quarter / nothing. */
  navFix: number;
  /** The "xenon low" warning was raised. */
  xenonLow: boolean;
}

/**
 * The complete game state. Plain data only, so it can be copied, compared,
 * logged and hashed. Everything the rules will do next follows from this object
 * and the inputs.
 */
export interface State {
  /** Session seed (as normalised by createRng). */
  seed: number;
  /** True when the "relaxed pace" setting is on. */
  relaxed: boolean;
  phase: Phase;
  /** Play seconds since the session started. Stops when the session is over. */
  time: number;
  /** Play seconds since the current attempt started. */
  stageTime: number;
  /** Play seconds since the current phase started. */
  phaseTime: number;
  /** Simulated seconds per play second during the approach (depends on `relaxed`). */
  approachTimeScale: number;
  /** Failed flybys still allowed. */
  attemptsLeft: number;
  /** Flybys passed so far, 0 to 5. */
  stagesPassed: number;
  score: number;
  /** Objective completion 0..1: (flybys passed + share of the current approach flown) / 5. */
  progress: number;
  /** Share of the current approach already flown, 0..1. */
  approachFraction: number;
  stage: Stage;
  ship: ShipState;
  /** Xenon left in this attempt, in hours of thrust. */
  xenon: number;
  /** The navigation estimate shown to the player. Bots may use only this, never the true path. */
  estimate: Estimate;
  /** True once the spacecraft has passed its closest point in this attempt. */
  closestReached: boolean;
  /** Closest distance from Mars's centre reached in this attempt, km (0 until then). */
  closestKm: number;
  cues: Cues;
  /** Result of the most recent flyby, or null before the first one ends. */
  lastResult: StageResult | null;
  /** Every finished flyby attempt of the session, in order. */
  history: StageResult[];
  /** Teaching moments already raised. */
  taught: TeachTopic[];
  /** Play seconds the engine has fired in this session. */
  thrustSeconds: number;
  /** Hours of thrust used in this session. */
  xenonUsed: number;
  /** 'success' or 'failure' once the session is over, else null. */
  result: 'success' | 'failure' | null;
  /** Why the session ended (key for the outcome texts), else null. */
  reasonId: 'default' | 'attempts-exhausted' | null;
}

/**
 * Everything that can happen during one step, for sound, animation, the HUD and
 * teaching. The list returned by step() is reused: read it at once, do not keep it.
 */
export type Event =
  /** A new approach begins (also after a failed flyby, with a fresh start). */
  | { type: 'stage-start'; stage: number; id: StageId; attempt: number }
  /** The engine started pushing (-1 left, 1 right). */
  | { type: 'thrust-start'; direction: -1 | 1 }
  | { type: 'thrust-stop' }
  /** Warning: only `fraction` of the allowance is left. */
  | { type: 'xenon-low'; fraction: number }
  | { type: 'xenon-empty' }
  /** The shown forecast moved into another rating (warning or opportunity). */
  | { type: 'forecast'; rating: ForecastRating; previous: ForecastRating }
  /** Warning (true) or all-clear (false): the uncertainty ribbon touches the atmosphere. */
  | { type: 'ribbon-risk'; atmosphere: boolean }
  /** Milestone: the uncertainty fell to a half (1), a quarter (2) or nothing (3). */
  | { type: 'nav-fix'; level: 1 | 2 | 3; halfWidthKm: number }
  /** Warning: the same correction now costs 2 or 4 times as much xenon as at the start. */
  | { type: 'leverage'; costFactor: 2 | 4 }
  /** Warning: the hands-off point is `seconds` play seconds away. */
  | { type: 'hands-off-soon'; seconds: number }
  /** Phase change: thrust is locked and time runs faster from now on. */
  | { type: 'hands-off' }
  /** Milestone: the closest point of the flyby. */
  | { type: 'closest-approach'; altitudeKm: number; speedKmS: number; trailing: boolean }
  /** The spacecraft dipped into the atmosphere: the flyby is lost. */
  | { type: 'atmosphere-entry' }
  /** A flyby was judged. */
  | { type: 'stage-result'; result: StageResult }
  | { type: 'attempt-lost'; attemptsLeft: number }
  /** The session is over. */
  | {
      type: 'session-end';
      result: 'success' | 'failure';
      reasonId: 'default' | 'attempts-exhausted';
      score: number;
    }
  /** A good moment for a short real-world explanation. */
  | { type: 'teach'; topic: TeachTopic }
  /** A thrust request was refused; nothing changed. Raised once per hold, not every step. */
  | { type: 'rejected'; reason: RejectReason };

/** The same union under a name that does not clash with the browser's own `Event` type. */
export type GravityAssistEvent = Event;

/** The best a stage allows. */
export interface BestBoost {
  boostKmS: number;
  boostKmh: number;
  boostMph: number;
  /** Closest-approach altitude that gives it, km. */
  altitudeKm: number;
  /** Aim offset that gives it, km (behind Mars). */
  aimKm: number;
  /** How far the path is bent there, radians (equal to the stage's alpha). */
  turnRad: number;
}

/**
 * Where the star bands lie, as aim offsets in km behind Mars, for drawing the
 * target corridor. "Near" edges are towards the planet. A near edge equal to
 * `atmosphereKm` means the band reaches down to the atmosphere limit.
 */
export interface AimBands {
  /** Aiming closer than this (on either side of Mars) hits the atmosphere. */
  atmosphereKm: number;
  /** The aim offset with the best boost. */
  bestKm: number;
  threeStarsNearKm: number;
  threeStarsFarKm: number;
  twoStarsNearKm: number;
  twoStarsFarKm: number;
  oneStarNearKm: number;
  oneStarFarKm: number;
}

/** What describeOutcome() reports about a finished session. */
export interface Outcome {
  result: 'success' | 'failure';
  /** Key for the outcome texts. */
  reasonId: 'default' | 'attempts-exhausted';
  score: number;
  medal: 'bronze' | 'silver' | 'gold' | null;
  /** Play seconds the session lasted. */
  seconds: number;
  /** Objective completion at the end, 0..1. */
  progress: number;
  stagesPassed: number;
  attemptsLeft: number;
  /** Stars collected over all passed flybys (15 at most). */
  stars: number;
  /** Flyby attempts flown, including failed ones. */
  flybys: number;
  /** Average share of the xenon allowance left over in the passed flybys, 0..1. */
  xenonSaved: number;
  /** The passed stage-5 flyby (to compare with the real +1,000 mph), or null. */
  flightDay: StageResult | null;
  /** The most recent flyby, passed or failed (null when none was finished). */
  lastFlyby: StageResult | null;
  /** How the last failed flyby ended, or null when none failed. */
  lastFailure: StageOutcome | null;
}

// ---------------------------------------------------------------------------
// Unit conversions
// ---------------------------------------------------------------------------

/** Kilometres to miles. */
export function kmToMiles(km: number): number {
  return km / KM_PER_MILE;
}

/** Miles to kilometres. */
export function milesToKm(miles: number): number {
  return miles * KM_PER_MILE;
}

/** km/s to km/h. */
export function kmPerSecondToKmPerHour(kmPerSecond: number): number {
  return kmPerSecond * SECONDS_PER_HOUR;
}

/** km/s to miles per hour. */
export function kmPerSecondToMph(kmPerSecond: number): number {
  return (kmPerSecond * SECONDS_PER_HOUR) / KM_PER_MILE;
}

/** km/h to miles per hour. */
export function kmPerHourToMph(kmPerHour: number): number {
  return kmPerHour / KM_PER_MILE;
}

/** Height above the surface (km) for a distance from Mars's centre (km). */
export function altitudeKm(distanceFromCentreKm: number): number {
  return distanceFromCentreKm - MARS_RADIUS_KM;
}

// ---------------------------------------------------------------------------
// Arithmetic that is the same in every browser
// ---------------------------------------------------------------------------
//
// Math.sin(), Math.cos(), Math.atan2() and their relatives are only specified
// "approximately": two browsers may differ in the last digit. For drawing that
// does not matter, but the RULES must give the same game on every device, digit
// for digit, or a replay (and the state fingerprint the tests use) made in one
// browser would not match another. Everything the rules compute therefore uses
// only +, -, x, / and Math.sqrt(), which are exact everywhere, plus the small
// functions below. sim.test.ts checks that a whole session never calls one of
// the unsafe Math functions; only the helpers that draw paths and bands do.

/**
 * Sine (or cosine) of an angle of up to about 2 radians, good to 15 digits.
 * Works on an eighth of the angle, where a short power series is exact enough,
 * and doubles the angle three times.
 */
function sineOrCosine(angle: number, wantCosine: boolean): number {
  const x = angle / 8;
  const x2 = x * x;
  let sin =
    x * (1 - (x2 / 6) * (1 - (x2 / 20) * (1 - (x2 / 42) * (1 - (x2 / 72) * (1 - x2 / 110)))));
  let cos =
    1 -
    (x2 / 2) *
      (1 - (x2 / 12) * (1 - (x2 / 30) * (1 - (x2 / 56) * (1 - (x2 / 90) * (1 - x2 / 132)))));
  for (let i = 0; i < 3; i++) {
    const doubled = 2 * sin * cos;
    cos = 1 - 2 * sin * sin;
    sin = doubled;
  }
  return wantCosine ? cos : sin;
}

/** Sine of an angle in radians (see sineOrCosine). */
function sinOf(angle: number): number {
  return sineOrCosine(angle, false);
}

/** Cosine of an angle in radians (see sineOrCosine). */
function cosOf(angle: number): number {
  return sineOrCosine(angle, true);
}

/**
 * Arc tangent of a ratio that is not negative, in radians, good to 15 digits.
 * Uses atan(t) = pi/2 - atan(1/t) to get below 1, halves the angle twice with
 * atan(t) = 2 atan(t / (1 + sqrt(1 + t^2))) and then sums a short power series.
 */
function arcTangent(ratio: number): number {
  const flipped = ratio > 1;
  let t = flipped ? 1 / ratio : ratio;
  t = t / (1 + Math.sqrt(1 + t * t));
  t = t / (1 + Math.sqrt(1 + t * t));
  const t2 = t * t;
  // t - t^3/3 + t^5/5 - ... up to t^21, from the inside out.
  let sum = 0;
  for (let n = 21; n >= 1; n -= 2) sum = 1 / n - t2 * sum;
  const angle = 4 * t * sum;
  return flipped ? Math.PI / 2 - angle : angle;
}

// ---------------------------------------------------------------------------
// Flyby formulas (two-body motion around Mars)
// ---------------------------------------------------------------------------

/**
 * Closest distance from Mars's centre (km) for an aim offset (km) and a speed far
 * from Mars (km/s). Gravity pulls the path inwards, so this is always less than
 * the aim offset: the slower the spacecraft, the stronger the "focusing".
 */
export function periapsisForAim(vInfKmS: number, aimKm: number): number {
  const m = MU / (vInfKmS * vInfKmS);
  const b = Math.abs(aimKm);
  // Same as sqrt(b^2 + m^2) - m, written so that small aims keep their precision.
  return (b * b) / (Math.sqrt(b * b + m * m) + m);
}

/** The opposite of periapsisForAim(): the aim offset (km, positive) that gives a closest distance. */
export function aimForPeriapsis(vInfKmS: number, periapsisKm: number): number {
  const m = MU / (vInfKmS * vInfKmS);
  return Math.sqrt(periapsisKm * periapsisKm + 2 * m * periapsisKm);
}

/** Angle (radians) by which Mars bends a path with this aim offset. Closer and slower bends more. */
export function turnForAim(vInfKmS: number, aimKm: number): number {
  const b = Math.abs(aimKm);
  // Straight at the centre: the path would come back the way it came.
  return b > 0 ? 2 * arcTangent(MU / (vInfKmS * vInfKmS) / b) : Math.PI;
}

/** The aim offset (km, positive) whose path is bent by `turnRad`. */
export function aimForTurn(vInfKmS: number, turnRad: number): number {
  // 1 / tan(turn / 2) = (1 + cos turn) / sin turn
  return ((MU / (vInfKmS * vInfKmS)) * (1 + cosOf(turnRad))) / sinOf(turnRad);
}

/**
 * Change of speed around the Sun (km/s) from a flyby.
 *
 * Seen from Mars the spacecraft leaves exactly as fast as it came; gravity only
 * turns its direction by `turnRad`. Around the Sun the speed is |v + V|, where V
 * is Mars's own velocity. Passing BEHIND Mars turns v towards V, so the sum gets
 * longer: free speed. Passing in front turns v away from V and costs speed.
 */
export function boostKmS(
  vInfKmS: number,
  alphaRad: number,
  turnRad: number,
  trailing: boolean,
): number {
  const base = vInfKmS * vInfKmS + MARS_SPEED * MARS_SPEED;
  const cross = 2 * vInfKmS * MARS_SPEED;
  const after = cosOf(trailing ? alphaRad - turnRad : alphaRad + turnRad);
  return Math.sqrt(base + cross * after) - Math.sqrt(base + cross * cosOf(alphaRad));
}

/** The largest turn (radians) a path can take without touching the atmosphere. */
function maxSafeTurn(vInfKmS: number): number {
  return turnForAim(vInfKmS, aimForPeriapsis(vInfKmS, ATMOSPHERE_RADIUS_KM));
}

/**
 * The best possible boost of a stage and where it is found.
 *
 * The gain is largest when Mars bends the path by exactly `alpha`, so that the
 * spacecraft leaves along Mars's own direction of travel. Passing closer bends it
 * too far and the gain falls again. (Should alpha ever exceed what a safe pass can
 * bend, the best is the lowest pass that still clears the atmosphere.)
 */
export function bestBoostFor(stage: {
  readonly vInfKmS: number;
  readonly alphaRad: number;
}): BestBoost {
  const turn = Math.min(stage.alphaRad, maxSafeTurn(stage.vInfKmS));
  const aim = aimForTurn(stage.vInfKmS, turn);
  const boost = boostKmS(stage.vInfKmS, stage.alphaRad, turn, true);
  return {
    boostKmS: boost,
    boostKmh: kmPerSecondToKmPerHour(boost),
    boostMph: kmPerSecondToMph(boost),
    altitudeKm: periapsisForAim(stage.vInfKmS, aim) - MARS_RADIUS_KM,
    aimKm: aim,
    turnRad: turn,
  };
}

/**
 * Builds the numbers a flyby calculation needs from a speed (km/s) and an angle
 * (degrees). The game stores them in `state.stage`; this is for the view and for
 * tests that want to try other values.
 */
export function flybyGeometry(vInfKmS: number, alphaDeg: number): FlybyGeometry {
  const alphaRad = alphaDeg * DEG_TO_RAD;
  return {
    vInfKmS,
    cosAlpha: cosOf(alphaRad),
    sinAlpha: sinOf(alphaRad),
    bestBoostKmS: bestBoostFor({ vInfKmS, alphaRad }).boostKmS,
  };
}

/** Stars for a share of the best boost: the thresholds of CONFIG.stars. */
export function starsForFraction(fraction: number): 0 | 1 | 2 | 3 {
  if (fraction >= CONFIG.stars.three) return 3;
  if (fraction >= CONFIG.stars.two) return 2;
  if (fraction >= CONFIG.stars.one) return 1;
  return 0;
}

/** An empty Flyby record to pass as `out` (create it once, reuse it every frame). */
export function createFlyby(): Flyby {
  return {
    aimKm: 0,
    periapsisKm: 0,
    altitudeKm: 0,
    trailing: false,
    turnRad: 0,
    periapsisSpeedKmS: 0,
    boostKmS: 0,
    boostKmh: 0,
    boostMph: 0,
    fraction: 0,
    atmosphere: false,
    stars: 0,
    rating: 'atmosphere',
  };
}

/** An empty Estimate record to pass as `out`. */
export function createEstimate(): Estimate {
  return { ...createFlyby(), halfWidthKm: 0, worstStars: 0, atmosphereRisk: false };
}

/**
 * Boost in km/s for an aim offset (km, positive = behind Mars), using only square
 * roots: tan(turn / 2) = m / |aim| gives the cosine and sine of the turn directly.
 */
function boostForAim(geometry: FlybyGeometry, aimKm: number, vInfKmS: number): number {
  const m = MU / (vInfKmS * vInfKmS);
  const sum = aimKm * aimKm + m * m;
  const cosTurn = (aimKm * aimKm - m * m) / sum;
  // Carries the sign of the aim: behind Mars the path turns towards Mars's travel direction.
  const sinTurn = (2 * aimKm * m) / sum;
  // Cosine of the angle between the outgoing path and Mars's direction of travel.
  const cosAfter = geometry.cosAlpha * cosTurn + geometry.sinAlpha * sinTurn;
  const base = vInfKmS * vInfKmS + MARS_SPEED * MARS_SPEED;
  const cross = 2 * vInfKmS * MARS_SPEED;
  return Math.sqrt(base + cross * cosAfter) - Math.sqrt(base + cross * geometry.cosAlpha);
}

/**
 * The complete flyby that belongs to an aim offset (km, positive = behind Mars):
 * altitude, turn, boost and rating. Writes into `out` and returns it; nothing is
 * created when `out` is given.
 *
 * `vInfKmS` is the speed far from Mars; it defaults to the stage's value and only
 * differs from it by rounding.
 */
export function flybyForAim(
  geometry: FlybyGeometry,
  aimKm: number,
  out: Flyby = createFlyby(),
  vInfKmS: number = geometry.vInfKmS,
): Flyby {
  const m = MU / (vInfKmS * vInfKmS);
  const b = Math.abs(aimKm);
  const sum = b * b + m * m;
  // Same as sqrt(b^2 + m^2) - m, written so that small aims keep their precision.
  const periapsis = (b * b) / (Math.sqrt(sum) + m);
  const boost = boostForAim(geometry, aimKm, vInfKmS);
  const fraction = Math.min(1, boost / geometry.bestBoostKmS);
  const atmosphere = periapsis < ATMOSPHERE_RADIUS_KM;
  const stars = atmosphere ? 0 : starsForFraction(fraction);
  const trailing = aimKm > 0;

  out.aimKm = aimKm;
  out.periapsisKm = periapsis;
  out.altitudeKm = periapsis - MARS_RADIUS_KM;
  out.trailing = trailing;
  out.turnRad = b > 0 ? 2 * arcTangent(m / b) : Math.PI;
  // Never report a speed for a point inside the planet.
  out.periapsisSpeedKmS = Math.sqrt(
    vInfKmS * vInfKmS + (2 * MU) / Math.max(periapsis, MARS_RADIUS_KM),
  );
  out.boostKmS = boost;
  out.boostKmh = boost * SECONDS_PER_HOUR;
  out.boostMph = (boost * SECONDS_PER_HOUR) / KM_PER_MILE;
  out.fraction = fraction;
  out.atmosphere = atmosphere;
  out.stars = stars;
  if (atmosphere) out.rating = 'atmosphere';
  else if (stars === 3) out.rating = 'three-stars';
  else if (stars === 2) out.rating = 'two-stars';
  else if (stars === 1) out.rating = 'one-star';
  else out.rating = trailing ? 'weak-boost' : 'wrong-side';
  return out;
}

/**
 * Speed the spacecraft keeps far from Mars (km/s), from its current position and
 * velocity. Gravity trades height for speed on the way in and takes it back on
 * the way out, so this number stays the same during a flyby, and the steering
 * engine (which only turns the path) does not change it either.
 */
export function excessSpeedKmS(ship: Readonly<ShipKinematics>): number {
  const r = Math.sqrt(ship.x * ship.x + ship.y * ship.y);
  const energyTwice = ship.vx * ship.vx + ship.vy * ship.vy - (2 * MU) / r;
  // A captured orbit cannot happen in this game; the floor only keeps NaN out.
  return Math.sqrt(Math.max(energyTwice, 1e-9));
}

/**
 * The TRUE aim offset of the spacecraft right now, in km (positive = behind
 * Mars), from its angular momentum. The player never sees this directly: see
 * displayedEstimate().
 */
export function trueAimKm(ship: Readonly<ShipKinematics>, marsSide: 1 | -1): number {
  const angularMomentum = ship.x * ship.vy - ship.y * ship.vx;
  return (marsSide * angularMomentum) / excessSpeedKmS(ship);
}

/**
 * The flyby the spacecraft will really fly if the engine stays off from now on,
 * worked out exactly from the two-body equations (no stepping). This is the
 * truth; the player is shown displayedEstimate() instead.
 */
export function predictFlyby(state: Readonly<State>, out: Flyby = createFlyby()): Flyby {
  const vInf = excessSpeedKmS(state.ship);
  const angularMomentum = state.ship.x * state.ship.vy - state.ship.y * state.ship.vx;
  const aim = (state.stage.marsSide * angularMomentum) / vInf;
  return flybyForAim(state.stage, aim, out, vInf);
}

/**
 * How far off the shown estimate may be right now, in km of aim offset.
 *
 * A small error in the measured direction of flight grows with the distance still
 * to fly, so the uncertainty shrinks as the spacecraft closes in, and it is gone
 * at the hands-off distance. Real navigators see the same thing: every day of
 * radio tracking narrows their estimate.
 */
export function navHalfWidthKm(state: Readonly<State>): number {
  const span = state.stage.startToGoKm - HANDS_OFF_DISTANCE_KM;
  if (!(span > 0)) return 0;
  const left = clamp01((state.ship.toGoKm - HANDS_OFF_DISTANCE_KM) / span);
  const exponent = CONFIG.nav.shrinkExponent;
  // (Any exponent other than 1 needs a power function, which is not the same in every browser.)
  const shape = exponent === 1 ? left : left ** exponent;
  return state.stage.navStartHalfWidthKm * shape;
}

/**
 * What the player is shown: the true prediction shifted by the navigation error
 * (a fixed, hidden bias of this attempt times the current uncertainty), together
 * with that uncertainty. The true aim always lies within `halfWidthKm` of the
 * shown one, so `worstStars` and `atmosphereRisk` say what the flyby could still
 * turn out to be. Bots and the HUD use this, never predictFlyby().
 */
export function displayedEstimate(
  state: Readonly<State>,
  out: Estimate = createEstimate(),
): Estimate {
  const stage = state.stage;
  const vInf = excessSpeedKmS(state.ship);
  const angularMomentum = state.ship.x * state.ship.vy - state.ship.y * state.ship.vx;
  const aim = (stage.marsSide * angularMomentum) / vInf;
  const halfWidth = navHalfWidthKm(state);
  const shown = aim + stage.navBias * halfWidth;
  flybyForAim(stage, shown, out, vInf);
  out.halfWidthKm = halfWidth;

  // The ribbon runs from `low` to `high`. Between the two atmosphere aims lies the planet.
  const low = shown - halfWidth;
  const high = shown + halfWidth;
  const limit = stage.atmosphereAimKm;
  out.atmosphereRisk = low < limit && high > -limit;
  if (low < limit) {
    // Part of the ribbon hits the atmosphere or passes in front of Mars.
    out.worstStars = 0;
  } else {
    // Behind Mars the boost rises to the best aim and falls again: the ends are the worst.
    const best = stage.bestBoostKmS;
    const lowStars = starsForFraction(boostForAim(stage, low, vInf) / best);
    const highStars = starsForFraction(boostForAim(stage, high, vInf) / best);
    out.worstStars = lowStars;
    if (highStars < lowStars) out.worstStars = highStars;
  }
  return out;
}

/**
 * The star bands of a stage as aim offsets, for drawing the target corridor.
 * Creates a new object: call it when a stage starts, not every frame. (For
 * drawing only: the rules decide stars with flybyForAim(), never with this.)
 */
export function aimBands(stage: { readonly vInfKmS: number; readonly alphaRad: number }): AimBands {
  const v = stage.vInfKmS;
  const best = bestBoostFor(stage);
  const atmosphereAim = aimForPeriapsis(v, ATMOSPHERE_RADIUS_KM);
  const safeTurn = maxSafeTurn(v);
  const base = v * v + MARS_SPEED * MARS_SPEED;
  const cross = 2 * v * MARS_SPEED;
  const before = Math.sqrt(base + cross * cosOf(stage.alphaRad));

  // Angle between the outgoing path and Mars's travel direction at a share of the best boost.
  const offAngle = (fraction: number): number => {
    const after = before + fraction * best.boostKmS;
    return Math.acos(clamp((after * after - base) / cross, -1, 1));
  };
  // The two aims that give that share: one nearer to Mars than the best aim, one farther out.
  const near = (fraction: number): number => {
    const turn = stage.alphaRad + offAngle(fraction);
    return turn >= safeTurn ? atmosphereAim : aimForTurn(v, turn);
  };
  const far = (fraction: number): number => {
    const turn = stage.alphaRad - offAngle(fraction);
    return turn > 0 ? aimForTurn(v, turn) : Number.POSITIVE_INFINITY;
  };

  return {
    atmosphereKm: atmosphereAim,
    bestKm: best.aimKm,
    threeStarsNearKm: near(CONFIG.stars.three),
    threeStarsFarKm: far(CONFIG.stars.three),
    twoStarsNearKm: near(CONFIG.stars.two),
    twoStarsFarKm: far(CONFIG.stars.two),
    oneStarNearKm: near(CONFIG.stars.one),
    oneStarFarKm: far(CONFIG.stars.one),
  };
}

/**
 * Mars's direction of travel around the Sun as a unit vector in screen
 * orientation (x right, y down), for drawing its motion arrow. The spacecraft
 * comes from the bottom of the screen, so Mars moves up and to one side; "behind
 * Mars" is the other side.
 */
export function marsTravelDirection(
  stage: { readonly cosAlpha: number; readonly sinAlpha: number; readonly marsSide: 1 | -1 },
  out: { x: number; y: number } = { x: 0, y: 0 },
): { x: number; y: number } {
  out.x = stage.marsSide * stage.sinAlpha;
  out.y = -stage.cosAlpha;
  return out;
}

/**
 * How fast the aim offset moves while the engine fires, in km per PLAY second.
 * It is proportional to the distance still to fly: that is the whole lesson of
 * the game. The same push that moves the flyby point by thousands of km early
 * on moves it by almost nothing near Mars. 0 once the engine is locked.
 */
export function aimRateKmPerSecond(state: Readonly<State>): number {
  if (state.phase !== 'approach') return 0;
  return ((ACCEL * state.ship.toGoKm) / state.stage.vInfKmS) * state.approachTimeScale;
}

/**
 * Hours of thrust needed to move the aim offset by `shiftKm`, for a spacecraft
 * that still has `toGoKm` to fly at `speedKmS` (and `vInfKmS` far from Mars).
 * Infinity when not even thrusting all the way would be enough: too late.
 *
 * An estimate that ignores the pull of Mars, good to a few percent. It is why an
 * early nudge is cheap: the cost grows as the distance to go shrinks.
 */
export function thrustHoursForAimShift(
  shiftKm: number,
  toGoKm: number,
  speedKmS: number,
  vInfKmS: number,
): number {
  // While thrusting, the aim moves at ACCEL x toGo / vInf and toGo shrinks at `speed`:
  // shift = (ACCEL / vInf) x (toGo x t - speed x t^2 / 2). Solve for the time t.
  const reach = toGoKm * toGoKm - (2 * Math.abs(shiftKm) * vInfKmS * speedKmS) / ACCEL;
  if (reach < 0) return Number.POSITIVE_INFINITY;
  return (toGoKm - Math.sqrt(reach)) / speedKmS / SECONDS_PER_HOUR;
}

/**
 * Xenon (hours of thrust) it would take to move the aim offset by `shiftKm` if
 * the engine started right now. Infinity when it can no longer be done before
 * the hands-off point. Use it for hints such as "this fix costs 20 % of the tank".
 */
export function xenonForAimShift(state: Readonly<State>, shiftKm: number): number {
  if (state.phase !== 'approach') return Number.POSITIVE_INFINITY;
  const ship = state.ship;
  const hours = thrustHoursForAimShift(shiftKm, ship.toGoKm, ship.speedKmS, state.stage.vInfKmS);
  // The engine locks at the hands-off distance, however much xenon is left.
  const available = (ship.distanceKm - HANDS_OFF_DISTANCE_KM) / ship.speedKmS / SECONDS_PER_HOUR;
  return hours <= available ? hours : Number.POSITIVE_INFINITY;
}

/**
 * How many times stronger the game's engine is than the real one (about 2,200):
 * the game's acceleration divided by the real thrust over the real launch mass.
 * For honest explanations such as "in this game the engine is 2,000 times stronger,
 * so that a correction takes seconds instead of days".
 */
export function thrustExaggeration(): number {
  const realAccelKmS2 = CONFIG.thrust.realThrustNewtons / CONFIG.thrust.realLaunchMassKg / 1000;
  return ACCEL / realAccelKmS2;
}

/** Share of this attempt's xenon allowance that is left, 0 to 1 (for the gauge). */
export function xenonFraction(state: Readonly<State>): number {
  return clamp01(state.xenon / state.stage.xenonAllowance);
}

/**
 * Play seconds until the engine locks (the hands-off distance, or the closest
 * point of a very wide miss, whichever comes first). 0 once it is locked.
 */
export function secondsToHandsOff(state: Readonly<State>): number {
  if (state.phase !== 'approach') return 0;
  const ship = state.ship;
  const km = Math.min(ship.distanceKm - HANDS_OFF_DISTANCE_KM, ship.toGoKm);
  return Math.max(0, km / (ship.speedKmS * state.approachTimeScale));
}

// ---------------------------------------------------------------------------
// Predicted paths for drawing
// ---------------------------------------------------------------------------

/**
 * Writes points of the two-body path through (x, y) with velocity (vx, vy) into
 * `out` as x0, y0, x1, y1, ... and returns the number of points. The path starts
 * at the given position and ends where it leaves the exit distance, or at the
 * ground when it hits Mars.
 */
function sampleConic(
  x: number,
  y: number,
  vx: number,
  vy: number,
  out: number[],
  maxPoints: number,
): number {
  const count = Math.max(2, Math.floor(maxPoints));
  const r = Math.sqrt(x * x + y * y);
  const speedSq = vx * vx + vy * vy;
  const h = x * vy - y * vx;
  const rv = x * vx + y * vy;
  // Eccentricity vector: points from Mars to the closest point of the path.
  const k = speedSq - MU / r;
  const ex = (k * x - rv * vx) / MU;
  const ey = (k * y - rv * vy) / MU;
  const e = Math.sqrt(ex * ex + ey * ey);
  out[0] = x;
  out[1] = y;

  const vInf = Math.sqrt(Math.max(speedSq - (2 * MU) / r, 1e-9));
  if (Math.abs(h) < HEAD_ON_AIM_KM * vInf || !(e > 1)) {
    // Straight at Mars (or not a flyby path at all): a line to the ground.
    if (rv >= 0) return 1;
    out[2] = (x / r) * MARS_RADIUS_KM;
    out[3] = (y / r) * MARS_RADIUS_KM;
    return 2;
  }

  const p = (h * h) / MU;
  const px = ex / e;
  const py = ey / e;
  const sense = h > 0 ? 1 : -1;
  const qx = -sense * py;
  const qy = sense * px;
  // Angle along the path, measured from the closest point (negative before it).
  const start = Math.atan2(x * qx + y * qy, x * px + y * py);
  let end: number;
  if (p / (1 + e) < MARS_RADIUS_KM) {
    // The path hits the ground on the way in.
    end = -Math.acos(clamp((p / MARS_RADIUS_KM - 1) / e, -1, 1));
  } else {
    const cosExit = (p / EXIT_DISTANCE_KM - 1) / e;
    // A pass wider than the exit distance never crosses it: mirror the start instead.
    end = cosExit >= 1 ? Math.abs(start) : Math.acos(Math.max(cosExit, -1));
  }
  if (!(end > start)) return 1;

  for (let i = 1; i < count; i++) {
    const angle = start + ((end - start) * i) / (count - 1);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const radius = p / (1 + e * cos);
    out[i * 2] = radius * (cos * px + sin * qx);
    out[i * 2 + 1] = radius * (cos * py + sin * qy);
  }
  return count;
}

/**
 * Points of the path the spacecraft will REALLY fly with the engine off, for
 * debugging and for the replay after a flyby. Writes x0, y0, x1, y1, ... (km,
 * screen orientation) into `out` and returns the number of points. Pass the same
 * array every frame; nothing is created.
 */
export function samplePredictedPath(state: Readonly<State>, out: number[], maxPoints = 48): number {
  const ship = state.ship;
  return sampleConic(ship.x, ship.y, ship.vx, ship.vy, out, maxPoints);
}

/**
 * Sideways part (km/s, across the line to Mars) of the velocity the spacecraft
 * would need, at its present position, to be heading for the aim offset `aimKm`.
 */
function sidewaysSpeedForAim(state: Readonly<State>, aimKm: number): number {
  const angularMomentum = state.stage.marsSide * aimKm * excessSpeedKmS(state.ship);
  return angularMomentum / state.ship.distanceKm;
}

/**
 * The matching part along the line to Mars (km/s, negative = towards Mars): what
 * is left of the present speed, with the present direction (inbound or outbound).
 */
function radialSpeedForAim(state: Readonly<State>, sideways: number): number {
  const ship = state.ship;
  const speedSq = ship.vx * ship.vx + ship.vy * ship.vy;
  const radial = Math.sqrt(Math.max(speedSq - sideways * sideways, 0));
  return ship.x * ship.vx + ship.y * ship.vy > 0 ? radial : -radial;
}

/**
 * Points of the path the PLAYER is shown: it starts at the spacecraft and passes
 * Mars at the estimated aim offset. With `offsetKm` set to plus and minus
 * `state.estimate.halfWidthKm` it gives the two edges of the uncertainty ribbon.
 * Writes x0, y0, x1, y1, ... into `out` and returns the number of points.
 */
export function sampleDisplayedPath(
  state: Readonly<State>,
  out: number[],
  maxPoints = 48,
  offsetKm = 0,
): number {
  const ship = state.ship;
  // Same position and speed as the spacecraft, but heading for the estimated aim point.
  const sideways = sidewaysSpeedForAim(state, state.estimate.aimKm + offsetKm);
  const radial = radialSpeedForAim(state, sideways);
  const rx = ship.x / ship.distanceKm;
  const ry = ship.y / ship.distanceKm;
  const vx = radial * rx - sideways * ry;
  const vy = radial * ry + sideways * rx;
  return sampleConic(ship.x, ship.y, vx, vy, out, maxPoints);
}

/**
 * Where a path with the aim offset `aimKm` (positive = behind Mars) would make its
 * closest approach, in km from Mars's centre in screen orientation. Use it to
 * place the target marker (`state.stage.targetAimKm`) and the ends of the star
 * bands (aimBands) next to the planet. Writes into `out` and returns it.
 */
export function closestPointForAim(
  state: Readonly<State>,
  aimKm: number,
  out: { x: number; y: number } = { x: 0, y: 0 },
): { x: number; y: number } {
  const ship = state.ship;
  const sideways = sidewaysSpeedForAim(state, aimKm);
  const radial = radialSpeedForAim(state, sideways);
  const r = ship.distanceKm;
  const rx = ship.x / r;
  const ry = ship.y / r;
  const vx = radial * rx - sideways * ry;
  const vy = radial * ry + sideways * rx;
  // Eccentricity vector: points from Mars to the closest point of the path.
  const rv = ship.x * vx + ship.y * vy;
  const k = vx * vx + vy * vy - MU / r;
  const ex = (k * ship.x - rv * vx) / MU;
  const ey = (k * ship.y - rv * vy) / MU;
  const e = Math.sqrt(ex * ex + ey * ey);
  const periapsis = periapsisForAim(excessSpeedKmS(ship), aimKm);
  out.x = e > 0 ? (ex / e) * periapsis : 0;
  out.y = e > 0 ? (ey / e) * periapsis : 0;
  return out;
}

// ---------------------------------------------------------------------------
// Motion
// ---------------------------------------------------------------------------

/**
 * Position and velocity of a spacecraft at `distanceKm` from Mars on its way in,
 * on the exact two-body path that comes straight up the screen at `vInfKmS` and
 * would miss Mars's centre by `aimXKm` to the right (negative: to the left) if
 * there were no gravity. Used to start every approach and by the physics tests.
 */
export function shipOnApproach(
  vInfKmS: number,
  aimXKm: number,
  distanceKm: number,
  out: ShipKinematics = { x: 0, y: 0, vx: 0, vy: 0 },
): ShipKinematics {
  const speedSq = vInfKmS * vInfKmS + (2 * MU) / distanceKm;
  const b = Math.abs(aimXKm);
  if (b < HEAD_ON_AIM_KM) {
    out.x = aimXKm;
    out.y = distanceKm;
    out.vx = 0;
    out.vy = -Math.sqrt(speedSq);
    return out;
  }
  // 1. Where on the circle of radius `distanceKm` the path comes in: from the shape of the
  //    hyperbola (eccentricity e, size p), turned so that far away it points straight up.
  const m = MU / (vInfKmS * vInfKmS);
  const e = Math.sqrt(1 + (b / m) * (b / m));
  const p = (b * b) / m;
  // Sense of rotation around Mars: passing on the left means turning right.
  const sense = aimXKm < 0 ? 1 : -1;
  const c = 1 / e;
  const s = b / m / e;
  // Unit vectors towards the closest point (P) and along the motion there (Q).
  const px = -sense * s;
  const py = -c;
  const qx = sense * c;
  const qy = -s;
  const cos = clamp((p / distanceKm - 1) / e, -1, 1);
  const sin = -Math.sqrt(1 - cos * cos);
  const rx = cos * px + sin * qx;
  const ry = cos * py + sin * qy;
  out.x = distanceKm * rx;
  out.y = distanceKm * ry;
  // 2. The velocity there: its size from the energy, its sideways part from the angular
  //    momentum (aim x speed far away). Built this way both come out exact.
  const sideways = (-aimXKm * vInfKmS) / distanceKm;
  const inward = -Math.sqrt(Math.max(speedSq - sideways * sideways, 0));
  out.vx = inward * rx - sideways * ry;
  out.vy = inward * ry + sideways * rx;
  return out;
}

/**
 * Turns the velocity by the push of the steering engine, keeping the speed
 * exactly: the engine fires across the direction of flight. `impulse` is the
 * sideways change of velocity in km/s, positive towards the player's right.
 */
function steer(ship: ShipKinematics, impulse: number): void {
  const speed = Math.sqrt(ship.vx * ship.vx + ship.vy * ship.vy);
  // A rotation built from tan(angle / 2): exact length, no sin() or cos() needed.
  const t = (impulse / speed) * 0.5;
  const d = 1 + t * t;
  const cos = (1 - t * t) / d;
  const sin = (2 * t) / d;
  const vx = ship.vx;
  const vy = ship.vy;
  ship.vx = vx * cos - vy * sin;
  ship.vy = vx * sin + vy * cos;
}

/**
 * Advances position and velocity by `seconds` of simulated time under Mars's
 * gravity, with the steering engine at `steerAccel` km/s^2 (positive = pushing
 * right, 0 = off).
 *
 * The scheme is "leapfrog" (kick-drift-kick): half a step of velocity change,
 * a full step of position change, the other half of the velocity change. For
 * gravity it keeps the angular momentum exact and the energy error bounded, which
 * is why a few sub-steps are enough for a clean hyperbolic pass (measured in
 * physics.test.ts: closest approach within 0.001 % of the exact solution).
 */
export function advanceShip(ship: ShipKinematics, seconds: number, steerAccel: number): void {
  const half = seconds * 0.5;
  if (steerAccel !== 0) steer(ship, steerAccel * half);
  let r2 = ship.x * ship.x + ship.y * ship.y;
  let pull = (-MU * half) / (r2 * Math.sqrt(r2));
  ship.vx += pull * ship.x;
  ship.vy += pull * ship.y;
  ship.x += ship.vx * seconds;
  ship.y += ship.vy * seconds;
  r2 = ship.x * ship.x + ship.y * ship.y;
  pull = (-MU * half) / (r2 * Math.sqrt(r2));
  ship.vx += pull * ship.x;
  ship.vy += pull * ship.y;
  if (steerAccel !== 0) steer(ship, steerAccel * half);
}

// ---------------------------------------------------------------------------
// Stage set-up
// ---------------------------------------------------------------------------

function emptyStage(): Stage {
  return {
    number: 1,
    id: 'first-pass',
    attempt: 1,
    vInfKmS: 1,
    alphaRad: 0,
    alphaDeg: 0,
    cosAlpha: 1,
    sinAlpha: 0,
    marsSide: 1,
    startDistanceKm: 0,
    startAimKm: 0,
    startToGoKm: 0,
    xenonAllowance: 0,
    navStartHalfWidthKm: 0,
    navBias: 0,
    bestAimKm: 0,
    bestAltitudeKm: 0,
    bestBoostKmS: 1,
    targetAimKm: 0,
    targetAltitudeKm: 0,
    atmosphereAimKm: 0,
  };
}

/**
 * Draws one flyby attempt from the seed and writes it into `stage`, and the
 * starting position and velocity into `ship`.
 *
 * Every attempt has its own random stream, named after the stage and the attempt
 * number, so a replay gets a fresh start and nothing that happened earlier in the
 * session can change what a later stage looks like.
 */
function writeStage(
  stage: Stage,
  ship: ShipKinematics,
  seed: number,
  number: number,
  attempt: number,
  relaxed: boolean,
): void {
  const config = STAGES[number - 1];
  if (config === undefined) throw new RangeError(`Gravity Assist has no stage ${number}.`);
  const rng = createRng(seed).fork(`gravity-assist/stage-${number}/attempt-${attempt}`);

  // The order of these draws is part of the game: changing it changes every seed.
  const vInf = rng.range(config.vInfKmS[0], config.vInfKmS[1]);
  const alphaDeg = rng.range(config.alphaDeg[0], config.alphaDeg[1]);
  const marsSide = rng.chance(0.5) ? 1 : -1;
  const startDistance = rng.range(config.startDistanceKm[0], config.startDistanceKm[1]);
  const aimRange = config.startAim[rng.int(0, config.startAim.length - 1)] ?? [1, 1];
  const aimFactor = rng.range(aimRange[0], aimRange[1]);
  const allowanceFactor = rng.range(config.allowanceFactor[0], config.allowanceFactor[1]);
  const navHalfWidth = rng.range(config.navHalfWidthKm[0], config.navHalfWidthKm[1]);
  const navBias = rng.range(-1, 1);

  const alphaRad = alphaDeg * DEG_TO_RAD;
  const best = bestBoostFor({ vInfKmS: vInf, alphaRad });

  stage.number = number;
  stage.id = config.id;
  stage.attempt = attempt;
  stage.vInfKmS = vInf;
  stage.alphaRad = alphaRad;
  stage.alphaDeg = alphaDeg;
  stage.cosAlpha = cosOf(alphaRad);
  stage.sinAlpha = sinOf(alphaRad);
  stage.marsSide = marsSide;
  stage.startDistanceKm = startDistance;
  stage.startAimKm = aimFactor * best.aimKm;
  stage.navStartHalfWidthKm = navHalfWidth * (relaxed ? CONFIG.relaxed.navFactor : 1);
  stage.navBias = navBias;
  stage.bestAimKm = best.aimKm;
  stage.bestAltitudeKm = best.altitudeKm;
  stage.bestBoostKmS = best.boostKmS;
  stage.atmosphereAimKm = aimForPeriapsis(vInf, ATMOSPHERE_RADIUS_KM);
  if (config.targetAltitudeKm === null) {
    stage.targetAimKm = best.aimKm;
    stage.targetAltitudeKm = best.altitudeKm;
  } else {
    stage.targetAimKm = aimForPeriapsis(vInf, MARS_RADIUS_KM + config.targetAltitudeKm);
    stage.targetAltitudeKm = config.targetAltitudeKm;
  }

  // "Behind Mars" is the side Mars is moving away from: screen left when it travels right.
  shipOnApproach(vInf, -marsSide * stage.startAimKm, startDistance, ship);
  const speed = Math.sqrt(ship.vx * ship.vx + ship.vy * ship.vy);
  stage.startToGoKm = -(ship.x * ship.vx + ship.y * ship.vy) / speed;

  // The allowance is tied to what the whole correction costs when started at once:
  // from the starting aim to the target, plus the error the first estimate may have.
  const wholeCorrection =
    Math.abs(stage.targetAimKm - stage.startAimKm) + stage.navStartHalfWidthKm;
  let hours = thrustHoursForAimShift(wholeCorrection, stage.startToGoKm, speed, vInf);
  if (!Number.isFinite(hours)) hours = stage.startToGoKm / speed / SECONDS_PER_HOUR;
  stage.xenonAllowance = hours * allowanceFactor * (relaxed ? CONFIG.relaxed.xenonBonus : 1);
}

/**
 * The flyby attempt a session with this seed gets for a stage (1 to 5) and an
 * attempt number (1 = first try). Pure: the same arguments always give the same
 * stage. The game itself uses the same code; this is for previews and tests.
 */
export function createStage(
  seed: number,
  number: number,
  attempt: number,
  relaxed: boolean,
): Stage {
  const stage = emptyStage();
  writeStage(stage, { x: 0, y: 0, vx: 0, vy: 0 }, seed, number, attempt, relaxed);
  return stage;
}

// ---------------------------------------------------------------------------
// Outcome, medals, hashing
// ---------------------------------------------------------------------------

/** The medal a winning score earns, or null. Thresholds: CONFIG.medals. */
export function medalForScore(score: number): 'bronze' | 'silver' | 'gold' | null {
  if (score >= CONFIG.medals.gold) return 'gold';
  if (score >= CONFIG.medals.silver) return 'silver';
  if (score >= CONFIG.medals.bronze) return 'bronze';
  return null;
}

/**
 * Sums up a finished session for the outcome screen, or returns null while the
 * session is still running. Creates a new object: call it once, when the
 * 'session-end' event arrives.
 */
export function describeOutcome(state: Readonly<State>): Outcome | null {
  if (state.result === null || state.reasonId === null) return null;
  let stars = 0;
  let passed = 0;
  let xenonLeft = 0;
  let flightDay: StageResult | null = null;
  let lastFailure: StageOutcome | null = null;
  for (const flyby of state.history) {
    if (flyby.passed) {
      stars += flyby.stars;
      passed += 1;
      xenonLeft += flyby.xenonLeft;
      if (flyby.stage === STAGE_COUNT) flightDay = flyby;
    } else {
      lastFailure = flyby.outcome;
    }
  }
  return {
    result: state.result,
    reasonId: state.reasonId,
    score: state.score,
    medal: state.result === 'success' ? medalForScore(state.score) : null,
    seconds: state.time,
    progress: state.progress,
    stagesPassed: state.stagesPassed,
    attemptsLeft: state.attemptsLeft,
    stars,
    flybys: state.history.length,
    xenonSaved: passed > 0 ? xenonLeft / passed : 0,
    flightDay,
    lastFlyby: state.lastResult,
    lastFailure,
  };
}

/**
 * A short fingerprint of a state: two sessions with the same seed and the same
 * inputs must give the same value. Used by the tests and the in-game test hook
 * to prove that the rules are repeatable.
 */
export function hashState(state: Readonly<State>): string {
  return hashString(JSON.stringify(state)).toString(16).padStart(8, '0');
}

/** A fresh Input with nothing pressed. */
export function createInput(): Input {
  return { thrustLeft: false, thrustRight: false };
}

// ---------------------------------------------------------------------------
// The simulation
// ---------------------------------------------------------------------------

/**
 * One session of Gravity Assist: five flybys, three attempts.
 *
 * Usage:
 *   const sim = new GravityAssistSim(seed, { relaxed: false });
 *   every frame:  for (const event of sim.step(input, FIXED_DT)) { ...react... }
 *                 ...draw sim.state...
 *
 * `state` is plain data and is changed in place by step(). Read it freely, never
 * write to it.
 */
export class GravityAssistSim {
  /** The complete game state (plain data). Changed in place by step(). */
  readonly state: State;

  /** The list returned by step(); emptied and refilled on every call. */
  private readonly events: Event[] = [];
  /** Scratch record for the true flyby, so judging creates nothing. */
  private readonly truth: Flyby = createFlyby();
  /**
   * The refusal that was last reported while a button is being held, so that a
   * hold produces one 'rejected' event instead of sixty per second. It only
   * controls that event, never the rules, which is why it is not part of `state`.
   */
  private refusal: RejectReason | null = null;

  /**
   * @param seed    Decides every random choice of the session.
   * @param options relaxed: the "relaxed pace" setting (slower approach, more xenon, sharper estimate).
   */
  constructor(seed: number, options: { relaxed: boolean }) {
    const relaxed = options.relaxed === true;
    this.state = {
      seed: createRng(seed).seed,
      relaxed,
      phase: 'approach',
      time: 0,
      stageTime: 0,
      phaseTime: 0,
      approachTimeScale: CONFIG.timeScale.approach / (relaxed ? CONFIG.relaxed.timeStretch : 1),
      attemptsLeft: CONFIG.attempts,
      stagesPassed: 0,
      score: 0,
      progress: 0,
      approachFraction: 0,
      stage: emptyStage(),
      ship: {
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        distanceKm: 0,
        altitudeKm: 0,
        speedKmS: 0,
        toGoKm: 0,
        thrust: 0,
      },
      xenon: 0,
      estimate: createEstimate(),
      closestReached: false,
      closestKm: 0,
      cues: { handsOffSoon: false, leverage: 0, navFix: 0, xenonLow: false },
      lastResult: null,
      history: [],
      taught: [],
      thrustSeconds: 0,
      xenonUsed: 0,
      result: null,
      reasonId: null,
    };
    this.loadStage(1, 1);
  }

  /**
   * Advances the game by exactly `dt` play seconds (the game always passes
   * FIXED_DT = 1/60) and returns what happened during the step.
   *
   * The returned array is reused by the next call: handle the events at once and
   * do not keep a reference to it. A thrust request that is not allowed right now
   * changes nothing and adds { type: 'rejected', reason } once per hold.
   *
   * @throws RangeError when dt is not a positive number of at most 0.25 seconds.
   */
  step(input: Readonly<Input>, dt: number): readonly Event[] {
    const events = this.events;
    events.length = 0;
    if (!(dt > 0) || dt > MAX_STEP_SECONDS) {
      throw new RangeError(`GravityAssistSim.step: dt must be in (0, ${MAX_STEP_SECONDS}] s.`);
    }
    const state = this.state;
    // Both buttons together cancel out: no thrust, no xenon, and nothing to refuse.
    const request = (input.thrustRight ? 1 : 0) - (input.thrustLeft ? 1 : 0);

    if (state.phase === 'done') {
      this.refuse(request !== 0 ? 'session-over' : null);
      return events;
    }
    if (state.time === 0) this.announceStage();

    state.time += dt;
    state.stageTime += dt;
    state.phaseTime += dt;
    if (state.phase === 'approach') {
      this.stepApproach(request, dt);
    } else if (state.phase === 'swing-by') {
      this.refuse(request !== 0 ? 'hands-off' : null);
      this.stepSwingBy(dt);
    } else {
      this.refuse(request !== 0 ? 'stage-over' : null);
      if (state.phaseTime >= CONFIG.resultSeconds) this.startNextStage();
    }
    return events;
  }

  // -- phases ---------------------------------------------------------------

  private stepApproach(request: number, dt: number): void {
    const state = this.state;
    const ship = state.ship;

    // 1. Does the engine fire? Thrust needs xenon.
    let thrust: -1 | 0 | 1 = 0;
    if (request !== 0 && state.xenon > 0) {
      thrust = request > 0 ? 1 : -1;
      this.refuse(null);
    } else {
      this.refuse(request !== 0 ? 'no-xenon' : null);
    }
    this.setThrust(thrust);

    // 2. Fly. Xenon is counted in hours of thrust; the last drop may cover only part of a step.
    const simSeconds = dt * state.approachTimeScale;
    let steerAccel = 0;
    if (thrust !== 0) {
      const needed = simSeconds / SECONDS_PER_HOUR;
      const used = Math.min(needed, state.xenon);
      const share = used / needed;
      state.xenon = used < needed ? 0 : state.xenon - needed;
      state.xenonUsed += used;
      state.thrustSeconds += dt * share;
      steerAccel = thrust * ACCEL * share;
    }
    const subSteps = CONFIG.subSteps.approach;
    const subSeconds = simSeconds / subSteps;
    for (let i = 0; i < subSteps; i++) advanceShip(ship, subSeconds, steerAccel);
    this.refreshShip();

    // 3. Xenon warnings.
    if (thrust !== 0) {
      const left = state.xenon / state.stage.xenonAllowance;
      if (!state.cues.xenonLow && left <= CONFIG.xenon.lowFraction) {
        state.cues.xenonLow = true;
        this.events.push({ type: 'xenon-low', fraction: left });
        this.teach('gravity-assist.no-propellant');
      }
      if (state.xenon <= 0) this.events.push({ type: 'xenon-empty' });
    }

    // 4. What the player is shown, and the cues that follow from it.
    const previous = state.estimate.rating;
    const wasAtRisk = state.estimate.atmosphereRisk;
    this.refreshEstimate();
    if (state.estimate.rating !== previous) {
      this.events.push({ type: 'forecast', rating: state.estimate.rating, previous });
    }
    if (state.estimate.atmosphereRisk !== wasAtRisk) {
      this.events.push({ type: 'ribbon-risk', atmosphere: state.estimate.atmosphereRisk });
    }
    this.raiseApproachCues();

    // 5. Too close for corrections, or already past the closest point (a very wide miss)?
    if (ship.distanceKm <= HANDS_OFF_DISTANCE_KM || ship.toGoKm <= 0) {
      this.enterSwingBy();
    } else if (state.stageTime >= CONFIG.maxStageSeconds) {
      this.judge();
    }
  }

  private raiseApproachCues(): void {
    const state = this.state;
    const cues = state.cues;
    const ship = state.ship;
    const stage = state.stage;

    const navLeft =
      stage.navStartHalfWidthKm > 0 ? state.estimate.halfWidthKm / stage.navStartHalfWidthKm : 0;
    const navLevel: 0 | 1 | 2 | 3 = navLeft <= 0 ? 3 : navLeft <= 0.25 ? 2 : navLeft <= 0.5 ? 1 : 0;
    if (navLevel !== 0 && navLevel > cues.navFix) {
      cues.navFix = navLevel;
      this.events.push({
        type: 'nav-fix',
        level: navLevel,
        halfWidthKm: state.estimate.halfWidthKm,
      });
    }

    // The same nudge moves the aim in proportion to the distance still to fly.
    const leverage =
      ship.toGoKm * 4 <= stage.startToGoKm ? 2 : ship.toGoKm * 2 <= stage.startToGoKm ? 1 : 0;
    if (leverage > cues.leverage) {
      cues.leverage = leverage;
      this.events.push({ type: 'leverage', costFactor: leverage === 2 ? 4 : 2 });
    }

    if (!cues.handsOffSoon) {
      const seconds = secondsToHandsOff(state);
      if (seconds <= CONFIG.handsOffWarningSeconds) {
        cues.handsOffSoon = true;
        this.events.push({ type: 'hands-off-soon', seconds });
      }
    }
  }

  private enterSwingBy(): void {
    const state = this.state;
    state.phase = 'swing-by';
    state.phaseTime = 0;
    this.setThrust(0);
    this.events.push({ type: 'hands-off' });
    this.teach('gravity-assist.hands-off');
    if (state.ship.toGoKm <= 0) {
      // A miss so wide that the closest point came before the hands-off distance.
      if (!this.markClosestApproach()) return;
      if (state.ship.distanceKm >= EXIT_DISTANCE_KM) this.judge();
    }
  }

  private stepSwingBy(dt: number): void {
    const state = this.state;
    const ship = state.ship;
    const subSteps = CONFIG.subSteps.swingBy;
    const subSeconds = (dt * CONFIG.timeScale.swingBy) / subSteps;
    for (let i = 0; i < subSteps; i++) {
      advanceShip(ship, subSeconds, 0);
      if (ship.x * ship.x + ship.y * ship.y < ATMOSPHERE_RADIUS_KM * ATMOSPHERE_RADIUS_KM) {
        this.refreshShip();
        this.refreshEstimate();
        this.enterAtmosphere();
        return;
      }
      if (!state.closestReached && ship.x * ship.vx + ship.y * ship.vy >= 0) {
        this.refreshShip();
        if (!this.markClosestApproach()) return;
      }
    }
    this.refreshShip();
    this.refreshEstimate();
    if (
      (state.closestReached && ship.distanceKm >= EXIT_DISTANCE_KM) ||
      state.stageTime >= CONFIG.maxStageSeconds
    ) {
      this.judge();
    }
  }

  /**
   * Records the closest point of the flyby, taken from the exact two-body path
   * through the current position (so it does not depend on where a step happens
   * to land). Returns false when that point lies in the atmosphere, which ends
   * the flyby.
   */
  private markClosestApproach(): boolean {
    const state = this.state;
    const truth = predictFlyby(state, this.truth);
    state.closestReached = true;
    state.closestKm = truth.periapsisKm;
    if (truth.atmosphere) {
      this.refreshEstimate();
      this.enterAtmosphere();
      return false;
    }
    this.events.push({
      type: 'closest-approach',
      altitudeKm: truth.altitudeKm,
      speedKmS: truth.periapsisSpeedKmS,
      trailing: truth.trailing,
    });
    if (state.stage.number === STAGE_COUNT && truth.stars > 0) {
      this.teach('gravity-assist.rehearsal');
    }
    return true;
  }

  private enterAtmosphere(): void {
    const truth = predictFlyby(this.state, this.truth);
    this.state.closestReached = true;
    this.state.closestKm = truth.periapsisKm;
    this.events.push({ type: 'atmosphere-entry' });
    this.finishStage('atmosphere', truth);
  }

  /** Judges the flyby from the path actually flown: stars for the share of the best boost. */
  private judge(): void {
    const truth = predictFlyby(this.state, this.truth);
    if (truth.atmosphere) this.finishStage('atmosphere', truth);
    else if (truth.stars > 0) this.finishStage('passed', truth);
    else this.finishStage(truth.trailing ? 'weak-boost' : 'wrong-side', truth);
  }

  private finishStage(outcome: StageOutcome, truth: Readonly<Flyby>): void {
    const state = this.state;
    const stage = state.stage;
    const passed = outcome === 'passed';
    const stars = passed ? truth.stars : 0;
    const xenonLeft = clamp01(state.xenon / stage.xenonAllowance);

    let score = 0;
    if (passed) {
      // Where inside its star band the boost lies, 0..1.
      const floor =
        stars === 3 ? CONFIG.stars.three : stars === 2 ? CONFIG.stars.two : CONFIG.stars.one;
      const ceiling = stars === 3 ? 1 : stars === 2 ? CONFIG.stars.three : CONFIG.stars.two;
      const quality = clamp01((truth.fraction - floor) / (ceiling - floor));
      score = Math.round(
        CONFIG.score.perStar * stars +
          CONFIG.score.quality * quality +
          CONFIG.score.xenon * xenonLeft,
      );
    }

    const result: StageResult = {
      stage: stage.number,
      id: stage.id,
      attempt: stage.attempt,
      outcome,
      passed,
      stars,
      fraction: truth.fraction,
      boostKmh: truth.boostKmh,
      boostMph: truth.boostMph,
      bestBoostKmh: stage.bestBoostKmS * SECONDS_PER_HOUR,
      altitudeKm: (state.closestReached ? state.closestKm : truth.periapsisKm) - MARS_RADIUS_KM,
      trailing: truth.trailing,
      turnDeg: truth.turnRad * RAD_TO_DEG,
      xenonLeft,
      score,
      seconds: state.stageTime,
    };
    state.history.push(result);
    state.lastResult = result;
    state.approachFraction = 0;
    this.setThrust(0);
    this.events.push({ type: 'stage-result', result });

    if (passed) {
      state.score += score;
      state.stagesPassed += 1;
      this.teach('gravity-assist.what-is-it');
    } else {
      state.attemptsLeft -= 1;
      this.events.push({ type: 'attempt-lost', attemptsLeft: state.attemptsLeft });
      if (outcome === 'wrong-side') this.teach('gravity-assist.pass-behind');
      // Too low: into the atmosphere, or bent past Mars's direction of travel.
      if (outcome === 'atmosphere' || (outcome === 'weak-boost' && truth.aimKm < stage.bestAimKm)) {
        this.teach('gravity-assist.too-close');
      }
    }

    if (passed && stage.number === STAGE_COUNT) {
      state.score += CONFIG.score.perUnusedAttempt * state.attemptsLeft;
      this.endSession('success', 'default');
    } else if (!passed && state.attemptsLeft <= 0) {
      this.endSession('failure', 'attempts-exhausted');
    } else {
      state.phase = 'result';
      state.phaseTime = 0;
    }
    state.progress = state.stagesPassed / STAGE_COUNT;
  }

  private endSession(
    result: 'success' | 'failure',
    reasonId: 'default' | 'attempts-exhausted',
  ): void {
    const state = this.state;
    state.phase = 'done';
    state.phaseTime = 0;
    state.result = result;
    state.reasonId = reasonId;
    this.events.push({ type: 'session-end', result, reasonId, score: state.score });
  }

  private startNextStage(): void {
    const state = this.state;
    const last = state.lastResult;
    // A passed stage moves on; a failed one is replayed with a fresh start.
    if (last?.passed) this.loadStage(state.stage.number + 1, 1);
    else this.loadStage(state.stage.number, state.stage.attempt + 1);
    this.announceStage();
  }

  // -- helpers --------------------------------------------------------------

  /** Sets up the state for a new approach. Raises no events (see announceStage). */
  private loadStage(number: number, attempt: number): void {
    const state = this.state;
    writeStage(state.stage, state.ship, state.seed, number, attempt, state.relaxed);
    state.phase = 'approach';
    state.stageTime = 0;
    state.phaseTime = 0;
    state.approachFraction = 0;
    state.xenon = state.stage.xenonAllowance;
    state.closestReached = false;
    state.closestKm = 0;
    state.cues.handsOffSoon = false;
    state.cues.leverage = 0;
    state.cues.navFix = 0;
    state.cues.xenonLow = false;
    state.ship.thrust = 0;
    this.refreshShip();
    this.refreshEstimate();
  }

  private announceStage(): void {
    const stage = this.state.stage;
    this.events.push({
      type: 'stage-start',
      stage: stage.number,
      id: stage.id,
      attempt: stage.attempt,
    });
    if (stage.id === 'wrong-side') this.teach('gravity-assist.pass-behind');
    else if (stage.id === 'fuzzy-fix') this.teach('gravity-assist.navigation');
    else if (stage.id === 'thin-reserves') this.teach('gravity-assist.no-propellant');
    else if (stage.id === 'flight-day') this.teach('gravity-assist.real-numbers');
  }

  /** Recomputes the numbers that follow from position and velocity, and the progress. */
  private refreshShip(): void {
    const state = this.state;
    const ship = state.ship;
    const distance = Math.sqrt(ship.x * ship.x + ship.y * ship.y);
    const speed = Math.sqrt(ship.vx * ship.vx + ship.vy * ship.vy);
    const closing = -(ship.x * ship.vx + ship.y * ship.vy) / speed;
    ship.distanceKm = distance;
    ship.altitudeKm = distance - MARS_RADIUS_KM;
    ship.speedKmS = speed;
    ship.toGoKm = Math.max(closing, 0);
    const flown = clamp01(1 - ship.toGoKm / state.stage.startToGoKm);
    if (flown > state.approachFraction) state.approachFraction = flown;
    state.progress = (state.stagesPassed + state.approachFraction) / STAGE_COUNT;
  }

  private refreshEstimate(): void {
    displayedEstimate(this.state, this.state.estimate);
  }

  private setThrust(thrust: -1 | 0 | 1): void {
    const ship = this.state.ship;
    if (thrust === ship.thrust) return;
    ship.thrust = thrust;
    if (thrust === 0) {
      this.events.push({ type: 'thrust-stop' });
    } else {
      this.events.push({ type: 'thrust-start', direction: thrust });
      this.teach('gravity-assist.early-nudges');
    }
  }

  /** Raises a teaching moment the first time it comes up in a session. */
  private teach(topic: TeachTopic): void {
    const taught = this.state.taught;
    if (taught.indexOf(topic) !== -1) return;
    taught.push(topic);
    this.events.push({ type: 'teach', topic });
  }

  /**
   * Reports a refused thrust request once: when the refusal begins or its reason
   * changes. `null` means "nothing was refused in this step".
   */
  private refuse(reason: RejectReason | null): void {
    if (reason !== null && reason !== this.refusal) {
      this.events.push({ type: 'rejected', reason });
    }
    this.refusal = reason;
  }
}
