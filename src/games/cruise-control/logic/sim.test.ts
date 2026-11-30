/**
 * Rules tests for Cruise Control: one group per rule of the game. They check what
 * the rules do, that every action that is not allowed is refused, and that a
 * refused action leaves the state exactly as it was.
 */

import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/engine/api';
import { createRng } from '@/engine/rng';
import { CONFIG } from './config';
import type { Event, Input, State } from './sim';
import {
  arrayOutputAt,
  batteryMonthsLeft,
  batteryRate,
  bestCaseArrivalMonth,
  CruiseControlSim,
  checkInBlocker,
  createInput,
  describeOutcome,
  enginePowerAt,
  etaMonth,
  heaterPowerAt,
  holdInput,
  loadBreakdown,
  lowReserveKg,
  MAX_HEATERS,
  MAX_THROTTLE,
  maxThrottleWithinBudget,
  medalFor,
  monthLabel,
  navEfficiency,
  pendingCorrectionKg,
  powerBalance,
  Sim,
  scoreBreakdown,
  solarPowerAt,
  sunDistanceAt,
  TEACH_TOPICS,
  thrustFactorAt,
  warmthMonthsLeft,
  warmthRate,
  warmthRateAt,
  xenonMonthsLeft,
} from './sim';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The same type without "readonly", so that a test can set up a situation. */
type Writable<T> = T extends readonly (infer Item)[]
  ? Writable<Item>[]
  : T extends object
    ? { -readonly [Key in keyof T]: Writable<T[Key]> }
    : T;

/** One step of mission time, in months. */
const STEP_MONTHS = FIXED_DT / CONFIG.clock.secondsPerMonth;

function newSim(seed = 1, relaxed = false): CruiseControlSim {
  return new CruiseControlSim(seed, { relaxed });
}

/**
 * The state of a simulation, writable. The state is plain data and the rules read
 * it afresh on every step, so a test may put the spacecraft into any situation.
 */
function poke(sim: CruiseControlSim): Writable<State> {
  return sim.state as Writable<State>;
}

/** A deep copy of the state (it is plain data, so JSON is enough). */
function snapshot(sim: CruiseControlSim): unknown {
  return JSON.parse(JSON.stringify(sim.state));
}

/** One step in which the player changes the given controls or presses a button. */
function command(sim: CruiseControlSim, change: Partial<Input>): Event[] {
  const input = holdInput(sim.state);
  Object.assign(input, change);
  return [...sim.step(input, FIXED_DT)];
}

/** One step in which the player does nothing. */
function tick(sim: CruiseControlSim): Event[] {
  return [...sim.step(holdInput(sim.state), FIXED_DT)];
}

/** Runs for `months` of mission time without touching anything. Returns all events. */
function run(sim: CruiseControlSim, months: number): Event[] {
  const events: Event[] = [];
  const input = createInput();
  const steps = Math.round((months * sim.state.secondsPerMonth) / FIXED_DT);
  for (let i = 0; i < steps && !sim.state.ended; i++) {
    for (const event of sim.step(holdInput(sim.state, input), FIXED_DT)) events.push(event);
  }
  return events;
}

/** Runs without touching anything until mission time reaches `month`. Returns all events. */
function runTo(sim: CruiseControlSim, month: number): Event[] {
  const events: Event[] = [];
  const input = createInput();
  while (sim.state.month < month && !sim.state.ended) {
    for (const event of sim.step(holdInput(sim.state, input), FIXED_DT)) events.push(event);
  }
  return events;
}

function ofType<Type extends Event['type']>(
  events: readonly Event[],
  type: Type,
): Extract<Event, { type: Type }>[] {
  return events.filter((event): event is Extract<Event, { type: Type }> => event.type === type);
}

/** The last item of a list (Array.prototype.at is newer than the browsers this project supports). */
function last<Item>(items: readonly Item[]): Item | undefined {
  return items[items.length - 1];
}

function rejections(events: readonly Event[]): string[] {
  return ofType(events, 'rejected').map((event) => `${event.reason}/${event.detail}`);
}

/**
 * Checks that an action is refused and changes nothing: a twin simulation in the
 * same situation takes the same step without the action and must end up identical.
 */
function expectRejected(
  prepare: (sim: CruiseControlSim) => void,
  change: Partial<Input>,
  expected: string,
): void {
  const sim = newSim(7);
  const twin = newSim(7);
  prepare(sim);
  prepare(twin);
  expect(snapshot(sim)).toEqual(snapshot(twin));

  const events = command(sim, change);
  const twinEvents = tick(twin);

  expect(rejections(events)).toEqual([expected]);
  expect(rejections(twinEvents)).toEqual([]);
  expect(snapshot(sim)).toEqual(snapshot(twin));
  expect(events.filter((event) => event.type !== 'rejected')).toEqual(twinEvents);
}

/** Puts the spacecraft far from the Sun, where power is short. */
function farFromSun(sim: CruiseControlSim, progress = 0.9): void {
  poke(sim).progress = progress;
  tick(sim);
}

/** Drains the battery so that safe mode starts within the next step. */
function forceSafeMode(sim: CruiseControlSim): Event[] {
  farFromSun(sim);
  command(sim, { throttle: MAX_THROTTLE, heaters: MAX_HEATERS, science: true });
  poke(sim).battery = 0.0001;
  const events = tick(sim);
  expect(sim.state.safeMode.active).toBe(true);
  return events;
}

// ---------------------------------------------------------------------------
// Clock
// ---------------------------------------------------------------------------

describe('clock', () => {
  it('starts in October 2023 with everything off', () => {
    const s = newSim().state;
    expect(s.month).toBe(0);
    expect(monthLabel(s.month)).toBe('Oct 2023');
    expect(s.progress).toBe(0);
    expect(s.throttle).toBe(0);
    expect(s.heaters).toBe(0);
    expect(s.science).toBe(false);
    expect(s.xenon).toBe(1085);
    expect(s.navFix).toBe(1);
    expect(s.warmth).toBe(CONFIG.heat.start);
    expect(s.ended).toBe(false);
    expect(s.result).toBe('running');
  });

  it('takes secondsPerMonth of play for one month of mission time', () => {
    const sim = newSim();
    const steps = Math.round(CONFIG.clock.secondsPerMonth / FIXED_DT);
    for (let i = 0; i < steps; i++) tick(sim);
    expect(sim.state.seconds).toBeCloseTo(CONFIG.clock.secondsPerMonth, 9);
    expect(sim.state.month).toBeCloseTo(1, 9);
  });

  it('runs slower with the relaxed setting', () => {
    const sim = newSim(1, true);
    expect(sim.state.relaxed).toBe(true);
    expect(sim.state.secondsPerMonth).toBe(CONFIG.clock.secondsPerMonthRelaxed);
    const steps = Math.round(CONFIG.clock.secondsPerMonthRelaxed / FIXED_DT);
    for (let i = 0; i < steps; i++) tick(sim);
    expect(sim.state.month).toBeCloseTo(1, 9);
    expect(CONFIG.clock.secondsPerMonthRelaxed).toBeGreaterThan(CONFIG.clock.secondsPerMonth);
  });

  it('announces every new calendar month', () => {
    const sim = newSim();
    const months = ofType(run(sim, 5.5), 'month').map((event) => event.month);
    expect(months).toEqual([1, 2, 3, 4, 5]);
    expect(sim.state.monthIndex).toBe(5);
  });

  it('labels months like a calendar', () => {
    expect(monthLabel(0)).toBe('Oct 2023');
    expect(monthLabel(2.99)).toBe('Dec 2023');
    expect(monthLabel(3)).toBe('Jan 2024');
    expect(monthLabel(18)).toBe('Apr 2025');
    expect(monthLabel(31)).toBe('May 2026');
    expect(monthLabel(69.9)).toBe('Jul 2029');
    expect(monthLabel(76)).toBe('Feb 2030');
    expect(monthLabel(-3)).toBe('Oct 2023');
    expect(monthLabel(Number.NaN)).toBe('Oct 2023');
  });
});

// ---------------------------------------------------------------------------
// Motion
// ---------------------------------------------------------------------------

describe('motion', () => {
  it('coasts at the launch speed: progress grows by speed / 100 per month', () => {
    const sim = newSim();
    run(sim, 10);
    expect(sim.state.speed).toBe(CONFIG.motion.startSpeed);
    expect(sim.state.progress).toBeCloseTo((CONFIG.motion.startSpeed * 10) / 100, 9);
    expect(sim.state.xenon).toBe(1085);
  });

  it('gains acceleration x thrust factor x navigation efficiency per month of thrust', () => {
    for (let throttle = 1; throttle <= MAX_THROTTLE; throttle++) {
      const sim = newSim();
      command(sim, { throttle });
      const before = sim.state.speed;
      // Keep the fix perfect, so that the efficiency is exactly 1.
      const steps = 100;
      for (let i = 0; i < steps; i++) {
        poke(sim).navFix = 1;
        tick(sim);
      }
      const gained = sim.state.speed - before;
      const expected = CONFIG.motion.acceleration * thrustFactorAt(throttle) * steps * STEP_MONTHS;
      expect(gained).toBeCloseTo(expected, 9);
    }
  });

  it('never loses speed: there is nothing to slow the spacecraft down', () => {
    const sim = newSim();
    command(sim, { throttle: MAX_THROTTLE });
    run(sim, 3);
    const speed = sim.state.speed;
    command(sim, { throttle: 0 });
    run(sim, 5);
    expect(sim.state.speed).toBe(speed);
  });

  it('rewards an early push more than the same push later ("small pushes add up")', () => {
    const early = newSim();
    command(early, { throttle: MAX_THROTTLE });
    run(early, 4);
    command(early, { throttle: 0 });
    run(early, 8);

    const late = newSim();
    run(late, 8);
    // Same fix quality as the early push had.
    poke(late).navFix = 1;
    command(late, { throttle: MAX_THROTTLE });
    run(late, 4);
    command(late, { throttle: 0 });

    runTo(early, 12.5);
    runTo(late, 12.5);
    expect(early.state.speed).toBeCloseTo(late.state.speed, 6);
    expect(early.state.xenon).toBeCloseTo(late.state.xenon, 6);
    expect(early.state.progress).toBeGreaterThan(late.state.progress + 0.005);
  });

  it('estimates the arrival from the present progress and speed', () => {
    const sim = newSim();
    expect(etaMonth(sim.state)).toBeCloseTo(100 / CONFIG.motion.startSpeed, 9);
    run(sim, 6);
    const coasting = etaMonth(sim.state);
    expect(coasting).toBeCloseTo(100 / CONFIG.motion.startSpeed, 6);
    expect(sim.state.etaMonth).toBeCloseTo(coasting, 6);

    command(sim, { throttle: MAX_THROTTLE });
    run(sim, 6);
    expect(etaMonth(sim.state)).toBeLessThan(coasting - 5);
    const s = sim.state;
    expect(etaMonth(s)).toBeCloseTo(s.month + ((1 - s.progress) * 100) / s.speed, 9);
  });

  it('cannot reach the asteroid in time by coasting, whatever Mars adds', () => {
    const { startSpeed } = CONFIG.motion;
    const { deadlineMonth } = CONFIG.clock;
    const coasted =
      startSpeed * deadlineMonth + CONFIG.flyby.bonus * (deadlineMonth - CONFIG.flyby.month);
    expect(coasted).toBeLessThan(100);
  });

  it('reports the estimate crossing the deadline and the on-time month', () => {
    const sim = newSim();
    expect(sim.state.etaStatus).toBe('too-late');
    poke(sim).speed = 1.4;
    expect(ofType(tick(sim), 'eta-status')).toEqual([{ type: 'eta-status', status: 'late' }]);
    poke(sim).speed = 1.6;
    expect(ofType(tick(sim), 'eta-status')).toEqual([{ type: 'eta-status', status: 'on-time' }]);
    expect(sim.state.etaStatus).toBe('on-time');
  });

  it('celebrates progress milestones once each', () => {
    const sim = newSim();
    poke(sim).progress = 0.2495;
    poke(sim).speed = 2;
    const events = run(sim, 15);
    expect(ofType(events, 'milestone').map((event) => event.progress)).toEqual([0.25, 0.5]);
  });
});

describe('forecasts for the HUD', () => {
  it('expects an on-time arrival from a spacecraft that pushes from the first day', () => {
    const forecast = bestCaseArrivalMonth(newSim().state);
    expect(forecast).toBeGreaterThan(CONFIG.clock.onTimeMonth - 1.5);
    expect(forecast).toBeLessThan(CONFIG.clock.onTimeMonth + 1);
  });

  it('slips when time is wasted, and thrusting later cannot win it all back', () => {
    const sim = newSim();
    const fresh = bestCaseArrivalMonth(sim.state);
    run(sim, 6);
    const afterIdling = bestCaseArrivalMonth(sim.state);
    expect(afterIdling).toBeGreaterThan(fresh + 3);
    command(sim, { throttle: MAX_THROTTLE });
    run(sim, 6);
    expect(bestCaseArrivalMonth(sim.state)).toBeGreaterThan(fresh + 3);
  });

  it('lies between now and the arrival by coasting', () => {
    const sim = newSim();
    command(sim, { throttle: MAX_THROTTLE, heaters: 1 });
    for (let month = 4; month < 60; month += 8) {
      runTo(sim, month);
      if (sim.state.anomaly.status === 'active') command(sim, { switchLine: true });
      const forecast = bestCaseArrivalMonth(sim.state);
      expect(forecast).toBeGreaterThan(sim.state.month);
      expect(forecast).toBeLessThanOrEqual(etaMonth(sim.state));
    }
  });

  it('counts on the free speed from Mars until the flyby has happened', () => {
    const before = newSim();
    poke(before).month = 29;
    const after = newSim();
    poke(after).month = 29;
    poke(after).flyby.stage = 'done';
    expect(bestCaseArrivalMonth(before.state)).toBeLessThan(bestCaseArrivalMonth(after.state) - 1);
  });

  it('is the arrival month itself once the spacecraft has arrived', () => {
    const sim = newSim();
    poke(sim).progress = 0.99999;
    poke(sim).speed = 2;
    poke(sim).month = 60;
    run(sim, 0.1);
    expect(sim.state.result).toBe('success');
    expect(bestCaseArrivalMonth(sim.state)).toBe(sim.state.arrivalMonth);
  });

  it('tells how long battery, warmth and xenon last at the present rates', () => {
    const sim = newSim();
    tick(sim);
    expect(batteryMonthsLeft(sim.state)).toBe(Number.POSITIVE_INFINITY);
    expect(warmthMonthsLeft(sim.state)).toBe(Number.POSITIVE_INFINITY);
    expect(xenonMonthsLeft(sim.state)).toBe(Number.POSITIVE_INFINITY);

    farFromSun(sim);
    command(sim, { throttle: 4, science: true });
    poke(sim).battery = 60;
    poke(sim).warmth = 30;
    tick(sim);
    expect(batteryMonthsLeft(sim.state)).toBeCloseTo(
      sim.state.battery / -batteryRate(sim.state),
      9,
    );
    expect(batteryMonthsLeft(sim.state)).toBeLessThan(3);
    expect(warmthMonthsLeft(sim.state)).toBeCloseTo(sim.state.warmth / -warmthRate(sim.state), 9);
    expect(warmthMonthsLeft(sim.state)).toBeLessThan(6);
    expect(xenonMonthsLeft(sim.state)).toBeCloseTo(
      sim.state.xenon / CONFIG.engine.xenonPerMonthKg,
      9,
    );
  });
});

// ---------------------------------------------------------------------------
// Sunlight and power
// ---------------------------------------------------------------------------

describe('sunlight and power', () => {
  it('moves from 1 AU at launch past 1.5 AU at Mars to 3 AU at the asteroid', () => {
    expect(sunDistanceAt(0)).toBeCloseTo(1, 12);
    expect(sunDistanceAt(CONFIG.sun.flybyProgress)).toBeCloseTo(1.5, 12);
    expect(sunDistanceAt(1)).toBeCloseTo(3, 12);
    expect(sunDistanceAt(-1)).toBeCloseTo(1, 12);
    expect(sunDistanceAt(2)).toBeCloseTo(3, 12);
    for (let p = 0; p < 1; p += 0.01) {
      expect(sunDistanceAt(p + 0.01)).toBeGreaterThan(sunDistanceAt(p));
    }
  });

  it('gets 21 kW from the arrays near Earth and about 2.3 kW at the asteroid', () => {
    expect(arrayOutputAt(0)).toBeCloseTo(21, 9);
    expect(arrayOutputAt(1)).toBeCloseTo(21 / 9, 9);
    expect(arrayOutputAt(1)).toBeGreaterThan(2.2);
    expect(arrayOutputAt(1)).toBeLessThan(2.4);
    // Twice as far from the Sun: one quarter of the power.
    const d = sunDistanceAt(0.5);
    expect(arrayOutputAt(0.5)).toBeCloseTo(21 / (d * d), 9);
  });

  it('cannot use more than the power electronics pass on', () => {
    expect(solarPowerAt(0)).toBe(9.5);
    expect(solarPowerAt(1)).toBeCloseTo(arrayOutputAt(1), 12);
    const sim = newSim();
    tick(sim);
    expect(sim.state.arrayOutput).toBeCloseTo(21, 3);
    expect(sim.state.solarPower).toBe(9.5);
  });

  it('adds up the loads of the systems that are switched on', () => {
    const sim = newSim();
    tick(sim);
    expect(loadBreakdown(sim.state)).toEqual({
      flight: 0.5,
      engine: 0,
      heaters: 0,
      science: 0,
      radio: 0,
      total: 0.5,
    });

    command(sim, { throttle: 4, heaters: 2, science: true });
    tick(sim);
    const loads = loadBreakdown(sim.state);
    expect(loads).toEqual({
      flight: 0.5,
      engine: 4.5,
      heaters: 0.8,
      science: 0.45,
      radio: 0,
      total: 6.25,
    });
    expect(sim.state.load).toBeCloseTo(loads.total, 12);
    expect(powerBalance(sim.state)).toBeCloseTo(9.5 - 6.25, 12);

    expect([0, 1, 2, 3, 4].map(enginePowerAt)).toEqual([0, 1.2, 2.3, 3.4, 4.5]);
    expect([0, 1, 2, 3, 4].map(thrustFactorAt)).toEqual([0, 0.27, 0.51, 0.76, 1]);
    expect([0, 1, 2].map(heaterPowerAt)).toEqual([0, 0.35, 0.8]);
    expect(enginePowerAt(9)).toBe(0);
  });

  it('reuses the object handed to loadBreakdown', () => {
    const sim = newSim();
    const out = loadBreakdown(sim.state);
    expect(loadBreakdown(sim.state, out)).toBe(out);
  });

  it('drains the battery when the loads exceed the solar power', () => {
    const sim = newSim();
    farFromSun(sim);
    command(sim, { throttle: 4, heaters: 2, science: true });
    poke(sim).battery = 60;
    const solar = solarPowerAt(sim.state.progress);
    const deficit = 6.25 - solar;
    expect(deficit).toBeGreaterThan(3);
    tick(sim);
    expect(60 - sim.state.battery).toBeCloseTo(
      deficit * CONFIG.battery.drainPerKwMonth * STEP_MONTHS,
      9,
    );
    expect(batteryRate(sim.state)).toBeCloseTo(-deficit * CONFIG.battery.drainPerKwMonth, 2);
    expect(sim.state.warnings['power-deficit']).toBe(true);
  });

  it('recharges the battery from spare solar power, more slowly than it drains', () => {
    const sim = newSim();
    poke(sim).battery = 40;
    tick(sim);
    const surplus = 9.5 - 0.5;
    expect(sim.state.battery - 40).toBeCloseTo(
      surplus * CONFIG.battery.chargePerKwMonth * STEP_MONTHS,
      9,
    );
    expect(CONFIG.battery.chargePerKwMonth).toBeLessThan(CONFIG.battery.drainPerKwMonth);
    run(sim, 3);
    expect(sim.state.battery).toBe(CONFIG.battery.capacity);
    expect(batteryRate(sim.state)).toBe(0);
  });

  it('tells how much throttle the solar budget allows', () => {
    const sim = newSim();
    tick(sim);
    expect(maxThrottleWithinBudget(sim.state)).toBe(4);
    farFromSun(sim, 0.99);
    // About 2.4 kW: the flight systems, throttle 1 and the heaters on low fit, nothing more.
    expect(maxThrottleWithinBudget(sim.state)).toBe(1);
    command(sim, { heaters: 1 });
    expect(maxThrottleWithinBudget(sim.state)).toBe(1);
    command(sim, { science: true });
    expect(maxThrottleWithinBudget(sim.state)).toBe(0);
    command(sim, { science: false, heaters: 2 });
    expect(maxThrottleWithinBudget(sim.state)).toBe(0);
  });

  it('reports when the Sun alone can no longer power a throttle step', () => {
    const sim = newSim();
    poke(sim).progress = 0.55;
    poke(sim).speed = 2;
    command(sim, { heaters: 2 });
    const events = run(sim, 25);
    expect(sim.state.result).toBe('success');
    expect(ofType(events, 'solar-budget').map((event) => event.maxThrottle)).toEqual([3, 2, 1]);
    expect(sim.state.solarMaxThrottle).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Safe mode
// ---------------------------------------------------------------------------

describe('safe mode', () => {
  it('starts by itself when the battery is empty: engine and science off, heaters low', () => {
    const sim = newSim();
    const events = forceSafeMode(sim);
    const s = sim.state;
    expect(ofType(events, 'safe-mode-enter')).toEqual([
      { type: 'safe-mode-enter', cause: 'battery', count: 1 },
    ]);
    expect(s.safeMode).toMatchObject({ active: true, count: 1, cause: 'battery' });
    expect(s.throttle).toBe(0);
    expect(s.science).toBe(false);
    expect(s.heaters).toBe(1);
    expect(s.engineLock).toBe('safe-mode');
    expect(s.battery).toBe(0);
    expect(ofType(events, 'setting').every((event) => event.by === 'safe-mode')).toBe(true);
    expect(s.ended).toBe(false);
  });

  it('locks the controls for two months and returns with the battery at 35', () => {
    const sim = newSim();
    forceSafeMode(sim);
    const during = run(sim, CONFIG.safeMode.months - 0.1);
    expect(sim.state.safeMode.active).toBe(true);
    expect(ofType(during, 'safe-mode-exit')).toHaveLength(0);
    expect(sim.state.engineFiring).toBe(false);

    const after = run(sim, 0.2);
    expect(ofType(after, 'safe-mode-exit')).toHaveLength(1);
    expect(sim.state.safeMode.active).toBe(false);
    expect(sim.state.engineLock).toBe('none');
    expect(sim.state.battery).toBeGreaterThanOrEqual(CONFIG.safeMode.batteryAfter);
    expect(sim.state.battery).toBeLessThan(CONFIG.safeMode.batteryAfter + 2);
    expect(CONFIG.safeMode.months).toBe(2);
    expect(CONFIG.safeMode.batteryAfter).toBe(35);

    // Control is back.
    expect(rejections(command(sim, { throttle: 1 }))).toEqual([]);
    expect(sim.state.throttle).toBe(1);
  });

  it('refuses every control while it lasts, and changes nothing', () => {
    const prepare = (sim: CruiseControlSim): void => {
      forceSafeMode(sim);
      // One step in which the controls show what safe mode has selected.
      tick(sim);
    };
    expectRejected(prepare, { throttle: 2 }, 'engine-locked/safe-mode');
    expectRejected(prepare, { heaters: 2 }, 'controls-locked/safe-mode');
    expectRejected(prepare, { science: true }, 'controls-locked/safe-mode');
    expectRejected(prepare, { checkIn: true }, 'checkin-unavailable/safe-mode');
  });

  it('cuts off a running check-in', () => {
    const sim = newSim();
    farFromSun(sim);
    command(sim, { throttle: 0, heaters: MAX_HEATERS, science: true, checkIn: true });
    expect(sim.state.checkIn.active).toBe(true);
    poke(sim).battery = 0.00001;
    poke(sim).progress = 1 - 1e-6;
    poke(sim).speed = 1e-9;
    const events = tick(sim);
    expect(ofType(events, 'check-in-aborted')).toEqual([
      { type: 'check-in-aborted', cause: 'safe-mode' },
    ]);
    expect(sim.state.checkIn.active).toBe(false);
    expect(sim.state.checkIn.completed).toBe(0);
  });

  it('is not a failure, but costs score', () => {
    const sim = newSim();
    forceSafeMode(sim);
    expect(sim.state.ended).toBe(false);
    expect(scoreBreakdown(sim.state).safeModes).toBe(CONFIG.score.perSafeMode);
    expect(CONFIG.score.perSafeMode).toBe(-150);
  });

  it('applies the levels a player keeps holding as soon as control returns', () => {
    const sim = newSim();
    forceSafeMode(sim);
    tick(sim);
    const input = holdInput(sim.state);
    input.throttle = 1;
    const events: Event[] = [];
    while (sim.state.safeMode.active) {
      for (const event of sim.step(input, FIXED_DT)) events.push(event);
    }
    // Refused once when the control was moved, not on every step it was held.
    expect(rejections(events)).toEqual(['engine-locked/safe-mode']);
    sim.step(input, FIXED_DT);
    expect(sim.state.throttle).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Xenon
// ---------------------------------------------------------------------------

describe('xenon', () => {
  it('starts with the real tank load of 1,085 kg', () => {
    expect(CONFIG.engine.xenonTankKg).toBe(1085);
    expect(newSim().state.xenon).toBe(1085);
  });

  it('is used in proportion to the thrust factor', () => {
    for (let throttle = 1; throttle <= MAX_THROTTLE; throttle++) {
      const sim = newSim();
      command(sim, { throttle });
      const before = sim.state.xenon;
      run(sim, 1);
      const used = before - sim.state.xenon;
      expect(used).toBeCloseTo(CONFIG.engine.xenonPerMonthKg * thrustFactorAt(throttle), 6);
    }
  });

  it('is not used while the engine is off, paused or locked', () => {
    const sim = newSim();
    command(sim, { throttle: 4 });
    command(sim, { checkIn: true });
    const before = sim.state.xenon;
    run(sim, CONFIG.navigation.checkInMonths - 0.05);
    expect(sim.state.checkIn.active).toBe(true);
    expect(sim.state.xenon).toBe(before);
  });

  it('ends the mission when the tank is empty', () => {
    const sim = newSim();
    command(sim, { throttle: 4 });
    poke(sim).xenon = 0.01;
    const events = run(sim, 0.1);
    expect(sim.state.ended).toBe(true);
    expect(sim.state.result).toBe('failure');
    expect(sim.state.reason).toBe('xenon-empty');
    expect(sim.state.xenon).toBe(0);
    expect(ofType(events, 'ended')).toEqual([
      { type: 'ended', result: 'failure', reason: 'xenon-empty' },
    ]);
  });

  it('warns when the tank gets low', () => {
    const sim = newSim();
    poke(sim).xenon = 1085 * CONFIG.warnings.xenonLowFraction - 1;
    const low = ofType(tick(sim), 'warning').map((event) => event.id);
    expect(low).toContain('xenon-low');
    expect(low).not.toContain('xenon-reserve');
    poke(sim).xenon = lowReserveKg() - 1;
    expect(ofType(tick(sim), 'warning').map((event) => event.id)).toContain('xenon-reserve');
  });
});

// ---------------------------------------------------------------------------
// Navigation and check-ins
// ---------------------------------------------------------------------------

describe('navigation fix', () => {
  it('decays to zero over fixLifetimeMonths without contact', () => {
    const sim = newSim();
    run(sim, CONFIG.navigation.fixLifetimeMonths / 2);
    expect(sim.state.navFix).toBeCloseTo(0.5, 6);
    run(sim, CONFIG.navigation.fixLifetimeMonths / 2 + 0.5);
    expect(sim.state.navFix).toBe(0);
    expect(sim.state.warnings['nav-lost']).toBe(true);
  });

  it('gives an efficiency of 0.5 + 0.5 x fix', () => {
    expect(navEfficiency(1)).toBe(1);
    expect(navEfficiency(0.5)).toBe(0.75);
    expect(navEfficiency(0)).toBe(0.5);
  });

  it('wastes half of the push when the fix is lost', () => {
    const fresh = newSim();
    const stale = newSim();
    poke(stale).navFix = 0;
    command(fresh, { throttle: 4 });
    command(stale, { throttle: 4 });
    for (let i = 0; i < 50; i++) {
      poke(fresh).navFix = 1;
      poke(stale).navFix = 0;
      tick(fresh);
      tick(stale);
    }
    const freshGain = fresh.state.speed - CONFIG.motion.startSpeed;
    const staleGain = stale.state.speed - CONFIG.motion.startSpeed;
    expect(staleGain / freshGain).toBeCloseTo(0.5, 9);
    // The xenon is spent all the same.
    expect(stale.state.xenon).toBeCloseTo(fresh.state.xenon, 9);
  });

  it('builds up a course error when thrusting with a stale fix', () => {
    const sim = newSim();
    poke(sim).navFix = 0;
    command(sim, { throttle: 4 });
    for (let i = 0; i < 99; i++) {
      poke(sim).navFix = 0;
      tick(sim);
    }
    expect(sim.state.courseError).toBeCloseTo(
      CONFIG.navigation.courseErrorPerMonth * 100 * STEP_MONTHS,
      9,
    );

    const half = newSim();
    poke(half).navFix = 0.5;
    command(half, { throttle: 2 });
    for (let i = 0; i < 99; i++) {
      poke(half).navFix = 0.5;
      tick(half);
    }
    expect(half.state.courseError).toBeCloseTo(
      CONFIG.navigation.courseErrorPerMonth * thrustFactorAt(2) * 0.5 * 100 * STEP_MONTHS,
      9,
    );
  });

  it('builds up no course error while coasting or with a perfect fix', () => {
    const coasting = newSim();
    run(coasting, 9);
    expect(coasting.state.navFix).toBe(0);
    expect(coasting.state.courseError).toBe(0);

    const perfect = newSim();
    command(perfect, { throttle: 4 });
    for (let i = 0; i < 50; i++) {
      poke(perfect).navFix = 1;
      tick(perfect);
    }
    expect(perfect.state.courseError).toBe(0);
  });

  it('caps the course error', () => {
    const sim = newSim();
    command(sim, { throttle: 4 });
    poke(sim).courseError = CONFIG.navigation.courseErrorMax - 0.001;
    poke(sim).navFix = 0;
    run(sim, 1);
    expect(sim.state.courseError).toBe(CONFIG.navigation.courseErrorMax);
  });
});

describe('check-in', () => {
  it('pauses the engine, keeps the throttle setting and draws radio power', () => {
    const sim = newSim();
    command(sim, { throttle: 3 });
    tick(sim);
    expect(sim.state.engineFiring).toBe(true);
    const speed = sim.state.speed;

    const events = command(sim, { checkIn: true });
    expect(ofType(events, 'check-in-start')).toHaveLength(1);
    expect(ofType(events, 'engine')).toEqual([
      { type: 'engine', firing: false, reason: 'check-in' },
    ]);
    const s = sim.state;
    expect(s.checkIn.active).toBe(true);
    expect(s.throttle).toBe(3);
    expect(s.engineFiring).toBe(false);
    expect(s.thrustFactor).toBe(0);
    expect(loadBreakdown(s)).toMatchObject({ engine: 0, radio: CONFIG.power.radioKw });
    expect(s.load).toBeCloseTo(0.5 + CONFIG.power.radioKw, 12);
    expect(checkInBlocker(s)).toBe('in-progress');

    run(sim, CONFIG.navigation.checkInMonths - 0.05);
    expect(sim.state.checkIn.active).toBe(true);
    expect(sim.state.speed).toBe(speed);
  });

  it('takes checkInMonths, renews the fix and lets the engine resume by itself', () => {
    const sim = newSim();
    command(sim, { throttle: 3 });
    run(sim, 2);
    expect(sim.state.navFix).toBeLessThan(0.8);
    command(sim, { checkIn: true });
    const start = sim.state.month;
    const events = run(sim, CONFIG.navigation.checkInMonths + 0.05);
    expect(ofType(events, 'check-in-complete')).toHaveLength(1);
    const s = sim.state;
    expect(s.checkIn.active).toBe(false);
    expect(s.checkIn.completed).toBe(1);
    expect(s.checkIn.lastMonth - start).toBeCloseTo(CONFIG.navigation.checkInMonths, 1);
    expect(s.navFix).toBeGreaterThan(0.98);
    expect(s.engineFiring).toBe(true);
    expect(s.throttle).toBe(3);
    expect(last(ofType(events, 'engine'))).toEqual({
      type: 'engine',
      firing: true,
      reason: 'throttle',
    });
  });

  it('sends the recorder home: data only counts once it has been downlinked', () => {
    const sim = newSim();
    poke(sim).recorder = 42;
    expect(scoreBreakdown(sim.state).data).toBe(0);
    command(sim, { checkIn: true });
    const events = run(sim, CONFIG.navigation.checkInMonths + 0.05);
    expect(ofType(events, 'check-in-complete')[0]).toMatchObject({ dataSent: 42 });
    expect(sim.state.recorder).toBe(0);
    expect(sim.state.dataDownlinked).toBe(42);
    expect(scoreBreakdown(sim.state).data).toBe(42 * CONFIG.score.perDataUnit);
  });

  it('corrects the course error with a burn that costs xenon and gives no speed', () => {
    const sim = newSim();
    poke(sim).courseError = 2;
    expect(pendingCorrectionKg(sim.state)).toBeCloseTo(
      2 * CONFIG.navigation.correctionKgPerError,
      9,
    );
    command(sim, { checkIn: true });
    const events = run(sim, CONFIG.navigation.checkInMonths + 0.05);
    const burned = 2 * CONFIG.navigation.correctionKgPerError;
    expect(ofType(events, 'check-in-complete')[0]?.correctionKg).toBeCloseTo(burned, 9);
    expect(sim.state.xenon).toBeCloseTo(1085 - burned, 9);
    expect(sim.state.courseError).toBe(0);
    expect(sim.state.speed).toBe(CONFIG.motion.startSpeed);
    expect(sim.state.stats.correctionKg).toBeCloseTo(burned, 9);
  });

  it('never empties the tank with a correction burn', () => {
    const sim = newSim();
    poke(sim).courseError = 5;
    poke(sim).xenon = 20;
    const floor = CONFIG.navigation.correctionFloorKg;
    expect(pendingCorrectionKg(sim.state)).toBeCloseTo(20 - floor, 9);
    command(sim, { checkIn: true });
    run(sim, CONFIG.navigation.checkInMonths + 0.05);
    expect(sim.state.xenon).toBeCloseTo(floor, 9);
    expect(sim.state.ended).toBe(false);
    // What could not be corrected stays.
    expect(sim.state.courseError).toBeGreaterThan(3);
    expect(sim.state.navFix).toBeGreaterThan(0.98);
  });

  it('is refused while one is already running, and changes nothing', () => {
    expectRejected(
      (sim) => {
        command(sim, { throttle: 2, checkIn: true });
        run(sim, 0.2);
      },
      { checkIn: true },
      'checkin-unavailable/in-progress',
    );
  });
});

// ---------------------------------------------------------------------------
// Heat
// ---------------------------------------------------------------------------

describe('warmth', () => {
  it('changes by sunlight + heaters + engine waste heat - cooling', () => {
    const heat = CONFIG.heat;
    expect(warmthRateAt(1, 0, 0)).toBeCloseTo(heat.sunWarmingAtOneAu - heat.cooling, 12);
    expect(warmthRateAt(1, 1, 0)).toBeCloseTo(heat.sunWarmingAtOneAu + 4 - heat.cooling, 12);
    expect(warmthRateAt(1, 2, 0)).toBeCloseTo(heat.sunWarmingAtOneAu + 9 - heat.cooling, 12);
    expect(warmthRateAt(2, 0, 0)).toBeCloseTo(heat.sunWarmingAtOneAu / 4 - heat.cooling, 12);
    expect(warmthRateAt(3, 1, 0.51)).toBeCloseTo(
      heat.sunWarmingAtOneAu / 9 + 4 + heat.engineWasteHeat * 0.51 - heat.cooling,
      12,
    );
  });

  it('follows that rate step by step', () => {
    const sim = newSim();
    farFromSun(sim, 0.8);
    command(sim, { throttle: 2, heaters: 1 });
    poke(sim).warmth = 50;
    tick(sim);
    const rate = warmthRate(sim.state);
    expect(rate).toBeCloseTo(warmthRateAt(sim.state.sunDistance, 1, 0.51), 12);
    expect(rate).toBeLessThan(0);
    const before = sim.state.warmth;
    tick(sim);
    expect(sim.state.warmth - before).toBeCloseTo(rate * STEP_MONTHS, 5);
  });

  it('rises near the Sun and is capped at the maximum', () => {
    const sim = newSim();
    run(sim, 1);
    expect(sim.state.warmth).toBeGreaterThan(CONFIG.heat.start + 4);
    run(sim, 6);
    expect(sim.state.warmth).toBe(CONFIG.heat.max);
  });

  it('falls far from the Sun unless the heaters are on high', () => {
    for (const [heaters, falling] of [
      [0, true],
      [1, true],
      [2, false],
    ] as const) {
      const sim = newSim();
      poke(sim).speed = 1e-9;
      farFromSun(sim, 0.999);
      poke(sim).warmth = 50;
      command(sim, { heaters });
      run(sim, 1);
      expect(sim.state.ended).toBe(false);
      expect(sim.state.warmth < 50).toBe(falling);
    }
  });

  it('ends the mission when the electronics freeze', () => {
    const sim = newSim();
    farFromSun(sim, 0.95);
    poke(sim).speed = 1e-9;
    poke(sim).warmth = 0.2;
    const events = run(sim, 0.2);
    expect(sim.state.ended).toBe(true);
    expect(sim.state.result).toBe('failure');
    expect(sim.state.reason).toBe('frozen');
    expect(sim.state.warmth).toBe(0);
    expect(ofType(events, 'ended')).toEqual([
      { type: 'ended', result: 'failure', reason: 'frozen' },
    ]);
  });

  it('warns before it is too late', () => {
    const sim = newSim();
    farFromSun(sim, 0.9);
    poke(sim).warmth = CONFIG.warnings.warmthLow + 0.5;
    const events = run(sim, 1);
    expect(ofType(events, 'warning')).toContainEqual({
      type: 'warning',
      id: 'warmth-low',
      active: true,
    });
  });
});

// ---------------------------------------------------------------------------
// Science
// ---------------------------------------------------------------------------

describe('science', () => {
  it('records nothing while the instruments are off', () => {
    const sim = newSim();
    run(sim, 6);
    expect(sim.state.recorder).toBe(0);
    expect(sim.state.opportunitiesCaptured).toBe(0);
  });

  it('records a small trickle at all times while the instruments are on', () => {
    const sim = newSim();
    poke(sim).month = 10;
    poke(sim).monthIndex = 10;
    poke(sim).cursors.opportunityNext = 3;
    poke(sim).cursors.opportunityFirst = 3;
    command(sim, { science: true });
    run(sim, 2);
    expect(sim.state.recorder).toBeCloseTo(2 * CONFIG.science.tricklePerMonth, 1);
  });

  it('records much more during an opportunity', () => {
    const sim = newSim();
    command(sim, { science: true });
    runTo(sim, 1.5);
    const before = sim.state.recorder;
    run(sim, 0.4);
    const first = CONFIG.science.opportunities[0];
    const flow = CONFIG.science.tricklePerMonth + first.data / first.months;
    expect(sim.state.recorder - before).toBeCloseTo(0.4 * flow, 1);
    expect(first.data / first.months).toBeGreaterThan(5 * CONFIG.science.tricklePerMonth);
  });

  it('opens the real opportunities in the months of the flight log', () => {
    const sim = newSim();
    const real = sim.state.opportunities.filter((item) => item.real);
    expect(real.map((item) => [item.id, item.startMonth])).toEqual([
      ['laser-comm', 1],
      ['first-light', 2],
      ['solar-eruption', 5],
      ['earth-moon', 21],
      ['comet', 23],
      ['mars', 31],
      ['asteroid-speck', 67],
    ]);
    const opened = ofType(runTo(sim, 24), 'opportunity-open');
    expect(
      opened.map((event) => [event.id, sim.state.opportunities[event.index]?.startMonth]),
    ).toEqual([
      ['laser-comm', 1],
      ['first-light', 2],
      ['solar-eruption', 5],
      ['earth-moon', 21],
      ['comet', 23],
    ]);
    expect(sim.state.opportunities[0]?.status).toBe('closed');
    expect(sim.state.opportunities[4]?.status).toBe('open');
    expect(sim.state.opportunities[5]?.status).toBe('upcoming');
  });

  it('adds four routine checks at seeded months between 36 and 62', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      const state = newSim(seed).state;
      const checks = state.opportunities.filter((item) => item.id === 'routine-check');
      expect(checks).toHaveLength(4);
      for (const check of checks) {
        expect(check.real).toBe(false);
        expect(check.startMonth).toBeGreaterThanOrEqual(36);
        expect(check.startMonth).toBeLessThanOrEqual(62);
      }
      // In the order they open, never two at once.
      for (let i = 1; i < state.opportunities.length; i++) {
        const previous = state.opportunities[i - 1];
        const current = state.opportunities[i];
        expect(current?.startMonth).toBeGreaterThanOrEqual(previous?.startMonth ?? 0);
      }
      for (let i = 1; i < checks.length; i++) {
        expect(checks[i]?.startMonth).toBeGreaterThanOrEqual(checks[i - 1]?.endMonth ?? 0);
      }
      seen.add(checks.map((check) => check.startMonth).join(','));
    }
    expect(seen.size).toBeGreaterThan(20);
  });

  it('counts an opportunity as captured once 60% of it is on the recorder', () => {
    expect(CONFIG.science.captureFraction).toBe(0.6);
    const sim = newSim();
    runTo(sim, 5);
    command(sim, { checkIn: true });
    command(sim, { science: true });
    const window = sim.state.opportunities[2];
    expect(window?.id).toBe('solar-eruption');
    const events = runTo(sim, 5 + 0.6 * 3 - 0.1);
    expect(ofType(events, 'opportunity-captured')).toHaveLength(0);
    expect(window?.captured).toBe(false);

    const more = runTo(sim, 5 + 0.6 * 3 + 0.1);
    expect(ofType(more, 'opportunity-captured')).toEqual([
      { type: 'opportunity-captured', index: 2, id: 'solar-eruption' },
    ]);
    expect(window?.captured).toBe(true);
    expect(sim.state.opportunitiesCaptured).toBe(1);
    expect(scoreBreakdown(sim.state).opportunities).toBe(CONFIG.score.perOpportunity);
    const closed = ofType(runTo(sim, 8.1), 'opportunity-close');
    expect(closed).toEqual([
      { type: 'opportunity-close', index: 2, id: 'solar-eruption', captured: true },
    ]);
  });

  it('misses an opportunity when the instruments come on too late', () => {
    const sim = newSim();
    runTo(sim, 5 + 0.45 * 3);
    command(sim, { science: true });
    const events = runTo(sim, 8.1);
    expect(ofType(events, 'opportunity-captured')).toHaveLength(0);
    expect(ofType(events, 'opportunity-close')).toEqual([
      { type: 'opportunity-close', index: 2, id: 'solar-eruption', captured: false },
    ]);
    expect(sim.state.opportunities[2]?.dataCaptured).toBeGreaterThan(10);
    expect(sim.state.opportunitiesCaptured).toBe(0);
  });

  it('loses what does not fit on a full recorder', () => {
    const sim = newSim();
    poke(sim).recorder = CONFIG.science.recorderCapacity - 0.5;
    command(sim, { science: true });
    const events = runTo(sim, 4);
    expect(sim.state.recorder).toBe(CONFIG.science.recorderCapacity);
    expect(sim.state.dataLost).toBeGreaterThan(40);
    expect(ofType(events, 'warning')).toContainEqual({
      type: 'warning',
      id: 'recorder-full',
      active: true,
    });
    // Data that never reached the recorder does not count towards an opportunity.
    expect(sim.state.opportunities[0]?.captured).toBe(false);
    expect(sim.state.opportunities[1]?.captured).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Xenon line pressure anomaly
// ---------------------------------------------------------------------------

describe('pressure anomaly', () => {
  function atAnomaly(sim: CruiseControlSim): Event[] {
    command(sim, { throttle: 4 });
    return runTo(sim, CONFIG.anomaly.month + 0.02);
  }

  it('shuts the engine off in April 2025 and keeps it locked', () => {
    const sim = newSim();
    const events = atAnomaly(sim);
    expect(monthLabel(CONFIG.anomaly.month)).toBe('Apr 2025');
    expect(ofType(events, 'anomaly-start')).toHaveLength(1);
    expect(sim.state.anomaly.status).toBe('active');
    expect(sim.state.engineLock).toBe('anomaly');
    expect(sim.state.engineFiring).toBe(false);
    expect(sim.state.throttle).toBe(4);
    expect(last(ofType(events, 'engine'))).toEqual({
      type: 'engine',
      firing: false,
      reason: 'anomaly',
    });

    // Every month of delay is lost thrust.
    const speed = sim.state.speed;
    const xenon = sim.state.xenon;
    run(sim, 3);
    expect(sim.state.engineLock).toBe('anomaly');
    expect(sim.state.speed).toBe(speed);
    expect(sim.state.xenon).toBe(xenon);
  });

  it('is fixed by switching to the backup line: the engine resumes at its old setting', () => {
    const sim = newSim();
    atAnomaly(sim);
    run(sim, 1);
    const events = command(sim, { switchLine: true });
    expect(ofType(events, 'anomaly-resolved')).toHaveLength(1);
    expect(ofType(events, 'anomaly-resolved')[0]?.delayMonths).toBeCloseTo(1.02, 1);
    expect(sim.state.anomaly.status).toBe('resolved');
    expect(sim.state.engineLock).toBe('none');
    tick(sim);
    expect(sim.state.engineFiring).toBe(true);
    expect(sim.state.thrustFactor).toBe(1);
  });

  it('refuses a throttle change while the line is blocked', () => {
    expectRejected(
      (sim) => {
        atAnomaly(sim);
      },
      { throttle: 2 },
      'engine-locked/anomaly',
    );
  });

  it('refuses the backup line at any other time', () => {
    expectRejected(() => {}, { switchLine: true }, 'no-anomaly/not-started');
    expectRejected(
      (sim) => {
        atAnomaly(sim);
        command(sim, { switchLine: true });
      },
      { switchLine: true },
      'no-anomaly/already-switched',
    );
  });
});

// ---------------------------------------------------------------------------
// Mars gravity assist
// ---------------------------------------------------------------------------

describe('Mars flyby', () => {
  /** Runs to just before the given month with the anomaly out of the way. */
  function flyTo(sim: CruiseControlSim, month: number): Event[] {
    const events = runTo(sim, CONFIG.anomaly.month + 0.1);
    events.push(...command(sim, { switchLine: true }));
    events.push(...runTo(sim, month));
    return events;
  }

  it('is announced, locks the engine for aiming and unlocks it again', () => {
    const sim = newSim();
    command(sim, { throttle: 2 });
    const events = flyTo(sim, 33);
    const at = (type: Event['type']): number => events.findIndex((event) => event.type === type);
    expect(at('flyby-announce')).toBeGreaterThan(-1);
    expect(at('flyby-lock')).toBeGreaterThan(at('flyby-announce'));
    expect(at('flyby-boost')).toBeGreaterThan(at('flyby-lock'));
    expect(at('flyby-unlock')).toBeGreaterThan(at('flyby-boost'));
    expect(CONFIG.flyby).toMatchObject({
      announceMonth: 28,
      lockFromMonth: 30,
      month: 31,
      lockToMonth: 32,
    });
    expect(monthLabel(CONFIG.flyby.month)).toBe('May 2026');
    expect(ofType(events, 'phase').map((event) => event.phase)).toEqual(['mars-flyby', 'cruise-2']);
    expect(sim.state.flyby.stage).toBe('done');
    expect(sim.state.engineLock).toBe('none');
    expect(sim.state.engineFiring).toBe(true);
  });

  it('keeps the engine off from month 30 to month 32', () => {
    const sim = newSim();
    command(sim, { throttle: 4 });
    flyTo(sim, 29.9);
    expect(sim.state.engineFiring).toBe(true);
    runTo(sim, 30.1);
    expect(sim.state.engineLock).toBe('flyby');
    expect(sim.state.engineFiring).toBe(false);
    const xenon = sim.state.xenon;
    runTo(sim, 31.9);
    expect(sim.state.engineLock).toBe('flyby');
    expect(sim.state.xenon).toBe(xenon);
    runTo(sim, 32.1);
    expect(sim.state.engineLock).toBe('none');
    expect(sim.state.engineFiring).toBe(true);
  });

  it('refuses a throttle change during the lock', () => {
    expectRejected(
      (sim) => {
        flyTo(sim, 30.5);
      },
      { throttle: 3 },
      'engine-locked/flyby',
    );
  });

  it('gives the full free speed with a good fix and uses no xenon', () => {
    const sim = newSim();
    flyTo(sim, 30.3);
    command(sim, { checkIn: true });
    runTo(sim, 30.95);
    expect(sim.state.navFix).toBeGreaterThanOrEqual(CONFIG.flyby.fixNeeded);
    const speed = sim.state.speed;
    const xenon = sim.state.xenon;
    const events = runTo(sim, 31.05);
    expect(ofType(events, 'flyby-boost')).toEqual([
      { type: 'flyby-boost', full: true, bonus: CONFIG.flyby.bonus },
    ]);
    expect(sim.state.speed - speed).toBeCloseTo(CONFIG.flyby.bonus, 12);
    expect(sim.state.xenon).toBe(xenon);
    expect(sim.state.flyby).toMatchObject({ full: true, bonus: CONFIG.flyby.bonus });
  });

  it('gives only half with a stale fix', () => {
    const sim = newSim();
    flyTo(sim, 30.95);
    expect(sim.state.navFix).toBeLessThan(CONFIG.flyby.fixNeeded);
    const speed = sim.state.speed;
    const events = runTo(sim, 31.05);
    expect(ofType(events, 'flyby-boost')).toEqual([
      { type: 'flyby-boost', full: false, bonus: CONFIG.flyby.reducedBonus },
    ]);
    expect(sim.state.speed - speed).toBeCloseTo(CONFIG.flyby.reducedBonus, 12);
    expect(CONFIG.flyby.reducedBonus).toBeCloseTo(CONFIG.flyby.bonus / 2, 12);
  });

  it('needs a fix of at least 0.6 for the full bonus', () => {
    expect(CONFIG.flyby.fixNeeded).toBe(0.6);
    for (const [fix, full] of [
      [0.61, true],
      [0.59, false],
    ] as const) {
      const sim = newSim();
      flyTo(sim, 30.99);
      poke(sim).navFix = fix;
      const events = runTo(sim, 31.05);
      expect(ofType(events, 'flyby-boost')[0]?.full).toBe(full);
    }
  });
});

// ---------------------------------------------------------------------------
// Solar conjunctions
// ---------------------------------------------------------------------------

describe('solar conjunctions', () => {
  it('schedules three two-month blackouts, each shifted by -1, 0 or +1 month', () => {
    const { baseMonths, shiftMonths, months, announceAheadMonths } = CONFIG.conjunctions;
    expect(months).toBe(2);
    expect(shiftMonths).toBe(1);
    expect(announceAheadMonths).toBe(3);
    const shiftsSeen = new Set<number>();
    for (let seed = 1; seed <= 60; seed++) {
      const list = newSim(seed).state.conjunctions;
      expect(list).toHaveLength(3);
      list.forEach((item, index) => {
        const shift = item.startMonth - (baseMonths[index] ?? 0);
        expect([-1, 0, 1]).toContain(shift);
        shiftsSeen.add(shift);
        expect(item.endMonth - item.startMonth).toBe(2);
        expect(item.startMonth - item.announceMonth).toBe(3);
        expect(item.status).toBe('hidden');
      });
    }
    expect([...shiftsSeen].sort()).toEqual([-1, 0, 1]);
  });

  it('announces a blackout three months ahead, then blocks the radio for two months', () => {
    const sim = newSim(3);
    const first = sim.state.conjunctions[0];
    expect(first).toBeDefined();
    if (first === undefined) return;

    const before = runTo(sim, first.announceMonth - 0.05);
    expect(ofType(before, 'conjunction-announce')).toHaveLength(0);
    const announced = runTo(sim, first.announceMonth + 0.05);
    expect(ofType(announced, 'conjunction-announce')).toEqual([
      {
        type: 'conjunction-announce',
        index: 0,
        startMonth: first.startMonth,
        endMonth: first.endMonth,
      },
    ]);
    expect(first.status).toBe('announced');
    expect(sim.state.inConjunction).toBe(false);

    const started = runTo(sim, first.startMonth + 0.05);
    expect(ofType(started, 'conjunction-start')).toHaveLength(1);
    expect(sim.state.inConjunction).toBe(true);
    expect(checkInBlocker(sim.state)).toBe('conjunction');

    const ended = runTo(sim, first.endMonth + 0.05);
    expect(ofType(ended, 'conjunction-end')).toEqual([{ type: 'conjunction-end', index: 0 }]);
    expect(sim.state.inConjunction).toBe(false);
    expect(checkInBlocker(sim.state)).toBe('none');
    expect(first.status).toBe('over');
  });

  it('refuses a check-in during a blackout, and changes nothing', () => {
    expectRejected(
      (sim) => {
        const first = sim.state.conjunctions[0];
        runTo(sim, (first?.startMonth ?? 0) + 0.5);
      },
      { checkIn: true },
      'checkin-unavailable/conjunction',
    );
  });

  it('cuts off a check-in that is still running when the blackout starts', () => {
    const sim = newSim(3);
    const first = sim.state.conjunctions[0];
    runTo(sim, (first?.startMonth ?? 0) - 0.2);
    poke(sim).recorder = 30;
    command(sim, { checkIn: true });
    const events = run(sim, 0.4);
    expect(ofType(events, 'check-in-aborted')).toEqual([
      { type: 'check-in-aborted', cause: 'conjunction' },
    ]);
    expect(ofType(events, 'check-in-complete')).toHaveLength(0);
    expect(sim.state.checkIn.completed).toBe(0);
    expect(sim.state.recorder).toBe(30);
    expect(sim.state.navFix).toBeLessThan(0.9);
  });
});

// ---------------------------------------------------------------------------
// Solar storms
// ---------------------------------------------------------------------------

describe('solar storms', () => {
  it('schedules one or two per session in the second half of the cruise', () => {
    const counts = new Set<number>();
    for (let seed = 1; seed <= 80; seed++) {
      const storms = newSim(seed).state.storms;
      counts.add(storms.length);
      expect(storms.length).toBeGreaterThanOrEqual(1);
      expect(storms.length).toBeLessThanOrEqual(2);
      for (const storm of storms) {
        expect(storm.month).toBeGreaterThanOrEqual(CONFIG.storms.firstMonth);
        expect(storm.month).toBeLessThanOrEqual(CONFIG.storms.lastMonth);
        expect(storm.month - storm.announceMonth).toBe(2);
        expect(storm.announceMonth).toBeGreaterThanOrEqual(34);
        expect(storm.status).toBe('hidden');
      }
      if (storms.length === 2) {
        const gap = (storms[1]?.month ?? 0) - (storms[0]?.month ?? 0);
        expect(gap).toBeGreaterThanOrEqual(CONFIG.storms.minGapMonths);
      }
    }
    expect([...counts].sort()).toEqual([1, 2]);
  });

  /** Jumps to shortly before the first storm is announced. */
  function beforeStorm(sim: CruiseControlSim): { announceMonth: number; month: number } {
    const storm = sim.state.storms[0];
    if (storm === undefined) throw new Error('every session has a storm');
    const s = poke(sim);
    s.month = storm.announceMonth - 0.1;
    s.monthIndex = Math.floor(s.month);
    s.anomaly.status = 'resolved';
    s.flyby.stage = 'done';
    s.warmth = 100;
    return storm;
  }

  it('announces a storm two months ahead', () => {
    const sim = newSim(5);
    const storm = beforeStorm(sim);
    const events = run(sim, 0.2);
    expect(ofType(events, 'storm-announce')).toEqual([
      { type: 'storm-announce', index: 0, month: storm.month },
    ]);
    expect(sim.state.storms[0]?.status).toBe('announced');
  });

  it('is ridden out when the battery is above 50', () => {
    expect(CONFIG.storms.batteryNeeded).toBe(50);
    const sim = newSim(5);
    const storm = beforeStorm(sim);
    runTo(sim, storm.month - 0.05);
    poke(sim).battery = 50.5;
    const events = runTo(sim, storm.month + 0.05);
    expect(ofType(events, 'storm-hit')).toEqual([
      { type: 'storm-hit', index: 0, outcome: 'survived' },
    ]);
    expect(sim.state.safeMode.active).toBe(false);
    expect(sim.state.safeMode.count).toBe(0);
  });

  it('puts the spacecraft into safe mode when the battery is at 50 or below', () => {
    const sim = newSim(5);
    const storm = beforeStorm(sim);
    runTo(sim, storm.month - 0.05);
    command(sim, { throttle: 1, science: true });
    // Hold the charge at exactly 50 until the storm arrives.
    const input = createInput();
    const events: Event[] = [];
    while (sim.state.month < storm.month + 0.05) {
      if (!sim.state.safeMode.active) poke(sim).battery = 50;
      for (const event of sim.step(holdInput(sim.state, input), FIXED_DT)) events.push(event);
    }
    expect(ofType(events, 'storm-hit')).toEqual([
      { type: 'storm-hit', index: 0, outcome: 'safe-mode' },
    ]);
    expect(ofType(events, 'safe-mode-enter')).toEqual([
      { type: 'safe-mode-enter', cause: 'storm', count: 1 },
    ]);
    expect(sim.state.safeMode).toMatchObject({ active: true, cause: 'storm', count: 1 });
    expect(sim.state.throttle).toBe(0);
    expect(sim.state.science).toBe(false);
    // The battery was not empty, so it is not reset.
    expect(sim.state.battery).toBeGreaterThan(45);
  });

  it('changes nothing for a spacecraft that is in safe mode already', () => {
    const sim = newSim(5);
    const storm = beforeStorm(sim);
    runTo(sim, storm.month - 0.5);
    forceSafeMode(sim);
    poke(sim).progress = 0.5;
    const events = runTo(sim, storm.month + 0.05);
    expect(ofType(events, 'storm-hit')).toEqual([
      { type: 'storm-hit', index: 0, outcome: 'already-safe' },
    ]);
    expect(sim.state.safeMode.count).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Ending and score
// ---------------------------------------------------------------------------

describe('ending', () => {
  /** Puts the spacecraft right in front of the asteroid at the given month. */
  function nearArrival(sim: CruiseControlSim, month: number): void {
    const s = poke(sim);
    s.month = month;
    s.monthIndex = Math.floor(month);
    s.progress = 0.99999;
    s.speed = 2;
    s.anomaly.status = 'resolved';
    s.flyby.stage = 'done';
    s.warmth = 100;
  }

  it('succeeds when the journey is complete', () => {
    const sim = newSim();
    nearArrival(sim, 69);
    const events = run(sim, 0.1);
    const s = sim.state;
    expect(s.ended).toBe(true);
    expect(s.result).toBe('success');
    expect(s.reason).toBe('default');
    expect(s.progress).toBe(1);
    expect(s.phase).toBe('arrived');
    expect(s.arrivalMonth).toBeGreaterThan(69);
    expect(s.arrivalMonth).toBeLessThan(69.01);
    expect(etaMonth(s)).toBe(s.arrivalMonth);
    expect(ofType(events, 'ended')).toEqual([
      { type: 'ended', result: 'success', reason: 'default' },
    ]);
    expect(last(events)?.type).toBe('ended');
  });

  it('notes a low reserve when less than 12% of the xenon is left', () => {
    expect(CONFIG.engine.lowReserveFraction).toBe(0.12);
    expect(lowReserveKg()).toBeCloseTo(130.2, 9);
    for (const [xenon, reason] of [
      [131, 'default'],
      [130, 'low-reserve'],
    ] as const) {
      const sim = newSim();
      nearArrival(sim, 69);
      poke(sim).xenon = xenon;
      run(sim, 0.1);
      expect(sim.state.result).toBe('success');
      expect(sim.state.reason).toBe(reason);
    }
  });

  it('misses the rendezvous when month 76 has passed', () => {
    expect(CONFIG.clock.deadlineMonth).toBe(76);
    const sim = newSim();
    const s = poke(sim);
    s.month = 75.95;
    s.monthIndex = 75;
    s.progress = 0.9;
    s.warmth = 100;
    s.anomaly.status = 'resolved';
    s.flyby.stage = 'done';
    command(sim, { heaters: 2 });
    const events = run(sim, 0.1);
    expect(sim.state.ended).toBe(true);
    expect(sim.state.result).toBe('failure');
    expect(sim.state.reason).toBe('late');
    expect(sim.state.phase).toBe('lost');
    expect(sim.state.month).toBeGreaterThanOrEqual(76);
    expect(sim.state.month).toBeLessThan(76.01);
    expect(ofType(events, 'ended')).toEqual([{ type: 'ended', result: 'failure', reason: 'late' }]);
  });

  it('still counts an arrival in the last moment before the deadline', () => {
    const sim = newSim();
    nearArrival(sim, 75.99);
    run(sim, 0.1);
    expect(sim.state.result).toBe('success');
  });

  it('changes nothing once the session is over', () => {
    const sim = newSim();
    nearArrival(sim, 69);
    run(sim, 0.1);
    expect(sim.state.ended).toBe(true);
    const frozen = snapshot(sim);
    const input = createInput();
    input.throttle = 4;
    input.heaters = 2;
    input.science = true;
    input.checkIn = true;
    input.switchLine = true;
    for (let i = 0; i < 200; i++) {
      expect(sim.step(input, FIXED_DT)).toHaveLength(0);
    }
    expect(sim.step(input, 100)).toHaveLength(0);
    expect(snapshot(sim)).toEqual(frozen);
  });

  it('ends every session by the deadline at the latest, whatever the player does', () => {
    const sim = newSim(11);
    const input = createInput();
    input.heaters = 2;
    let steps = 0;
    while (!sim.state.ended) {
      sim.step(input, FIXED_DT);
      steps += 1;
      expect(steps).toBeLessThan(300 / FIXED_DT);
    }
    expect(sim.state.reason).toBe('late');
    expect(sim.state.seconds).toBeLessThan(
      CONFIG.clock.deadlineMonth * CONFIG.clock.secondsPerMonth + 0.1,
    );
  });
});

describe('score', () => {
  function finish(change: (s: Writable<State>) => void): CruiseControlSim {
    const sim = newSim();
    const s = poke(sim);
    s.month = 69;
    s.monthIndex = 69;
    s.progress = 0.99999;
    s.speed = 2;
    s.anomaly.status = 'resolved';
    s.flyby.stage = 'done';
    s.warmth = 100;
    change(s);
    run(sim, 0.1);
    expect(sim.state.ended).toBe(true);
    return sim;
  }

  it('is reported in separate parts', () => {
    const sim = finish((s) => {
      s.xenon = 300;
      s.dataDownlinked = 200;
      s.opportunitiesCaptured = 7;
      s.safeMode.count = 2;
    });
    expect(scoreBreakdown(sim.state)).toEqual({
      arrival: 1000,
      onTime: 600,
      xenon: 300 * CONFIG.score.perXenonKg,
      data: 600,
      opportunities: 420,
      safeModes: -300,
      total: 1000 + 600 + 300 * CONFIG.score.perXenonKg + 600 + 420 - 300,
    });
    const outcome = describeOutcome(sim.state);
    expect(outcome).toMatchObject({
      result: 'success',
      reasonId: 'default',
      score: scoreBreakdown(sim.state).total,
      monthsLate: 0,
      xenonLeftKg: 300,
      dataDownlinked: 200,
      opportunitiesCaptured: 7,
      safeModes: 2,
    });
  });

  it('gives the full on-time bonus up to month 70 and 100 less per month after that', () => {
    expect(CONFIG.clock.onTimeMonth).toBe(70);
    for (const [month, bonus] of [
      [60, 600],
      [69.99, 600],
      [71, 500],
      [72.5, 350],
      [75.9, 10],
    ] as const) {
      const sim = finish((s) => {
        s.month = month;
        s.monthIndex = Math.floor(month);
      });
      expect(scoreBreakdown(sim.state).onTime).toBeGreaterThanOrEqual(bonus - 1);
      expect(scoreBreakdown(sim.state).onTime).toBeLessThanOrEqual(bonus);
    }
  });

  it('does not count data that is still on the recorder at the end', () => {
    const sim = finish((s) => {
      s.recorder = 80;
      s.dataDownlinked = 10;
    });
    expect(scoreBreakdown(sim.state).data).toBe(10 * CONFIG.score.perDataUnit);
    expect(describeOutcome(sim.state)).toMatchObject({ dataDownlinked: 10, dataStranded: 80 });
  });

  it('gives no arrival, on-time or xenon points for a failed mission', () => {
    const sim = newSim();
    const s = poke(sim);
    s.dataDownlinked = 50;
    s.opportunitiesCaptured = 2;
    s.month = 75.99;
    s.warmth = 100;
    command(sim, { heaters: 2 });
    run(sim, 0.1);
    expect(sim.state.reason).toBe('late');
    expect(scoreBreakdown(sim.state)).toEqual({
      arrival: 0,
      onTime: 0,
      xenon: 0,
      data: 150,
      opportunities: 120,
      safeModes: 0,
      total: 270,
    });
    expect(describeOutcome(sim.state)).toMatchObject({
      result: 'failure',
      reasonId: 'late',
      medal: null,
    });
  });

  it('is never negative', () => {
    const sim = newSim();
    poke(sim).safeMode.count = 5;
    expect(scoreBreakdown(sim.state).safeModes).toBe(-750);
    expect(scoreBreakdown(sim.state).total).toBe(0);
  });

  it('describes no outcome while the session is running', () => {
    expect(describeOutcome(newSim().state)).toBeNull();
  });

  it('awards medals by score', () => {
    const { bronze, silver, gold } = CONFIG.medals;
    expect(bronze).toBeLessThan(silver);
    expect(silver).toBeLessThan(gold);
    expect(medalFor(bronze - 1)).toBeNull();
    expect(medalFor(bronze)).toBe('bronze');
    expect(medalFor(silver)).toBe('silver');
    expect(medalFor(gold)).toBe('gold');
    expect(medalFor(99999)).toBe('gold');
  });
});

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

describe('input', () => {
  it('applies a changed level and reports it', () => {
    const sim = newSim();
    expect(command(sim, { throttle: 3 })).toContainEqual({
      type: 'setting',
      control: 'throttle',
      value: 3,
      by: 'player',
    });
    expect(command(sim, { heaters: 1 })).toContainEqual({
      type: 'setting',
      control: 'heaters',
      value: 1,
      by: 'player',
    });
    expect(command(sim, { science: true })).toContainEqual({
      type: 'setting',
      control: 'science',
      value: 1,
      by: 'player',
    });
    expect(sim.state).toMatchObject({ throttle: 3, heaters: 1, science: true });
  });

  it('changes nothing when the levels are simply held', () => {
    const sim = newSim();
    command(sim, { throttle: 2, heaters: 1, science: true });
    const events = run(sim, 0.5);
    expect(ofType(events, 'setting')).toHaveLength(0);
    expect(rejections(events)).toEqual([]);
    expect(sim.state).toMatchObject({ throttle: 2, heaters: 1, science: true });
    const input = holdInput(sim.state);
    expect(input).toEqual({
      throttle: 2,
      heaters: 1,
      science: true,
      checkIn: false,
      switchLine: false,
    });
    expect(holdInput(sim.state, input)).toBe(input);
  });

  it('refuses levels outside their range, and changes nothing', () => {
    for (const throttle of [5, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expectRejected(() => {}, { throttle }, 'invalid-input/throttle');
    }
    for (const heaters of [3, -1, 0.5, Number.NaN]) {
      expectRejected(() => {}, { heaters }, 'invalid-input/heaters');
    }
  });

  it('reports a refused level once, not on every step it is held', () => {
    const sim = newSim();
    const input = createInput();
    input.throttle = 9;
    const events: Event[] = [];
    for (let i = 0; i < 50; i++) {
      for (const event of sim.step(input, FIXED_DT)) events.push(event);
    }
    expect(rejections(events)).toEqual(['invalid-input/throttle']);
    input.throttle = Number.NaN;
    for (let i = 0; i < 50; i++) {
      for (const event of sim.step(input, FIXED_DT)) events.push(event);
    }
    expect(rejections(events)).toEqual(['invalid-input/throttle', 'invalid-input/throttle']);
    expect(sim.state.throttle).toBe(0);
  });

  it('ignores a step without time', () => {
    const sim = newSim();
    const before = snapshot(sim);
    const input = createInput();
    input.throttle = 4;
    for (const dt of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(sim.step(input, dt)).toHaveLength(0);
    }
    expect(snapshot(sim)).toEqual(before);
  });

  it('gives the same result for one long step as for many short ones', () => {
    const a = newSim(4);
    const b = newSim(4);
    const input = createInput();
    input.throttle = 4;
    input.science = true;
    a.step(input, FIXED_DT * 600);
    for (let i = 0; i < 600; i++) b.step(input, FIXED_DT);
    expect(a.state.progress).toBeCloseTo(b.state.progress, 12);
    expect(a.state.speed).toBeCloseTo(b.state.speed, 12);
    expect(a.state.xenon).toBeCloseTo(b.state.xenon, 9);
    expect(a.state.recorder).toBeCloseTo(b.state.recorder, 9);
    expect(a.state.month).toBeCloseTo(b.state.month, 9);
  });

  it('hands out the same event array on every call', () => {
    const sim = newSim();
    const first = sim.step(createInput(), FIXED_DT);
    const second = sim.step(createInput(), FIXED_DT);
    expect(second).toBe(first);
  });
});

// ---------------------------------------------------------------------------
// Determinism and state
// ---------------------------------------------------------------------------

describe('determinism', () => {
  /** A fixed, busy sequence of inputs that touches every control. */
  function script(step: number, input: Input): Input {
    input.throttle = step % 900 < 700 ? 4 : 2;
    input.heaters = step % 2000 < 600 ? 0 : 1;
    input.science = step % 1300 < 900;
    input.checkIn = step % 520 === 0 && step > 0;
    input.switchLine = step % 300 === 0;
    return input;
  }

  function play(seed: number, steps: number): { state: unknown; events: string } {
    const sim = newSim(seed);
    const input = createInput();
    const events: string[] = [];
    for (let step = 0; step < steps && !sim.state.ended; step++) {
      for (const event of sim.step(script(step, input), FIXED_DT)) {
        events.push(`${step}:${JSON.stringify(event)}`);
      }
    }
    return { state: snapshot(sim), events: events.join('\n') };
  }

  it('gives identical results for identical seeds and inputs, event for event', () => {
    const first = play(21, 12000);
    const second = play(21, 12000);
    expect(second.events).toBe(first.events);
    expect(second.state).toEqual(first.state);
    expect(first.events.length).toBeGreaterThan(1000);
  });

  it('gives different sessions for different seeds', () => {
    const schedules = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const s = newSim(seed).state;
      schedules.add(JSON.stringify([s.conjunctions, s.storms, s.opportunities]));
    }
    expect(schedules.size).toBeGreaterThan(25);
  });

  it('keeps two simulations that run side by side apart', () => {
    const alone = play(21, 6000);
    const a = newSim(21);
    const b = newSim(99);
    const inputA = createInput();
    const inputB = createInput();
    const events: string[] = [];
    for (let step = 0; step < 6000; step++) {
      for (const event of a.step(script(step, inputA), FIXED_DT)) {
        events.push(`${step}:${JSON.stringify(event)}`);
      }
      inputB.throttle = step % 3;
      inputB.checkIn = step % 77 === 0;
      b.step(inputB, FIXED_DT);
    }
    expect(events.join('\n')).toBe(alone.events);
    expect(snapshot(a)).toEqual(alone.state);
  });

  it('keeps its state as plain data', () => {
    const sim = newSim(8);
    const input = createInput();
    for (let step = 0; step < 9000; step++) {
      input.throttle = 4;
      input.science = true;
      input.heaters = 1;
      input.checkIn = step % 600 === 0;
      input.switchLine = step % 500 === 0;
      sim.step(input, FIXED_DT);
    }
    const check = (value: unknown, path: string): void => {
      if (Array.isArray(value)) {
        value.forEach((item, index) => {
          check(item, `${path}[${index}]`);
        });
      } else if (typeof value === 'object') {
        expect(value, path).not.toBeNull();
        expect(Object.getPrototypeOf(value), path).toBe(Object.prototype);
        for (const [key, item] of Object.entries(value as object)) check(item, `${path}.${key}`);
      } else {
        expect(['number', 'string', 'boolean'], path).toContain(typeof value);
        if (typeof value === 'number') expect(Number.isFinite(value), path).toBe(true);
      }
    };
    check(sim.state, 'state');
    expect(JSON.parse(JSON.stringify(sim.state))).toEqual(sim.state);
  });

  it('is available under the short name Sim as well', () => {
    expect(Sim).toBe(CruiseControlSim);
  });
});

describe('robustness', () => {
  it('stays within its limits and always ends, whatever a player does to the controls', () => {
    const odd = [-1, 0, 1, 2, 3, 4, 5, 2.5, Number.NaN, Number.POSITIVE_INFINITY];
    const reasons = new Set<string>();
    /** What went wrong, if anything (checking with expect() on every step would take too long). */
    const violations: string[] = [];
    for (let seed = 1; seed <= 24; seed++) {
      const rng = createRng(seed).fork('fuzz');
      const sim = newSim(seed, seed % 2 === 0);
      const s = sim.state;
      const input = createInput();
      // Some players of this test fiddle constantly, some rarely.
      const fiddle = rng.pick([0.2, 0.02, 0.004]);
      const within = (name: string, value: number, min: number, max: number): void => {
        if (!(value >= min && value <= max)) violations.push(`seed ${seed}: ${name} = ${value}`);
      };
      let steps = 0;
      let speed = s.speed;
      let month = s.month;
      let eta = etaMonth(s);
      while (!s.ended && steps < 300 / FIXED_DT) {
        if (rng.chance(fiddle)) input.throttle = rng.chance(0.7) ? rng.int(0, 4) : rng.pick(odd);
        if (rng.chance(fiddle)) input.heaters = rng.chance(0.8) ? rng.int(0, 2) : rng.pick(odd);
        if (rng.chance(fiddle)) input.science = rng.chance(0.5);
        input.checkIn = rng.chance(0.004);
        input.switchLine = rng.chance(0.004);
        sim.step(input, FIXED_DT);
        steps += 1;

        within('progress', s.progress, 0, 1);
        within('battery', s.battery, 0, CONFIG.battery.capacity);
        within('warmth', s.warmth, 0, CONFIG.heat.max);
        within('xenon', s.xenon, 0, CONFIG.engine.xenonTankKg);
        within('navFix', s.navFix, 0, 1);
        within('recorder', s.recorder, 0, CONFIG.science.recorderCapacity);
        within('courseError', s.courseError, 0, CONFIG.navigation.courseErrorMax);
        if (!Number.isInteger(s.throttle)) violations.push(`seed ${seed}: throttle ${s.throttle}`);
        within('throttle', s.throttle, 0, MAX_THROTTLE);
        if (!Number.isInteger(s.heaters)) violations.push(`seed ${seed}: heaters ${s.heaters}`);
        within('heaters', s.heaters, 0, MAX_HEATERS);
        // Speed and time only go forwards, and the arrival estimate never gets worse.
        within('speed', s.speed, speed, 10);
        within('month', s.month, month, CONFIG.clock.deadlineMonth + 0.01);
        within('eta', etaMonth(s), 0, eta + 1e-6);
        speed = s.speed;
        month = s.month;
        eta = etaMonth(s);
      }
      if (!s.ended) violations.push(`seed ${seed}: the session did not end`);
      if (describeOutcome(s) === null) violations.push(`seed ${seed}: no outcome`);
      expect(JSON.parse(JSON.stringify(s))).toEqual(s);
      reasons.add(s.reason);
    }
    expect(violations.slice(0, 10)).toEqual([]);
    // The random players meet more than one fate.
    expect(reasons.size).toBeGreaterThan(1);
  });
});

// ---------------------------------------------------------------------------
// Teaching moments and warnings
// ---------------------------------------------------------------------------

describe('teaching moments', () => {
  it('has unique topic ids that belong to this game', () => {
    expect(new Set(TEACH_TOPICS).size).toBe(TEACH_TOPICS.length);
    for (const topic of TEACH_TOPICS) expect(topic.startsWith('cruise-control.')).toBe(true);
  });

  it('raises each topic at most once, at the moment it fits', () => {
    const sim = newSim(2);
    const seen: { topic: string; month: number }[] = [];
    const input = createInput();
    let step = 0;
    while (!sim.state.ended) {
      const s = sim.state;
      input.throttle = s.month < 60 ? 4 : 1;
      input.heaters = s.warmth < 60 ? 2 : s.warmth > 90 ? 0 : s.heaters;
      input.science = true;
      input.checkIn = step % 500 === 499;
      input.switchLine = s.anomaly.status === 'active';
      for (const event of sim.step(input, FIXED_DT)) {
        if (event.type === 'teach') seen.push({ topic: event.topic, month: s.month });
      }
      step += 1;
    }
    const topics = seen.map((item) => item.topic);
    expect(new Set(topics).size).toBe(topics.length);
    for (const topic of topics) expect(TEACH_TOPICS).toContain(topic);

    const monthOf = (topic: string): number =>
      seen.find((item) => item.topic === topic)?.month ?? -1;
    expect(monthOf('cruise-control.thrust')).toBeCloseTo(0, 1);
    expect(monthOf('cruise-control.laser-comm')).toBeCloseTo(1, 1);
    expect(monthOf('cruise-control.first-light')).toBeCloseTo(2, 1);
    expect(monthOf('cruise-control.space-weather')).toBeCloseTo(5, 1);
    expect(monthOf('cruise-control.full-cruise')).toBeCloseTo(7, 1);
    expect(monthOf('cruise-control.pressure-anomaly')).toBeCloseTo(18, 1);
    expect(monthOf('cruise-control.backup-line')).toBeCloseTo(18, 1);
    expect(monthOf('cruise-control.earth-moon')).toBeCloseTo(21, 1);
    expect(monthOf('cruise-control.comet')).toBeCloseTo(23, 1);
    expect(monthOf('cruise-control.flyby-approach')).toBeCloseTo(28, 1);
    expect(monthOf('cruise-control.gravity-assist')).toBeCloseTo(31, 1);
    expect(monthOf('cruise-control.mars-rehearsal')).toBeCloseTo(31, 1);
    expect(monthOf('cruise-control.approach')).toBeCloseTo(67, 1);
    for (const topic of [
      'cruise-control.check-in',
      'cruise-control.conjunction',
      'cruise-control.sunlight',
      'cruise-control.xenon',
      'cruise-control.small-pushes',
      'cruise-control.instrument-checks',
      'cruise-control.solar-storm',
      'cruise-control.throttle-down',
      'cruise-control.keeping-warm',
    ]) {
      expect(monthOf(topic), topic).toBeGreaterThan(0);
    }
    expect(sim.state.taught['cruise-control.thrust']).toBe(true);
  });

  it('explains safe mode and the battery when they first matter', () => {
    const sim = newSim();
    farFromSun(sim);
    const deficit = command(sim, { throttle: 4, heaters: 2, science: true });
    const topics = ofType([...deficit, ...tick(sim)], 'teach').map((event) => event.topic);
    expect(topics).toContain('cruise-control.battery');
    poke(sim).battery = 0.0001;
    expect(ofType(tick(sim), 'teach').map((event) => event.topic)).toContain(
      'cruise-control.safe-mode',
    );
  });
});

describe('warnings', () => {
  it('raises and clears the battery warning with a margin', () => {
    const sim = newSim();
    farFromSun(sim, 0.5);
    poke(sim).battery = CONFIG.warnings.batteryLow - 1;
    expect(ofType(tick(sim), 'warning')).toContainEqual({
      type: 'warning',
      id: 'battery-low',
      active: true,
    });
    // Slightly above the threshold is not enough to clear it.
    poke(sim).battery = CONFIG.warnings.batteryLow + 1;
    expect(ofType(tick(sim), 'warning')).toHaveLength(0);
    expect(sim.state.warnings['battery-low']).toBe(true);
    poke(sim).battery = CONFIG.warnings.batteryLow + CONFIG.warnings.hysteresis + 1;
    expect(ofType(tick(sim), 'warning')).toContainEqual({
      type: 'warning',
      id: 'battery-low',
      active: false,
    });
  });

  it('warns about a stale fix and clears the warning after a check-in', () => {
    const sim = newSim();
    const events = run(
      sim,
      CONFIG.navigation.fixLifetimeMonths * (1 - CONFIG.warnings.navStale) + 0.1,
    );
    expect(ofType(events, 'warning')).toContainEqual({
      type: 'warning',
      id: 'nav-stale',
      active: true,
    });
    command(sim, { checkIn: true });
    const after = run(sim, CONFIG.navigation.checkInMonths + 0.1);
    expect(ofType(after, 'warning')).toContainEqual({
      type: 'warning',
      id: 'nav-stale',
      active: false,
    });
  });
});
