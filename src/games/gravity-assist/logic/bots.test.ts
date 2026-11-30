/**
 * GRAVITY ASSIST: tests of the scripted players.
 *
 * The balance of the game is judged by these bots (balance.test.ts), so they
 * must play fair: repeatable, and only with information a player can see.
 */

import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/engine/api';
import { BOT_POLICIES, BOT_TUNING, type BotPolicy, createBot } from './bots';
import { type Event, GravityAssistSim, type State } from './sim';
import { runSession } from './simulate';

/** Everything a bot may read: what is on the screen. Paths are relative to `state`. */
const VISIBLE: ReadonlySet<string> = new Set([
  'phase',
  'time',
  'xenon',
  'approachTimeScale',
  'estimate',
  'estimate.aimKm',
  'estimate.altitudeKm',
  'estimate.halfWidthKm',
  'estimate.stars',
  'ship',
  'ship.distanceKm',
  'ship.speedKmS',
  'stage',
  'stage.number',
  'stage.attempt',
  'stage.marsSide',
  'stage.vInfKmS',
  'stage.targetAimKm',
  'stage.atmosphereAimKm',
]);

/** What a bot must never read: the true path and the hidden navigation error. */
const HIDDEN: readonly string[] = [
  'ship.vx',
  'ship.vy',
  'ship.toGoKm',
  'stage.navBias',
  'stage.startAimKm',
];

/** Wraps the state so that every property a bot reads is recorded by its path. */
function watched<T extends object>(target: T, path: string, reads: Set<string>): T {
  return new Proxy(target, {
    get(object, key, receiver) {
      const value: unknown = Reflect.get(object, key, receiver);
      if (typeof key !== 'string') return value;
      const full = path === '' ? key : `${path}.${key}`;
      reads.add(full);
      return value !== null && typeof value === 'object' ? watched(value, full, reads) : value;
    },
  });
}

/** Plays a session and returns its events as text plus the final state. */
function play(policy: BotPolicy, simSeed: number, botSeed: number): { log: string; state: State } {
  const sim = new GravityAssistSim(simSeed, { relaxed: false });
  const bot = createBot(policy, botSeed);
  const log: string[] = [];
  for (let i = 0; i < 300 * 60 && sim.state.phase !== 'done'; i++) {
    for (const event of sim.step(bot(sim), FIXED_DT)) log.push(`${i}:${JSON.stringify(event)}`);
  }
  return { log: log.join('\n'), state: sim.state };
}

describe('fair play', () => {
  it('bots read nothing but what a player can see', () => {
    for (const policy of BOT_POLICIES) {
      for (const relaxed of [false, true]) {
        for (let seed = 1; seed <= 6; seed++) {
          const sim = new GravityAssistSim(seed, { relaxed });
          const bot = createBot(policy, seed);
          const reads = new Set<string>();
          const view = { state: watched(sim.state, '', reads) };
          for (let i = 0; i < 300 * 60 && sim.state.phase !== 'done'; i++) {
            sim.step(bot(view), FIXED_DT);
          }
          expect(sim.state.phase).toBe('done');
          for (const path of reads) {
            expect(VISIBLE.has(path), `${policy} bot read state.${path}`).toBe(true);
          }
          for (const path of HIDDEN) expect(reads.has(path)).toBe(false);
        }
      }
    }
  });

  it('a bot plays the same game through the watching wrapper as without it', () => {
    // (Otherwise the test above would prove nothing about real sessions.)
    const sim = new GravityAssistSim(3, { relaxed: false });
    const bot = createBot('casual', 3);
    const view = { state: watched(sim.state, '', new Set<string>()) };
    for (let i = 0; i < 300 * 60 && sim.state.phase !== 'done'; i++) sim.step(bot(view), FIXED_DT);
    expect(sim.state.history).toEqual(play('casual', 3, 3).state.history);
  });

  it('a bot never changes the game it is given: its randomness is its own', () => {
    // Same session seed, different bot seeds: the same first flyby is dealt, played differently.
    const first = new GravityAssistSim(11, { relaxed: false }).state.stage;
    const logs = new Set<string>();
    for (const botSeed of [1, 2, 3, 4]) {
      const sim = new GravityAssistSim(11, { relaxed: false });
      expect(sim.state.stage).toEqual(first);
      logs.add(play('casual', 11, botSeed).log);
    }
    expect(logs.size).toBeGreaterThan(1);
  });

  it('bots are repeatable', () => {
    for (const policy of BOT_POLICIES) {
      expect(play(policy, 5, 5).log).toBe(play(policy, 5, 5).log);
      expect(runSession(5, policy)).toEqual(runSession(5, policy));
    }
  });

  it('reuse one input object instead of creating one per step', () => {
    for (const policy of BOT_POLICIES) {
      const sim = new GravityAssistSim(2, { relaxed: false });
      const bot = createBot(policy, 2);
      const first = bot(sim);
      sim.step(first, FIXED_DT);
      expect(bot(sim)).toBe(first);
    }
  });
});

describe('the four players', () => {
  /** Play time of the first push in the first flyby, or -1 when there is none. */
  function firstPush(policy: BotPolicy, seed: number): number {
    const sim = new GravityAssistSim(seed, { relaxed: false });
    const bot = createBot(policy, seed);
    for (let i = 0; i < 40 * 60 && sim.state.stage.attempt === 1; i++) {
      const events: readonly Event[] = sim.step(bot(sim), FIXED_DT);
      if (events.some((event) => event.type === 'thrust-start')) return sim.state.time;
    }
    return -1;
  }

  it('idle never touches anything', () => {
    const sim = new GravityAssistSim(1, { relaxed: false });
    const bot = createBot('idle', 1);
    for (let i = 0; i < 300 * 60 && sim.state.phase !== 'done'; i++) {
      const input = bot(sim);
      expect(input.thrustLeft || input.thrustRight).toBe(false);
      sim.step(input, FIXED_DT);
    }
    expect(sim.state.thrustSeconds).toBe(0);
    expect(sim.state.result).toBe('failure');
  });

  it('the expert starts at once, the casual player about a second late', () => {
    for (let seed = 1; seed <= 20; seed++) {
      expect(firstPush('expert', seed)).toBeLessThan(0.05);
      const casual = firstPush('casual', seed);
      expect(casual).toBeGreaterThanOrEqual(BOT_TUNING.casual.reactionSeconds[0]);
      expect(casual).toBeLessThanOrEqual(BOT_TUNING.casual.reactionSeconds[1] + 0.05);
    }
  });

  it('the expert earns three stars on every flyby and spends less xenon than the casual player', () => {
    let expertSaved = 0;
    let casualSaved = 0;
    let casualWins = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const expert = runSession(seed, 'expert');
      expect(expert.result).toBe('success');
      expect(expert.stats.stars).toBe(15);
      expect(expert.stats.attemptsLeft).toBe(3);
      expect(expert.stats.rejected).toBe(0);
      expertSaved += expert.stats.xenonSaved;
      const casual = runSession(seed, 'casual');
      if (casual.result === 'success') {
        casualWins += 1;
        casualSaved += casual.stats.xenonSaved;
        expect(casual.score).toBeLessThan(expert.score);
      }
    }
    expect(casualWins).toBeGreaterThan(10);
    expect(expertSaved / 30).toBeGreaterThan(casualSaved / casualWins + 0.05);
  });

  it('the casual player stops trimming once the forecast shows two stars', () => {
    // Stage 3 starts on a collision course behind a very rough estimate. Whenever
    // that first estimate happens to look fine, the casual player never pushes at
    // all, and burns up: the lesson of the stage.
    const content = BOT_TUNING.casual.satisfiedStars;
    const reaction = BOT_TUNING.casual.reactionSeconds[1] + 0.1;
    let trusted = 0;
    let corrected = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const sim = new GravityAssistSim(seed, { relaxed: false });
      const expert = createBot('expert', seed);
      while (sim.state.stage.number < 3) sim.step(expert(sim), FIXED_DT);
      const casual = createBot('casual', seed);
      const started = sim.state.time;
      const before = sim.state.thrustSeconds;
      // What the forecast showed while the casual player was reading the screen.
      let alwaysFine = true;
      let neverFine = true;
      while (sim.state.phase === 'approach' || sim.state.phase === 'swing-by') {
        if (sim.state.time - started <= reaction) {
          if (sim.state.estimate.stars >= content) neverFine = false;
          else alwaysFine = false;
        }
        sim.step(casual(sim), FIXED_DT);
      }
      const pushed = sim.state.thrustSeconds > before;
      if (alwaysFine) {
        trusted += 1;
        expect(pushed).toBe(false);
        expect(sim.state.lastResult?.outcome).toBe('atmosphere');
      } else if (neverFine) {
        corrected += 1;
        expect(pushed).toBe(true);
      }
    }
    expect(trusted).toBeGreaterThan(5);
    expect(corrected).toBeGreaterThan(5);
  });

  it('the careless player dives for Mars and never crosses to the trailing side', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { state } = play('careless', seed, seed);
      expect(state.result).toBe('failure');
      // It can scrape through stage 1, but the "wrong side" flyby stops it every time.
      expect(state.stagesPassed).toBeLessThanOrEqual(1);
      for (const flyby of state.history) {
        if (flyby.stage === 2) {
          expect(flyby.passed).toBe(false);
          expect(['wrong-side', 'atmosphere']).toContain(flyby.outcome);
        }
        if (flyby.passed) expect(flyby.altitudeKm).toBeLessThan(1200);
      }
    }
  });
});
