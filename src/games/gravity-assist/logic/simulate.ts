/**
 * GRAVITY ASSIST: plays a whole session with a scripted player and reports how
 * it went. Used by the balance tests now and by the in-game test hook later.
 * No drawing, no sound, no real time: a session takes a few milliseconds.
 */

import { FIXED_DT } from '@/engine/api';
import { type BotPolicy, createBot } from './bots';
import { describeOutcome, GravityAssistSim, hashState } from './sim';

/** Numbers about one simulated session that the balance tests look at. */
export interface SessionStats {
  /** Flybys passed, 0 to 5. */
  stagesPassed: number;
  /** Failed flybys still allowed at the end. */
  attemptsLeft: number;
  /** Stars over all passed flybys (15 at most). */
  stars: number;
  /** Flyby attempts flown, including failed ones. */
  flybys: number;
  /** Flybys lost in the atmosphere. */
  atmosphere: number;
  /** Flybys lost with too little boost. */
  weakBoost: number;
  /** Flybys lost on the wrong side of Mars. */
  wrongSide: number;
  /** Average share of the xenon allowance left over in the passed flybys, 0..1. */
  xenonSaved: number;
  /** Play seconds the engine fired. */
  thrustSeconds: number;
  /** Refused thrust requests ('rejected' events). */
  rejected: number;
  /** Teaching moments raised. */
  teachMoments: number;
  /** Boost of the passed stage-5 flyby in mph (the real one was about +1,000), or null. */
  flightDayBoostMph: number | null;
  /** Longest single flyby in play seconds (approach plus swing-by). */
  longestFlybySeconds: number;
}

/** The result of runSession(). */
export interface SessionSummary {
  seed: number;
  policy: BotPolicy;
  relaxed: boolean;
  /** 'unfinished' only when `maxSeconds` ran out first (the rules never allow that within 300 s). */
  result: 'success' | 'failure' | 'unfinished';
  /** Key of the outcome text, or 'unfinished'. */
  reasonId: string;
  score: number;
  /** Medal for a winning score, else null. */
  medal: 'bronze' | 'silver' | 'gold' | null;
  /** Play seconds the session lasted. */
  seconds: number;
  /** Objective completion at the end, 0..1. */
  progress: number;
  stats: SessionStats;
  /** Fingerprint of the final state: the same seed and policy always give the same value. */
  hash: string;
}

/**
 * Plays one complete session.
 *
 * @param seed    Session seed. The bot's own randomness is derived from the same number.
 * @param policy  Which scripted player holds the controls.
 * @param options relaxed: the "relaxed pace" setting (default false).
 *                maxSeconds: stop after this much game time (default 300, the
 *                longest a session may ever last).
 */
export function runSession(
  seed: number,
  policy: BotPolicy,
  options: { relaxed?: boolean; maxSeconds?: number } = {},
): SessionSummary {
  const relaxed = options.relaxed ?? false;
  const maxSteps = Math.ceil((options.maxSeconds ?? 300) / FIXED_DT);
  const sim = new GravityAssistSim(seed, { relaxed });
  const bot = createBot(policy, seed);
  const state = sim.state;

  let rejected = 0;
  let teachMoments = 0;
  for (let step = 0; step < maxSteps && state.phase !== 'done'; step++) {
    const events = sim.step(bot(sim), FIXED_DT);
    for (const event of events) {
      if (event.type === 'rejected') rejected += 1;
      else if (event.type === 'teach') teachMoments += 1;
    }
  }

  let atmosphere = 0;
  let weakBoost = 0;
  let wrongSide = 0;
  let longest = 0;
  for (const flyby of state.history) {
    if (flyby.outcome === 'atmosphere') atmosphere += 1;
    else if (flyby.outcome === 'weak-boost') weakBoost += 1;
    else if (flyby.outcome === 'wrong-side') wrongSide += 1;
    if (flyby.seconds > longest) longest = flyby.seconds;
  }

  const outcome = describeOutcome(state);
  return {
    seed,
    policy,
    relaxed,
    result: outcome?.result ?? 'unfinished',
    reasonId: outcome?.reasonId ?? 'unfinished',
    score: state.score,
    medal: outcome?.medal ?? null,
    seconds: state.time,
    progress: state.progress,
    stats: {
      stagesPassed: state.stagesPassed,
      attemptsLeft: state.attemptsLeft,
      stars: outcome?.stars ?? 0,
      flybys: state.history.length,
      atmosphere,
      weakBoost,
      wrongSide,
      xenonSaved: outcome?.xenonSaved ?? 0,
      thrustSeconds: state.thrustSeconds,
      rejected,
      teachMoments,
      flightDayBoostMph: outcome?.flightDay?.boostMph ?? null,
      longestFlybySeconds: longest,
    },
    hash: hashState(state),
  };
}
