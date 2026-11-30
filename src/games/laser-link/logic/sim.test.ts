/**
 * Rules of Laser Link: every rule of the design brief has a test here, and every
 * input that is not allowed is shown to change nothing.
 *
 * The tests read their numbers from CONFIG, so re-tuning the game does not break
 * them; only a change to what a rule MEANS does.
 */

import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/engine/api';
import { createRng } from '@/engine/rng';
import { type Bot, createOracle } from './bots';
import { CONFIG } from './config';
import {
  createPassPlan,
  describeOutcome,
  type Event,
  type Input,
  isClouded,
  LaserLinkSim,
  leadDistance,
  leadTarget,
  medalFor,
  OUTCOME_REASONS,
  type PassPlan,
  pointingOffset,
  pulseAt,
  pulseTravel,
  REJECT_REASONS,
  receiverX,
  STAGE_COUNT,
  type State,
  stageInfo,
  TEACH_TOPICS,
} from './sim';

const DT = FIXED_DT;
const STEPS_PER_SECOND = 60;
const LEAD_IN_STEPS = Math.round(CONFIG.pass.leadInSeconds * STEPS_PER_SECOND);
const PASS_STEPS = Math.round(CONFIG.pass.seconds * STEPS_PER_SECOND);
const PULSES_PER_SECOND = CONFIG.pulses.perSecond;
/** Steps between two pulses (4 at 15 pulses per second). */
const PULSE_STEPS = STEPS_PER_SECOND / PULSES_PER_SECOND;
const NORMAL = { relaxed: false };
const RELAXED = { relaxed: true };

const NO_INPUT: Input = { aimDelta: 0 };
const idle: Bot = () => NO_INPUT;
const oracle = createOracle();

type EventOf<T extends Event['type']> = Extract<Event, { type: T }>;

/** The simulation reuses its event objects, so tests copy what they want to keep. */
function copy(events: readonly Event[]): Event[] {
  return events.map((event) => ({ ...event }));
}

function ofType<T extends Event['type']>(events: readonly Event[], type: T): EventOf<T>[] {
  return events.filter((event): event is EventOf<T> => event.type === type);
}

/** Plays `steps` steps and returns everything that happened. */
function run(sim: LaserLinkSim, player: Bot, steps: number): Event[] {
  const all: Event[] = [];
  for (let i = 0; i < steps; i++) all.push(...copy(sim.step(player(sim), DT)));
  return all;
}

/** Plays until a step produces an event of the given type; returns the events of that step. */
function runUntil<T extends Event['type']>(
  sim: LaserLinkSim,
  player: Bot,
  type: T,
  maxSteps = 30000,
): Event[] {
  for (let i = 0; i < maxSteps; i++) {
    const events = sim.step(player(sim), DT);
    if (events.some((event) => event.type === type)) return copy(events);
  }
  throw new Error(`No '${type}' event within ${maxSteps} steps.`);
}

/**
 * Plays until a step produces an event of the given type; returns ALL events up to
 * and including that step.
 */
function collectUntil<T extends Event['type']>(
  sim: LaserLinkSim,
  player: Bot,
  type: T,
  maxSteps = 30000,
): Event[] {
  const all: Event[] = [];
  for (let i = 0; i < maxSteps; i++) {
    const events = sim.step(player(sim), DT);
    all.push(...copy(events));
    if (events.some((event) => event.type === type)) return all;
  }
  throw new Error(`No '${type}' event within ${maxSteps} steps.`);
}

/** Lets the perfect player clear stages until the lead-in of the wanted stage begins. */
function playToStage(sim: LaserLinkSim, stage: number): void {
  let guard = 0;
  while (sim.state.stage < stage) {
    sim.step(oracle(sim), DT);
    guard += 1;
    if (guard > 40000 || sim.state.phase === 'over') throw new Error('Stage not reached.');
  }
}

/** Runs the lead-in up to the last step before the link opens. */
function runLeadIn(sim: LaserLinkSim): void {
  run(
    sim,
    idle,
    LEAD_IN_STEPS - 1 - Math.round((sim.state.passTime + CONFIG.pass.leadInSeconds) / DT),
  );
}

/**
 * The first seed (1, 2, 3, ...) for which the first pass at a stage satisfies the
 * condition. (A player who clears every stage at the first try plays stage n in
 * pass n + 1.) Searching instead of hard-coding a seed keeps the tests valid when
 * the game is re-tuned.
 */
function findSeed(stage: number, condition: (plan: PassPlan) => boolean): number {
  for (let seed = 1; seed <= 2000; seed++) {
    if (condition(createPassPlan(seed, stage + 1, stage, false))) return seed;
  }
  throw new Error('No seed found for this test.');
}

/** A player that aims at one fixed position. */
function aimAt(position: number): Bot {
  const input: Input = { aimDelta: 0 };
  return (sim) => {
    input.aimDelta = position - sim.state.aim;
    return input;
  };
}

/** The end of the axis that the receiver cannot reach for the next few seconds. */
function farSide(state: State): number {
  return state.receiverX > 0 ? -1 : 1;
}

function snapshot(state: State): State {
  return structuredClone(state);
}

/** True when a value consists only of numbers, strings, booleans, arrays and plain objects. */
function isPlainData(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string' || typeof value === 'boolean') return true;
  if (Array.isArray(value)) return value.every(isPlainData);
  if (typeof value === 'object') {
    if (Object.getPrototypeOf(value) !== Object.prototype) return false;
    return Object.values(value).every(isPlainData);
  }
  return false;
}

// ---------------------------------------------------------------------------

describe('a new session', () => {
  it('starts in the lead-in of stage 1 with all passes and nothing downloaded', () => {
    const sim = new LaserLinkSim(42, NORMAL);
    const state = sim.state;
    expect(state.phase).toBe('acquire');
    expect(state.result).toBe('playing');
    expect(state.reasonId).toBeNull();
    expect(state.stage).toBe(0);
    expect(state.filesDone).toBe(0);
    expect(state.passesLeft).toBe(CONFIG.session.passes);
    expect(state.passNumber).toBe(1);
    expect(state.attempt).toBe(1);
    expect(state.passTime).toBe(-CONFIG.pass.leadInSeconds);
    expect(state.time).toBe(0);
    expect(state.aim).toBe(0);
    expect(state.score).toBe(0);
    expect(state.progress).toBe(0);
    expect(state.pulses.count).toBe(0);
    expect(state.files).toHaveLength(STAGE_COUNT);
    expect(describeOutcome(state)).toBeNull();
  });

  it('shows the receiver where the pass plan puts it, before the first step', () => {
    const sim = new LaserLinkSim(42, NORMAL);
    expect(sim.state.receiverX).toBe(receiverX(sim.state.pass, -CONFIG.pass.leadInSeconds));
    expect(sim.state.firePosition).toBe(sim.state.aim + sim.state.pointingOffset);
  });

  it('uses whole-number seeds as they are and reports the seed in use', () => {
    expect(new LaserLinkSim(42, NORMAL).state.seed).toBe(42);
    expect(new LaserLinkSim(-1, NORMAL).state.seed).toBe(4294967295);
    expect(new LaserLinkSim(Number.NaN, NORMAL).state.seed).toBe(0);
  });

  it('announces the first pass on the first step, once', () => {
    const sim = new LaserLinkSim(42, NORMAL);
    const first = copy(sim.step(NO_INPUT, DT));
    expect(first).toEqual([
      { type: 'stage-intro', stage: 0, passNumber: 1, attempt: 1, passesLeft: 6 },
      { type: 'teach', topic: 'laser-link.dsoc' },
    ]);
    expect(sim.step(NO_INPUT, DT)).toHaveLength(0);
  });

  it('keeps its state as plain data from the first step to the last', () => {
    const sim = new LaserLinkSim(3, NORMAL);
    expect(isPlainData(sim.state)).toBe(true);
    run(sim, oracle, 3000);
    expect(isPlainData(sim.state)).toBe(true);
    expect(JSON.parse(JSON.stringify(sim.state))).toEqual(sim.state);
    sim.step(NO_INPUT, 1000);
    expect(sim.state.phase).toBe('over');
    expect(isPlainData(sim.state)).toBe(true);
  });

  it('mutates the same state object in place', () => {
    const sim = new LaserLinkSim(3, NORMAL);
    const state = sim.state;
    const pass = state.pass;
    const pulses = state.pulses;
    sim.step(NO_INPUT, 1000);
    expect(sim.state).toBe(state);
    expect(sim.state.pass).toBe(pass);
    expect(sim.state.pulses).toBe(pulses);
  });
});

describe('lead-in', () => {
  it('opens the link after exactly the lead-in time and fires the first pulse at once', () => {
    const sim = new LaserLinkSim(11, NORMAL);
    const before = run(sim, idle, LEAD_IN_STEPS - 1);
    expect(sim.state.phase).toBe('acquire');
    expect(ofType(before, 'pulse-fired')).toHaveLength(0);
    expect(ofType(before, 'pass-start')).toHaveLength(0);

    const opening = copy(sim.step(NO_INPUT, DT));
    expect(sim.state.phase).toBe('pass');
    expect(sim.state.passTime).toBe(0);
    expect(opening.map((event) => event.type)).toEqual(['pass-start', 'pulse-fired']);
    expect(opening[0]).toEqual({ type: 'pass-start', stage: 0, passNumber: 1 });
  });

  it('lets the player place the aim while waiting', () => {
    const sim = new LaserLinkSim(11, NORMAL);
    sim.step({ aimDelta: 0.3 }, DT);
    expect(sim.state.phase).toBe('acquire');
    expect(sim.state.aim).toBeCloseTo(0.3, 12);
  });

  it('moves the receiver smoothly through the opening of the link', () => {
    const sim = new LaserLinkSim(11, NORMAL);
    const limit = sim.state.pass.maxSpeed * DT * 1.0001;
    let previous = sim.state.receiverX;
    for (let i = 0; i < LEAD_IN_STEPS + 120; i++) {
      sim.step(NO_INPUT, DT);
      expect(Math.abs(sim.state.receiverX - previous)).toBeLessThanOrEqual(limit);
      previous = sim.state.receiverX;
    }
  });
});

describe('aim', () => {
  it('follows the drag and stops at the ends of the axis', () => {
    const sim = new LaserLinkSim(5, NORMAL);
    sim.step({ aimDelta: 0.25 }, DT);
    sim.step({ aimDelta: -0.1 }, DT);
    expect(sim.state.aim).toBeCloseTo(0.15, 12);
    sim.step({ aimDelta: 5 }, DT);
    expect(sim.state.aim).toBe(1);
    sim.step({ aimDelta: -100 }, DT);
    expect(sim.state.aim).toBe(-1);
  });

  it('fires where the spacecraft really points: aim plus pointing drift', () => {
    const sim = new LaserLinkSim(5, NORMAL);
    playToStage(sim, 2);
    expect(sim.state.pass.pointingAmplitude).toBeGreaterThan(0);
    let checked = 0;
    for (let i = 0; i < 1200; i++) {
      const events = sim.step(aimAt(0.2)(sim), DT);
      const state = sim.state;
      expect(state.firePosition).toBe(state.aim + state.pointingOffset);
      expect(state.pointingOffset).toBe(pointingOffset(state.pass, state.passTime));
      for (const fired of ofType(events, 'pulse-fired')) {
        const firedAt = (state.nextPulse - 1) / PULSES_PER_SECOND;
        expect(fired.x).toBeCloseTo(state.aim + pointingOffset(state.pass, firedAt), 12);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(200);
  });

  it('has no pointing drift in stages 1 and 2 and a limited one in stages 3 and 4', () => {
    const sim = new LaserLinkSim(8, NORMAL);
    const largest = [0, 0, 0, 0];
    let guard = 0;
    while (sim.state.phase !== 'over' && guard < 40000) {
      sim.step(oracle(sim), DT);
      const stage = sim.state.stage;
      largest[stage] = Math.max(largest[stage] ?? 0, Math.abs(sim.state.pointingOffset));
      guard += 1;
    }
    expect(largest[0]).toBe(0);
    expect(largest[1]).toBe(0);
    for (const stage of [2, 3]) {
      const amplitude = stageInfo(stage).pointingAmplitude;
      expect(largest[stage]).toBeGreaterThan(amplitude * 0.3);
      expect(largest[stage]).toBeLessThanOrEqual(amplitude + 1e-12);
    }
  });
});

describe('pulses', () => {
  it('are fired at a steady rate of about 15 per second while the link is open', () => {
    const sim = new LaserLinkSim(9, NORMAL);
    run(sim, idle, LEAD_IN_STEPS);
    expect(sim.state.stats.pulsesFired).toBe(1);
    for (let i = 1; i <= 600; i++) {
      const events = sim.step(NO_INPUT, DT);
      // One pulse every fourth step, none in between.
      expect(ofType(events, 'pulse-fired')).toHaveLength(i % PULSE_STEPS === 0 ? 1 : 0);
    }
    expect(sim.state.stats.pulsesFired).toBe(1 + 600 / PULSE_STEPS);
  });

  it('travel for exactly the light-time of the stage', () => {
    const sim = new LaserLinkSim(9, NORMAL);
    run(sim, idle, LEAD_IN_STEPS);
    const lightSteps = Math.round(sim.state.pass.lightTime * STEPS_PER_SECOND);
    const early = run(sim, idle, lightSteps - 1);
    expect(early.some((e) => e.type === 'pulse-received' || e.type === 'pulse-missed')).toBe(false);
    const arrival = copy(sim.step(NO_INPUT, DT));
    expect(
      arrival.filter((e) => e.type === 'pulse-received' || e.type === 'pulse-missed'),
    ).toHaveLength(1);
    expect(sim.state.passTime).toBeCloseTo(sim.state.pass.lightTime, 9);
  });

  it('are listed oldest first with their travel from 0 to 1', () => {
    const sim = new LaserLinkSim(9, NORMAL);
    run(sim, idle, LEAD_IN_STEPS + 200);
    const { pulses, pass, passTime } = sim.state;
    // In flight: everything fired during the last light-time.
    expect(pulses.count).toBe(Math.round(pass.lightTime * PULSES_PER_SECOND));
    expect(pulses.count).toBeLessThanOrEqual(pulses.capacity);
    let previous = 2;
    for (let i = 0; i < pulses.count; i++) {
      const pulse = pulseAt(sim.state, i);
      const travel = pulseTravel(sim.state, pulse);
      expect(travel).toBeCloseTo((passTime - pulse.firedAt) / pass.lightTime, 12);
      expect(travel).toBeGreaterThanOrEqual(0);
      expect(travel).toBeLessThan(1);
      expect(travel).toBeLessThan(previous);
      previous = travel;
      // Looking ahead moves the pulse on, but never beyond the receiver.
      expect(pulseTravel(sim.state, pulse, DT)).toBeGreaterThan(travel);
      expect(pulseTravel(sim.state, pulse, 100)).toBe(1);
    }
  });

  it('never need more storage than the ring provides, even at the longest light-time', () => {
    const sim = new LaserLinkSim(9, NORMAL);
    playToStage(sim, 3);
    let most = 0;
    for (let i = 0; i < 1500; i++) {
      sim.step(oracle(sim), DT);
      most = Math.max(most, sim.state.pulses.count);
    }
    expect(most).toBe(Math.round(stageInfo(3).lightTime * PULSES_PER_SECOND));
    expect(most).toBeLessThan(sim.state.pulses.capacity);
  });

  it('arrive at the position they were fired at, wherever the aim has moved since', () => {
    const sim = new LaserLinkSim(9, NORMAL);
    runLeadIn(sim);
    const fired = ofType(sim.step({ aimDelta: 0.4 }, DT), 'pulse-fired').map((e) => e.x);
    expect(fired).toEqual([0.4]);
    // Swing the aim away while the pulse is in flight.
    const lightSteps = Math.round(sim.state.pass.lightTime * STEPS_PER_SECOND);
    const later = run(sim, aimAt(-0.9), lightSteps);
    const arrivals = later.filter((e) => e.type === 'pulse-received' || e.type === 'pulse-missed');
    expect(arrivals).toHaveLength(1);
    expect(arrivals[0]).toMatchObject({ x: 0.4 });
  });
});

describe('hit rule', () => {
  /**
   * Fires pulse 0 of the first pass at a stage at `position` and returns what
   * happens when it arrives.
   */
  function firstArrival(seed: number, stage: number, position: (pass: PassPlan) => number): Event {
    const sim = new LaserLinkSim(seed, NORMAL);
    playToStage(sim, stage);
    runLeadIn(sim);
    sim.step({ aimDelta: position(sim.state.pass) - sim.state.aim }, DT);
    const lightSteps = Math.round(sim.state.pass.lightTime * STEPS_PER_SECOND);
    // Park the aim far away so that only pulse 0 can possibly hit.
    const events = run(sim, aimAt(farSide(sim.state)), lightSteps);
    const arrivals = events.filter((e) => e.type === 'pulse-received' || e.type === 'pulse-missed');
    expect(arrivals).toHaveLength(1);
    return arrivals[0] as Event;
  }

  /** Shifts a position by `distance` towards the middle of the axis (so it is never clamped). */
  function inward(position: number, distance: number): number {
    return position > 0 ? position - distance : position + distance;
  }

  it('receives a pulse aimed at where the receiver will be one light-time later', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      for (const stage of [0, 1]) {
        const event = firstArrival(seed, stage, (pass) => leadTarget(pass, 0));
        expect(event.type).toBe('pulse-received');
        expect(Math.abs((event as EventOf<'pulse-received'>).offset)).toBeLessThan(1e-9);
      }
    }
  });

  it('receives a pulse just inside the half-width and misses one just outside', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const width = stageInfo(0).halfWidth;
      const inside = firstArrival(seed, 0, (pass) => inward(leadTarget(pass, 0), width * 0.98));
      expect(inside.type).toBe('pulse-received');
      expect(Math.abs((inside as EventOf<'pulse-received'>).offset)).toBeCloseTo(width * 0.98, 9);

      const outside = firstArrival(seed, 0, (pass) => inward(leadTarget(pass, 0), width * 1.02));
      expect(outside).toMatchObject({ type: 'pulse-missed', cause: 'off-target' });
      expect(Math.abs((outside as EventOf<'pulse-missed'>).offset)).toBeCloseTo(width * 1.02, 9);
    }
  });

  it('misses a pulse aimed at where a fast receiver is NOW (the lesson of the game)', () => {
    // Stage 2: the receiver can outrun its own width within one light-time.
    const fast = (plan: PassPlan) => Math.abs(leadDistance(plan, 0)) > plan.halfWidth * 1.2;
    const seed = findSeed(1, fast);
    const event = firstArrival(seed, 1, (pass) => receiverX(pass, 0));
    expect(event).toMatchObject({ type: 'pulse-missed', cause: 'off-target', trailing: true });
  });

  it('reports a pulse that landed ahead of the receiver as not trailing', () => {
    const moving = (plan: PassPlan) => {
      const lead = leadDistance(plan, 0);
      // Doubling the lead must overshoot by more than the half-width and stay on the axis.
      return Math.abs(lead) > plan.halfWidth * 1.2 && Math.abs(receiverX(plan, 0) + 2 * lead) < 1;
    };
    const seed = findSeed(1, moving);
    const event = firstArrival(seed, 1, (pass) => receiverX(pass, 0) + 2 * leadDistance(pass, 0));
    expect(event).toMatchObject({ type: 'pulse-missed', cause: 'off-target', trailing: false });
  });

  it('agrees with a direct calculation over a whole pass (drift and clouds included)', () => {
    for (const stage of [0, 2, 3]) {
      const sim = new LaserLinkSim(27, NORMAL);
      playToStage(sim, stage);
      // From here on the aim rests wherever the perfect player left it.
      const aim = sim.state.aim;
      const pass = structuredClone(sim.state.pass);
      const counted = { received: 0, offTarget: 0, clouded: 0 };
      let guard = 0;
      while (sim.state.passNumber === pass.passNumber && guard < 5000) {
        guard += 1;
        for (const event of sim.step(NO_INPUT, DT)) {
          if (event.type === 'pulse-received') counted.received += 1;
          else if (event.type === 'pulse-missed' && event.cause === 'cloud') counted.clouded += 1;
          else if (event.type === 'pulse-missed') counted.offTarget += 1;
        }
      }

      // The same pass from the formulas alone: pulse k leaves at k / 15 towards
      // aim + drift and arrives one light-time later.
      const expected = { received: 0, offTarget: 0, clouded: 0 };
      for (let k = 0; ; k++) {
        const firedAt = k / PULSES_PER_SECOND;
        const arrival = firedAt + pass.lightTime;
        if (arrival > pass.duration + 1e-9) break;
        const x = aim + pointingOffset(pass, firedAt);
        const onTarget = Math.abs(x - receiverX(pass, arrival)) <= pass.halfWidth;
        if (!onTarget) expected.offTarget += 1;
        else if (isClouded(pass, arrival)) expected.clouded += 1;
        else expected.received += 1;
      }
      expect(counted).toEqual(expected);
      expect(expected.received + expected.offTarget + expected.clouded).toBeGreaterThan(500);
      expect(expected.offTarget).toBeGreaterThan(100);
    }
  });

  it('judges every pulse by its distance from the receiver at the moment of arrival', () => {
    const sim = new LaserLinkSim(21, NORMAL);
    const rng = createRng(99);
    const input: Input = { aimDelta: 0 };
    const sloppy: Bot = (s) => {
      // The perfect aim plus a slowly changing error of up to two half-widths.
      const wanted = oracle(s).aimDelta + s.state.aim;
      input.aimDelta = wanted + rng.range(-2, 2) * s.state.pass.halfWidth - s.state.aim;
      return input;
    };
    let received = 0;
    let missed = 0;
    for (let i = 0; i < 2400; i++) {
      const events = sim.step(sloppy(sim), DT);
      const width = sim.state.pass.halfWidth;
      for (const event of events) {
        if (event.type === 'pulse-received') {
          expect(Math.abs(event.offset)).toBeLessThanOrEqual(width);
          received += 1;
        } else if (event.type === 'pulse-missed') {
          expect(Math.abs(event.offset)).toBeGreaterThan(width);
          missed += 1;
        }
      }
      if (sim.state.stage > 0) break;
    }
    expect(received).toBeGreaterThan(50);
    expect(missed).toBeGreaterThan(50);
  });
});

describe('lock', () => {
  const HITS_TO_LOCK = Math.ceil(CONFIG.lock.buildSeconds * PULSES_PER_SECOND - 1e-9);

  it('builds from 0 to 1 over about 1.5 seconds of unbroken hits', () => {
    const sim = new LaserLinkSim(4, NORMAL);
    const firstHit = runUntil(sim, oracle, 'pulse-received');
    const hitAt = sim.state.passTime;
    const perHit = 1 / (CONFIG.lock.buildSeconds * PULSES_PER_SECOND);
    expect(ofType(firstHit, 'pulse-received')[0]?.lock).toBeCloseTo(perHit, 9);
    expect(sim.state.locked).toBe(false);

    const lockStep = runUntil(sim, oracle, 'lock-gained');
    expect(ofType(lockStep, 'lock-gained')).toHaveLength(1);
    expect(sim.state.lock).toBe(1);
    expect(sim.state.locked).toBe(true);
    expect(sim.state.stats.pulsesReceived).toBe(HITS_TO_LOCK);
    expect(sim.state.stats.locksGained).toBe(1);
    const seconds = sim.state.passTime - hitAt;
    expect(seconds).toBeGreaterThan(CONFIG.lock.buildSeconds - 0.15);
    expect(seconds).toBeLessThanOrEqual(CONFIG.lock.buildSeconds + 1e-9);
  });

  it('is announced once and then stays while the hits continue', () => {
    const sim = new LaserLinkSim(4, NORMAL);
    runUntil(sim, oracle, 'lock-gained');
    const later = run(sim, oracle, 600);
    expect(ofType(later, 'lock-gained')).toHaveLength(0);
    expect(ofType(later, 'lock-lost')).toHaveLength(0);
    expect(sim.state.lock).toBe(1);
  });

  it('survives a gap shorter than the hold time', () => {
    const sim = new LaserLinkSim(4, NORMAL);
    runUntil(sim, oracle, 'lock-gained');
    // Three pulses in a row go astray: about 0.27 s between two hits.
    const away = aimAt(farSide(sim.state));
    const gap = run(sim, away, 3 * PULSE_STEPS);
    const after = run(sim, oracle, 240);
    const events = [...gap, ...after];
    expect(ofType(events, 'pulse-missed')).toHaveLength(3);
    expect(ofType(events, 'lock-lost')).toHaveLength(0);
    expect(sim.state.locked).toBe(true);
    expect(sim.state.lock).toBe(1);
  });

  it('is lost after about 0.4 seconds without a hit and then falls away quickly', () => {
    const sim = new LaserLinkSim(4, NORMAL);
    runUntil(sim, oracle, 'lock-gained');
    const away = aimAt(farSide(sim.state));

    runUntil(sim, away, 'lock-lost');
    const sinceHit = sim.state.passTime - sim.state.lastHitAt;
    expect(sinceHit).toBeGreaterThan(CONFIG.lock.holdSeconds);
    expect(sinceHit).toBeLessThanOrEqual(CONFIG.lock.holdSeconds + DT + 1e-9);
    expect(sim.state.locked).toBe(false);
    expect(sim.state.receiving).toBe(false);
    expect(sim.state.stats.locksLost).toBe(1);
    expect(sim.state.lock).toBeLessThan(1);
    expect(sim.state.lock).toBeGreaterThan(0.9);

    // Half-way through the fall the level is about one half ...
    const fallSteps = Math.round(CONFIG.lock.fallSeconds * STEPS_PER_SECOND);
    run(sim, away, Math.floor(fallSteps / 2) - 1);
    expect(sim.state.lock).toBeCloseTo(0.5, 1);
    // ... and after the whole fall time it is gone.
    run(sim, away, Math.ceil(fallSteps / 2) + 1);
    expect(sim.state.lock).toBe(0);
  });

  it('holds its level during the hold time', () => {
    const sim = new LaserLinkSim(4, NORMAL);
    runUntil(sim, oracle, 'pulse-received');
    run(sim, oracle, 10 * PULSE_STEPS);
    const away = aimAt(farSide(sim.state));
    // Pulses already in flight still arrive; wait for the first miss.
    runUntil(sim, away, 'pulse-missed');
    const level = sim.state.lock;
    expect(level).toBeGreaterThan(0.3);
    expect(level).toBeLessThan(1);
    const holdSteps = Math.floor(CONFIG.lock.holdSeconds * STEPS_PER_SECOND) - PULSE_STEPS;
    run(sim, away, holdSteps);
    expect(sim.state.lock).toBe(level);
  });

  it('can be rebuilt after it was lost', () => {
    const sim = new LaserLinkSim(4, NORMAL);
    runUntil(sim, oracle, 'lock-gained');
    runUntil(sim, aimAt(farSide(sim.state)), 'lock-lost');
    runUntil(sim, oracle, 'lock-gained');
    expect(sim.state.stats.locksGained).toBe(2);
    expect(sim.state.locked).toBe(true);
  });
});

describe('data', () => {
  it('per received pulse is the base value of the stage times (1 + lock level)', () => {
    const sim = new LaserLinkSim(6, NORMAL);
    let total = 0;
    let hits = 0;
    for (let i = 0; i < 1500; i++) {
      const events = sim.step(oracle(sim), DT);
      for (const hit of ofType(events, 'pulse-received')) {
        expect(hit.data).toBe(sim.state.pass.unitsPerPulse * (1 + hit.lock));
        total += hit.data;
        hits += 1;
      }
    }
    expect(hits).toBeGreaterThan(300);
    expect(sim.state.data).toBeCloseTo(total, 6);
    // With a full lock every pulse is worth double.
    expect(sim.state.lock).toBe(1);
    const next = ofType(runUntil(sim, oracle, 'pulse-received'), 'pulse-received')[0];
    expect(next?.data).toBe(stageInfo(0).unitsPerPulse * 2);
  });

  it('does not arrive from missed pulses', () => {
    const sim = new LaserLinkSim(6, NORMAL);
    run(sim, idle, LEAD_IN_STEPS);
    for (let i = 0; i < 1200; i++) {
      const before = sim.state.data;
      const events = sim.step(NO_INPUT, DT);
      const gained = ofType(events, 'pulse-received').reduce((sum, hit) => sum + hit.data, 0);
      expect(sim.state.data).toBeCloseTo(before + gained, 9);
    }
  });

  it('delivers less per pulse the farther away the stage is', () => {
    const base = CONFIG.stages.map((stage) => stage.unitsPerPulse);
    expect(base[1]).toBeLessThanOrEqual(base[0] as number);
    expect(base[2]).toBeLessThan(base[1] as number);
    expect(base[3]).toBeLessThan(base[2] as number);
  });

  it('counts progress as (files complete + fraction of the current file) / 4', () => {
    const sim = new LaserLinkSim(6, NORMAL);
    let guard = 0;
    while (sim.state.phase !== 'over' && guard < 40000) {
      sim.step(oracle(sim), DT);
      guard += 1;
      const state = sim.state;
      if (state.phase === 'over') break;
      expect(state.fileFraction).toBe(state.data / state.pass.fileUnits);
      expect(state.progress).toBe((state.filesDone + state.fileFraction) / STAGE_COUNT);
    }
    expect(sim.state.progress).toBe(1);
  });

  it('announces 25 %, 50 % and 75 % of each file once', () => {
    const sim = new LaserLinkSim(6, NORMAL);
    const events = collectUntil(sim, oracle, 'file-complete');
    expect(ofType(events, 'file-progress').map((event) => event.quarter)).toEqual([1, 2, 3]);
  });
});

describe('completing a file', () => {
  it('ends the pass at once, banks the remaining seconds and scores the file', () => {
    const sim = new LaserLinkSim(12, NORMAL);
    let lastPassTime = 0;
    let events: readonly Event[] = [];
    for (let i = 0; i < 5000; i++) {
      lastPassTime = sim.state.passTime;
      events = sim.step(oracle(sim), DT);
      if (events.some((event) => event.type === 'file-complete')) break;
    }
    const complete = ofType(events, 'file-complete')[0];
    if (complete === undefined) throw new Error('The file was not completed.');
    const finishedAt = lastPassTime + DT;
    expect(finishedAt).toBeLessThan(CONFIG.pass.seconds);

    // Banked: what was left of the pass at the moment the last pulse arrived.
    expect(complete.stage).toBe(0);
    expect(complete.bankedSeconds).toBeCloseTo(CONFIG.pass.seconds - finishedAt, 6);
    expect(complete.averageLock).toBeGreaterThan(0.9);
    expect(complete.averageLock).toBeLessThan(1);
    const expected =
      CONFIG.score.perFile +
      Math.round(CONFIG.score.perBankedSecond * complete.bankedSeconds) +
      Math.round(CONFIG.score.lockBonus * complete.averageLock);
    expect(complete.points).toBe(expected);

    const state = sim.state;
    expect(state.score).toBe(expected);
    expect(state.bankedSeconds).toBe(complete.bankedSeconds);
    expect(state.filesDone).toBe(1);
    expect(state.passesLeft).toBe(CONFIG.session.passes - 1);
    expect(state.files[0]).toEqual({
      complete: true,
      attempts: 1,
      seconds: CONFIG.pass.seconds - complete.bankedSeconds,
      bankedSeconds: complete.bankedSeconds,
      averageLock: complete.averageLock,
      points: expected,
    });

    // The next stage is announced in the same step and starts with a clean slate.
    expect(events.map((event) => event.type).slice(-3)).toEqual([
      'file-complete',
      'stage-intro',
      'teach',
    ]);
    expect(ofType(events, 'stage-intro')[0]).toEqual({
      type: 'stage-intro',
      stage: 1,
      passNumber: 2,
      attempt: 1,
      passesLeft: CONFIG.session.passes - 1,
    });
    expect(state.phase).toBe('acquire');
    expect(state.stage).toBe(1);
    expect(state.passNumber).toBe(2);
    expect(state.passTime).toBe(-CONFIG.pass.leadInSeconds);
    expect(state.data).toBe(0);
    expect(state.lock).toBe(0);
    expect(state.locked).toBe(false);
    expect(state.pulses.count).toBe(0);
    expect(state.progress).toBe(1 / STAGE_COUNT);
    expect(state.pass.stage).toBe(1);
    expect(state.pass.lightTime).toBe(stageInfo(1).lightTime);
  });

  it('gives a well-tracking player about a third of the pass to spare', () => {
    const sim = new LaserLinkSim(12, NORMAL);
    let guard = 0;
    while (sim.state.phase !== 'over' && guard < 40000) {
      sim.step(oracle(sim), DT);
      guard += 1;
    }
    const spare = sim.state.files.map((file) => file.bankedSeconds / CONFIG.pass.seconds);
    for (const share of spare) {
      expect(share).toBeGreaterThan(0.2);
      expect(share).toBeLessThan(0.45);
    }
    const average = spare.reduce((sum, share) => sum + share, 0) / spare.length;
    expect(average).toBeGreaterThan(0.27);
    expect(average).toBeLessThan(0.4);
  });
});

describe('a pass that runs out of time', () => {
  it('is used up, discards the partial download and replays the stage with new motion', () => {
    const sim = new LaserLinkSim(13, NORMAL);
    // Track well for a while, then stop: the file stays incomplete.
    run(sim, oracle, LEAD_IN_STEPS + 600);
    const partial = sim.state.fileFraction;
    expect(partial).toBeGreaterThan(0.2);
    expect(partial).toBeLessThan(0.9);
    const firstMotion = structuredClone(sim.state.pass.motion);
    const away = aimAt(farSide(sim.state));
    const before = run(sim, away, PASS_STEPS - 600 - 1);
    expect(ofType(before, 'pass-failed')).toHaveLength(0);
    expect(sim.state.phase).toBe('pass');
    const held = sim.state.fileFraction;
    expect(held).toBeGreaterThanOrEqual(partial);

    const events = copy(sim.step(away(sim), DT));
    expect(events.map((event) => event.type)).toEqual(['pass-failed', 'stage-intro']);
    expect(events[0]).toEqual({
      type: 'pass-failed',
      stage: 0,
      fraction: held,
      passesLeft: CONFIG.session.passes - 1,
    });
    expect(events[1]).toEqual({
      type: 'stage-intro',
      stage: 0,
      passNumber: 2,
      attempt: 2,
      passesLeft: CONFIG.session.passes - 1,
    });

    const state = sim.state;
    expect(state.phase).toBe('acquire');
    expect(state.stage).toBe(0);
    expect(state.filesDone).toBe(0);
    expect(state.attempt).toBe(2);
    expect(state.passNumber).toBe(2);
    expect(state.passesLeft).toBe(CONFIG.session.passes - 1);
    expect(state.data).toBe(0);
    expect(state.progress).toBe(0);
    expect(state.score).toBe(0);
    expect(state.stats.passesFailed).toBe(1);
    expect(state.files[0]?.attempts).toBe(2);
    expect(state.pass.motion).not.toEqual(firstMotion);
    expect(state.pass.motion).toEqual(createPassPlan(13, 2, 0, false).motion);
  });

  it('lasts exactly the pass length', () => {
    const sim = new LaserLinkSim(13, NORMAL);
    const events = run(sim, idle, LEAD_IN_STEPS + PASS_STEPS - 1);
    expect(ofType(events, 'pass-failed')).toHaveLength(0);
    expect(ofType(sim.step(NO_INPUT, DT), 'pass-failed')).toHaveLength(1);
    expect(sim.state.time).toBeCloseTo(CONFIG.pass.leadInSeconds + CONFIG.pass.seconds, 6);
  });

  it('warns once when ten seconds are left', () => {
    const sim = new LaserLinkSim(13, NORMAL);
    const events = run(sim, idle, LEAD_IN_STEPS + PASS_STEPS - 1);
    const warnings = ofType(events, 'time-warning');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.secondsLeft).toBeCloseTo(CONFIG.pass.warningSeconds, 6);
  });
});

describe('the end of a session', () => {
  it('is a failure when the passes run out: an idle player never wins', () => {
    const sim = new LaserLinkSim(14, NORMAL);
    const perPass = LEAD_IN_STEPS + PASS_STEPS;
    const events = run(sim, idle, CONFIG.session.passes * perPass - 1);
    expect(sim.state.phase).toBe('pass');
    expect(sim.state.passesLeft).toBe(1);
    expect(ofType(events, 'pass-failed')).toHaveLength(CONFIG.session.passes - 1);
    expect(ofType(events, 'last-pass')).toHaveLength(1);

    const last = copy(sim.step(NO_INPUT, DT));
    expect(last.map((event) => event.type)).toEqual(['pass-failed', 'session-over']);
    expect(last[1]).toEqual({
      type: 'session-over',
      result: 'failure',
      reason: 'passes-exhausted',
      score: 0,
    });
    const state = sim.state;
    expect(state.phase).toBe('over');
    expect(state.result).toBe('failure');
    expect(state.reasonId).toBe('passes-exhausted');
    expect(state.passesLeft).toBe(0);
    expect(state.progress).toBe(0);
    expect(state.time).toBeCloseTo(
      CONFIG.session.passes * (CONFIG.pass.leadInSeconds + CONFIG.pass.seconds),
      6,
    );
    expect(describeOutcome(state)).toMatchObject({
      result: 'failure',
      reasonId: 'passes-exhausted',
      score: 0,
      medal: null,
      filesReceived: 0,
      passesUsed: CONFIG.session.passes,
      passesLeft: 0,
    });
  });

  it('is a success when all four files have arrived, with a bonus for unused passes', () => {
    const sim = new LaserLinkSim(14, NORMAL);
    const events = collectUntil(sim, oracle, 'session-over');
    const files = ofType(events, 'file-complete');
    expect(files.map((file) => file.stage)).toEqual([0, 1, 2, 3]);
    const over = ofType(events, 'session-over')[0];
    const filePoints = files.reduce((sum, file) => sum + file.points, 0);
    const unused = CONFIG.session.passes - STAGE_COUNT;
    expect(over).toEqual({
      type: 'session-over',
      result: 'success',
      reason: 'flawless',
      score: filePoints + CONFIG.score.perUnusedPass * unused,
    });

    const state = sim.state;
    expect(state.phase).toBe('over');
    expect(state.result).toBe('success');
    expect(state.filesDone).toBe(STAGE_COUNT);
    expect(state.passesLeft).toBe(unused);
    expect(state.progress).toBe(1);
    expect(Number.isInteger(state.score)).toBe(true);
    expect(state.files.every((file) => file.complete && file.attempts === 1)).toBe(true);
    const outcome = describeOutcome(state);
    expect(outcome).toMatchObject({
      result: 'success',
      reasonId: 'flawless',
      score: state.score,
      medal: medalFor(state.score, true),
      progress: 1,
      filesReceived: STAGE_COUNT,
      passesUsed: STAGE_COUNT,
      passesLeft: unused,
    });
    expect(outcome?.seconds).toBe(state.time);
    expect(outcome?.hitRate).toBeGreaterThan(0.9);
  });

  it("calls a success 'all-files' when a pass was wasted on the way", () => {
    const sim = new LaserLinkSim(14, NORMAL);
    run(sim, idle, LEAD_IN_STEPS + PASS_STEPS);
    expect(sim.state.passesLeft).toBe(CONFIG.session.passes - 1);
    const over = ofType(runUntil(sim, oracle, 'session-over'), 'session-over')[0];
    expect(over).toMatchObject({ result: 'success', reason: 'all-files' });
    expect(sim.state.passesLeft).toBe(CONFIG.session.passes - STAGE_COUNT - 1);
    const filePoints = sim.state.files.reduce((sum, file) => sum + file.points, 0);
    expect(sim.state.score).toBe(filePoints + CONFIG.score.perUnusedPass * sim.state.passesLeft);
  });

  it('is a failure when the last pass succeeds but files are still missing', () => {
    const sim = new LaserLinkSim(14, NORMAL);
    run(sim, idle, (CONFIG.session.passes - 1) * (LEAD_IN_STEPS + PASS_STEPS));
    expect(sim.state.passesLeft).toBe(1);
    const events = runUntil(sim, oracle, 'session-over');
    expect(events.map((event) => event.type).slice(-2)).toEqual(['file-complete', 'session-over']);
    expect(ofType(events, 'session-over')[0]).toMatchObject({
      result: 'failure',
      reason: 'passes-exhausted',
    });
    const state = sim.state;
    expect(state.filesDone).toBe(1);
    expect(state.passesLeft).toBe(0);
    expect(state.progress).toBe(1 / STAGE_COUNT);
    // The file still counts for the score, but there is no bonus for unused passes.
    expect(state.score).toBe(state.files[0]?.points);
    expect(describeOutcome(state)?.medal).toBeNull();
  });

  it('ends with one of the published reason ids', () => {
    expect(OUTCOME_REASONS.success).toEqual(['flawless', 'all-files']);
    expect(OUTCOME_REASONS.failure).toEqual(['passes-exhausted']);
    const lost = new LaserLinkSim(14, NORMAL);
    lost.step(NO_INPUT, 1000);
    expect(OUTCOME_REASONS.failure).toContain(lost.state.reasonId);
    const won = new LaserLinkSim(14, NORMAL);
    runUntil(won, oracle, 'session-over');
    expect(OUTCOME_REASONS.success).toContain(won.state.reasonId);
  });

  it('stops the clock: later steps change nothing', () => {
    const sim = new LaserLinkSim(14, NORMAL);
    sim.step(NO_INPUT, 1000);
    expect(sim.state.phase).toBe('over');
    const frozen = snapshot(sim.state);
    for (let i = 0; i < 120; i++) expect(sim.step(NO_INPUT, DT)).toHaveLength(0);
    expect(sim.state).toEqual(frozen);
  });

  it('always comes within 300 seconds, whatever the player does', () => {
    for (const options of [NORMAL, RELAXED]) {
      const sim = new LaserLinkSim(15, options);
      sim.step(NO_INPUT, 100000);
      expect(sim.state.phase).toBe('over');
      const longest = CONFIG.session.passes * (CONFIG.pass.leadInSeconds + sim.state.pass.duration);
      expect(sim.state.time).toBeCloseTo(longest, 6);
      expect(sim.state.time).toBeLessThan(300);
    }
  });
});

describe('objectives cannot be skipped', () => {
  it('only received pulses fill a file, and only a full file advances the stage', () => {
    const sim = new LaserLinkSim(31, NORMAL);
    const rng = createRng(7);
    const input: Input = { aimDelta: 0 };
    let filesSeen = 0;
    let guard = 0;
    while (sim.state.phase !== 'over' && guard < 40000) {
      guard += 1;
      // Wild dragging, with a few huge jumps.
      input.aimDelta = rng.chance(0.02) ? rng.range(-50, 50) : rng.range(-0.05, 0.05);
      const before = sim.state.data;
      const stageBefore = sim.state.stage;
      const events = sim.step(input, DT);
      const hits = ofType(events, 'pulse-received').length;
      const completed = ofType(events, 'file-complete').length;
      const failed = ofType(events, 'pass-failed').length;
      if (hits === 0 && completed === 0 && failed === 0) expect(sim.state.data).toBe(before);
      if (completed === 0) expect(sim.state.stage).toBe(stageBefore);
      filesSeen += completed;
      expect(sim.state.filesDone).toBe(filesSeen);
      expect(sim.state.aim).toBeGreaterThanOrEqual(-1);
      expect(sim.state.aim).toBeLessThanOrEqual(1);
      expect(sim.state.passesLeft).toBeGreaterThanOrEqual(0);
    }
    expect(sim.state.phase).toBe('over');
    expect(sim.state.result).toBe('failure');
  });

  it('a file completes only when its full size has been received', () => {
    const sim = new LaserLinkSim(32, NORMAL);
    let received = 0;
    let guard = 0;
    while (sim.state.phase !== 'over' && guard < 40000) {
      guard += 1;
      const size = sim.state.pass.fileUnits;
      const events = sim.step(oracle(sim), DT);
      for (const event of events) {
        if (event.type === 'pulse-received') received += event.data;
        if (event.type === 'file-complete') {
          expect(received).toBeGreaterThanOrEqual(size - 1e-6);
          received = 0;
        }
      }
    }
    expect(sim.state.result).toBe('success');
  });
});

describe('whatever the player does', () => {
  /** Three ways of playing badly or strangely, each driven by its own random numbers. */
  function strangePlayer(style: number, seed: number): Bot {
    const rng = createRng(seed);
    const input: Input = { aimDelta: 0 };
    return (sim) => {
      const perfect = oracle(sim).aimDelta;
      if (style === 0) {
        // Mostly right, with sudden mistakes.
        input.aimDelta = rng.chance(0.9) ? perfect : rng.range(-0.6, 0.6);
      } else if (style === 1) {
        // Frantic scrubbing from end to end, sometimes far beyond the axis.
        input.aimDelta = rng.chance(0.05) ? rng.range(-1e6, 1e6) : rng.range(-0.3, 0.3);
      } else {
        // Good for a while, then hands off, then good again.
        input.aimDelta = Math.floor(sim.state.time / 7) % 2 === 0 ? perfect : 0;
      }
      return input;
    };
  }

  it('the state stays inside its limits and consistent with the events', () => {
    // Checked 600,000 times, so problems are collected instead of using expect() each time.
    const problems: string[] = [];
    for (let seed = 1; seed <= 12; seed++) {
      for (let style = 0; style < 3; style++) {
        const sim = new LaserLinkSim(seed, seed % 2 === 0 ? RELAXED : NORMAL);
        const player = strangePlayer(style, seed * 10 + style);
        const state = sim.state;
        const isOver = (): boolean => sim.state.phase === 'over';
        const check = (ok: boolean, what: string): void => {
          if (!ok && problems.length < 20) {
            problems.push(`seed ${seed}, style ${style}, t=${state.time.toFixed(2)}: ${what}`);
          }
        };
        let lastScore = 0;
        let lastTime = 0;
        let overEvents = 0;
        let fired = 0;
        let arrived = 0;
        let guard = 0;
        while (!isOver() && guard < 20000) {
          guard += 1;
          const events = sim.step(player(sim), DT);
          for (const event of events) {
            if (event.type === 'session-over') overEvents += 1;
            if (event.type === 'pulse-fired') fired += 1;
            if (event.type === 'pulse-received' || event.type === 'pulse-missed') arrived += 1;
          }

          check(Math.abs(state.aim) <= 1, 'aim outside the axis');
          check(Math.abs(state.receiverX) <= 0.85, 'receiver outside its range');
          check(state.lock >= 0 && state.lock <= 1, 'lock level outside 0..1');
          check(!state.locked || state.lock === 1, 'locked without a full lock level');
          check(state.data >= 0 && state.data <= state.pass.fileUnits, 'data outside the file');
          check(state.progress >= 0 && state.progress <= 1, 'progress outside 0..1');
          check(state.pulses.count >= 0 && state.pulses.count < state.pulses.capacity, 'ring full');
          check(state.phase !== 'acquire' || state.pulses.count === 0, 'pulses during lead-in');
          check(state.passTime <= state.pass.duration + 1e-9, 'pass longer than its length');
          check(state.passesLeft >= 0 && state.passesLeft <= CONFIG.session.passes, 'passes');
          check(state.time > lastTime, 'time did not advance');
          check(Number.isInteger(state.score) && state.score >= lastScore, 'score went down');
          lastScore = state.score;
          lastTime = state.time;
          if (!isOver()) {
            check(state.stage === state.filesDone, 'stage differs from files done');
            check(
              state.passNumber === CONFIG.session.passes - state.passesLeft + 1,
              'pass number does not match the passes left',
            );
            check(state.pass.passNumber === state.passNumber, 'plan of another pass');
            check(state.pass.stage === state.stage, 'plan of another stage');
          }
        }

        const stats = state.stats;
        check(isOver(), 'session did not end');
        check(overEvents === 1, `${overEvents} session-over events`);
        check(state.time < 300, 'longer than 300 seconds');
        check(stats.pulsesFired === fired, 'fired pulses miscounted');
        check(
          stats.pulsesReceived + stats.pulsesOffTarget + stats.pulsesClouded === arrived,
          'arrived pulses miscounted',
        );
        check(arrived <= fired, 'more arrivals than pulses');
        check(stats.locksLost <= stats.locksGained, 'more locks lost than gained');
        check(stats.lockedSeconds <= stats.linkSeconds, 'locked longer than the link was open');
        check(
          state.filesDone + stats.passesFailed === CONFIG.session.passes - state.passesLeft,
          'passes used do not add up',
        );
        check(isPlainData(state), 'state is not plain data');
        const expected = state.filesDone === STAGE_COUNT ? 'success' : 'failure';
        check(describeOutcome(state)?.result === expected, 'wrong outcome');
      }
    }
    expect(problems).toEqual([]);
  });
});

describe('inputs that are not allowed', () => {
  it('reject an aim that is not a finite number, as if nothing had been dragged', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const sim = new LaserLinkSim(16, NORMAL);
      const twin = new LaserLinkSim(16, NORMAL);
      run(sim, aimAt(0.3), 500);
      run(twin, aimAt(0.3), 500);

      const events = copy(sim.step({ aimDelta: bad }, DT));
      const twinEvents = copy(twin.step(NO_INPUT, DT));
      expect(events[0]).toEqual({ type: 'rejected', reason: 'invalid-aim' });
      expect(events.slice(1)).toEqual(twinEvents);
      expect(sim.state).toEqual(twin.state);
      expect(sim.state.aim).toBeCloseTo(0.3, 12);
    }
  });

  it('reject any drag after the session has ended and leave the state untouched', () => {
    const sim = new LaserLinkSim(16, NORMAL);
    sim.step(NO_INPUT, 1000);
    const frozen = snapshot(sim.state);
    for (const delta of [0.5, -2, Number.NaN]) {
      expect(copy(sim.step({ aimDelta: delta }, DT))).toEqual([
        { type: 'rejected', reason: 'session-over' },
      ]);
      expect(sim.state).toEqual(frozen);
    }
  });

  it('reject a time step that is not positive and finite and leave the state untouched', () => {
    const fresh = new LaserLinkSim(16, NORMAL);
    const untouched = snapshot(fresh.state);
    const running = new LaserLinkSim(16, NORMAL);
    run(running, oracle, 700);
    const midGame = snapshot(running.state);
    for (const bad of [0, -DT, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(copy(fresh.step({ aimDelta: 0.5 }, bad))).toEqual([
        { type: 'rejected', reason: 'invalid-timestep' },
      ]);
      expect(fresh.state).toEqual(untouched);
      expect(copy(running.step({ aimDelta: 0.5 }, bad))).toEqual([
        { type: 'rejected', reason: 'invalid-timestep' },
      ]);
      expect(running.state).toEqual(midGame);
    }
    // The session still starts normally afterwards.
    expect(fresh.step(NO_INPUT, DT)[0]).toMatchObject({ type: 'stage-intro' });
  });

  it('use only the published reason ids', () => {
    expect([...REJECT_REASONS].sort()).toEqual(['invalid-aim', 'invalid-timestep', 'session-over']);
    const sim = new LaserLinkSim(16, NORMAL);
    const seen = new Set<string>();
    const note = (events: readonly Event[]) => {
      for (const event of ofType(events, 'rejected')) seen.add(event.reason);
    };
    note(sim.step(NO_INPUT, 0));
    note(sim.step({ aimDelta: Number.NaN }, DT));
    sim.step(NO_INPUT, 1000);
    note(sim.step({ aimDelta: 1 }, DT));
    expect([...seen].sort()).toEqual([...REJECT_REASONS].sort());
  });

  it('do not reject ordinary play', () => {
    const sim = new LaserLinkSim(16, NORMAL);
    const events = [...run(sim, oracle, 3000), ...run(sim, aimAt(-1), 3000)];
    expect(ofType(events, 'rejected')).toHaveLength(0);
  });
});

describe('determinism', () => {
  /** A fixed, wild sequence of drags. */
  function scripted(seed: number): Bot {
    const rng = createRng(seed);
    const input: Input = { aimDelta: 0 };
    return (sim) => {
      const follow = oracle(sim).aimDelta;
      input.aimDelta = rng.chance(0.7) ? follow + rng.range(-0.03, 0.03) : rng.range(-0.2, 0.2);
      return input;
    };
  }

  function record(seed: number, inputs: number, steps: number): { log: string; state: State } {
    const sim = new LaserLinkSim(seed, NORMAL);
    const player = scripted(inputs);
    const log: string[] = [];
    for (let i = 0; i < steps; i++) log.push(JSON.stringify(sim.step(player(sim), DT)));
    return { log: log.join('\n'), state: snapshot(sim.state) };
  }

  it('gives the same events and the same state for the same seed and inputs', () => {
    const first = record(77, 5, 9000);
    const second = record(77, 5, 9000);
    expect(second.log).toBe(first.log);
    expect(second.state).toEqual(first.state);
  });

  it('gives a different session for a different seed', () => {
    const first = record(77, 5, 3000);
    const other = record(78, 5, 3000);
    expect(other.log).not.toBe(first.log);
    expect(other.state.pass.motion).not.toEqual(first.state.pass.motion);
  });

  it('keeps two sessions that run side by side independent of each other', () => {
    const alone = record(77, 5, 6000);

    const sim = new LaserLinkSim(77, NORMAL);
    const player = scripted(5);
    const other = new LaserLinkSim(1234, RELAXED);
    const otherPlayer = scripted(6);
    const log: string[] = [];
    for (let i = 0; i < 6000; i++) {
      other.step(otherPlayer(other), DT);
      log.push(JSON.stringify(sim.step(player(sim), DT)));
      other.step(otherPlayer(other), DT);
    }
    expect(log.join('\n')).toBe(alone.log);
    expect(sim.state).toEqual(alone.state);
  });

  it('reuses the event array and the event objects between steps', () => {
    const sim = new LaserLinkSim(77, NORMAL);
    const first = sim.step(NO_INPUT, DT);
    const intro = first[0];
    const second = sim.step(NO_INPUT, DT);
    expect(second).toBe(first);
    run(sim, idle, LEAD_IN_STEPS + PASS_STEPS - 3);
    const third = sim.step(NO_INPUT, DT);
    expect(third).toBe(first);
    expect(ofType(third, 'stage-intro')[0]).toBe(intro);
  });
});

describe('time steps', () => {
  it('splits a long step so that it plays out like many short ones', () => {
    const fine = new LaserLinkSim(18, NORMAL);
    const coarse = new LaserLinkSim(18, NORMAL);
    const fineEvents = run(fine, idle, 20 * STEPS_PER_SECOND);
    const coarseEvents: Event[] = [];
    for (let second = 0; second < 20; second++)
      coarseEvents.push(...copy(coarse.step(NO_INPUT, 1)));

    expect(coarse.state.time).toBeCloseTo(fine.state.time, 9);
    expect(coarse.state.passTime).toBeCloseTo(fine.state.passTime, 9);
    expect(coarse.state.stats).toMatchObject({
      pulsesFired: fine.state.stats.pulsesFired,
      pulsesReceived: fine.state.stats.pulsesReceived,
      pulsesOffTarget: fine.state.stats.pulsesOffTarget,
    });
    expect(coarse.state.data).toBeCloseTo(fine.state.data, 9);
    expect(coarseEvents.map((event) => event.type)).toEqual(fineEvents.map((event) => event.type));
  });

  it('accepts steps shorter than the fixed step', () => {
    const sim = new LaserLinkSim(18, NORMAL);
    for (let i = 0; i < 2 * LEAD_IN_STEPS + 240; i++) sim.step(NO_INPUT, DT / 2);
    expect(sim.state.phase).toBe('pass');
    expect(sim.state.passTime).toBeCloseTo(2, 9);
    expect(sim.state.stats.pulsesFired).toBe(2 * PULSES_PER_SECOND + 1);
  });

  it('applies the drag of a long step once, at its beginning', () => {
    const sim = new LaserLinkSim(18, NORMAL);
    sim.step({ aimDelta: 0.25 }, 2);
    expect(sim.state.aim).toBe(0.25);
  });
});

describe('clouds (stage 4)', () => {
  it('are scheduled only in the last stage', () => {
    for (let stage = 0; stage < STAGE_COUNT; stage++) {
      const plan = createPassPlan(19, stage + 1, stage, false);
      if (stageInfo(stage).cloudy) expect(plan.clouds.length).toBeGreaterThanOrEqual(2);
      else expect(plan.clouds).toHaveLength(0);
    }
  });

  it('are announced 1.5 seconds ahead and swallow the pulses that arrive under them', () => {
    const sim = new LaserLinkSim(19, NORMAL);
    playToStage(sim, 3);
    const clouds = structuredClone(sim.state.pass.clouds);
    expect(clouds.length).toBeGreaterThanOrEqual(2);

    const times: Record<string, number[]> = { warning: [], start: [], end: [] };
    let lostUnderCloud = 0;
    let lostInClearSky = 0;
    let receivedUnderCloud = 0;
    let guard = 0;
    while (sim.state.stage === 3 && sim.state.phase !== 'over' && guard < 5000) {
      guard += 1;
      const events = sim.step(oracle(sim), DT);
      if (sim.state.stage !== 3 || sim.state.phase !== 'pass') continue;
      const now = sim.state.passTime;
      const under = clouds.some((cloud) => now >= cloud.start - 1e-9 && now < cloud.end - 1e-9);
      for (const event of events) {
        if (event.type === 'cloud-warning') {
          times.warning?.push(now);
          expect(event.startsIn).toBeCloseTo(CONFIG.clouds.warnSeconds, 1);
          expect(sim.state.cloud).toMatchObject({ warned: true, active: false });
        } else if (event.type === 'cloud-start') {
          times.start?.push(now);
          expect(sim.state.cloud).toMatchObject({ warned: true, active: true });
        } else if (event.type === 'cloud-end') {
          times.end?.push(now);
          expect(sim.state.cloud.active).toBe(false);
        } else if (event.type === 'pulse-missed') {
          // The perfect player never misses, so every loss is a cloud's doing.
          expect(event.cause).toBe('cloud');
          expect(event.trailing).toBe(false);
          if (under) lostUnderCloud += 1;
          else lostInClearSky += 1;
        } else if (event.type === 'pulse-received' && under) {
          receivedUnderCloud += 1;
        }
      }
    }

    const started = times.start?.length ?? 0;
    expect(started).toBeGreaterThanOrEqual(2);
    // Every cloud that came was announced; the pass may end between an announcement
    // and its cloud.
    expect(times.warning?.length).toBeGreaterThanOrEqual(started);
    expect(times.warning?.length).toBeLessThanOrEqual(started + 1);
    times.start?.forEach((time, i) => {
      const cloud = clouds[i];
      if (cloud === undefined) throw new Error('More clouds than scheduled.');
      expect(time).toBeGreaterThanOrEqual(cloud.start - 1e-9);
      expect(time).toBeLessThan(cloud.start + DT);
      expect(time - (times.warning?.[i] ?? 0)).toBeCloseTo(CONFIG.clouds.warnSeconds, 1);
    });
    times.end?.forEach((time, i) => {
      expect(time).toBeLessThan((clouds[i]?.end ?? 0) + DT);
      expect(time).toBeGreaterThanOrEqual((clouds[i]?.end ?? 0) - 1e-9);
    });
    expect(lostUnderCloud).toBeGreaterThan(20);
    expect(lostInClearSky).toBeLessThanOrEqual(times.start?.length ?? 0);
    expect(receivedUnderCloud).toBeLessThanOrEqual(times.start?.length ?? 0);
    expect(sim.state.stats.pulsesClouded).toBe(lostUnderCloud + lostInClearSky);
    expect(sim.state.stats.pulsesOffTarget).toBe(0);
  });

  it('break the lock like any other gap', () => {
    const sim = new LaserLinkSim(19, NORMAL);
    playToStage(sim, 3);
    runUntil(sim, oracle, 'cloud-start');
    expect(sim.state.locked).toBe(true);
    // Even the perfect player loses the lock under a cloud ...
    const events = collectUntil(sim, oracle, 'cloud-end');
    expect(ofType(events, 'lock-lost')).toHaveLength(1);
    expect(ofType(events, 'pulse-received').length).toBeLessThanOrEqual(1);
    expect(sim.state.locked).toBe(false);
    expect(sim.state.lock).toBeLessThan(0.1);
    // ... and has to build it again in the clear sky.
    runUntil(sim, oracle, 'lock-gained');
  });
});

describe('relaxed mode', () => {
  it('widens every receiver by about 20 % and lengthens every pass', () => {
    for (let stage = 0; stage < STAGE_COUNT; stage++) {
      const normal = createPassPlan(20, stage + 1, stage, false);
      const relaxed = createPassPlan(20, stage + 1, stage, true);
      expect(normal.halfWidth).toBe(stageInfo(stage).halfWidth);
      expect(relaxed.halfWidth).toBeCloseTo(normal.halfWidth * 1.2, 12);
      expect(normal.duration).toBe(CONFIG.pass.seconds);
      expect(relaxed.duration).toBe(CONFIG.pass.relaxedSeconds);
      expect(relaxed.duration).toBeGreaterThan(normal.duration);
      // Everything else is the same game: same motion, same drift, same files.
      expect(relaxed.motion).toEqual(normal.motion);
      expect(relaxed.pointing).toEqual(normal.pointing);
      expect(relaxed.fileUnits).toBe(normal.fileUnits);
      expect(relaxed.lightTime).toBe(normal.lightTime);
      expect(relaxed.clouds.slice(0, normal.clouds.length)).toEqual(normal.clouds);
    }
  });

  it('is what the simulation plays when the option is set', () => {
    const sim = new LaserLinkSim(20, RELAXED);
    expect(sim.state.relaxed).toBe(true);
    expect(sim.state.pass).toEqual(createPassPlan(20, 1, 0, true));
    const steps = Math.round(
      (CONFIG.pass.leadInSeconds + CONFIG.pass.relaxedSeconds) * STEPS_PER_SECOND,
    );
    const events = run(sim, idle, steps - 1);
    expect(ofType(events, 'pass-failed')).toHaveLength(0);
    expect(ofType(sim.step(NO_INPUT, DT), 'pass-failed')).toHaveLength(1);
  });
});

describe('teaching moments', () => {
  it('raise every topic exactly once in a complete session, in a fixed order', () => {
    const sim = new LaserLinkSim(23, NORMAL);
    const events = collectUntil(sim, oracle, 'session-over');
    const topics = ofType(events, 'teach').map((event) => event.topic);
    expect(topics).toEqual([...TEACH_TOPICS]);
    for (const topic of TEACH_TOPICS) {
      expect(topic.startsWith('laser-link.')).toBe(true);
      expect(sim.state.taught[topic]).toBe(true);
    }
  });

  it('are spread out: a well-played session never raises two topics within three seconds', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const sim = new LaserLinkSim(seed, NORMAL);
      let last = Number.NEGATIVE_INFINITY;
      let count = 0;
      while (sim.state.phase !== 'over') {
        const events = sim.step(oracle(sim), DT);
        const topics = ofType(events, 'teach').length;
        if (topics === 0) continue;
        expect(topics).toBe(1);
        expect(sim.state.time - last).toBeGreaterThanOrEqual(3);
        last = sim.state.time;
        count += 1;
      }
      expect(count).toBe(TEACH_TOPICS.length);
    }
  });

  it('never repeat a topic, however long the session lasts', () => {
    const sim = new LaserLinkSim(23, NORMAL);
    const rng = createRng(3);
    const input: Input = { aimDelta: 0 };
    const erratic: Bot = (s) => {
      input.aimDelta = oracle(s).aimDelta + (rng.chance(0.3) ? rng.range(-0.4, 0.4) : 0);
      return input;
    };
    const topics: string[] = [];
    let guard = 0;
    while (sim.state.phase !== 'over' && guard < 40000) {
      guard += 1;
      for (const event of sim.step(erratic(sim), DT)) {
        if (event.type === 'teach') topics.push(event.topic);
      }
    }
    expect(new Set(topics).size).toBe(topics.length);
  });

  it('explain the lead as soon as pulses keep landing behind the receiver', () => {
    // A player who aims at where the receiver was half a second ago: every pulse
    // lands far behind it. The seed is one with a brisk start, so nothing hits.
    const lateSeconds = 0.5;
    const late: Bot = (() => {
      const input: Input = { aimDelta: 0 };
      return (sim: LaserLinkSim) => {
        const seen = receiverX(sim.state.pass, sim.state.passTime - lateSeconds);
        input.aimDelta = seen - sim.state.aim;
        return input;
      };
    })();
    const briskStart = (plan: PassPlan) => {
      for (let time = 0; time < 2; time += 0.05) {
        const gap = leadTarget(plan, time) - receiverX(plan, time - lateSeconds);
        if (Math.abs(gap) < plan.halfWidth * 1.2) return false;
      }
      return true;
    };
    const sim = new LaserLinkSim(findSeed(0, briskStart), NORMAL);
    run(sim, late, LEAD_IN_STEPS);
    const events = runUntil(sim, late, 'teach', 240);
    expect(ofType(events, 'teach').map((event) => event.topic)).toEqual(['laser-link.point-ahead']);
    expect(sim.state.stats.pulsesReceived).toBe(0);
    expect(sim.state.stats.pulsesOffTarget).toBe(CONFIG.teach.trailingMisses);
  });

  it('introduce each stage at the right moment', () => {
    const sim = new LaserLinkSim(23, NORMAL);
    const seen: Array<{ topic: string; stage: number; phase: string }> = [];
    let guard = 0;
    while (sim.state.phase !== 'over' && guard < 40000) {
      guard += 1;
      for (const event of sim.step(oracle(sim), DT)) {
        if (event.type === 'teach') {
          seen.push({ topic: event.topic, stage: sim.state.stage, phase: sim.state.phase });
        }
      }
    }
    const at = (topic: string) => seen.find((entry) => entry.topic === topic);
    expect(at('laser-link.dsoc')).toMatchObject({ stage: 0, phase: 'acquire' });
    expect(at('laser-link.first-light')).toMatchObject({ stage: 0, phase: 'pass' });
    expect(at('laser-link.cat-video')).toMatchObject({ stage: 1, phase: 'acquire' });
    expect(at('laser-link.distance')).toMatchObject({ stage: 2, phase: 'acquire' });
    expect(at('laser-link.pointing')).toMatchObject({ stage: 2, phase: 'pass' });
    expect(at('laser-link.record-distance')).toMatchObject({ stage: 3, phase: 'acquire' });
    expect(at('laser-link.clouds')).toMatchObject({ stage: 3, phase: 'pass' });
    expect(at('laser-link.demo-complete')).toMatchObject({ stage: 3, phase: 'over' });
  });
});
