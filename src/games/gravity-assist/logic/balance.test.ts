/**
 * GRAVITY ASSIST: balance.
 *
 * Four scripted players (bots.ts) each play 300 sessions in normal and in relaxed
 * mode. The tests below hold the game to its difficulty targets, so that a later
 * change to CONFIG or to a bot cannot quietly make the game unwinnable, trivial
 * or endless. The measured table is printed on every run.
 *
 * If one of these tests fails after you changed a number: look at the table, then
 * adjust CONFIG (config.ts) until the targets hold again. Do not widen the limits
 * here to make a failure go away.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { BOT_POLICIES, type BotPolicy } from './bots';
import { CONFIG } from './config';
import { runSession, type SessionSummary } from './simulate';

/** Sessions per bot and mode: seeds 1 to SEEDS. */
const SEEDS = 300;

interface Row {
  policy: BotPolicy;
  relaxed: boolean;
  sessions: SessionSummary[];
  wins: SessionSummary[];
  winRate: number;
}

const rows: Row[] = [];

function row(policy: BotPolicy, relaxed: boolean): Row {
  const found = rows.find((entry) => entry.policy === policy && entry.relaxed === relaxed);
  if (found === undefined) throw new Error('the sessions have not been played yet');
  return found;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

/** Share of the sessions whose score reaches `threshold`. */
function reaching(sessions: readonly SessionSummary[], threshold: number): number {
  if (sessions.length === 0) return 0;
  return sessions.filter((session) => session.score >= threshold).length / sessions.length;
}

function percent(share: number): string {
  return `${(share * 100).toFixed(1)} %`;
}

function formatTable(): string {
  const lines = [
    '',
    `GRAVITY ASSIST balance: seeds 1..${SEEDS} per bot and mode`,
    'mode     bot        wins   median score   median seconds   longest   flybys lost: atmosphere / weak boost / wrong side',
  ];
  for (const entry of rows) {
    const lost = [0, 0, 0];
    for (const session of entry.sessions) {
      lost[0] = (lost[0] as number) + session.stats.atmosphere;
      lost[1] = (lost[1] as number) + session.stats.weakBoost;
      lost[2] = (lost[2] as number) + session.stats.wrongSide;
    }
    lines.push(
      [
        (entry.relaxed ? 'relaxed' : 'normal').padEnd(8),
        entry.policy.padEnd(9),
        percent(entry.winRate).padStart(7),
        median(entry.sessions.map((session) => session.score))
          .toFixed(0)
          .padStart(14),
        median(entry.sessions.map((session) => session.seconds))
          .toFixed(1)
          .padStart(16),
        Math.max(...entry.sessions.map((session) => session.seconds))
          .toFixed(1)
          .padStart(9),
        `   ${lost.join(' / ')}`,
      ].join(' '),
    );
  }
  const casual = row('casual', false).wins;
  const expert = row('expert', false).wins;
  const medals = CONFIG.medals;
  lines.push(
    `medals (normal mode): bronze ${medals.bronze}, silver ${medals.silver}, gold ${medals.gold}`,
    `  casual wins reaching bronze ${percent(reaching(casual, medals.bronze))}, silver ${percent(reaching(casual, medals.silver))}, gold ${percent(reaching(casual, medals.gold))}; expert wins reaching gold ${percent(reaching(expert, medals.gold))}`,
    `  winning expert sessions last ${Math.min(...expert.map((session) => session.seconds)).toFixed(0)} to ${Math.max(...expert.map((session) => session.seconds)).toFixed(0)} s (relaxed: up to ${Math.max(...row('expert', true).wins.map((session) => session.seconds)).toFixed(0)} s)`,
    '',
  );
  return lines.join('\n');
}

beforeAll(() => {
  for (const relaxed of [false, true]) {
    for (const policy of BOT_POLICIES) {
      const sessions: SessionSummary[] = [];
      for (let seed = 1; seed <= SEEDS; seed++)
        sessions.push(runSession(seed, policy, { relaxed }));
      const wins = sessions.filter((session) => session.result === 'success');
      rows.push({ policy, relaxed, sessions, wins, winRate: wins.length / SEEDS });
    }
  }
  // Written straight to the terminal so that the table shows on every run.
  process.stdout.write(formatTable());
}, 120_000);

describe(`balance over seeds 1..${SEEDS}`, () => {
  it('expert: wins at least 97 % of the seeds, and no seed is unwinnable for it', () => {
    for (const relaxed of [false, true]) {
      const entry = row('expert', relaxed);
      expect(entry.winRate).toBeGreaterThanOrEqual(0.97);
      // The expert has no randomness of its own: a seed it loses is a seed it cannot win.
      const lost = entry.sessions.filter((session) => session.result !== 'success');
      expect(lost.map((session) => session.seed)).toEqual([]);
    }
  });

  it('casual: wins 60 to 85 % of the seeds in normal mode', () => {
    const entry = row('casual', false);
    expect(entry.winRate).toBeGreaterThanOrEqual(0.6);
    expect(entry.winRate).toBeLessThanOrEqual(0.85);
  });

  it('casual: the relaxed setting adds at least 8 points (or lifts it to 90 %)', () => {
    const normal = row('casual', false).winRate;
    const relaxed = row('casual', true).winRate;
    expect(relaxed >= normal + 0.08 || relaxed >= 0.9).toBe(true);
    expect(relaxed).toBeGreaterThan(normal);
  });

  it('careless: wins at most 15 % of the seeds', () => {
    expect(row('careless', false).winRate).toBeLessThanOrEqual(0.15);
    expect(row('careless', true).winRate).toBeLessThanOrEqual(0.15);
  });

  it('idle: never wins, and never passes a single flyby', () => {
    for (const relaxed of [false, true]) {
      const entry = row('idle', relaxed);
      expect(entry.wins).toHaveLength(0);
      for (const session of entry.sessions) {
        expect(session.reasonId).toBe('attempts-exhausted');
        expect(session.stats.stagesPassed).toBe(0);
        expect(session.score).toBe(0);
      }
    }
  });

  it('a winning expert session lasts 120 to 240 seconds', () => {
    for (const relaxed of [false, true]) {
      for (const session of row('expert', relaxed).wins) {
        expect(session.seconds).toBeGreaterThanOrEqual(120);
        expect(session.seconds).toBeLessThanOrEqual(240);
      }
    }
  });

  it('no session of any bot runs longer than 300 seconds, and every session ends', () => {
    for (const entry of rows) {
      for (const session of entry.sessions) {
        expect(session.result).not.toBe('unfinished');
        expect(session.seconds).toBeLessThanOrEqual(300);
        // The safety net that guarantees an end is never needed in real play.
        expect(session.stats.longestFlybySeconds).toBeLessThan(CONFIG.maxStageSeconds - 2);
      }
    }
  });

  it('medals: bronze for about 85 %, silver for about 40 %, gold for about 15 % of casual wins', () => {
    const casual = row('casual', false).wins;
    const bronze = reaching(casual, CONFIG.medals.bronze);
    const silver = reaching(casual, CONFIG.medals.silver);
    const gold = reaching(casual, CONFIG.medals.gold);
    expect(bronze).toBeGreaterThanOrEqual(0.78);
    expect(bronze).toBeLessThanOrEqual(0.92);
    expect(silver).toBeGreaterThanOrEqual(0.32);
    expect(silver).toBeLessThanOrEqual(0.48);
    expect(gold).toBeGreaterThanOrEqual(0.09);
    expect(gold).toBeLessThanOrEqual(0.21);
  });

  it('medals: gold for at least 70 % of expert wins', () => {
    expect(reaching(row('expert', false).wins, CONFIG.medals.gold)).toBeGreaterThanOrEqual(0.7);
    // A medal is something to earn: nobody gets one for losing.
    for (const entry of rows) {
      for (const session of entry.sessions) {
        if (session.result !== 'success') expect(session.medal).toBeNull();
      }
    }
  });

  it('the difficulty rises: casual sessions are lost in the later stages, not in the first two', () => {
    // Stage (1 to 5) in which each lost casual session ended.
    const lostAt = [0, 0, 0, 0, 0];
    for (const session of row('casual', false).sessions) {
      if (session.result === 'success') continue;
      const stage = Math.min(session.stats.stagesPassed, 4);
      lostAt[stage] = (lostAt[stage] as number) + 1;
    }
    const early = (lostAt[0] as number) + (lostAt[1] as number);
    const late = (lostAt[2] as number) + (lostAt[3] as number) + (lostAt[4] as number);
    expect(early + late).toBe(SEEDS - row('casual', false).wins.length);
    expect(early).toBeLessThan(late / 4);
  });
});
