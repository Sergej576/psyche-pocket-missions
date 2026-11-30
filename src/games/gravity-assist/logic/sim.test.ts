/**
 * GRAVITY ASSIST: tests of the rules.
 *
 * Every rule of the game brief has a test here, and so has every refused action:
 * a refused action must leave the game exactly as if nothing had been pressed.
 */

import { describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from '@/engine/api';
import { createRng } from '@/engine/rng';
import { createBot } from './bots';
import { CONFIG } from './config';
import {
  aimBands,
  aimRateKmPerSecond,
  createInput,
  createStage,
  describeOutcome,
  displayedEstimate,
  type Event,
  excessSpeedKmS,
  flybyForAim,
  GravityAssistSim,
  HANDS_OFF_DISTANCE_KM,
  hashState,
  type Input,
  MARS_RADIUS_KM,
  medalForScore,
  navHalfWidthKm,
  predictFlyby,
  REJECT_REASONS,
  STAGE_COUNT,
  type Stage,
  type StageResult,
  type State,
  secondsToHandsOff,
  TEACH_TOPICS,
  trueAimKm,
  xenonForAimShift,
  xenonFraction,
} from './sim';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const NEUTRAL: Input = { thrustLeft: false, thrustRight: false };
const LEFT: Input = { thrustLeft: true, thrustRight: false };
const RIGHT: Input = { thrustLeft: false, thrustRight: true };
const BOTH: Input = { thrustLeft: true, thrustRight: true };

/** A deep copy of the state, to compare later. */
function snapshot(sim: GravityAssistSim): State {
  return JSON.parse(JSON.stringify(sim.state)) as State;
}

/** Steps `count` times with one input and returns copies of all events. */
function stepMany(sim: GravityAssistSim, input: Input, count: number): Event[] {
  const events: Event[] = [];
  for (let i = 0; i < count; i++) {
    for (const event of sim.step(input, FIXED_DT)) events.push(event);
  }
  return events;
}

/** Steps until `done(state)` is true (or a minute of play has passed) and returns the events. */
function stepUntil(
  sim: GravityAssistSim,
  done: (state: Readonly<State>) => boolean,
  input: Input = NEUTRAL,
): Event[] {
  const events: Event[] = [];
  for (let i = 0; i < 60 * 60 && !done(sim.state); i++) {
    for (const event of sim.step(input, FIXED_DT)) events.push(event);
  }
  return events;
}

/**
 * A test pilot with perfect knowledge: steers the TRUE aim offset to `goalKm`.
 * (Bots may not do this; they only see the navigation estimate.)
 */
function pilot(sim: GravityAssistSim, goalKm: number, out: Input): Input {
  const state = sim.state;
  out.thrustLeft = false;
  out.thrustRight = false;
  if (state.phase !== 'approach' || state.xenon <= 0) return out;
  const error = goalKm - trueAimKm(state.ship, state.stage.marsSide);
  if (Math.abs(error) <= aimRateKmPerSecond(state) * FIXED_DT * 0.5) return out;
  // "Behind Mars" is the side Mars moves away from: raising the aim pushes that way.
  if (-state.stage.marsSide * Math.sign(error) > 0) out.thrustRight = true;
  else out.thrustLeft = true;
  return out;
}

/** Flies the current approach to its judgement, steering the true aim to goal(stage). */
function flyStage(sim: GravityAssistSim, goal: (stage: Readonly<Stage>) => number | null): Event[] {
  const events: Event[] = [];
  const input = createInput();
  for (let i = 0; i < 60 * 60; i++) {
    const goalKm = goal(sim.state.stage);
    const held = goalKm === null ? NEUTRAL : pilot(sim, goalKm, input);
    for (const event of sim.step(held, FIXED_DT)) events.push(event);
    if (sim.state.phase === 'result' || sim.state.phase === 'done') break;
  }
  return events;
}

/** Waits out the result pause; returns the events of the step that starts the next approach. */
function waitForNextApproach(sim: GravityAssistSim): Event[] {
  return stepUntil(sim, (state) => state.phase !== 'result');
}

/** Flies stages with the perfect pilot until stage `number` has just started. */
function simAtStage(seed: number, number: number, relaxed = false): GravityAssistSim {
  const sim = new GravityAssistSim(seed, { relaxed });
  while (sim.state.stage.number < number) {
    flyStage(sim, (stage) => stage.targetAimKm);
    waitForNextApproach(sim);
  }
  return sim;
}

function resultOf(events: readonly Event[]): StageResult {
  for (const event of events) if (event.type === 'stage-result') return event.result;
  throw new Error('no stage-result event');
}

function typesOf(events: readonly Event[]): string[] {
  return events.map((event) => event.type);
}

/** True when a value is made of numbers, strings, booleans, null, arrays and plain objects only. */
function isPlainData(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string' || typeof value === 'boolean') return true;
  if (Array.isArray(value)) return value.every(isPlainData);
  if (typeof value === 'object') {
    if (Object.getPrototypeOf(value) !== Object.prototype) return false;
    return Object.values(value as Record<string, unknown>).every(isPlainData);
  }
  return false;
}

// ---------------------------------------------------------------------------
// Start of a session
// ---------------------------------------------------------------------------

describe('a new session', () => {
  it('starts with stage 1, three attempts, no score and a full xenon allowance', () => {
    const sim = new GravityAssistSim(42, { relaxed: false });
    const state = sim.state;
    expect(state.phase).toBe('approach');
    expect(state.stage.number).toBe(1);
    expect(state.stage.id).toBe('first-pass');
    expect(state.stage.attempt).toBe(1);
    expect(state.attemptsLeft).toBe(CONFIG.attempts);
    expect(state.attemptsLeft).toBe(3);
    expect(state.stagesPassed).toBe(0);
    expect(state.score).toBe(0);
    expect(state.progress).toBe(0);
    expect(state.time).toBe(0);
    expect(state.xenon).toBe(state.stage.xenonAllowance);
    expect(xenonFraction(state)).toBe(1);
    expect(state.result).toBeNull();
    expect(describeOutcome(state)).toBeNull();
    expect(STAGE_COUNT).toBe(5);
  });

  it('announces the first approach on the first step', () => {
    const sim = new GravityAssistSim(42, { relaxed: false });
    expect(sim.step(NEUTRAL, FIXED_DT)).toEqual([
      { type: 'stage-start', stage: 1, id: 'first-pass', attempt: 1 },
    ]);
    expect(sim.step(NEUTRAL, FIXED_DT)).toEqual([]);
  });

  it('keeps its state as plain data', () => {
    const sim = new GravityAssistSim(42, { relaxed: false });
    expect(isPlainData(sim.state)).toBe(true);
    flyStage(sim, (stage) => stage.targetAimKm);
    expect(isPlainData(sim.state)).toBe(true);
    expect(JSON.parse(JSON.stringify(sim.state))).toEqual(sim.state);
  });

  it('plays the five stages in order', () => {
    const sim = new GravityAssistSim(3, { relaxed: false });
    const ids: string[] = [];
    while (sim.state.phase !== 'done') {
      ids.push(sim.state.stage.id);
      flyStage(sim, (stage) => stage.targetAimKm);
      waitForNextApproach(sim);
    }
    expect(ids).toEqual(['first-pass', 'wrong-side', 'fuzzy-fix', 'thin-reserves', 'flight-day']);
  });
});

// ---------------------------------------------------------------------------
// Determinism
// ---------------------------------------------------------------------------

describe('determinism', () => {
  /** Plays a whole session with a bot and records every event and the final fingerprint. */
  function record(seed: number, relaxed: boolean): { log: string; hash: string } {
    const sim = new GravityAssistSim(seed, { relaxed });
    const bot = createBot('casual', seed);
    const log: string[] = [];
    for (let i = 0; i < 300 * 60 && sim.state.phase !== 'done'; i++) {
      for (const event of sim.step(bot(sim), FIXED_DT)) log.push(`${i}:${JSON.stringify(event)}`);
    }
    return { log: log.join('\n'), hash: hashState(sim.state) };
  }

  it('the same seed and the same inputs give the same game, event for event', () => {
    for (const seed of [1, 2, 77, 4_000_000_000]) {
      const first = record(seed, false);
      const second = record(seed, false);
      expect(second.log).toBe(first.log);
      expect(second.hash).toBe(first.hash);
      expect(first.hash).toMatch(/^[0-9a-f]{8}$/);
    }
  });

  it('different seeds and the relaxed setting give different games', () => {
    expect(record(1, false).hash).not.toBe(record(2, false).hash);
    expect(record(1, false).hash).not.toBe(record(1, true).hash);
    expect(new GravityAssistSim(1, { relaxed: false }).state.stage).not.toEqual(
      new GravityAssistSim(2, { relaxed: false }).state.stage,
    );
  });

  it('two simulations running side by side do not influence each other', () => {
    const alone = record(5, false);
    const a = new GravityAssistSim(5, { relaxed: false });
    const b = new GravityAssistSim(9, { relaxed: true });
    const botA = createBot('casual', 5);
    const botB = createBot('expert', 9);
    const log: string[] = [];
    for (let i = 0; i < 300 * 60 && (a.state.phase !== 'done' || b.state.phase !== 'done'); i++) {
      if (a.state.phase !== 'done') {
        for (const event of a.step(botA(a), FIXED_DT)) log.push(`${i}:${JSON.stringify(event)}`);
      }
      if (b.state.phase !== 'done') b.step(botB(b), FIXED_DT);
    }
    expect(log.join('\n')).toBe(alone.log);
    expect(hashState(a.state)).toBe(alone.hash);
  });

  it('a stage depends only on the seed, the stage and the attempt, not on what happened before', () => {
    const quick = simAtStage(21, 3);
    expect(quick.state.stage).toEqual(createStage(21, 3, 1, false));

    // The same session, but with a failed first flyby on the way.
    const slow = new GravityAssistSim(21, { relaxed: false });
    flyStage(slow, () => null);
    waitForNextApproach(slow);
    expect(slow.state.stage).toEqual(createStage(21, 1, 2, false));
    while (slow.state.stage.number < 3) {
      flyStage(slow, (stage) => stage.targetAimKm);
      waitForNextApproach(slow);
    }
    expect(slow.state.stage).toEqual(quick.state.stage);
    expect(slow.state.ship).toEqual(quick.state.ship);
  });

  it('uses only arithmetic that gives the same digits in every browser', () => {
    // Math.sin() and its relatives may differ in the last digit from browser to
    // browser. If the rules used them, a replay or a state fingerprint from one
    // browser would not match another. Make every such function fail, then play.
    const unsafe = [
      'sin',
      'cos',
      'tan',
      'asin',
      'acos',
      'atan',
      'atan2',
      'sinh',
      'cosh',
      'tanh',
      'exp',
      'expm1',
      'log',
      'log2',
      'log10',
      'log1p',
      'pow',
      'cbrt',
      'hypot',
    ] as const;
    for (const name of unsafe) {
      vi.spyOn(Math, name).mockImplementation(() => {
        throw new Error(`the rules called Math.${name}()`);
      });
    }
    const results: string[] = [];
    let error: unknown = null;
    try {
      for (const policy of ['expert', 'casual', 'careless', 'idle'] as const) {
        for (const relaxed of [false, true]) {
          for (let seed = 1; seed <= 4; seed++) {
            const sim = new GravityAssistSim(seed, { relaxed });
            const bot = createBot(policy, seed);
            for (let i = 0; i < 300 * 60 && sim.state.phase !== 'done'; i++) {
              sim.step(bot(sim), FIXED_DT);
            }
            describeOutcome(sim.state);
            results.push(`${sim.state.phase}:${hashState(sim.state)}`);
          }
        }
      }
    } catch (caught) {
      error = caught;
    }
    vi.restoreAllMocks();
    expect(error).toBeNull();
    expect(results).toHaveLength(32);
    for (const result of results) expect(result).toMatch(/^done:[0-9a-f]{8}$/);
  });

  it('reuses one event list between steps', () => {
    const sim = new GravityAssistSim(1, { relaxed: false });
    const first = sim.step(NEUTRAL, FIXED_DT);
    expect(first.length).toBe(1);
    const second = sim.step(NEUTRAL, FIXED_DT);
    expect(second).toBe(first);
    expect(second.length).toBe(0);
  });

  it('refuses a step that is not a sensible length of time', () => {
    const sim = new GravityAssistSim(1, { relaxed: false });
    const before = snapshot(sim);
    for (const dt of [0, -FIXED_DT, Number.NaN, Number.POSITIVE_INFINITY, 0.3]) {
      expect(() => sim.step(NEUTRAL, dt)).toThrow(RangeError);
    }
    expect(sim.state).toEqual(before);
  });
});

// ---------------------------------------------------------------------------
// Thrust and xenon
// ---------------------------------------------------------------------------

describe('thrust', () => {
  it('uses xenon by the hour of simulated thrust and reports start and stop', () => {
    const sim = new GravityAssistSim(8, { relaxed: false });
    const allowance = sim.state.stage.xenonAllowance;
    // (Forecast events may follow as the path moves; they are tested further down.)
    const events = stepMany(sim, RIGHT, 30).filter((event) => event.type !== 'forecast');
    expect(typesOf(events)).toEqual(['stage-start', 'thrust-start', 'teach']);
    expect(events[1]).toEqual({ type: 'thrust-start', direction: 1 });
    expect(events[2]).toEqual({ type: 'teach', topic: 'gravity-assist.early-nudges' });
    expect(sim.state.ship.thrust).toBe(1);
    const hours = (30 * FIXED_DT * CONFIG.timeScale.approach) / 3600;
    expect(sim.state.xenon).toBeCloseTo(allowance - hours, 9);
    expect(sim.state.xenonUsed).toBeCloseTo(hours, 9);
    expect(sim.state.thrustSeconds).toBeCloseTo(30 * FIXED_DT, 9);

    expect(sim.step(NEUTRAL, FIXED_DT)).toEqual([{ type: 'thrust-stop' }]);
    expect(sim.state.ship.thrust).toBe(0);
    const left = stepMany(sim, LEFT, 5).filter((event) => event.type !== 'forecast');
    expect(left).toEqual([{ type: 'thrust-start', direction: -1 }]);
    expect(sim.state.ship.thrust).toBe(-1);
  });

  it('pushes the path the way the button says', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const right = new GravityAssistSim(seed, { relaxed: false });
      const left = new GravityAssistSim(seed, { relaxed: false });
      const coast = new GravityAssistSim(seed, { relaxed: false });
      stepMany(right, RIGHT, 60);
      stepMany(left, LEFT, 60);
      stepMany(coast, NEUTRAL, 60);
      expect(right.state.ship.x).toBeGreaterThan(coast.state.ship.x);
      expect(left.state.ship.x).toBeLessThan(coast.state.ship.x);
      // Mars travels towards `marsSide`; pushing that way lowers the aim offset
      // (towards Mars and on to its front side), pushing the other way raises it.
      const side = coast.state.stage.marsSide;
      const aim = (sim: GravityAssistSim): number => trueAimKm(sim.state.ship, side);
      const towardsTravel = side === 1 ? right : left;
      const awayFromTravel = side === 1 ? left : right;
      expect(aim(towardsTravel)).toBeLessThan(aim(coast) - 1000);
      expect(aim(awayFromTravel)).toBeGreaterThan(aim(coast) + 1000);
    }
  });

  it('both buttons together cancel out: no thrust, no xenon, nothing refused', () => {
    const both = new GravityAssistSim(8, { relaxed: false });
    const none = new GravityAssistSim(8, { relaxed: false });
    const events = stepMany(both, BOTH, 120);
    stepMany(none, NEUTRAL, 120);
    expect(typesOf(events)).toEqual(['stage-start']);
    expect(both.state).toEqual(none.state);
    expect(both.state.xenon).toBe(both.state.stage.xenonAllowance);
  });

  it('warns when the xenon runs low and stops the engine when it runs out', () => {
    const sim = simAtStage(4, 4);
    expect(sim.state.stage.id).toBe('thin-reserves');
    const allowance = sim.state.stage.xenonAllowance;
    const usedBefore = sim.state.xenonUsed;
    const events = stepUntil(sim, (state) => state.xenon <= 0, RIGHT);
    const types = typesOf(events);
    expect(types.filter((type) => type === 'xenon-low')).toHaveLength(1);
    expect(types.filter((type) => type === 'xenon-empty')).toHaveLength(1);
    expect(types.indexOf('xenon-low')).toBeLessThan(types.indexOf('xenon-empty'));
    const low = events.find((event) => event.type === 'xenon-low');
    if (low?.type !== 'xenon-low') throw new Error('no xenon-low event');
    expect(low.fraction).toBeLessThanOrEqual(CONFIG.xenon.lowFraction);
    expect(low.fraction).toBeGreaterThan(CONFIG.xenon.lowFraction - 0.05);
    expect(sim.state.xenon).toBe(0);
    expect(xenonFraction(sim.state)).toBe(0);
    // Exactly the allowance was used, not a drop more.
    expect(sim.state.xenonUsed - usedBefore).toBeCloseTo(allowance, 9);
  });

  it('never changes the speed far from Mars: all the gain must come from the flyby', () => {
    const sim = new GravityAssistSim(8, { relaxed: false });
    const before = excessSpeedKmS(sim.state.ship);
    expect(before).toBeCloseTo(sim.state.stage.vInfKmS, 9);
    stepMany(sim, RIGHT, 200);
    stepMany(sim, LEFT, 100);
    expect(sim.state.thrustSeconds).toBeCloseTo(5, 6);
    expect(Math.abs(excessSpeedKmS(sim.state.ship) / before - 1)).toBeLessThan(1e-6);
    // The forecast agrees: the same pass would be flown at the same speed far away.
    expect(displayedEstimate(sim.state)).toEqual(sim.state.estimate);
  });
});

// ---------------------------------------------------------------------------
// Refused actions
// ---------------------------------------------------------------------------

describe('refused actions leave the game untouched', () => {
  it('lists the reasons', () => {
    expect([...REJECT_REASONS]).toEqual(['hands-off', 'no-xenon', 'stage-over', 'session-over']);
  });

  it("'no-xenon': thrust with an empty tank", () => {
    const held = simAtStage(4, 4);
    const twin = simAtStage(4, 4);
    stepUntil(held, (state) => state.xenon <= 0, RIGHT);
    stepUntil(twin, (state) => state.xenon <= 0, RIGHT);
    expect(held.state).toEqual(twin.state);
    expect(held.state.phase).toBe('approach');

    // The next step sees an empty tank: the engine stops and the request is refused.
    expect(held.step(RIGHT, FIXED_DT)).toEqual([
      { type: 'rejected', reason: 'no-xenon' },
      { type: 'thrust-stop' },
    ]);
    expect(twin.step(NEUTRAL, FIXED_DT)).toEqual([{ type: 'thrust-stop' }]);
    expect(held.state).toEqual(twin.state);

    // Holding on: no more events, and exactly the game the twin plays without any input.
    for (let i = 0; i < 90; i++) {
      const refused = held
        .step(i % 2 === 0 ? RIGHT : LEFT, FIXED_DT)
        .filter((event) => event.type === 'rejected');
      twin.step(NEUTRAL, FIXED_DT);
      expect(refused).toEqual([]);
      expect(held.state).toEqual(twin.state);
    }
    expect(held.state.phase).toBe('approach');
  });

  it("'hands-off': thrust after the hands-off point", () => {
    const held = new GravityAssistSim(6, { relaxed: false });
    const twin = new GravityAssistSim(6, { relaxed: false });
    const input = createInput();
    while (held.state.phase === 'approach') {
      held.step(pilot(held, held.state.stage.bestAimKm, input), FIXED_DT);
      twin.step(pilot(twin, twin.state.stage.bestAimKm, input), FIXED_DT);
    }
    expect(held.state.phase).toBe('swing-by');
    expect(held.state).toEqual(twin.state);
    const xenon = held.state.xenon;

    const refusals: Event[] = [];
    let steps = 0;
    while (held.state.phase === 'swing-by') {
      for (const event of held.step(LEFT, FIXED_DT)) {
        if (event.type === 'rejected') refusals.push(event);
      }
      twin.step(NEUTRAL, FIXED_DT);
      expect(held.state).toEqual(twin.state);
      steps += 1;
    }
    expect(steps).toBeGreaterThan(200);
    expect(refusals).toEqual([{ type: 'rejected', reason: 'hands-off' }]);
    expect(held.state.xenon).toBe(xenon);
    expect(held.state.ship.thrust).toBe(0);
  });

  it("'stage-over': thrust while the result is on screen", () => {
    const held = new GravityAssistSim(6, { relaxed: false });
    const twin = new GravityAssistSim(6, { relaxed: false });
    flyStage(held, (stage) => stage.bestAimKm);
    flyStage(twin, (stage) => stage.bestAimKm);
    expect(held.state.phase).toBe('result');
    const refusals: Event[] = [];
    for (let i = 0; i < 60; i++) {
      for (const event of held.step(RIGHT, FIXED_DT)) {
        if (event.type === 'rejected') refusals.push(event);
      }
      twin.step(NEUTRAL, FIXED_DT);
      expect(held.state).toEqual(twin.state);
    }
    expect(held.state.phase).toBe('result');
    expect(refusals).toEqual([{ type: 'rejected', reason: 'stage-over' }]);
  });

  it("'session-over': anything after the session has ended", () => {
    const sim = new GravityAssistSim(6, { relaxed: false });
    while (sim.state.phase !== 'done') {
      flyStage(sim, () => null);
      waitForNextApproach(sim);
    }
    const before = snapshot(sim);
    expect(sim.step(NEUTRAL, FIXED_DT)).toEqual([]);
    expect(sim.step(RIGHT, FIXED_DT)).toEqual([{ type: 'rejected', reason: 'session-over' }]);
    expect(stepMany(sim, RIGHT, 100)).toEqual([]);
    expect(stepMany(sim, BOTH, 10)).toEqual([]);
    // Time has stopped too: the finished state never changes again.
    expect(sim.state).toEqual(before);
  });

  it('reports a refusal once per hold, and again after the button was released', () => {
    const sim = new GravityAssistSim(6, { relaxed: false });
    flyStage(sim, (stage) => stage.bestAimKm);
    expect(stepMany(sim, RIGHT, 20)).toEqual([{ type: 'rejected', reason: 'stage-over' }]);
    expect(stepMany(sim, NEUTRAL, 2)).toEqual([]);
    expect(stepMany(sim, LEFT, 20)).toEqual([{ type: 'rejected', reason: 'stage-over' }]);
    // Both buttons are a valid "no thrust": they end the hold as well.
    expect(stepMany(sim, BOTH, 2)).toEqual([]);
    expect(stepMany(sim, LEFT, 5)).toEqual([{ type: 'rejected', reason: 'stage-over' }]);
  });
});

// ---------------------------------------------------------------------------
// The hands-off point
// ---------------------------------------------------------------------------

describe('the hands-off point', () => {
  it('locks the engine at six Mars radii and lets time run faster', () => {
    expect(HANDS_OFF_DISTANCE_KM).toBe(6 * MARS_RADIUS_KM);
    const sim = new GravityAssistSim(14, { relaxed: false });
    const input = createInput();
    let previousDistance = sim.state.ship.distanceKm;
    let approachStep = 0;
    let events: readonly Event[] = [];
    while (sim.state.phase === 'approach') {
      previousDistance = sim.state.ship.distanceKm;
      const x = sim.state.ship.x;
      const y = sim.state.ship.y;
      events = sim.step(pilot(sim, sim.state.stage.bestAimKm, input), FIXED_DT);
      approachStep =
        Math.hypot(sim.state.ship.x - x, sim.state.ship.y - y) / sim.state.ship.speedKmS;
    }
    expect(typesOf(events)).toContain('hands-off');
    expect(previousDistance).toBeGreaterThan(HANDS_OFF_DISTANCE_KM);
    expect(sim.state.ship.distanceKm).toBeLessThanOrEqual(HANDS_OFF_DISTANCE_KM);
    expect(sim.state.estimate.halfWidthKm).toBe(0);
    expect(secondsToHandsOff(sim.state)).toBe(0);
    expect(aimRateKmPerSecond(sim.state)).toBe(0);
    expect(xenonForAimShift(sim.state, 100)).toBe(Number.POSITIVE_INFINITY);

    const x = sim.state.ship.x;
    const y = sim.state.ship.y;
    sim.step(NEUTRAL, FIXED_DT);
    const swingStep =
      Math.hypot(sim.state.ship.x - x, sim.state.ship.y - y) / sim.state.ship.speedKmS;
    // Simulated seconds per step: 1,800 / 60 before, 2,500 / 60 after.
    expect(approachStep).toBeCloseTo(CONFIG.timeScale.approach * FIXED_DT, 0);
    expect(swingStep / approachStep).toBeCloseTo(
      CONFIG.timeScale.swingBy / CONFIG.timeScale.approach,
      1,
    );
    expect(CONFIG.timeScale.swingBy).toBeGreaterThan(CONFIG.timeScale.approach);
  });

  it('is announced three seconds ahead', () => {
    const sim = new GravityAssistSim(14, { relaxed: false });
    const input = createInput();
    let warnedAt = -1;
    let lockedAt = -1;
    for (let i = 0; i < 60 * 40 && lockedAt < 0; i++) {
      for (const event of sim.step(pilot(sim, sim.state.stage.bestAimKm, input), FIXED_DT)) {
        if (event.type === 'hands-off-soon') {
          warnedAt = sim.state.time;
          expect(event.seconds).toBeLessThanOrEqual(CONFIG.handsOffWarningSeconds);
          expect(event.seconds).toBeGreaterThan(CONFIG.handsOffWarningSeconds - 0.1);
        }
        if (event.type === 'hands-off') lockedAt = sim.state.time;
      }
    }
    expect(warnedAt).toBeGreaterThan(0);
    expect(lockedAt - warnedAt).toBeGreaterThan(2.5);
    expect(lockedAt - warnedAt).toBeLessThan(3.1);
  });

  it('comes at the closest point instead when the miss is wider than six radii', () => {
    // Stage 1 untouched passes Mars far outside the hands-off distance.
    const sim = new GravityAssistSim(14, { relaxed: false });
    const events = stepUntil(sim, (state) => state.phase !== 'approach');
    expect(sim.state.ship.distanceKm).toBeGreaterThan(HANDS_OFF_DISTANCE_KM);
    expect(typesOf(events)).toContain('hands-off');
    expect(typesOf(events)).toContain('closest-approach');
    expect(sim.state.closestReached).toBe(true);
    expect(sim.state.closestKm).toBeCloseTo(sim.state.ship.distanceKm, -2);
  });
});

// ---------------------------------------------------------------------------
// Navigation estimate
// ---------------------------------------------------------------------------

describe('the navigation estimate', () => {
  it('is the true prediction shifted by a hidden bias times the uncertainty', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const sim = simAtStage(seed, 3);
      const state = sim.state;
      expect(state.stage.id).toBe('fuzzy-fix');
      expect(state.estimate.halfWidthKm).toBeCloseTo(state.stage.navStartHalfWidthKm, 6);
      expect(Math.abs(state.stage.navBias)).toBeLessThanOrEqual(1);
      const bot = createBot('expert', seed);
      let previousHalfWidth = state.estimate.halfWidthKm;
      while (state.phase === 'approach') {
        sim.step(bot(sim), FIXED_DT);
        const truth = trueAimKm(state.ship, state.stage.marsSide);
        const half = state.estimate.halfWidthKm;
        expect(half).toBe(navHalfWidthKm(state));
        expect(state.estimate.aimKm).toBeCloseTo(truth + state.stage.navBias * half, 6);
        // The truth is always inside the ribbon, and the ribbon only ever narrows.
        expect(Math.abs(state.estimate.aimKm - truth)).toBeLessThanOrEqual(half + 1e-6);
        expect(half).toBeLessThanOrEqual(previousHalfWidth + 1e-9);
        previousHalfWidth = half;
      }
      expect(state.estimate.halfWidthKm).toBe(0);
      expect(state.estimate.aimKm).toBeCloseTo(predictFlyby(state).aimKm, 9);
    }
  });

  it('is sharp in stage 1, rough in stage 3, in between elsewhere', () => {
    const widths = [1, 2, 3, 4, 5].map(
      (number) => createStage(5, number, 1, false).navStartHalfWidthKm,
    );
    expect(widths[0]).toBeLessThan(600);
    expect(widths[2]).toBeGreaterThan(5000);
    for (const index of [1, 3, 4]) {
      expect(widths[index]).toBeGreaterThan(widths[0] as number);
      expect(widths[index]).toBeLessThan(widths[2] as number);
    }
    // "About plus or minus 1,500 km" in the standard stage.
    expect(widths[1]).toBeGreaterThan(1200);
    expect(widths[1]).toBeLessThan(1800);
  });

  it('says what the flyby could still turn out to be', () => {
    const sim = simAtStage(2, 3);
    const estimate = sim.state.estimate;
    const stage = sim.state.stage;
    // Stage 3 starts on a collision course with a ribbon wider than the corridor.
    expect(estimate.atmosphereRisk).toBe(true);
    expect(estimate.worstStars).toBe(0);
    expect(predictFlyby(sim.state).atmosphere).toBe(true);

    // The expert moves the ribbon clear of the planet: an all-clear follows.
    const bot = createBot('expert', 2);
    const risk: boolean[] = [];
    while (sim.state.phase === 'approach') {
      for (const event of sim.step(bot(sim), FIXED_DT)) {
        if (event.type === 'ribbon-risk') risk.push(event.atmosphere);
      }
      if (!estimate.atmosphereRisk && estimate.halfWidthKm > 0) {
        expect(estimate.aimKm - estimate.halfWidthKm).toBeGreaterThanOrEqual(stage.atmosphereAimKm);
        const low = flybyForAim(stage, estimate.aimKm - estimate.halfWidthKm);
        const high = flybyForAim(stage, estimate.aimKm + estimate.halfWidthKm);
        expect(estimate.worstStars).toBe(Math.min(low.stars, high.stars));
      }
    }
    expect(risk.length).toBeGreaterThan(0);
    expect(risk[risk.length - 1]).toBe(false);
    // With the uncertainty gone, the worst case is the forecast itself.
    expect(estimate.halfWidthKm).toBe(0);
    expect(estimate.worstStars).toBe(estimate.stars);
  });

  it('reports each time the forecast changes its rating, and each sharpening of the fix', () => {
    const sim = new GravityAssistSim(9, { relaxed: false });
    const events = flyStage(sim, (stage) => stage.bestAimKm);
    const forecasts = events.flatMap((event) => (event.type === 'forecast' ? [event.rating] : []));
    // From far too wide down to the best aim: every rating in turn (give or take a
    // wobble where the estimate sits on a boundary).
    expect(forecasts[0]).toBe('one-star');
    expect(forecasts).toContain('two-stars');
    expect(forecasts[forecasts.length - 1]).toBe('three-stars');
    for (const event of events) {
      if (event.type === 'forecast') expect(event.previous).not.toBe(event.rating);
    }
    const fixes = events.flatMap((event) => (event.type === 'nav-fix' ? [event.level] : []));
    expect(fixes).toEqual([1, 2, 3]);
    const leverage = events.flatMap((event) =>
      event.type === 'leverage' ? [event.costFactor] : [],
    );
    expect(leverage).toEqual([2, 4]);
  });
});

// ---------------------------------------------------------------------------
// Judging a flyby
// ---------------------------------------------------------------------------

describe('judging a flyby', () => {
  it('three stars for 90 % of the best boost or more', () => {
    const sim = new GravityAssistSim(31, { relaxed: false });
    const stage = { ...sim.state.stage };
    const events = flyStage(sim, (current) => current.bestAimKm);
    const result = resultOf(events);
    expect(result.outcome).toBe('passed');
    expect(result.passed).toBe(true);
    expect(result.stars).toBe(3);
    expect(result.fraction).toBeGreaterThan(0.995);
    expect(result.trailing).toBe(true);
    expect(result.stage).toBe(1);
    expect(result.attempt).toBe(1);
    expect(Math.abs(result.altitudeKm / stage.bestAltitudeKm - 1)).toBeLessThan(0.03);
    expect(result.turnDeg).toBeCloseTo(stage.alphaDeg, 0);
    expect(result.boostKmh).toBeCloseTo(result.bestBoostKmh * result.fraction, 0);
    expect(result.bestBoostKmh).toBeCloseTo(stage.bestBoostKmS * 3600, 6);
    expect(sim.state.lastResult).toBe(result);
    expect(sim.state.history).toEqual([result]);
    expect(sim.state.attemptsLeft).toBe(3);
    expect(sim.state.stagesPassed).toBe(1);
    expect(sim.state.phase).toBe('result');
    expect(typesOf(events)).toContain('closest-approach');
    expect(typesOf(events)).not.toContain('attempt-lost');
  });

  it('two stars from 70 %, one star from 40 %', () => {
    const two = new GravityAssistSim(31, { relaxed: false });
    const bands = aimBands(two.state.stage);
    const twoStars = resultOf(
      flyStage(two, () => (bands.threeStarsFarKm + bands.twoStarsFarKm) / 2),
    );
    expect(twoStars.stars).toBe(2);
    expect(twoStars.fraction).toBeGreaterThanOrEqual(0.7);
    expect(twoStars.fraction).toBeLessThan(0.9);
    expect(twoStars.passed).toBe(true);

    const one = new GravityAssistSim(31, { relaxed: false });
    const oneStar = resultOf(flyStage(one, () => (bands.twoStarsFarKm + bands.oneStarFarKm) / 2));
    expect(oneStar.stars).toBe(1);
    expect(oneStar.fraction).toBeGreaterThanOrEqual(0.4);
    expect(oneStar.fraction).toBeLessThan(0.7);
    expect(oneStar.passed).toBe(true);
    expect(one.state.stagesPassed).toBe(1);
  });

  it("below 40 % the flyby fails with 'weak-boost'", () => {
    const sim = new GravityAssistSim(31, { relaxed: false });
    const events = flyStage(sim, () => null);
    const result = resultOf(events);
    expect(result.outcome).toBe('weak-boost');
    expect(result.passed).toBe(false);
    expect(result.stars).toBe(0);
    expect(result.score).toBe(0);
    expect(result.fraction).toBeLessThan(0.4);
    expect(result.fraction).toBeGreaterThan(0);
    expect(result.trailing).toBe(true);
    expect(result.xenonLeft).toBe(1);
    expect(sim.state.attemptsLeft).toBe(2);
    expect(sim.state.stagesPassed).toBe(0);
    expect(sim.state.score).toBe(0);
    expect(events).toContainEqual({ type: 'attempt-lost', attemptsLeft: 2 });
  });

  it("passing in front of Mars loses speed and fails with 'wrong-side'", () => {
    const sim = new GravityAssistSim(31, { relaxed: false });
    const events = flyStage(sim, (stage) => -stage.bestAimKm);
    const result = resultOf(events);
    expect(result.outcome).toBe('wrong-side');
    expect(result.trailing).toBe(false);
    expect(result.boostKmh).toBeLessThan(0);
    expect(result.fraction).toBeLessThan(0);
    expect(result.passed).toBe(false);
    expect(sim.state.attemptsLeft).toBe(2);
    expect(events).toContainEqual({ type: 'teach', topic: 'gravity-assist.pass-behind' });
  });

  it("dipping below 150 km fails with 'atmosphere', on either side of the planet", () => {
    for (const side of [0.5, -0.5, 0]) {
      const sim = new GravityAssistSim(31, { relaxed: false });
      const events = flyStage(sim, (stage) => side * stage.atmosphereAimKm);
      const result = resultOf(events);
      expect(result.outcome).toBe('atmosphere');
      expect(result.passed).toBe(false);
      expect(result.altitudeKm).toBeLessThan(CONFIG.mars.atmosphereAltitudeKm);
      expect(typesOf(events)).toContain('atmosphere-entry');
      expect(events).toContainEqual({ type: 'teach', topic: 'gravity-assist.too-close' });
      expect(sim.state.attemptsLeft).toBe(2);
      // The flyby ends at the atmosphere: the ship never gets below it.
      expect(sim.state.ship.altitudeKm).toBeGreaterThan(-200);
    }
  });

  it('the limit is exactly 150 km: just above passes, just below burns up', () => {
    const above = new GravityAssistSim(31, { relaxed: false });
    const below = new GravityAssistSim(31, { relaxed: false });
    const high = resultOf(flyStage(above, (stage) => stage.atmosphereAimKm + 200));
    const low = resultOf(flyStage(below, (stage) => stage.atmosphereAimKm - 200));
    expect(high.outcome).toBe('passed');
    expect(high.altitudeKm).toBeGreaterThan(150);
    expect(high.altitudeKm).toBeLessThan(450);
    expect(low.outcome).toBe('atmosphere');
    expect(low.altitudeKm).toBeLessThan(150);
  });

  it('closest approach is reported once, with the altitude that is judged', () => {
    const sim = new GravityAssistSim(31, { relaxed: false });
    const events = flyStage(sim, (stage) => stage.bestAimKm);
    const closest = events.filter((event) => event.type === 'closest-approach');
    expect(closest).toHaveLength(1);
    const result = resultOf(events);
    const event = closest[0];
    if (event?.type !== 'closest-approach') throw new Error('unreachable');
    expect(event.altitudeKm).toBe(result.altitudeKm);
    expect(event.trailing).toBe(true);
    // Fastest at the closest point: faster than far away, as the energy equation says.
    expect(event.speedKmS).toBeGreaterThan(sim.state.stage.vInfKmS);
    // The judgement waits until the ship has left to twelve radii.
    expect(sim.state.ship.distanceKm).toBeGreaterThanOrEqual(CONFIG.exitRadii * MARS_RADIUS_KM);
  });
});

// ---------------------------------------------------------------------------
// Attempts, replays, score, progress
// ---------------------------------------------------------------------------

describe('attempts and replays', () => {
  it('a failed flyby costs an attempt and is replayed with a fresh start', () => {
    const sim = new GravityAssistSim(17, { relaxed: false });
    const first = { ...sim.state.stage };
    flyStage(sim, () => null);
    expect(sim.state.phase).toBe('result');
    const started = waitForNextApproach(sim);
    expect(started).toEqual([{ type: 'stage-start', stage: 1, id: 'first-pass', attempt: 2 }]);
    const second = sim.state.stage;
    expect(second.number).toBe(1);
    expect(second.attempt).toBe(2);
    expect(second.startAimKm).not.toBe(first.startAimKm);
    expect(second.navBias).not.toBe(first.navBias);
    expect(sim.state.xenon).toBe(second.xenonAllowance);
    expect(sim.state.phase).toBe('approach');
    expect(sim.state.stageTime).toBeLessThan(0.1);
    expect(sim.state.closestReached).toBe(false);
    expect(sim.state.attemptsLeft).toBe(2);
  });

  it('a passed flyby moves on to the next stage after the result pause', () => {
    const sim = new GravityAssistSim(17, { relaxed: false });
    flyStage(sim, (stage) => stage.bestAimKm);
    const before = sim.state.time;
    const started = waitForNextApproach(sim);
    expect(sim.state.time - before).toBeCloseTo(CONFIG.resultSeconds, 1);
    expect(started[0]).toEqual({ type: 'stage-start', stage: 2, id: 'wrong-side', attempt: 1 });
    expect(started).toContainEqual({ type: 'teach', topic: 'gravity-assist.pass-behind' });
    expect(sim.state.stage.number).toBe(2);
    expect(sim.state.attemptsLeft).toBe(3);
  });

  it("three failed flybys end the session with 'attempts-exhausted'", () => {
    const sim = new GravityAssistSim(17, { relaxed: false });
    let last: Event[] = [];
    for (let flyby = 1; flyby <= 3; flyby++) {
      expect(sim.state.phase).toBe('approach');
      last = flyStage(sim, () => null);
      if (flyby < 3) waitForNextApproach(sim);
    }
    expect(last[last.length - 1]).toEqual({
      type: 'session-end',
      result: 'failure',
      reasonId: 'attempts-exhausted',
      score: 0,
    });
    const state = sim.state;
    expect(state.phase).toBe('done');
    expect(state.attemptsLeft).toBe(0);
    expect(state.result).toBe('failure');
    expect(state.reasonId).toBe('attempts-exhausted');
    expect(state.progress).toBe(0);
    expect(state.history).toHaveLength(3);
    const outcome = describeOutcome(state);
    expect(outcome).toMatchObject({
      result: 'failure',
      reasonId: 'attempts-exhausted',
      score: 0,
      medal: null,
      stagesPassed: 0,
      attemptsLeft: 0,
      stars: 0,
      flybys: 3,
      flightDay: null,
      lastFailure: 'weak-boost',
    });
    expect(outcome?.lastFlyby).toBe(state.lastResult);
  });

  it('attempts are shared by the whole session, not refilled per stage', () => {
    const sim = new GravityAssistSim(17, { relaxed: false });
    flyStage(sim, () => null);
    waitForNextApproach(sim);
    flyStage(sim, (stage) => stage.bestAimKm);
    waitForNextApproach(sim);
    expect(sim.state.stage.number).toBe(2);
    expect(sim.state.attemptsLeft).toBe(2);
    flyStage(sim, () => null);
    waitForNextApproach(sim);
    expect(sim.state.stage.number).toBe(2);
    expect(sim.state.stage.attempt).toBe(2);
    expect(sim.state.attemptsLeft).toBe(1);
    flyStage(sim, () => null);
    expect(sim.state.phase).toBe('done');
    expect(sim.state.stagesPassed).toBe(1);
    expect(sim.state.progress).toBeCloseTo(1 / 5, 12);
    expect(describeOutcome(sim.state)?.lastFailure).toBe('wrong-side');
  });

  it('every stage starts off target: doing nothing can never pass a flyby', () => {
    for (const relaxed of [false, true]) {
      for (let number = 1; number <= 5; number++) {
        for (let seed = 1; seed <= 300; seed++) {
          for (let attempt = 1; attempt <= 3; attempt++) {
            const stage = createStage(seed, number, attempt, relaxed);
            const untouched = flybyForAim(stage, stage.startAimKm);
            expect(untouched.stars).toBe(0);
            // Not by a hair either: well short of the 40 % that would pass.
            if (!untouched.atmosphere) expect(untouched.fraction).toBeLessThan(0.38);
          }
        }
      }
    }
  });
});

describe('score and progress', () => {
  it('a passed flyby scores 200 per star, up to 150 for quality and up to 100 for xenon left', () => {
    for (const fractionOfBand of [0.1, 0.5, 0.9]) {
      const sim = new GravityAssistSim(23, { relaxed: false });
      const bands = aimBands(sim.state.stage);
      const goal =
        bands.threeStarsFarKm + (bands.twoStarsFarKm - bands.threeStarsFarKm) * fractionOfBand;
      const result = resultOf(flyStage(sim, () => goal));
      expect(result.stars).toBe(2);
      const quality = (result.fraction - 0.7) / (0.9 - 0.7);
      expect(result.score).toBe(Math.round(400 + 150 * quality + 100 * result.xenonLeft));
      expect(sim.state.score).toBe(result.score);
      expect(result.xenonLeft).toBeCloseTo(xenonFraction(sim.state), 12);
    }
    const best = new GravityAssistSim(23, { relaxed: false });
    const top = resultOf(flyStage(best, (stage) => stage.bestAimKm));
    expect(top.score).toBe(
      Math.round(600 + (150 * (top.fraction - 0.9)) / 0.1 + 100 * top.xenonLeft),
    );
    expect(top.score).toBeLessThanOrEqual(850);
    expect(top.score).toBeGreaterThan(780);
  });

  it('winning adds 150 points per unused attempt', () => {
    for (const failures of [0, 1, 2]) {
      const sim = new GravityAssistSim(29, { relaxed: false });
      for (let i = 0; i < failures; i++) {
        flyStage(sim, () => null);
        waitForNextApproach(sim);
      }
      let end: Event | undefined;
      while (sim.state.phase !== 'done') {
        const events = flyStage(sim, (stage) => stage.targetAimKm);
        end = events[events.length - 1];
        waitForNextApproach(sim);
      }
      const state = sim.state;
      const flybyPoints = state.history.reduce((sum, flyby) => sum + flyby.score, 0);
      expect(state.attemptsLeft).toBe(3 - failures);
      expect(state.score).toBe(flybyPoints + 150 * (3 - failures));
      expect(end).toEqual({
        type: 'session-end',
        result: 'success',
        reasonId: 'default',
        score: state.score,
      });
      expect(state.result).toBe('success');
      expect(state.stagesPassed).toBe(5);
      expect(state.progress).toBe(1);
      const outcome = describeOutcome(state);
      expect(outcome?.result).toBe('success');
      expect(outcome?.stars).toBe(15);
      expect(outcome?.flybys).toBe(5 + failures);
      expect(outcome?.medal).toBe(medalForScore(state.score));
      expect(outcome?.flightDay?.stage).toBe(5);
      expect(outcome?.seconds).toBe(state.time);
      // The model reproduces the real flyby: about +1,000 mph at 4,609 km.
      expect(outcome?.flightDay?.boostMph).toBeGreaterThan(950);
      expect(outcome?.flightDay?.boostMph).toBeLessThan(1050);
      expect(Math.abs((outcome?.flightDay?.altitudeKm ?? 0) - 4609)).toBeLessThan(150);
    }
  });

  it('medals follow CONFIG.medals', () => {
    expect(medalForScore(CONFIG.medals.gold)).toBe('gold');
    expect(medalForScore(CONFIG.medals.gold - 1)).toBe('silver');
    expect(medalForScore(CONFIG.medals.silver)).toBe('silver');
    expect(medalForScore(CONFIG.medals.silver - 1)).toBe('bronze');
    expect(medalForScore(CONFIG.medals.bronze)).toBe('bronze');
    expect(medalForScore(CONFIG.medals.bronze - 1)).toBeNull();
    expect(CONFIG.medals.bronze).toBeLessThan(CONFIG.medals.silver);
    expect(CONFIG.medals.silver).toBeLessThan(CONFIG.medals.gold);
    // The best possible session: 5 x (600 + 150 + 100) + 3 x 150.
    expect(CONFIG.medals.gold).toBeLessThan(4700);
  });

  it('progress is (flybys passed + share of the current approach flown) / 5', () => {
    const sim = new GravityAssistSim(23, { relaxed: false });
    const input = createInput();
    let previous = 0;
    while (sim.state.phase === 'approach' || sim.state.phase === 'swing-by') {
      sim.step(pilot(sim, sim.state.stage.bestAimKm, input), FIXED_DT);
      const state = sim.state;
      if (state.phase === 'approach' || state.phase === 'swing-by') {
        expect(state.progress).toBeCloseTo(state.approachFraction / 5, 12);
        expect(state.progress).toBeGreaterThanOrEqual(previous);
        previous = state.progress;
      }
    }
    // Nearly a whole approach flown, then the flyby counts in full.
    expect(previous).toBeCloseTo(1 / 5, 6);
    expect(sim.state.progress).toBeCloseTo(1 / 5, 12);
    waitForNextApproach(sim);
    stepMany(sim, NEUTRAL, 300);
    expect(sim.state.progress).toBeGreaterThan(1 / 5);
    expect(sim.state.progress).toBeLessThan(2 / 5);
    expect(sim.state.progress).toBeCloseTo((1 + sim.state.approachFraction) / 5, 12);

    // A failed flyby gives its share back.
    const failing = new GravityAssistSim(23, { relaxed: false });
    stepMany(failing, NEUTRAL, 600);
    expect(failing.state.progress).toBeGreaterThan(0.05);
    flyStage(failing, () => null);
    expect(failing.state.progress).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The lesson in numbers
// ---------------------------------------------------------------------------

describe('early nudges are cheap, late ones are not', () => {
  /**
   * Share of the allowance it takes to bring the true aim to the target when the
   * engine is started after `startAt` of the approach (0 = at once, 0.5 = halfway).
   */
  function costOfCorrection(
    seed: number,
    stageNumber: number,
    startAt: number,
  ): { used: number; reached: boolean } {
    const sim = simAtStage(seed, stageNumber);
    const input = createInput();
    const state = sim.state;
    const goal = state.stage.targetAimKm;
    const direction = Math.sign(goal - trueAimKm(state.ship, state.stage.marsSide));
    let reached = false;
    while (state.phase === 'approach' && !reached) {
      const held = state.approachFraction >= startAt ? pilot(sim, goal, input) : NEUTRAL;
      sim.step(held, FIXED_DT);
      reached = (trueAimKm(state.ship, state.stage.marsSide) - goal) * direction >= -150;
    }
    return { used: 1 - xenonFraction(state), reached };
  }

  it('at once: about a third of the allowance; from halfway: most of it; in the last quarter: impossible', () => {
    // MEASURED over seeds 1..40 of stage 2 ("wrong side", the standard allowance):
    // started at once 29 to 33 % of the allowance, after a quarter of the approach
    // 39 to 45 %, from halfway 62 to 73 %, after three quarters never.
    for (let seed = 1; seed <= 20; seed++) {
      const early = costOfCorrection(seed, 2, 0);
      expect(early.reached).toBe(true);
      expect(early.used).toBeGreaterThan(0.25);
      expect(early.used).toBeLessThan(0.4);

      const halfway = costOfCorrection(seed, 2, 0.5);
      expect(halfway.reached).toBe(true);
      expect(halfway.used).toBeGreaterThan(0.55);
      expect(halfway.used).toBeLessThanOrEqual(1);
      expect(halfway.used).toBeGreaterThan(1.9 * early.used);

      const late = costOfCorrection(seed, 2, 0.75);
      expect(late.reached).toBe(false);
    }
  });

  it('with thin reserves only an early correction is affordable', () => {
    // MEASURED over seeds 1..40 of stage 4: started at once the correction takes
    // 76 to 85 % of the allowance; started after a quarter of the approach the
    // xenon runs out before the target is reached.
    for (let seed = 1; seed <= 20; seed++) {
      const early = costOfCorrection(seed, 4, 0);
      expect(early.reached).toBe(true);
      expect(early.used).toBeGreaterThan(0.7);
      expect(early.used).toBeLessThan(0.92);

      const late = costOfCorrection(seed, 4, 0.25);
      expect(late.reached).toBe(false);
      expect(late.used).toBeCloseTo(1, 9);
    }
  });

  it('stage 4 has hardly more xenon than one prompt correction needs', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const sim = simAtStage(seed, 4);
      const state = sim.state;
      const cost = xenonForAimShift(state, state.stage.targetAimKm - state.stage.startAimKm);
      expect(cost / state.stage.xenonAllowance).toBeGreaterThan(0.72);
      expect(cost / state.stage.xenonAllowance).toBeLessThan(0.9);
      // Stage 1 is generous: the same kind of correction is about a quarter of its allowance.
      const first = new GravityAssistSim(seed, { relaxed: false }).state;
      const firstCost = xenonForAimShift(first, first.stage.targetAimKm - first.stage.startAimKm);
      expect(firstCost / first.stage.xenonAllowance).toBeLessThan(0.28);
    }
  });

  it('the forecast moves fast far out and slowly near Mars', () => {
    const sim = new GravityAssistSim(3, { relaxed: false });
    const atStart = aimRateKmPerSecond(sim.state);
    stepUntil(sim, (state) => state.approachFraction >= 0.5);
    const halfway = aimRateKmPerSecond(sim.state);
    stepUntil(sim, (state) => state.approachFraction >= 0.75);
    const late = aimRateKmPerSecond(sim.state);
    expect(halfway / atStart).toBeCloseTo(0.5, 1);
    expect(late / atStart).toBeCloseTo(0.25, 1);
    expect(atStart).toBeGreaterThan(10_000);
  });
});

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

describe('time', () => {
  /** Play seconds from the start of each approach to hands-off, closest approach and judgement. */
  function timings(relaxed: boolean): { toClosest: number[]; swingBy: number[] } {
    const toClosest: number[] = [];
    const swingBy: number[] = [];
    for (let seed = 1; seed <= 12; seed++) {
      const sim = new GravityAssistSim(seed, { relaxed });
      const bot = createBot('expert', seed);
      let started = 0;
      let locked = 0;
      for (let i = 0; i < 300 * 60 && sim.state.phase !== 'done'; i++) {
        for (const event of sim.step(bot(sim), FIXED_DT)) {
          if (event.type === 'stage-start') started = sim.state.time;
          else if (event.type === 'hands-off') locked = sim.state.time;
          else if (event.type === 'closest-approach') toClosest.push(sim.state.time - started);
          else if (event.type === 'stage-result') swingBy.push(sim.state.time - locked);
        }
      }
    }
    return { toClosest, swingBy };
  }

  it('an approach takes 22 to 28 play seconds, the swing-by 4 to 6', () => {
    // MEASURED: 22.4 to 25.1 s to closest approach, 4.7 to 5.1 s for the swing-by.
    const normal = timings(false);
    expect(normal.toClosest.length).toBe(60);
    expect(Math.min(...normal.toClosest)).toBeGreaterThan(22);
    expect(Math.max(...normal.toClosest)).toBeLessThan(28);
    expect(Math.min(...normal.swingBy)).toBeGreaterThan(4);
    expect(Math.max(...normal.swingBy)).toBeLessThan(6);
  });

  it('the relaxed setting gives about 30 % more time on the approach, more xenon and a sharper fix', () => {
    const normal = timings(false);
    const relaxed = timings(true);
    const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;
    const stretch = mean(relaxed.toClosest) / mean(normal.toClosest);
    expect(stretch).toBeGreaterThan(1.22);
    expect(stretch).toBeLessThan(1.32);
    expect(mean(relaxed.swingBy)).toBeCloseTo(mean(normal.swingBy), 0);

    const a = createStage(5, 2, 1, false);
    const b = createStage(5, 2, 1, true);
    expect(b.startAimKm).toBe(a.startAimKm);
    expect(b.vInfKmS).toBe(a.vInfKmS);
    expect(b.navStartHalfWidthKm).toBeCloseTo(a.navStartHalfWidthKm * CONFIG.relaxed.navFactor, 9);
    expect(b.xenonAllowance).toBeGreaterThan(a.xenonAllowance * 1.15);
    expect(new GravityAssistSim(5, { relaxed: true }).state.approachTimeScale).toBeCloseTo(
      CONFIG.timeScale.approach / CONFIG.relaxed.timeStretch,
      9,
    );
  });

  it('the rules guarantee an end within 300 seconds', () => {
    // At most 5 passes + 2 failures (or 4 + 3) = 7 flybys, each cut off by the safety net.
    const flybys = STAGE_COUNT + CONFIG.attempts - 1;
    expect(flybys * (CONFIG.maxStageSeconds + CONFIG.resultSeconds)).toBeLessThan(300);
  });

  it('the safety net judges a flyby that runs too long (it never does in real play)', () => {
    const sim = new GravityAssistSim(2, { relaxed: true });
    stepMany(sim, NEUTRAL, 60);
    expect(sim.state.phase).toBe('approach');
    // Pretend the clock ran on: the next step must end the flyby.
    sim.state.stageTime = CONFIG.maxStageSeconds;
    const events = sim.step(RIGHT, FIXED_DT);
    expect(typesOf(events)).toContain('stage-result');
    expect(resultOf(events).outcome).toBe('weak-boost');
    expect(sim.state.phase).toBe('result');
    expect(sim.state.ship.thrust).toBe(0);
    expect(sim.state.attemptsLeft).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Robustness
// ---------------------------------------------------------------------------

describe('robustness', () => {
  /** Plays a session with random button mashing; returns the first broken invariant, if any. */
  function mash(seed: number, relaxed: boolean): { problem: string | null; sim: GravityAssistSim } {
    const rng = createRng(seed * 7919 + 13);
    const sim = new GravityAssistSim(seed, { relaxed });
    const state = sim.state;
    const input = createInput();
    let hold = 0;
    let previousTime = 0;
    for (let step = 0; state.phase !== 'done'; step++) {
      if (step > 300 * 60) return { problem: 'ran longer than 300 seconds', sim };
      if (hold <= 0) {
        const pick = rng.next();
        input.thrustLeft = pick < 0.35 || pick > 0.92;
        input.thrustRight = pick > 0.6;
        hold = rng.int(1, 120);
      }
      hold -= 1;
      const xenonBefore = state.xenon;
      const phaseBefore = state.phase;
      const events = sim.step(input, FIXED_DT);
      const ship = state.ship;
      if (!Number.isFinite(ship.x + ship.y + ship.vx + ship.vy)) return { problem: 'NaN', sim };
      if (state.xenon < 0 || state.xenon > state.stage.xenonAllowance) {
        return { problem: 'xenon out of range', sim };
      }
      // Xenon only ever comes back with a new approach.
      const newApproach = events.some((event) => event.type === 'stage-start');
      if (state.xenon > xenonBefore && !newApproach) return { problem: 'xenon grew', sim };
      if (!(state.progress >= 0 && state.progress <= 1)) return { problem: 'progress', sim };
      if (state.attemptsLeft < 0 || state.attemptsLeft > 3) return { problem: 'attempts', sim };
      if (state.time < previousTime) return { problem: 'time ran backwards', sim };
      if (state.estimate.halfWidthKm < 0) return { problem: 'negative uncertainty', sim };
      // The engine never fires outside the approach, whatever is held.
      if (ship.thrust !== 0 && state.phase !== 'approach') return { problem: 'late thrust', sim };
      if (phaseBefore !== 'approach' && state.xenon < xenonBefore) {
        return { problem: 'xenon used after hands-off', sim };
      }
      for (const event of events) {
        if (event.type === 'rejected' && !REJECT_REASONS.includes(event.reason)) {
          return { problem: 'unknown rejection reason', sim };
        }
      }
      previousTime = state.time;
    }
    return { problem: null, sim };
  }

  it('random button mashing never breaks the game or the 300-second limit', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { problem, sim } = mash(seed, seed % 2 === 0);
      expect(problem).toBeNull();
      const state = sim.state;
      expect(isPlainData(state)).toBe(true);
      expect(state.time).toBeLessThanOrEqual(300);
      expect(state.history.length).toBeLessThanOrEqual(7);
      expect(state.history.filter((flyby) => !flyby.passed).length).toBe(3 - state.attemptsLeft);
      expect(state.history.filter((flyby) => flyby.passed).length).toBe(state.stagesPassed);
      expect(state.result).toBe(state.stagesPassed === 5 ? 'success' : 'failure');
      const outcome = describeOutcome(state);
      expect(outcome?.score).toBe(state.score);
      for (const flyby of state.history) {
        expect(flyby.seconds).toBeLessThan(CONFIG.maxStageSeconds);
        expect(flyby.xenonLeft).toBeGreaterThanOrEqual(0);
        expect(flyby.xenonLeft).toBeLessThanOrEqual(1);
        expect(flyby.fraction).toBeLessThanOrEqual(1);
        expect(flyby.passed).toBe(flyby.stars > 0);
        expect(flyby.passed).toBe(flyby.outcome === 'passed');
      }
    }
  });

  it('is repeatable even then', () => {
    expect(hashState(mash(5, false).sim.state)).toBe(hashState(mash(5, false).sim.state));
    expect(hashState(mash(5, false).sim.state)).not.toBe(hashState(mash(6, false).sim.state));
  });
});

// ---------------------------------------------------------------------------
// Teaching moments
// ---------------------------------------------------------------------------

describe('teaching moments', () => {
  it('a clean winning session raises its topics once each, at the right moments', () => {
    for (const seed of [12, 13, 14]) {
      const sim = new GravityAssistSim(seed, { relaxed: false });
      const bot = createBot('expert', seed);
      const raised = new Map<string, { stage: number; with: string[] }>();
      const order: string[] = [];
      for (let i = 0; i < 300 * 60 && sim.state.phase !== 'done'; i++) {
        const events = sim.step(bot(sim), FIXED_DT);
        for (const event of events) {
          if (event.type !== 'teach') continue;
          expect(raised.has(event.topic)).toBe(false);
          raised.set(event.topic, { stage: sim.state.stage.number, with: typesOf(events) });
          order.push(event.topic);
        }
      }
      expect(sim.state.result).toBe('success');
      expect([...raised.keys()].sort()).toEqual(
        [
          'gravity-assist.early-nudges',
          'gravity-assist.hands-off',
          'gravity-assist.what-is-it',
          'gravity-assist.pass-behind',
          'gravity-assist.navigation',
          'gravity-assist.no-propellant',
          'gravity-assist.real-numbers',
          'gravity-assist.rehearsal',
        ].sort(),
      );
      const at = (topic: string): { stage: number; with: string[] } => {
        const entry = raised.get(topic);
        if (entry === undefined) throw new Error(`${topic} was not raised`);
        return entry;
      };
      // Stage 1: the first push, the first hands-off point, the first free boost.
      expect(at('gravity-assist.early-nudges')).toMatchObject({ stage: 1 });
      expect(at('gravity-assist.early-nudges').with).toContain('thrust-start');
      expect(at('gravity-assist.hands-off')).toMatchObject({ stage: 1 });
      expect(at('gravity-assist.hands-off').with).toContain('hands-off');
      expect(at('gravity-assist.what-is-it')).toMatchObject({ stage: 1 });
      expect(at('gravity-assist.what-is-it').with).toContain('stage-result');
      // Then one topic as each new kind of stage begins.
      expect(at('gravity-assist.pass-behind')).toMatchObject({ stage: 2 });
      expect(at('gravity-assist.pass-behind').with).toContain('stage-start');
      expect(at('gravity-assist.navigation')).toMatchObject({ stage: 3 });
      expect(at('gravity-assist.navigation').with).toContain('stage-start');
      // The xenon topic: when stage 4 begins, or earlier if the xenon ran low before.
      const xenon = at('gravity-assist.no-propellant');
      expect(xenon.stage).toBeLessThanOrEqual(4);
      expect(xenon.with.includes('stage-start') || xenon.with.includes('xenon-low')).toBe(true);
      expect(at('gravity-assist.real-numbers')).toMatchObject({ stage: 5 });
      expect(at('gravity-assist.real-numbers').with).toContain('stage-start');
      expect(at('gravity-assist.rehearsal')).toMatchObject({ stage: 5 });
      expect(at('gravity-assist.rehearsal').with).toContain('closest-approach');
      expect(sim.state.taught).toEqual(order);
    }
  });

  it('every topic is a known id and no topic is raised twice, whoever plays', () => {
    for (const policy of ['casual', 'careless', 'idle'] as const) {
      for (let seed = 1; seed <= 15; seed++) {
        const sim = new GravityAssistSim(seed, { relaxed: false });
        const bot = createBot(policy, seed);
        const seen = new Set<string>();
        for (let i = 0; i < 300 * 60 && sim.state.phase !== 'done'; i++) {
          for (const event of sim.step(bot(sim), FIXED_DT)) {
            if (event.type !== 'teach') continue;
            expect(TEACH_TOPICS).toContain(event.topic);
            expect(event.topic.startsWith('gravity-assist.')).toBe(true);
            expect(seen.has(event.topic)).toBe(false);
            seen.add(event.topic);
          }
        }
      }
    }
  });
});
