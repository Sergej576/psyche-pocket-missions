/**
 * The scripted players and the session runner: they are test instruments, so they
 * get tests of their own. A bot that cheats, drifts or depends on hidden state
 * would make every balance number meaningless.
 */

import { describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from '@/engine/api';
import { BOT_POLICIES, type Bot, type BotPolicy, createBot, createOracle } from './bots';
import { CONFIG } from './config';
import { type Input, LaserLinkSim, leadTarget, medalFor, receiverX, type State } from './sim';
import { hashState, runPlayer, runSession } from './simulate';

const DT = FIXED_DT;
const NORMAL = { relaxed: false };

/** Plays `steps` steps and returns every aimDelta the bot produced. */
function recordInputs(policy: BotPolicy, seed: number, steps: number): number[] {
  const sim = new LaserLinkSim(seed, NORMAL);
  const bot = createBot(policy, seed);
  const inputs: number[] = [];
  for (let i = 0; i < steps; i++) {
    const input = bot(sim);
    inputs.push(input.aimDelta);
    sim.step(input, DT);
  }
  return inputs;
}

/** Average of `measure` over the steps of the first pass in which the link is open. */
function averageDuringFirstPass(bot: Bot, seed: number, measure: (state: State) => number): number {
  const sim = new LaserLinkSim(seed, NORMAL);
  let sum = 0;
  let count = 0;
  while (sim.state.passNumber === 1 && sim.state.phase !== 'over') {
    sim.step(bot(sim), DT);
    // Skip the first seconds, in which every player is still settling in.
    if (sim.state.passNumber === 1 && sim.state.phase === 'pass' && sim.state.passTime > 3) {
      sum += measure(sim.state);
      count += 1;
    }
  }
  return sum / count;
}

describe('createBot', () => {
  it('knows the four policies', () => {
    expect(BOT_POLICIES).toEqual(['expert', 'casual', 'careless', 'idle']);
    for (const policy of BOT_POLICIES) expect(typeof createBot(policy, 1)).toBe('function');
  });

  it('gives the same bot for the same policy and seed', () => {
    for (const policy of BOT_POLICIES) {
      expect(recordInputs(policy, 17, 2500)).toEqual(recordInputs(policy, 17, 2500));
    }
  });

  it('gives every seed its own hand: the bots have their own randomness', () => {
    for (const policy of ['expert', 'casual', 'careless'] as const) {
      // Same game (seed 17), different bot seeds.
      const play = (botSeed: number): number[] => {
        const sim = new LaserLinkSim(17, NORMAL);
        const bot = createBot(policy, botSeed);
        const inputs: number[] = [];
        for (let i = 0; i < 600; i++) {
          const input = bot(sim);
          inputs.push(input.aimDelta);
          sim.step(input, DT);
        }
        return inputs;
      };
      expect(play(1)).not.toEqual(play(2));
    }
  });

  it('never changes the simulation by looking at it', () => {
    for (const policy of BOT_POLICIES) {
      const sim = new LaserLinkSim(5, NORMAL);
      const bot = createBot(policy, 5);
      for (let i = 0; i < 1500; i++) {
        const before = i % 250 === 0 ? hashState(sim.state) : '';
        const input = bot(sim);
        if (before !== '') expect(hashState(sim.state)).toBe(before);
        sim.step(input, DT);
      }
    }
  });

  it('always answers with a finite drag and never causes a rejection', () => {
    for (const policy of BOT_POLICIES) {
      const sim = new LaserLinkSim(8, NORMAL);
      const bot = createBot(policy, 8);
      let guard = 0;
      while (sim.state.phase !== 'over' && guard < 20000) {
        guard += 1;
        const input = bot(sim);
        expect(Number.isFinite(input.aimDelta)).toBe(true);
        const events = sim.step(input, DT);
        expect(events.some((event) => event.type === 'rejected')).toBe(false);
      }
      expect(sim.state.phase).toBe('over');
      // After the end a bot keeps its hands still.
      expect(bot(sim).aimDelta).toBe(0);
    }
  });

  it('keeps bots that play side by side independent of each other', () => {
    const alone = recordInputs('casual', 23, 2000);
    const simA = new LaserLinkSim(23, NORMAL);
    const simB = new LaserLinkSim(24, NORMAL);
    const botA = createBot('casual', 23);
    const botB = createBot('casual', 24);
    const together: number[] = [];
    for (let i = 0; i < 2000; i++) {
      simB.step(botB(simB), DT);
      const input = botA(simA);
      together.push(input.aimDelta);
      simA.step(input, DT);
    }
    expect(together).toEqual(alone);
  });
});

describe('the four players', () => {
  it('idle: never moves the aim', () => {
    const inputs = recordInputs('idle', 3, 3000);
    expect(inputs.every((delta) => delta === 0)).toBe(true);
    const summary = runSession(3, 'idle');
    expect(summary.result).toBe('failure');
    expect(summary.stats.filesReceived).toBe(0);
  });

  it('expert: keeps the aim on the lead target', () => {
    for (const seed of [1, 2, 3]) {
      const error = averageDuringFirstPass(createBot('expert', seed), seed, (state) =>
        Math.abs(state.aim - leadTarget(state.pass, state.passTime)),
      );
      expect(error).toBeLessThan(0.04);
    }
  });

  it('expert: cancels the pointing drift of the spacecraft', () => {
    const sim = new LaserLinkSim(4, NORMAL);
    const bot = createBot('expert', 4);
    let beamError = 0;
    let drift = 0;
    let count = 0;
    while (sim.state.phase !== 'over') {
      sim.step(bot(sim), DT);
      if (sim.state.phase === 'pass' && sim.state.stage >= 2 && sim.state.passTime > 3) {
        // The BEAM is on the lead target, although the aim marker is beside it.
        const state = sim.state;
        beamError += Math.abs(state.firePosition - leadTarget(state.pass, state.passTime));
        drift += Math.abs(state.pointingOffset);
        count += 1;
      }
    }
    expect(count).toBeGreaterThan(1000);
    expect(drift / count).toBeGreaterThan(0.02);
    expect(beamError / count).toBeLessThan(0.03);
    expect(beamError).toBeLessThan(drift);
  });

  it('careless: follows the receiver closely but never leads it', () => {
    for (const seed of [1, 2, 3]) {
      const bot = createBot('careless', seed);
      const toReceiver = averageDuringFirstPass(bot, seed, (state) =>
        Math.abs(state.aim - receiverX(state.pass, state.passTime)),
      );
      const toLead = averageDuringFirstPass(createBot('careless', seed), seed, (state) =>
        Math.abs(state.aim - leadTarget(state.pass, state.passTime)),
      );
      expect(toReceiver).toBeLessThan(0.04);
      expect(toLead).toBeGreaterThan(toReceiver * 2);
    }
  });

  it('careless: its misses land behind the receiver, which is the lesson', () => {
    const sim = new LaserLinkSim(6, NORMAL);
    const bot = createBot('careless', 6);
    let trailing = 0;
    let ahead = 0;
    while (sim.state.phase !== 'over') {
      for (const event of sim.step(bot(sim), DT)) {
        if (event.type !== 'pulse-missed' || event.cause !== 'off-target') continue;
        if (event.trailing) trailing += 1;
        else ahead += 1;
      }
    }
    expect(trailing).toBeGreaterThan(500);
    expect(trailing).toBeGreaterThan(ahead * 10);
    expect(sim.state.taught['laser-link.point-ahead']).toBe(true);
  });

  it('casual: leads, but less precisely than the expert', () => {
    let casualError = 0;
    let expertError = 0;
    let carelessError = 0;
    const leadError = (state: State) =>
      Math.abs(state.aim - leadTarget(state.pass, state.passTime));
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      casualError += averageDuringFirstPass(createBot('casual', seed), seed, leadError);
      expertError += averageDuringFirstPass(createBot('expert', seed), seed, leadError);
      carelessError += averageDuringFirstPass(createBot('careless', seed), seed, leadError);
    }
    expect(casualError).toBeGreaterThan(expertError * 1.3);
    expect(casualError).toBeLessThan(carelessError);
  });

  it('casual: reacts late, so its aim lags when the receiver turns around', () => {
    // Right after a new pass is announced the receiver is somewhere else, and a
    // casual player needs a moment to get there; the perfect player is there at once.
    const sim = new LaserLinkSim(9, NORMAL);
    const bot = createBot('casual', 9);
    sim.step({ aimDelta: 0.9 }, DT);
    const target = receiverX(sim.state.pass, sim.state.passTime);
    const startGap = Math.abs(sim.state.aim - target);
    expect(startGap).toBeGreaterThan(0.2);
    for (let i = 0; i < 6; i++) sim.step(bot(sim), DT);
    // A tenth of a second later it has moved towards the receiver but is not there yet.
    const gap = Math.abs(sim.state.aim - receiverX(sim.state.pass, sim.state.passTime));
    expect(gap).toBeLessThan(startGap);
    expect(gap).toBeGreaterThan(startGap * 0.3);
  });

  it('casual: is a population of different players, some better than others', () => {
    const rates: number[] = [];
    for (let seed = 1; seed <= 40; seed++) rates.push(runSession(seed, 'casual').stats.hitRate);
    const lowest = Math.min(...rates);
    const highest = Math.max(...rates);
    expect(highest - lowest).toBeGreaterThan(0.1);
    expect(lowest).toBeGreaterThan(0.3);
  });

  it('oracle: every pulse it fires is on target', () => {
    for (const relaxed of [false, true]) {
      const summary = runPlayer(12, createOracle(), { relaxed });
      expect(summary.policy).toBe('custom');
      expect(summary.result).toBe('success');
      expect(summary.reasonId).toBe('flawless');
      expect(summary.stats.pulsesOffTarget).toBe(0);
      expect(summary.stats.rejected).toBe(0);
    }
  });
});

describe('runSession', () => {
  it('reports the result, the statistics and a fingerprint of the final state', () => {
    const summary = runSession(1, 'expert');
    expect(summary).toMatchObject({
      seed: 1,
      policy: 'expert',
      relaxed: false,
      result: 'success',
      reasonId: 'flawless',
      medal: medalFor(summary.score, true),
      progress: 1,
    });
    expect(summary.score).toBeGreaterThan(4 * CONFIG.score.perFile);
    expect(summary.steps).toBe(Math.round(summary.seconds / DT));
    expect(summary.stats).toMatchObject({
      filesReceived: 4,
      passesUsed: 4,
      passesFailed: 0,
      rejected: 0,
      attempts: [1, 1, 1, 1],
    });
    expect(summary.stats.fileSeconds).toHaveLength(4);
    expect(summary.stats.hitRate).toBeGreaterThan(0.9);
    expect(summary.stats.averageLock).toBeGreaterThan(0.8);
    expect(summary.stats.bankedSeconds).toBeGreaterThan(0);
    expect(summary.stats.bankedSeconds).toBeLessThan(4 * CONFIG.pass.seconds);
    expect(summary.stats.topics).toHaveLength(11);
    expect(summary.hash).toMatch(/^[0-9a-f]{8}$/);
  });

  it('is repeatable: same seed, policy and mode give the same summary and hash', () => {
    for (const policy of BOT_POLICIES) {
      for (const relaxed of [false, true]) {
        const first = runSession(31, policy, { relaxed });
        const second = runSession(31, policy, { relaxed });
        expect(second).toEqual(first);
      }
    }
  });

  it('gives different sessions different hashes', () => {
    const hashes = new Set<string>();
    for (let seed = 1; seed <= 25; seed++) {
      hashes.add(runSession(seed, 'expert').hash);
      hashes.add(runSession(seed, 'expert', { relaxed: true }).hash);
      hashes.add(runSession(seed, 'casual').hash);
    }
    expect(hashes.size).toBe(75);
  });

  it('describes a lost session', () => {
    const summary = runSession(2, 'careless');
    expect(summary.result).toBe('failure');
    expect(summary.reasonId).toBe('passes-exhausted');
    expect(summary.medal).toBeNull();
    expect(summary.stats.passesUsed).toBe(CONFIG.session.passes);
    expect(summary.progress).toBe(summary.stats.filesReceived / 4);
    expect(summary.seconds).toBeLessThan(300);
  });

  it('stops at the time limit and says so (the rules never need it)', () => {
    const cut = runSession(2, 'idle', { maxSeconds: 100 });
    expect(cut.result).toBe('unfinished');
    expect(cut.reasonId).toBe('time-limit');
    expect(cut.medal).toBeNull();
    expect(cut.seconds).toBeCloseTo(100, 6);
    expect(cut.steps).toBe(6000);
    // With the default limit of 300 seconds every session ends by its own rules.
    expect(runSession(2, 'idle').result).toBe('failure');
    expect(runSession(2, 'idle', { relaxed: true }).result).toBe('failure');
  });

  it('uses no clock and no unseeded randomness', () => {
    const random = vi.spyOn(Math, 'random');
    const now = vi.spyOn(Date, 'now');
    const performanceNow = vi.spyOn(performance, 'now');
    for (const policy of BOT_POLICIES) runSession(40, policy);
    expect(random).not.toHaveBeenCalled();
    expect(now).not.toHaveBeenCalled();
    expect(performanceNow).not.toHaveBeenCalled();
  });

  it('hashState: equal states have equal fingerprints, different states do not', () => {
    const a = new LaserLinkSim(7, NORMAL);
    const b = new LaserLinkSim(7, NORMAL);
    const still: Input = { aimDelta: 0 };
    expect(hashState(a.state)).toBe(hashState(b.state));
    a.step(still, DT);
    expect(hashState(a.state)).not.toBe(hashState(b.state));
    b.step(still, DT);
    expect(hashState(a.state)).toBe(hashState(b.state));
    a.step({ aimDelta: 1e-9 }, DT);
    b.step(still, DT);
    expect(hashState(a.state)).not.toBe(hashState(b.state));
  });
});
