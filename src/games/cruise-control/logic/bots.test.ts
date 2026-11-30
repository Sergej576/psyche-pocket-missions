/**
 * Tests for the scripted players and for runSession(): they must be repeatable,
 * independent of each other, and must only act on what a player can see.
 */

import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/engine/api';
import type { BotPolicy } from './bots';
import { BOT_POLICIES, createBot } from './bots';
import { CONFIG } from './config';
import type { State } from './sim';
import { CruiseControlSim, MAX_HEATERS, MAX_THROTTLE } from './sim';
import { hashState, runSession } from './simulate';

/** The same type without "readonly", so that a test can set up a situation. */
type Writable<T> = T extends readonly (infer Item)[]
  ? Writable<Item>[]
  : T extends object
    ? { -readonly [Key in keyof T]: Writable<T[Key]> }
    : T;

/**
 * Lets a bot play until `untilMonth` and returns everything it asked for, one
 * line per step. `prepare` may change the simulation before the first step.
 */
function record(
  policy: BotPolicy,
  seed: number,
  untilMonth: number,
  prepare?: (state: Writable<State>) => void,
): string[] {
  const sim = new CruiseControlSim(seed, { relaxed: false });
  prepare?.(sim.state as Writable<State>);
  const bot = createBot(policy, seed);
  const lines: string[] = [];
  while (!sim.state.ended && sim.state.month < untilMonth) {
    const input = bot(sim);
    const levels = `${input.throttle}${input.heaters}${input.science ? 'S' : '-'}`;
    lines.push(`${levels}${input.checkIn ? 'C' : '-'}${input.switchLine ? 'L' : '-'}`);
    sim.step(input, FIXED_DT);
  }
  return lines;
}

describe('bots', () => {
  it('offers the four policies', () => {
    expect(BOT_POLICIES).toEqual(['expert', 'casual', 'careless', 'idle']);
  });

  it('always ask for levels the controls have', () => {
    for (const policy of BOT_POLICIES) {
      const sim = new CruiseControlSim(3, { relaxed: false });
      const bot = createBot(policy, 3);
      while (!sim.state.ended) {
        const input = bot(sim);
        expect(Number.isInteger(input.throttle)).toBe(true);
        expect(input.throttle).toBeGreaterThanOrEqual(0);
        expect(input.throttle).toBeLessThanOrEqual(MAX_THROTTLE);
        expect(Number.isInteger(input.heaters)).toBe(true);
        expect(input.heaters).toBeGreaterThanOrEqual(0);
        expect(input.heaters).toBeLessThanOrEqual(MAX_HEATERS);
        sim.step(input, FIXED_DT);
      }
    }
  });

  it('reuse one input object instead of creating a new one per step', () => {
    for (const policy of BOT_POLICIES) {
      const sim = new CruiseControlSim(1, { relaxed: false });
      const bot = createBot(policy, 1);
      const first = bot(sim);
      sim.step(first, FIXED_DT);
      expect(bot(sim)).toBe(first);
    }
  });

  it('idle never touches anything', () => {
    const lines = record('idle', 5, 100);
    expect(new Set(lines)).toEqual(new Set(['00---']));
  });

  it('careless keeps full throttle, never checks in and never touches heaters or science', () => {
    const lines = record('careless', 5, 100);
    for (const line of lines) {
      expect(line.startsWith(`${MAX_THROTTLE}0-`)).toBe(true);
      expect(line.charAt(3)).toBe('-');
    }
    // The one thing it does: press the backup-line button when the game asks for it.
    expect(lines.some((line) => line.endsWith('L'))).toBe(true);
  });

  it('expert never has an action refused', () => {
    for (let seed = 1; seed <= 25; seed++) {
      expect(runSession(seed, 'expert').stats.rejections, `seed ${seed}`).toBe(0);
    }
  });

  it('play the same session again for the same seed', () => {
    for (const policy of BOT_POLICIES) {
      expect(record(policy, 12, 100)).toEqual(record(policy, 12, 100));
    }
  });

  it('use their own randomness: another bot seed plays differently on the same session', () => {
    const play = (botSeed: number): string => {
      const sim = new CruiseControlSim(4, { relaxed: false });
      const bot = createBot('casual', botSeed);
      while (!sim.state.ended) sim.step(bot(sim), FIXED_DT);
      return hashState(sim.state);
    };
    expect(play(1)).toBe(play(1));
    expect(play(1)).not.toBe(play(2));
  });

  it('do not share anything: two bots playing side by side play as if alone', () => {
    const alone = runSession(6, 'casual');
    const simA = new CruiseControlSim(6, { relaxed: false });
    const simB = new CruiseControlSim(7, { relaxed: false });
    const botA = createBot('casual', 6);
    const botB = createBot('casual', 7);
    while (!simA.state.ended || !simB.state.ended) {
      if (!simA.state.ended) simA.step(botA(simA), FIXED_DT);
      if (!simB.state.ended) simB.step(botB(simB), FIXED_DT);
    }
    expect(hashState(simA.state)).toBe(alone.stateHash);
    expect(hashState(simB.state)).toBe(runSession(7, 'casual').stateHash);
  });
});

describe('bots only use what a player can see', () => {
  const players: BotPolicy[] = ['expert', 'casual'];

  it('do not react to a solar storm before it is announced', () => {
    for (const policy of players) {
      for (const seed of [2, 3, 5, 8]) {
        const original = new CruiseControlSim(seed, { relaxed: false }).state.storms;
        const last = original.length - 1;
        const announce = original[last]?.announceMonth ?? 0;
        const moved = record(policy, seed, announce, (state) => {
          const storm = state.storms[last];
          if (storm === undefined) return;
          storm.announceMonth += 3;
          storm.month += 3;
        });
        expect(moved, `${policy} seed ${seed}`).toEqual(record(policy, seed, announce));
      }
    }
  });

  it('do not react to a solar conjunction before it is announced', () => {
    for (const policy of players) {
      for (const seed of [2, 3, 5, 8]) {
        const original = new CruiseControlSim(seed, { relaxed: false }).state.conjunctions;
        const announce = original[1]?.announceMonth ?? 0;
        const moved = record(policy, seed, announce, (state) => {
          const blackout = state.conjunctions[1];
          if (blackout === undefined) return;
          blackout.announceMonth += 2;
          blackout.startMonth += 2;
          blackout.endMonth += 2;
        });
        expect(moved, `${policy} seed ${seed}`).toEqual(record(policy, seed, announce));
      }
    }
  });

  it('do not react to a routine instrument check before it opens', () => {
    for (const policy of players) {
      for (const seed of [2, 3, 5, 8]) {
        const original = new CruiseControlSim(seed, { relaxed: false }).state.opportunities;
        const index = original.findIndex((item) => item.id === 'routine-check');
        const opens = original[index]?.startMonth ?? 0;
        const moved = record(policy, seed, opens, (state) => {
          const check = state.opportunities[index];
          if (check === undefined) return;
          check.startMonth += 2;
          check.endMonth += 2;
        });
        expect(moved, `${policy} seed ${seed}`).toEqual(record(policy, seed, opens));
      }
    }
  });
});

describe('runSession', () => {
  it('reports the outcome, the score parts, key statistics and a state hash', () => {
    const summary = runSession(1, 'expert');
    expect(summary).toMatchObject({
      seed: 1,
      policy: 'expert',
      relaxed: false,
      result: 'success',
      reasonId: 'default',
      progress: 1,
    });
    expect(summary.score).toBe(summary.breakdown.total);
    expect(summary.breakdown.arrival).toBe(CONFIG.score.arrival);
    expect(summary.seconds).toBeCloseTo(summary.steps * FIXED_DT, 6);
    expect(summary.stats.endMonth).toBeCloseTo(summary.seconds / CONFIG.clock.secondsPerMonth, 1);
    expect(summary.stats.checkIns).toBeGreaterThan(10);
    expect(summary.stats.xenonLeftKg).toBeGreaterThan(0);
    expect(summary.stats.opportunitiesOffered).toBe(11);
    expect(summary.medal).toBe('gold');
    expect(summary.stateHash).toMatch(/^[0-9a-f]{8}$/);
  });

  it('is deterministic: the same seed, policy and options give the same summary', () => {
    for (const policy of BOT_POLICIES) {
      expect(runSession(9, policy)).toEqual(runSession(9, policy));
      expect(runSession(9, policy, { relaxed: true })).toEqual(
        runSession(9, policy, { relaxed: true }),
      );
    }
  });

  it('gives different sessions for different seeds and for the relaxed pace', () => {
    const hashes = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) hashes.add(runSession(seed, 'casual').stateHash);
    expect(hashes.size).toBe(20);
    const normal = runSession(9, 'expert');
    const relaxed = runSession(9, 'expert', { relaxed: true });
    expect(relaxed.relaxed).toBe(true);
    expect(relaxed.stateHash).not.toBe(normal.stateHash);
    expect(relaxed.seconds).toBeGreaterThan(normal.seconds * 1.2);
  });

  it('reports failures with their reason', () => {
    const idle = runSession(1, 'idle');
    expect(idle.result).toBe('failure');
    expect(['frozen', 'late']).toContain(idle.reasonId);
    expect(idle.medal).toBeNull();
    expect(idle.breakdown.arrival).toBe(0);
    expect(idle.progress).toBeLessThan(1);
  });

  it('gives up after maxSeconds and says so', () => {
    const summary = runSession(1, 'idle', { maxSeconds: 10 });
    expect(summary.result).toBe('failure');
    expect(summary.reasonId).toBe('timeout');
    expect(summary.steps).toBe(600);
    expect(summary.seconds).toBeCloseTo(10, 6);
  });

  it('hashes equal states to equal fingerprints', () => {
    const a = new CruiseControlSim(5, { relaxed: false });
    const b = new CruiseControlSim(5, { relaxed: false });
    expect(hashState(a.state)).toBe(hashState(b.state));
    b.step(
      { throttle: 1, heaters: 0, science: false, checkIn: false, switchLine: false },
      FIXED_DT,
    );
    expect(hashState(a.state)).not.toBe(hashState(b.state));
  });
});
