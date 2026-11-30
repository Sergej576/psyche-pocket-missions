/**
 * Difficulty targets of Laser Link, measured with the bots over seeds 1 .. 300.
 *
 * These tests are the safety net for tuning: change a number in config.ts, run
 * `npx vitest run src/games/laser-link`, read the table that is printed, and see at
 * once whether the game is still winnable, fair and not trivial.
 *
 * Targets (from the design brief):
 *   expert    wins at least 97 % of the seeds and loses none; a win takes 120-240 s
 *   casual    wins 60-85 % in normal mode; relaxed mode adds at least 8 points
 *             or lifts it to at least 90 %
 *   careless  wins at most 15 % (never aiming ahead must not work)
 *   idle      never wins
 *   everyone  no session lasts longer than 300 s
 *   medals    bronze for about 85 % of the casual wins, silver for about 40 %,
 *             gold for about 15 % and for at least 70 % of the expert wins
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { BOT_POLICIES, type BotPolicy, createOracle } from './bots';
import { CONFIG } from './config';
import { runPlayer, runSession, type SessionSummary } from './simulate';

const SEEDS = 300;
const MODES = ['normal', 'relaxed'] as const;
type Mode = (typeof MODES)[number];

const sessions = new Map<string, SessionSummary[]>();

function of(policy: BotPolicy, mode: Mode): SessionSummary[] {
  const list = sessions.get(`${policy}/${mode}`);
  if (list === undefined) throw new Error('Sessions were not run.');
  return list;
}

function wins(list: readonly SessionSummary[]): SessionSummary[] {
  return list.filter((session) => session.result === 'success');
}

/** Share of the sessions that were won, in percent. */
function winRate(list: readonly SessionSummary[]): number {
  return (100 * wins(list).length) / list.length;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] as number;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] as number) + upper) / 2;
}

/** Share of the given sessions with at least this score, in percent. */
function shareWithScore(list: readonly SessionSummary[], score: number): number {
  return (100 * list.filter((session) => session.score >= score).length) / list.length;
}

function column(text: string | number, width: number): string {
  return String(text).padStart(width);
}

beforeAll(() => {
  for (const policy of BOT_POLICIES) {
    for (const mode of MODES) {
      const list: SessionSummary[] = [];
      for (let seed = 1; seed <= SEEDS; seed++) {
        list.push(runSession(seed, policy, { relaxed: mode === 'relaxed' }));
      }
      sessions.set(`${policy}/${mode}`, list);
    }
  }

  const lines = [
    `Laser Link balance, seeds 1..${SEEDS}`,
    'bot       mode      win %   median score   median s   shortest s   longest s   files (median)',
  ];
  for (const policy of BOT_POLICIES) {
    for (const mode of MODES) {
      const list = of(policy, mode);
      const seconds = list.map((session) => session.seconds);
      lines.push(
        [
          policy.padEnd(9),
          mode.padEnd(8),
          column(winRate(list).toFixed(1), 6),
          column(median(list.map((session) => session.score)), 14),
          column(median(seconds).toFixed(1), 10),
          column(Math.min(...seconds).toFixed(1), 12),
          column(Math.max(...seconds).toFixed(1), 11),
          column(median(list.map((session) => session.stats.filesReceived)), 9),
        ].join(' '),
      );
    }
  }
  const casualWins = wins(of('casual', 'normal'));
  const expertWins = wins(of('expert', 'normal'));
  const { bronze, silver, gold } = CONFIG.medals;
  lines.push(
    `medals ${bronze}/${silver}/${gold}: casual wins reaching bronze ` +
      `${shareWithScore(casualWins, bronze).toFixed(0)} %, silver ` +
      `${shareWithScore(casualWins, silver).toFixed(0)} %, gold ` +
      `${shareWithScore(casualWins, gold).toFixed(0)} %; expert wins reaching gold ` +
      `${shareWithScore(expertWins, gold).toFixed(0)} %`,
  );
  console.info(lines.join('\n'));
}, 120_000);

describe('expert bot (the game is winnable)', () => {
  it('wins at least 97 % of the seeds', () => {
    for (const mode of MODES) expect(winRate(of('expert', mode))).toBeGreaterThanOrEqual(97);
  });

  it('finds no seed it cannot win', () => {
    for (const mode of MODES) {
      const lost = of('expert', mode)
        .filter((session) => session.result !== 'success')
        .map((session) => session.seed);
      expect(lost).toEqual([]);
    }
  });

  it('needs between 120 and 240 seconds for a win', () => {
    for (const mode of MODES) {
      for (const session of wins(of('expert', mode))) {
        expect(session.seconds).toBeGreaterThanOrEqual(120);
        expect(session.seconds).toBeLessThanOrEqual(240);
      }
    }
  });

  it('finishes each file with about a third of the pass to spare', () => {
    const spare = wins(of('expert', 'normal')).map(
      (session) => session.stats.bankedSeconds / (4 * CONFIG.pass.seconds),
    );
    expect(median(spare)).toBeGreaterThan(0.27);
    expect(median(spare)).toBeLessThan(0.4);
  });
});

describe('perfect player (every seed is winnable with room to spare)', () => {
  it('wins every seed in both modes without wasting a pass', () => {
    const oracle = createOracle();
    for (const relaxed of [false, true]) {
      for (let seed = 1; seed <= SEEDS; seed++) {
        const session = runPlayer(seed, oracle, { relaxed });
        expect(session.result).toBe('success');
        expect(session.stats.passesUsed).toBe(4);
        expect(session.stats.pulsesOffTarget).toBe(0);
        // Even the slowest file leaves a fifth of the pass unused.
        const slowest = Math.max(...session.stats.fileSeconds);
        expect(slowest).toBeLessThan(0.8 * CONFIG.pass.seconds);
      }
    }
  });
});

describe('casual bot (the game is fair for a first-time player)', () => {
  it('wins between 60 % and 85 % of the seeds in normal mode', () => {
    const rate = winRate(of('casual', 'normal'));
    expect(rate).toBeGreaterThanOrEqual(60);
    expect(rate).toBeLessThanOrEqual(85);
  });

  it('is helped by relaxed mode: at least 8 points more, or at least 90 %', () => {
    const normal = winRate(of('casual', 'normal'));
    const relaxed = winRate(of('casual', 'relaxed'));
    expect(relaxed).toBeGreaterThanOrEqual(Math.min(normal + 8, 90));
    expect(relaxed).toBeGreaterThan(normal);
  });

  it('gets past the first stage and usually reaches the last one', () => {
    const list = of('casual', 'normal');
    const reached = (stage: number) =>
      (100 * list.filter((session) => (session.stats.attempts[stage] ?? 0) > 0).length) /
      list.length;
    expect(reached(1)).toBe(100);
    expect(reached(3)).toBeGreaterThan(70);
  });

  it('does not win more easily than the expert', () => {
    expect(median(of('casual', 'normal').map((session) => session.score))).toBeLessThan(
      median(of('expert', 'normal').map((session) => session.score)),
    );
    expect(median(wins(of('casual', 'normal')).map((session) => session.seconds))).toBeGreaterThan(
      median(wins(of('expert', 'normal')).map((session) => session.seconds)),
    );
  });
});

describe('careless bot (the lesson is needed)', () => {
  it('wins at most 15 % of the seeds', () => {
    for (const mode of MODES) expect(winRate(of('careless', mode))).toBeLessThanOrEqual(15);
  });

  it('clears stage 1 at best and never gets through stage 3', () => {
    const normal = of('careless', 'normal').map((session) => session.stats.filesReceived);
    expect(median(normal)).toBeLessThanOrEqual(1);
    for (const mode of MODES) {
      const files = of('careless', mode).map((session) => session.stats.filesReceived);
      expect(Math.max(...files)).toBeLessThanOrEqual(2);
    }
  });

  it('runs out of passes', () => {
    for (const session of of('careless', 'normal')) {
      expect(session.reasonId).toBe('passes-exhausted');
      expect(session.stats.passesUsed).toBe(CONFIG.session.passes);
    }
  });
});

describe('idle bot (doing nothing never works)', () => {
  it('never wins', () => {
    for (const mode of MODES) {
      expect(winRate(of('idle', mode))).toBe(0);
      expect(Math.max(...of('idle', mode).map((session) => session.stats.filesReceived))).toBe(0);
    }
  });
});

describe('every session', () => {
  it('ends by its own rules within 300 seconds', () => {
    for (const policy of BOT_POLICIES) {
      for (const mode of MODES) {
        for (const session of of(policy, mode)) {
          expect(session.result).not.toBe('unfinished');
          expect(session.seconds).toBeLessThanOrEqual(300);
        }
      }
    }
  });

  it('is played without a single rejected input', () => {
    for (const policy of BOT_POLICIES) {
      for (const mode of MODES) {
        expect(of(policy, mode).reduce((sum, session) => sum + session.stats.rejected, 0)).toBe(0);
      }
    }
  });

  it('gives a whole-number score, and a medal only for a win', () => {
    for (const policy of BOT_POLICIES) {
      for (const session of of(policy, 'normal')) {
        expect(Number.isInteger(session.score)).toBe(true);
        if (session.result !== 'success') expect(session.medal).toBeNull();
      }
    }
  });
});

describe('medals', () => {
  const { bronze, silver, gold } = CONFIG.medals;

  it('bronze is reached by about 85 % of the casual wins', () => {
    const share = shareWithScore(wins(of('casual', 'normal')), bronze);
    expect(share).toBeGreaterThanOrEqual(77);
    expect(share).toBeLessThanOrEqual(93);
  });

  it('silver is reached by about 40 % of the casual wins', () => {
    const share = shareWithScore(wins(of('casual', 'normal')), silver);
    expect(share).toBeGreaterThanOrEqual(30);
    expect(share).toBeLessThanOrEqual(50);
  });

  it('gold is reached by about 15 % of the casual wins', () => {
    const share = shareWithScore(wins(of('casual', 'normal')), gold);
    expect(share).toBeGreaterThanOrEqual(8);
    expect(share).toBeLessThanOrEqual(22);
  });

  it('gold is reached by at least 70 % of the expert wins', () => {
    expect(shareWithScore(wins(of('expert', 'normal')), gold)).toBeGreaterThanOrEqual(70);
  });

  it('matches what runSession reports', () => {
    for (const session of wins(of('casual', 'normal'))) {
      const expected =
        session.score >= gold
          ? 'gold'
          : session.score >= silver
            ? 'silver'
            : session.score >= bronze
              ? 'bronze'
              : null;
      expect(session.medal).toBe(expected);
    }
  });
});
