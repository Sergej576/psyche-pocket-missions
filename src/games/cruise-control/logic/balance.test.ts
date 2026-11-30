/**
 * Balance tests for Cruise Control.
 *
 * The four bots play seeds 1..300 and the results are checked against the
 * difficulty targets of the project:
 *
 *   expert    wins at least 97% of the seeds, and no seed is unwinnable for it
 *   casual    wins 60% to 85% of the seeds; the relaxed pace raises that by at
 *             least 8 points or to at least 90%
 *   careless  wins at most 15% of the seeds
 *   idle      never wins
 *   length    a winning expert session takes 120 to 240 seconds; no session of
 *             any bot takes longer than 300 seconds
 *   medals    bronze for about 85% of the casual bot's wins, silver for about 40%,
 *             gold for about 15% of them and for at least 70% of the expert's wins
 *
 * When a test here fails after a change to config.ts or to the rules, the game
 * has become too easy, too hard or unfair: tune the numbers, do not relax the test.
 * The table printed at the top of the run shows where the game stands.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import type { BotPolicy } from './bots';
import { CONFIG } from './config';
import type { SessionSummary } from './simulate';
import { runSession } from './simulate';

/** Seeds 1..SEEDS are played by every bot at normal pace, and by the casual bot at relaxed pace. */
const SEEDS = 300;
/** The other relaxed-pace runs only confirm the picture: fewer seeds keep the test quick. */
const FEWER_SEEDS = 60;
/** Playing some 1,700 sessions takes a few seconds; slow machines get plenty of time. */
const PLAY_TIMEOUT_MS = 120_000;

interface Batch {
  policy: BotPolicy;
  relaxed: boolean;
  runs: SessionSummary[];
  wins: SessionSummary[];
  winRate: number;
}

function play(policy: BotPolicy, relaxed: boolean, seeds: number): Batch {
  const runs: SessionSummary[] = [];
  for (let seed = 1; seed <= seeds; seed++) runs.push(runSession(seed, policy, { relaxed }));
  const wins = runs.filter((run) => run.result === 'success');
  return { policy, relaxed, runs, wins, winRate: wins.length / runs.length };
}

function median(values: number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? Number.NaN;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? upper) + upper) / 2;
}

/** Share of `values` that reach `threshold`. */
function shareAtLeast(values: number[], threshold: number): number {
  if (values.length === 0) return 0;
  return values.filter((value) => value >= threshold).length / values.length;
}

function percent(share: number): string {
  return `${(share * 100).toFixed(1)}%`;
}

function tableRow(batch: Batch): string {
  const reasons = new Map<string, number>();
  for (const run of batch.runs) reasons.set(run.reasonId, (reasons.get(run.reasonId) ?? 0) + 1);
  const outcome = [...reasons.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([reason, count]) => `${reason} ${count}`)
    .join(', ');
  return [
    batch.policy.padEnd(9),
    (batch.relaxed ? 'relaxed' : 'normal').padEnd(8),
    String(batch.runs.length).padStart(5),
    percent(batch.winRate).padStart(7),
    median(batch.runs.map((run) => run.score))
      .toFixed(0)
      .padStart(7),
    median(batch.runs.map((run) => run.seconds))
      .toFixed(1)
      .padStart(8),
    `  ${outcome}`,
  ].join(' ');
}

describe('balance over seeds 1..300', () => {
  let expert: Batch;
  let expertRelaxed: Batch;
  let casual: Batch;
  let casualRelaxed: Batch;
  let careless: Batch;
  let carelessRelaxed: Batch;
  let idle: Batch;
  let idleRelaxed: Batch;
  let all: Batch[];

  beforeAll(() => {
    expert = play('expert', false, SEEDS);
    expertRelaxed = play('expert', true, FEWER_SEEDS);
    casual = play('casual', false, SEEDS);
    casualRelaxed = play('casual', true, SEEDS);
    careless = play('careless', false, SEEDS);
    carelessRelaxed = play('careless', true, FEWER_SEEDS);
    idle = play('idle', false, SEEDS);
    idleRelaxed = play('idle', true, FEWER_SEEDS);
    all = [
      expert,
      expertRelaxed,
      casual,
      casualRelaxed,
      careless,
      carelessRelaxed,
      idle,
      idleRelaxed,
    ];

    const casualScores = casual.wins.map((run) => run.score);
    const expertScores = expert.wins.map((run) => run.score);
    const { bronze, silver, gold } = CONFIG.medals;
    console.info(
      [
        '',
        'Cruise Control balance',
        'bot       pace     seeds     win   score  seconds  outcomes',
        ...all.map(tableRow),
        `medals: bronze ${bronze} = ${percent(shareAtLeast(casualScores, bronze))} of casual wins, ` +
          `silver ${silver} = ${percent(shareAtLeast(casualScores, silver))}, ` +
          `gold ${gold} = ${percent(shareAtLeast(casualScores, gold))} ` +
          `(and ${percent(shareAtLeast(expertScores, gold))} of expert wins)`,
        '',
      ].join('\n'),
    );
  }, PLAY_TIMEOUT_MS);

  it('expert wins every seed: the game is always winnable', () => {
    expect(expert.runs.filter((run) => run.result !== 'success').map((run) => run.seed)).toEqual(
      [],
    );
    expect(expertRelaxed.winRate).toBe(1);
    expect(expert.winRate).toBeGreaterThanOrEqual(0.97);
  });

  it('casual wins between 60% and 85% of the seeds', () => {
    expect(casual.winRate).toBeGreaterThanOrEqual(0.6);
    expect(casual.winRate).toBeLessThanOrEqual(0.85);
  });

  it('the relaxed pace helps the casual player by at least 8 points, or to 90%', () => {
    const helped = casualRelaxed.winRate - casual.winRate >= 0.08 || casualRelaxed.winRate >= 0.9;
    expect(
      helped,
      `normal ${percent(casual.winRate)}, relaxed ${percent(casualRelaxed.winRate)}`,
    ).toBe(true);
    expect(casualRelaxed.winRate).toBeGreaterThan(casual.winRate);
  });

  it('careless wins at most 15% of the seeds', () => {
    expect(careless.winRate).toBeLessThanOrEqual(0.15);
    expect(carelessRelaxed.winRate).toBeLessThanOrEqual(0.15);
  });

  it('idle never wins', () => {
    expect(idle.wins).toHaveLength(0);
    expect(idleRelaxed.wins).toHaveLength(0);
  });

  it('a winning expert session lasts between 120 and 240 seconds', () => {
    for (const batch of [expert, expertRelaxed]) {
      const seconds = batch.wins.map((run) => run.seconds);
      expect(Math.min(...seconds)).toBeGreaterThanOrEqual(120);
      expect(Math.max(...seconds)).toBeLessThanOrEqual(240);
    }
  });

  it('no session of any bot runs longer than 300 seconds: the rules always end it', () => {
    for (const batch of all) {
      for (const run of batch.runs) {
        expect(run.reasonId, `${batch.policy} seed ${run.seed}`).not.toBe('timeout');
        expect(run.seconds, `${batch.policy} seed ${run.seed}`).toBeLessThanOrEqual(300);
      }
    }
  });

  it('medal thresholds fit the rule of thumb', () => {
    const { bronze, silver, gold } = CONFIG.medals;
    const casualScores = casual.wins.map((run) => run.score);
    const expertScores = expert.wins.map((run) => run.score);
    // About 85%, 40% and 15% of the casual bot's wins.
    expect(shareAtLeast(casualScores, bronze)).toBeGreaterThanOrEqual(0.78);
    expect(shareAtLeast(casualScores, bronze)).toBeLessThanOrEqual(0.92);
    expect(shareAtLeast(casualScores, silver)).toBeGreaterThanOrEqual(0.32);
    expect(shareAtLeast(casualScores, silver)).toBeLessThanOrEqual(0.48);
    expect(shareAtLeast(casualScores, gold)).toBeGreaterThanOrEqual(0.09);
    expect(shareAtLeast(casualScores, gold)).toBeLessThanOrEqual(0.21);
    // Gold must be within reach of good play.
    expect(shareAtLeast(expertScores, gold)).toBeGreaterThanOrEqual(0.7);
    // Medals are for arriving: a failed session never gets one.
    for (const batch of all) {
      for (const run of batch.runs) {
        if (run.result === 'failure') expect(run.medal).toBeNull();
      }
    }
  });

  it('the bots behave like the players they stand for', () => {
    const mean = (values: number[]): number =>
      values.reduce((sum, value) => sum + value, 0) / values.length;

    // Expert: nothing refused, never in safe mode, on time, every opportunity taken.
    expect(expert.runs.every((run) => run.stats.rejections === 0)).toBe(true);
    expect(expert.runs.every((run) => run.stats.safeModes === 0)).toBe(true);
    expect(expert.runs.every((run) => run.reasonId === 'default')).toBe(true);
    expect(mean(expert.runs.map((run) => run.breakdown.onTime))).toBeGreaterThan(
      CONFIG.score.onTimeBonus * 0.95,
    );
    expect(mean(expert.runs.map((run) => run.stats.opportunitiesCaptured))).toBeGreaterThan(10.5);

    // Casual: misses about a third of the opportunities and sometimes ends up in safe mode.
    const captured = mean(
      casual.runs.map((run) => run.stats.opportunitiesCaptured / run.stats.opportunitiesOffered),
    );
    expect(captured).toBeGreaterThan(0.5);
    expect(captured).toBeLessThan(0.8);
    const withSafeMode = casual.runs.filter((run) => run.stats.safeModes > 0).length;
    expect(withSafeMode / casual.runs.length).toBeGreaterThan(0.1);
    expect(withSafeMode / casual.runs.length).toBeLessThan(0.6);
    expect(median(casual.runs.map((run) => run.stats.checkIns))).toBeLessThan(
      median(expert.runs.map((run) => run.stats.checkIns)),
    );

    // Careless and idle: no check-ins, no science.
    for (const batch of [careless, idle]) {
      expect(batch.runs.every((run) => run.stats.checkIns === 0)).toBe(true);
      expect(batch.runs.every((run) => run.stats.dataDownlinked === 0)).toBe(true);
    }
  });
});
