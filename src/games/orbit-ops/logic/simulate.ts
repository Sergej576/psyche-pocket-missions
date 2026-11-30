/**
 * ORBIT OPS - run a whole session without a screen.
 *
 * runSession() lets one of the bots play a seed from start to finish at the real
 * step size and returns a summary. playScript() does the same for a fixed list of
 * orbits. The tests use both to check the rules and the balance; the in-game test
 * hook can use them to predict what an autoplay will do.
 */

import { FIXED_DT } from '@/engine/api';
import { hashString } from '@/engine/rng';
import { type BotPolicy, createBot } from './bots';
import { CONFIG } from './config';
import {
  createInput,
  describeOutcome,
  type Goals,
  type Medal,
  type Orbit,
  OrbitOpsSim,
  type ReasonId,
  type RejectReason,
  type State,
  type Story,
  type TeachTopic,
} from './sim';

/** Options of runSession(). */
export interface SessionOptions {
  /** Play in relaxed mode. Default false. */
  relaxed?: boolean;
  /**
   * Stop after this many seconds of game time even if the session has not ended
   * (the summary then says 'unfinished'). Default: CONFIG.time.capSeconds, which
   * the rules never reach.
   */
  maxSeconds?: number;
}

/** What happened in one bot session. */
export interface SessionSummary {
  seed: number;
  policy: BotPolicy;
  relaxed: boolean;
  /** 'unfinished' only when maxSeconds cut the session short. */
  result: 'success' | 'failure' | 'unfinished';
  /** How the session ended; null when unfinished. */
  reasonId: ReasonId | null;
  score: number;
  medal: Medal | null;
  /** Seconds of game time played. */
  seconds: number;
  /** Number of step() calls. */
  steps: number;
  /** Final objective completion, 0..1. */
  progress: number;
  /** Final goal values. */
  goals: Goals;
  xenonLeft: number;
  blocksPlayed: number;
  /** Blocks left over because all four goals reached 100 early. */
  blocksLeft: number;
  cluesFound: number;
  /** Blocks that began with a transfer. */
  transfers: number;
  /** Blocks in which the orbit was kept because no choice came in time. */
  autoStays: number;
  /** Incidents that were revealed. */
  incidents: number;
  /** Actions the rules refused. */
  rejected: number;
  /** The orbit flown in each played block, e.g. "ABBDDDDCCBBBB". */
  orbits: string;
  verdict: Story | null;
  /** What Psyche was in this session; null when unfinished. */
  truth: Story | null;
  verdictRight: boolean;
  /** Teaching topics raised, in order. */
  topics: TeachTopic[];
  /** Fingerprint of the final state: equal hashes mean identical sessions. */
  hash: string;
}

/**
 * A short, stable fingerprint of a state. Two states have the same hash exactly
 * when all their data are equal (up to the tiny chance of a hash collision).
 */
export function hashState(state: Readonly<State>): string {
  return hashString(JSON.stringify(state)).toString(16).padStart(8, '0');
}

/**
 * Plays one session of `seed` with the bot `policy`, stepping the simulation
 * exactly as the game does (FIXED_DT per step), and summarizes it.
 *
 * Deterministic: the same arguments always give the same summary, hash included.
 */
export function runSession(
  seed: number,
  policy: BotPolicy,
  options: SessionOptions = {},
): SessionSummary {
  const relaxed = options.relaxed === true;
  const maxSeconds = options.maxSeconds ?? CONFIG.time.capSeconds;
  const sim = new OrbitOpsSim(seed, { relaxed });
  const bot = createBot(policy, seed);
  const state = sim.state;

  let steps = 0;
  let rejected = 0;
  // Stop one step early rather than late, so `seconds` never exceeds maxSeconds.
  while (state.phase !== 'over' && state.time + FIXED_DT <= maxSeconds + 1e-9) {
    const events = sim.step(bot(sim), FIXED_DT);
    for (let i = 0; i < events.length; i++) {
      if (events[i]?.type === 'rejected') rejected += 1;
    }
    steps += 1;
  }

  const outcome = describeOutcome(state);
  let orbits = '';
  for (const info of state.blocks) if (info.started) orbits += info.orbit;

  return {
    seed: state.seed,
    policy,
    relaxed,
    result: outcome ? outcome.result : 'unfinished',
    reasonId: outcome ? outcome.reasonId : null,
    score: state.score,
    medal: outcome ? outcome.medal : null,
    seconds: state.time,
    steps,
    progress: state.progress,
    goals: { ...state.goals },
    xenonLeft: state.xenon,
    blocksPlayed: state.block,
    blocksLeft: state.blocksLeft,
    cluesFound: state.clueCount,
    transfers: state.stats.transfers,
    autoStays: state.stats.autoStays,
    incidents: state.stats.incidents,
    rejected,
    orbits,
    verdict: state.verdict,
    truth: state.truth,
    verdictRight: state.verdictRight,
    topics: state.taught.slice(),
    hash: hashState(state),
  };
}

/** How a scripted session went (see playScript). */
export interface ScriptResult {
  /** True when the session reached its end; false when a choice was refused. */
  completed: boolean;
  /** Index into the orbit list of the refused choice, or -1. */
  rejectedAt: number;
  /** Why that choice was refused, or null. */
  reason: RejectReason | null;
}

/**
 * Plays a fixed list of orbits through the real rules: `orbits[i]` is chosen for
 * block i as soon as its decision opens (blocks beyond the list keep the current
 * orbit), then `verdict` is given. With `verdict` null the verdict timer is left
 * to run out.
 *
 * Stops at the first choice the rules refuse and reports it; the simulation is
 * then still waiting for that decision. Used to replay plans such as the real
 * mission's order (REAL_MISSION_ORDER in sim.ts).
 */
export function playScript(
  sim: OrbitOpsSim,
  orbits: readonly Orbit[],
  verdict: Story | null = null,
): ScriptResult {
  const state = sim.state;
  const input = createInput();
  // Far more steps than the longest possible session: a guard against endless loops.
  const maxSteps = Math.ceil((2 * CONFIG.time.capSeconds) / FIXED_DT);

  for (let step = 0; step < maxSteps && state.phase !== 'over'; step++) {
    input.chooseOrbit = null;
    input.chooseVerdict = null;
    const block = state.block;
    if (state.phase === 'decision') {
      input.chooseOrbit = block < orbits.length ? (orbits[block] as Orbit) : state.orbit;
    } else if (state.phase === 'verdict') {
      input.chooseVerdict = verdict;
    }
    const events = sim.step(input, FIXED_DT);
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      if (event?.type === 'rejected') {
        return { completed: false, rejectedAt: block, reason: event.reason };
      }
    }
  }
  return { completed: state.phase === 'over', rejectedAt: -1, reason: null };
}
