/**
 * LASER LINK - plays a whole session without a screen.
 *
 * runSession() lets one of the bots play a session from the first step to the end
 * and reports what happened. The tests use it to check the difficulty targets over
 * hundreds of seeds, and the in-game test hook uses it to check that the build in
 * the browser plays exactly like the build in the tests (same seed, same hash).
 */

import type { Medal } from '@/content/model';
import { FIXED_DT } from '@/engine/api';
import { hashString } from '@/engine/rng';
import { type Bot, type BotPolicy, createBot } from './bots';
import { CONFIG } from './config';
import {
  describeOutcome,
  type FileRecord,
  LaserLinkSim,
  type OutcomeReason,
  type State,
  type TeachTopic,
} from './sim';

/** Options of runSession(). */
export interface RunOptions {
  /** Play in relaxed mode. Default false. */
  relaxed?: boolean;
  /**
   * Stop after this many seconds of game time even if the session has not ended.
   * Default 300, the longest session the requirements allow; the rules end every
   * session earlier, so reaching the limit means something is broken.
   */
  maxSeconds?: number;
}

/** What runSession() reports. */
export interface SessionSummary {
  seed: number;
  /** The bot that played; 'custom' for a player passed to runPlayer(). */
  policy: BotPolicy | 'custom';
  relaxed: boolean;
  /** 'unfinished' = stopped by the time limit (must never happen). */
  result: 'success' | 'failure' | 'unfinished';
  /** Why the session ended ('time-limit' when it was stopped). */
  reasonId: OutcomeReason | 'time-limit';
  score: number;
  /** Medal for the score; null after a failure or below bronze. */
  medal: Medal | null;
  /** Seconds of game time played, lead-ins included. */
  seconds: number;
  /** Number of step() calls. */
  steps: number;
  /** Objective completion 0 .. 1 at the end. */
  progress: number;
  /** Key statistics. */
  stats: {
    filesReceived: number;
    passesUsed: number;
    passesFailed: number;
    /** Seconds banked by finishing files early. */
    bankedSeconds: number;
    /** Share of the arrived pulses that were received, 0 .. 1. */
    hitRate: number;
    /** Average lock level 0 .. 1 while the link was open. */
    averageLock: number;
    pulsesFired: number;
    pulsesReceived: number;
    pulsesOffTarget: number;
    pulsesClouded: number;
    locksGained: number;
    locksLost: number;
    /** Number of 'rejected' events (a bot should never cause one). */
    rejected: number;
    /** Passes spent on each stage (0 = never reached). */
    attempts: number[];
    /** Seconds the successful pass of each stage took (0 = not completed). */
    fileSeconds: number[];
    /** Teaching topics raised, in order. */
    topics: TeachTopic[];
  };
  /** Fingerprint of the final state: equal hashes mean the sessions ended identically. */
  hash: string;
}

/**
 * A short fingerprint of a state (8 hex digits). Two states with the same
 * fingerprint are, for all practical purposes, identical in every number.
 */
export function hashState(state: State): string {
  // JSON.stringify writes the properties in the order they were created, which is
  // the same for every session, and prints numbers exactly.
  return hashString(JSON.stringify(state)).toString(16).padStart(8, '0');
}

/** Plays a session with any player function. See runSession(). */
export function runPlayer(seed: number, player: Bot, options: RunOptions = {}): SessionSummary {
  return play(seed, 'custom', player, options);
}

/**
 * Lets a bot play one whole session and reports the result.
 *
 * The same seed, policy and options always give the same summary, hash included.
 */
export function runSession(
  seed: number,
  policy: BotPolicy,
  options: RunOptions = {},
): SessionSummary {
  return play(seed, policy, createBot(policy, seed), options);
}

function play(
  seed: number,
  policy: BotPolicy | 'custom',
  player: Bot,
  options: RunOptions,
): SessionSummary {
  const relaxed = options.relaxed === true;
  const maxSeconds = options.maxSeconds ?? 300;
  const maxSteps = Math.ceil(maxSeconds / FIXED_DT - 1e-6);

  const sim = new LaserLinkSim(seed, { relaxed });
  const state = sim.state;
  const topics: TeachTopic[] = [];
  let rejected = 0;
  let steps = 0;

  while (state.phase !== 'over' && steps < maxSteps) {
    const events = sim.step(player(sim), FIXED_DT);
    steps += 1;
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      if (event === undefined) continue;
      if (event.type === 'rejected') rejected += 1;
      else if (event.type === 'teach') topics.push(event.topic);
    }
  }

  const outcome = describeOutcome(state);
  const stats = state.stats;
  const arrived = stats.pulsesReceived + stats.pulsesOffTarget + stats.pulsesClouded;
  const attempts: number[] = [];
  const fileSeconds: number[] = [];
  for (let i = 0; i < state.files.length; i++) {
    const file = state.files[i] as FileRecord;
    attempts.push(file.attempts);
    fileSeconds.push(file.seconds);
  }

  return {
    seed: state.seed,
    policy,
    relaxed,
    result: outcome === null ? 'unfinished' : outcome.result,
    reasonId: outcome === null ? 'time-limit' : outcome.reasonId,
    score: state.score,
    medal: outcome === null ? null : outcome.medal,
    seconds: state.time,
    steps,
    progress: state.progress,
    stats: {
      filesReceived: state.filesDone,
      passesUsed: CONFIG.session.passes - state.passesLeft,
      passesFailed: stats.passesFailed,
      bankedSeconds: state.bankedSeconds,
      hitRate: arrived > 0 ? stats.pulsesReceived / arrived : 0,
      averageLock: stats.linkSeconds > 0 ? stats.lockSum / stats.linkSeconds : 0,
      pulsesFired: stats.pulsesFired,
      pulsesReceived: stats.pulsesReceived,
      pulsesOffTarget: stats.pulsesOffTarget,
      pulsesClouded: stats.pulsesClouded,
      locksGained: stats.locksGained,
      locksLost: stats.locksLost,
      rejected,
      attempts,
      fileSeconds,
      topics,
    },
    hash: hashState(state),
  };
}
