/**
 * CRUISE CONTROL - plays a whole session with a bot, without any screen.
 *
 * Used by the balance tests (hundreds of sessions in a few seconds) and by the
 * in-game test hook, which needs to know how a seed plays out.
 */

import { FIXED_DT } from '@/engine/api';
import { hashString } from '@/engine/rng';
import type { BotPolicy } from './bots';
import { createBot } from './bots';
import type { EndReason, ScoreBreakdown, State } from './sim';
import { CruiseControlSim, describeOutcome, scoreBreakdown } from './sim';

/** Options of runSession(). */
export interface RunOptions {
  /** Play with the relaxed-pace setting (default false). */
  relaxed?: boolean;
  /**
   * Give up after this many seconds of game time (default 300). The rules end
   * every session long before that; a 'timeout' result means they are broken.
   */
  maxSeconds?: number;
}

/** What runSession() reports about a finished session. */
export interface SessionSummary {
  seed: number;
  policy: BotPolicy;
  relaxed: boolean;
  result: 'success' | 'failure';
  /** Reason id of the outcome, or 'timeout' when the session did not end in time. */
  reasonId: EndReason | 'timeout';
  score: number;
  /** The parts the score is made of. */
  breakdown: ScoreBreakdown;
  /** Medal earned (null for failures and for wins below bronze). */
  medal: 'gold' | 'silver' | 'bronze' | null;
  /** Seconds of game time played. */
  seconds: number;
  /** Number of simulation steps taken. */
  steps: number;
  /** Fraction of the journey flown at the end, 0..1. */
  progress: number;
  /** Key statistics of the session. */
  stats: {
    /** Mission month in which the session ended (the arrival month for a success). */
    endMonth: number;
    /** Final speed in percent of the journey per month. */
    speed: number;
    xenonLeftKg: number;
    /** Xenon spent on correction burns. */
    correctionKg: number;
    /** Months of full-throttle-equivalent thrust delivered. */
    thrustMonths: number;
    dataDownlinked: number;
    /** Data still on the recorder at the end (does not count). */
    dataStranded: number;
    /** Data lost to a full recorder. */
    dataLost: number;
    opportunitiesCaptured: number;
    opportunitiesOffered: number;
    safeModes: number;
    checkIns: number;
    /** True when the Mars flyby gave the full bonus. */
    flybyFull: boolean;
    /** Months the engine stood still because of the pressure anomaly. */
    anomalyDelayMonths: number;
    lowestBattery: number;
    lowestWarmth: number;
    /** Number of actions the simulation refused. */
    rejections: number;
  };
  /**
   * Hash of the complete final state (8 hex digits). Two runs with the same seed,
   * policy and options must give the same hash: the rules are deterministic.
   */
  stateHash: string;
}

/**
 * A stable fingerprint of a state: the FNV-1a hash of its JSON text, as 8 hex
 * digits. The state is plain data and its fields are always created in the same
 * order, so equal states give equal fingerprints.
 */
export function hashState(state: State): string {
  return hashString(JSON.stringify(state)).toString(16).padStart(8, '0');
}

/**
 * Lets a bot play one complete session and reports how it went.
 *
 * @param seed    Seed of the session (and of the bot's own randomness).
 * @param policy  Which scripted player to use.
 * @param options See RunOptions.
 */
export function runSession(
  seed: number,
  policy: BotPolicy,
  options: RunOptions = {},
): SessionSummary {
  const relaxed = options.relaxed ?? false;
  const maxSeconds = options.maxSeconds ?? 300;
  const sim = new CruiseControlSim(seed, { relaxed });
  const bot = createBot(policy, seed);
  const state = sim.state;

  const maxSteps = Math.ceil(maxSeconds / FIXED_DT);
  let steps = 0;
  let rejections = 0;
  while (!state.ended && steps < maxSteps) {
    const events = sim.step(bot(sim), FIXED_DT);
    for (let i = 0; i < events.length; i++) {
      if (events[i]?.type === 'rejected') rejections += 1;
    }
    steps += 1;
  }

  const outcome = describeOutcome(state);
  const breakdown = outcome !== null ? outcome.breakdown : scoreBreakdown(state);
  return {
    seed,
    policy,
    relaxed,
    result: outcome !== null ? outcome.result : 'failure',
    reasonId: outcome !== null ? outcome.reasonId : 'timeout',
    score: breakdown.total,
    breakdown,
    medal: outcome !== null ? outcome.medal : null,
    seconds: state.seconds,
    steps,
    progress: state.progress,
    stats: {
      endMonth: outcome !== null ? outcome.endMonth : state.month,
      speed: state.speed,
      xenonLeftKg: state.xenon,
      correctionKg: state.stats.correctionKg,
      thrustMonths: state.stats.thrustMonths,
      dataDownlinked: state.dataDownlinked,
      dataStranded: state.recorder,
      dataLost: state.dataLost,
      opportunitiesCaptured: state.opportunitiesCaptured,
      opportunitiesOffered: state.cursors.opportunityNext,
      safeModes: state.safeMode.count,
      checkIns: state.checkIn.completed,
      flybyFull: state.flyby.full,
      anomalyDelayMonths: state.stats.anomalyDelayMonths,
      lowestBattery: state.stats.lowestBattery,
      lowestWarmth: state.stats.lowestWarmth,
      rejections,
    },
    stateHash: hashState(state),
  };
}
