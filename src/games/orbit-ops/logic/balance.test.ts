/**
 * ORBIT OPS - balance tests.
 *
 * Every bot plays seeds 1..300 in normal and in relaxed mode (2400 sessions, a
 * few seconds). The table is printed, and the difficulty targets of the design
 * are asserted with some tolerance, so that later tuning of config.ts cannot
 * silently make the game unwinnable, trivial or unfair:
 *
 *   expert    wins at least 97% of seeds, and no seed is unwinnable
 *   casual    wins 60-85% in normal mode; relaxed mode adds at least 8 points
 *             (or lifts it to 90%)
 *   careless  wins at most 15%
 *   idle      never wins
 *   time      a winning expert session lasts 120-240 s; nothing runs past 300 s
 *   medals    about 85% / 40% / 15% of casual wins reach bronze / silver / gold,
 *             and at least 70% of expert wins reach gold
 *
 * If a test here fails after you changed a number in config.ts, the change moved
 * the difficulty. Decide whether that is what you want before touching the limits.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { BOT_POLICIES, type BotPolicy } from './bots';
import { CONFIG } from './config';
import { bestPlan, hindsightPlanForSeed } from './plan';
import { medalFor } from './sim';
import { runSession, type SessionSummary } from './simulate';

const SEED_COUNT = 300;
const SEEDS = Array.from({ length: SEED_COUNT }, (_, i) => i + 1);

type Mode = 'normal' | 'relaxed';
const MODES: readonly Mode[] = ['normal', 'relaxed'];

const sessions = {} as Record<Mode, Record<BotPolicy, SessionSummary[]>>;

function median(values: number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

function wins(list: SessionSummary[]): SessionSummary[] {
  return list.filter((s) => s.result === 'success');
}

function winRate(list: SessionSummary[]): number {
  return wins(list).length / list.length;
}

/** Share of the given sessions whose score reaches `threshold`. */
function share(list: SessionSummary[], threshold: number): number {
  return list.filter((s) => s.score >= threshold).length / list.length;
}

beforeAll(() => {
  for (const mode of MODES) {
    sessions[mode] = {} as Record<BotPolicy, SessionSummary[]>;
    for (const policy of BOT_POLICIES) {
      sessions[mode][policy] = SEEDS.map((seed) =>
        runSession(seed, policy, { relaxed: mode === 'relaxed' }),
      );
    }
  }

  const rows: string[] = [];
  rows.push(`ORBIT OPS balance over seeds 1..${SEED_COUNT}`);
  rows.push('bot       mode     win rate  median score  median seconds  seconds min..max');
  for (const policy of BOT_POLICIES) {
    for (const mode of MODES) {
      const list = sessions[mode][policy];
      const seconds = list.map((s) => s.seconds);
      rows.push(
        [
          policy.padEnd(9),
          mode.padEnd(8),
          `${(100 * winRate(list)).toFixed(1)}%`.padStart(8),
          String(median(list.map((s) => s.score))).padStart(13),
          median(seconds).toFixed(1).padStart(15),
          `${Math.min(...seconds).toFixed(0)}..${Math.max(...seconds).toFixed(0)}`.padStart(17),
        ].join(' '),
      );
    }
  }
  const casualWins = wins(sessions.normal.casual);
  const expertWins = wins(sessions.normal.expert);
  const { bronze, silver, gold } = CONFIG.medals;
  const pct = (value: number) => `${(100 * value).toFixed(0)}%`;
  rows.push(
    `medals ${bronze}/${silver}/${gold}: casual wins reaching bronze ${pct(share(casualWins, bronze))}, ` +
      `silver ${pct(share(casualWins, silver))}, gold ${pct(share(casualWins, gold))}; ` +
      `expert wins reaching gold ${pct(share(expertWins, gold))}`,
  );
  console.info(rows.join('\n'));
});

describe('balance: who wins', () => {
  it('the expert wins at least 97% of seeds', () => {
    expect(winRate(sessions.normal.expert)).toBeGreaterThanOrEqual(0.97);
    expect(winRate(sessions.relaxed.expert)).toBeGreaterThanOrEqual(0.97);
  });

  it('no seed is unwinnable', () => {
    for (const mode of MODES) {
      const relaxed = mode === 'relaxed';
      for (const seed of SEEDS) {
        // A winning plan exists by the forecast alone ...
        expect(bestPlan(seed, { relaxed }).wins, `seed ${seed} ${mode} (forecast)`).toBe(true);
        // ... and still exists once the seed's surprises are counted in.
        expect(hindsightPlanForSeed(seed, relaxed).wins, `seed ${seed} ${mode} (hindsight)`).toBe(
          true,
        );
      }
    }
  });

  it('a casual first-time player wins 60-85% of seeds', () => {
    const rate = winRate(sessions.normal.casual);
    expect(rate).toBeGreaterThanOrEqual(0.6);
    expect(rate).toBeLessThanOrEqual(0.85);
  });

  it('relaxed mode helps the casual player by at least 8 points (or to 90%)', () => {
    const normal = winRate(sessions.normal.casual);
    const relaxed = winRate(sessions.relaxed.casual);
    expect(relaxed >= normal + 0.08 || relaxed >= 0.9).toBe(true);
    expect(relaxed).toBeGreaterThan(normal);
  });

  it('relaxed mode never makes a seed harder for the planner', () => {
    for (const seed of SEEDS.slice(0, 60)) {
      expect(bestPlan(seed, { relaxed: true }).score).toBeGreaterThanOrEqual(bestPlan(seed).score);
    }
  });

  it('a careless player wins at most 15% of seeds', () => {
    expect(winRate(sessions.normal.careless)).toBeLessThanOrEqual(0.15);
    // Careless play must stay clearly worse than casual play.
    expect(winRate(sessions.normal.careless)).toBeLessThan(winRate(sessions.normal.casual) - 0.3);
  });

  it('an idle player never wins', () => {
    expect(wins(sessions.normal.idle)).toHaveLength(0);
    expect(wins(sessions.relaxed.idle)).toHaveLength(0);
  });

  it('skill shows in the score: expert above casual above careless above idle', () => {
    const score = (policy: BotPolicy) => median(sessions.normal[policy].map((s) => s.score));
    expect(score('expert')).toBeGreaterThan(score('casual'));
    expect(score('casual')).toBeGreaterThan(score('careless'));
    expect(score('careless')).toBeGreaterThan(score('idle'));
  });
});

describe('balance: session length', () => {
  it('a winning expert session lasts between 120 and 240 seconds', () => {
    for (const mode of MODES) {
      for (const session of wins(sessions[mode].expert)) {
        expect(session.seconds, `seed ${session.seed} ${mode}`).toBeGreaterThanOrEqual(120);
        expect(session.seconds, `seed ${session.seed} ${mode}`).toBeLessThanOrEqual(240);
      }
    }
  });

  it('no session of any bot runs longer than 300 seconds', () => {
    for (const mode of MODES) {
      for (const policy of BOT_POLICIES) {
        for (const session of sessions[mode][policy]) {
          expect(session.result, `${policy} seed ${session.seed} ${mode}`).not.toBe('unfinished');
          expect(session.seconds).toBeLessThanOrEqual(CONFIG.time.capSeconds);
        }
      }
    }
  });
});

describe('balance: medals', () => {
  it('casual wins: about 85% reach bronze, about 40% silver, about 15% gold', () => {
    const casualWins = wins(sessions.normal.casual);
    const { bronze, silver, gold } = CONFIG.medals;
    expect(share(casualWins, bronze)).toBeGreaterThanOrEqual(0.75);
    expect(share(casualWins, bronze)).toBeLessThanOrEqual(0.95);
    expect(share(casualWins, silver)).toBeGreaterThanOrEqual(0.28);
    expect(share(casualWins, silver)).toBeLessThanOrEqual(0.52);
    expect(share(casualWins, gold)).toBeGreaterThanOrEqual(0.07);
    expect(share(casualWins, gold)).toBeLessThanOrEqual(0.23);
  });

  it('at least 70% of expert wins reach gold', () => {
    expect(share(wins(sessions.normal.expert), CONFIG.medals.gold)).toBeGreaterThanOrEqual(0.7);
  });

  it('the summaries carry the medal the thresholds give', () => {
    for (const policy of BOT_POLICIES) {
      for (const session of sessions.normal[policy]) {
        expect(session.medal).toBe(medalFor(session.score, session.result === 'success'));
      }
    }
  });

  it('the best plan of every seed is worth gold, so gold is always within reach', () => {
    for (const seed of SEEDS) {
      expect(bestPlan(seed).score, `seed ${seed}`).toBeGreaterThanOrEqual(CONFIG.medals.gold);
    }
  });

  it('the expert comes close to the best plan the forecast allows', () => {
    const ratios = sessions.normal.expert.map((s) => s.score / bestPlan(s.seed).score);
    const mean = ratios.reduce((sum, r) => sum + r, 0) / ratios.length;
    expect(mean).toBeGreaterThan(0.95);
    expect(Math.min(...ratios)).toBeGreaterThan(0.85);
  });
});
