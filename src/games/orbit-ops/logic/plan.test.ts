/**
 * ORBIT OPS - tests of the plan search.
 *
 * The search prunes millions of orbit sequences down to a few thousand
 * situations. These tests check that the pruning never loses the best plan (by
 * comparing with a brute-force search), that a plan predicts its own result, and
 * that planning only ever uses what the player can see.
 */

import { describe, expect, it } from 'vitest';
import { CONFIG } from './config';
import {
  actualConditions,
  bestPlan,
  bestPlanScore,
  evaluatePlan,
  forecastConditions,
  hindsightPlan,
  type PlanStart,
  planFromState,
  planScore,
  searchPlan,
} from './plan';
import {
  type BlockConditions,
  createScenario,
  GOALS,
  type Goals,
  ORBITS,
  type Orbit,
  OrbitOpsSim,
  REAL_MISSION_ORDER,
  type Rules,
  rulesFor,
  type Scenario,
} from './sim';
import { playScript } from './simulate';

const BLOCKS = CONFIG.mission.blockCount;

function startOf(rules: Rules): PlanStart {
  return {
    block: 0,
    orbit: CONFIG.orbits.start,
    xenon: rules.xenonTank,
    goals: { maps: 0, elements: 0, gravity: 0, magnetism: 0 },
  };
}

/** The forecast of a seed as plan conditions. */
function forecastOf(seed: number, relaxed = false): BlockConditions[] {
  return forecastConditions(new OrbitOpsSim(seed, { relaxed }).state);
}

/** The scenario of a seed without its hidden surprises (a conjunction is forecast, so it stays). */
function withoutSurprises(seed: number): Scenario {
  const scenario = createScenario(seed);
  return { ...scenario, incidents: scenario.incidents.filter((i) => i.kind === 'conjunction') };
}

/** Where a list of orbits leads, as the start of a new plan. */
function startAfter(
  rules: Rules,
  conditions: readonly BlockConditions[],
  orbits: readonly Orbit[],
): PlanStart {
  const replay = evaluatePlan(rules, startOf(rules), conditions, orbits);
  expect(replay.valid).toBe(true);
  return {
    block: orbits.length,
    orbit: orbits[orbits.length - 1] as Orbit,
    xenon: replay.xenonLeft,
    goals: replay.goals,
  };
}

/** Tries every orbit sequence for the remaining blocks. Winning comes first, then the score. */
function bruteForce(
  rules: Rules,
  start: PlanStart,
  conditions: readonly BlockConditions[],
): { wins: boolean; score: number } {
  const length = BLOCKS - start.block;
  const sequence: Orbit[] = [];
  let best = { wins: false, score: Number.NEGATIVE_INFINITY };
  const visit = (): void => {
    if (sequence.length === length) {
      const replay = evaluatePlan(rules, start, conditions, sequence);
      if (!replay.valid) return;
      if ((replay.wins && !best.wins) || (replay.wins === best.wins && replay.score > best.score)) {
        best = { wins: replay.wins, score: replay.score };
      }
      return;
    }
    for (const orbit of ORBITS) {
      sequence.push(orbit);
      visit();
      sequence.pop();
    }
  };
  visit();
  return best;
}

describe('searchPlan', () => {
  it('finds exactly what a brute-force search over all orbit sequences finds', () => {
    const rules = rulesFor(false);
    // 4^6 = 4096 sequences from the middle of a session, for a range of seasons.
    for (let seed = 1; seed <= 12; seed++) {
      const conditions = forecastOf(seed);
      const start = startAfter(rules, conditions, REAL_MISSION_ORDER.slice(0, 7));
      const plan = searchPlan(rules, start, conditions);
      const brute = bruteForce(rules, start, conditions);
      expect({ wins: plan.wins, score: plan.score }).toEqual(brute);
    }
    // 4^9 = 262144 sequences from early in a session, surprises included.
    for (const seed of [1, 7]) {
      const conditions = actualConditions(createScenario(seed), false);
      const start = startAfter(rules, conditions, ['A', 'B', 'B', 'B']);
      const plan = searchPlan(rules, start, conditions);
      expect({ wins: plan.wins, score: plan.score }).toEqual(bruteForce(rules, start, conditions));
    }
  });

  it('prefers winning over a higher score', () => {
    // Last block, in orbit A with 3 xenon and elements at 75. Staying keeps the xenon
    // and scores more, but only the long transfer down to D still wins.
    const rules = rulesFor(false);
    const conditions = forecastOf(1);
    const start: PlanStart = {
      block: BLOCKS - 1,
      orbit: 'A',
      xenon: 3,
      goals: { maps: 100, elements: 75, gravity: 100, magnetism: 100 },
    };
    const stay = evaluatePlan(rules, start, conditions, ['A']);
    const dive = evaluatePlan(rules, start, conditions, ['D']);
    expect(stay).toMatchObject({ wins: false, xenonLeft: 3 });
    expect(dive).toMatchObject({ wins: true, xenonLeft: 0 });
    expect(dive.goals.elements).toBe(82); // 26 x 0.25 = 6.5 -> 7
    expect(stay.score).toBeGreaterThan(dive.score);
    const plan = searchPlan(rules, start, conditions);
    expect(plan.orbits).toEqual(['D']);
    expect(plan.wins).toBe(true);
    expect(plan.score).toBe(dive.score);
  });

  it('with a safety margin keeps the weakest goal further above the required level', () => {
    const rules = rulesFor(false);
    for (let seed = 1; seed <= 30; seed++) {
      const conditions = forecastOf(seed);
      const start = startAfter(rules, conditions, REAL_MISSION_ORDER.slice(0, 8));
      const plain = searchPlan(rules, start, conditions, 0);
      const safe = searchPlan(rules, start, conditions, 10);
      const weakest = (g: Goals) => Math.min(g.maps, g.elements, g.gravity, g.magnetism);
      expect(safe.wins).toBe(plain.wins);
      expect(safe.score).toBeLessThanOrEqual(plain.score);
      if (plain.wins) {
        const capped = Math.min(weakest(plain.goals), rules.required + 10);
        expect(weakest(safe.goals)).toBeGreaterThanOrEqual(capped);
      }
    }
  });

  it('returns an empty plan when there is nothing left to decide', () => {
    const rules = rulesFor(false);
    const conditions = forecastOf(1);
    const done = searchPlan(
      rules,
      {
        block: BLOCKS,
        orbit: 'B',
        xenon: 2,
        goals: { maps: 90, elements: 85, gravity: 100, magnetism: 100 },
      },
      conditions,
    );
    expect(done).toMatchObject({
      startBlock: BLOCKS,
      orbits: [],
      wins: true,
      xenonLeft: 2,
      blocksLeft: 0,
    });
    expect(done.score).toBe(planScore(rules, done.goals, 2, 0));

    const complete = searchPlan(
      rules,
      {
        block: 9,
        orbit: 'C',
        xenon: 3,
        goals: { maps: 100, elements: 100, gravity: 100, magnetism: 100 },
      },
      conditions,
    );
    expect(complete).toMatchObject({ orbits: [], wins: true, blocksLeft: 4 });
  });
});

describe('plans and the rules agree', () => {
  it('a plan predicts its own result', () => {
    for (const relaxed of [false, true]) {
      const rules = rulesFor(relaxed);
      for (let seed = 1; seed <= 40; seed++) {
        const plan = bestPlan(seed, { relaxed });
        const replay = evaluatePlan(rules, startOf(rules), forecastOf(seed, relaxed), plan.orbits);
        expect(replay.valid).toBe(true);
        expect(replay).toMatchObject({
          wins: plan.wins,
          score: plan.score,
          goals: plan.goals,
          xenonLeft: plan.xenonLeft,
          blocksLeft: plan.blocksLeft,
        });
        expect(plan.orbits.length + plan.blocksLeft).toBe(BLOCKS);
        expect(bestPlanScore(seed, { relaxed })).toBe(plan.score);
      }
    }
  });

  it('played through the real rules, a plan ends exactly as predicted when nothing unexpected happens', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const scenario = withoutSurprises(seed);
      const sim = new OrbitOpsSim(seed, { relaxed: false, scenario });
      const plan = planFromState(sim.state);
      const script = playScript(sim, plan.orbits, scenario.truth);
      expect(script.completed).toBe(true);
      expect(sim.state.goals).toEqual(plan.goals);
      expect(sim.state.xenon).toBe(plan.xenonLeft);
      expect(sim.state.blocksLeft).toBe(plan.blocksLeft);
      expect(sim.state.score).toBe(plan.score);
      expect(sim.state.result === 'success').toBe(plan.wins);
    }
  });

  it('can plan from the middle of a session', () => {
    const scenario = withoutSurprises(4);
    const sim = new OrbitOpsSim(4, { relaxed: false, scenario });
    // A clumsy start: two blocks in orbit A before moving on.
    const input = { chooseOrbit: null as Orbit | null, chooseVerdict: null };
    const opening: Orbit[] = ['A', 'A', 'B', 'B'];
    while (sim.state.block < opening.length) {
      input.chooseOrbit =
        sim.state.phase === 'decision' ? (opening[sim.state.block] as Orbit) : null;
      sim.step(input, 0.5);
    }
    expect(sim.state.phase).toBe('decision');
    const plan = planFromState(sim.state);
    expect(plan.startBlock).toBe(4);
    expect(plan.wins).toBe(true);

    const script = playScript(sim, [...opening, ...plan.orbits], scenario.truth);
    expect(script.completed).toBe(true);
    expect(sim.state.goals).toEqual(plan.goals);
    expect(sim.state.score).toBe(plan.score);
  });

  it('while a block is playing, plans from the block after it', () => {
    const scenario = withoutSurprises(6);
    const sim = new OrbitOpsSim(6, { relaxed: false, scenario });
    const input = { chooseOrbit: 'A' as Orbit | null, chooseVerdict: null };
    sim.step(input, 1);
    expect(sim.state.phase).toBe('busy');
    const early = planFromState(sim.state);
    input.chooseOrbit = null;
    while (sim.state.phase === 'busy') sim.step(input, 0.5);
    expect(early.startBlock).toBe(1);
    expect(early).toEqual(planFromState(sim.state));
  });

  it('evaluatePlan reports the choice the rules would refuse', () => {
    const rules = rulesFor(false);
    const conditions = forecastOf(1);
    expect(evaluatePlan(rules, startOf(rules), conditions, ['B'])).toMatchObject({
      valid: false,
      rejectedAt: 0,
      reason: 'orbit-locked',
      blocksPlayed: 0,
    });
    expect(evaluatePlan(rules, startOf(rules), conditions, ['A', 'B', 'D'])).toMatchObject({
      valid: false,
      rejectedAt: 2,
      reason: 'orbit-locked',
      blocksPlayed: 2,
    });
    const lowTank = { ...startOf(rules), xenon: 2 };
    expect(evaluatePlan(rules, lowTank, conditions, ['A', 'B', 'B', 'D'])).toMatchObject({
      valid: false,
      rejectedAt: 3,
      reason: 'no-xenon',
    });
    expect(evaluatePlan(rules, startOf(rules), conditions, REAL_MISSION_ORDER)).toMatchObject({
      valid: true,
      rejectedAt: -1,
      reason: null,
      blocksPlayed: BLOCKS,
      wins: true,
    });
  });
});

describe('best plans', () => {
  it('are never worse than the real mission order, which wins every season by the forecast', () => {
    const rules = rulesFor(false);
    for (let seed = 1; seed <= 60; seed++) {
      const real = evaluatePlan(rules, startOf(rules), forecastOf(seed), REAL_MISSION_ORDER);
      expect(real.valid).toBe(true);
      expect(real.wins).toBe(true);
      expect(bestPlanScore(seed)).toBeGreaterThanOrEqual(real.score);
    }
  });

  it('use the dark season for the low orbit and the bright seasons for the cameras', () => {
    // In the reference season the best plan is the real mission's pattern: map from B
    // while it is bright, go down to D in the dark, come back up when the light returns.
    const plan = bestPlan(1);
    const phases = plan.orbits.join('').replace(/(.)\1+/g, '$1');
    expect(phases.startsWith('ABD')).toBe(true);
    expect(plan.wins).toBe(true);
    const sunlight = CONFIG.sunlight.example;
    plan.orbits.forEach((orbit, block) => {
      // Never in the low orbit D while the light is good, never mapping from B in the dark.
      if (orbit === 'D') expect(sunlight[block]).toBeLessThanOrEqual(0.4);
      if (orbit === 'B') expect(sunlight[block]).toBeGreaterThanOrEqual(0.4);
    });
  });

  it('plan around a forecast conjunction but cannot see surprises', () => {
    const base = createScenario(1);
    const quiet: Scenario = { ...base, incidents: [] };
    const conjunction: Scenario = { ...base, incidents: [{ block: 8, kind: 'conjunction' }] };
    const safeMode: Scenario = {
      ...base,
      incidents: [{ block: 8, kind: 'safe-mode' }],
      truth: 'unmelted',
      oddGoal: 'maps',
      oddStory: 'mixed',
    };

    const plan = (scenario: Scenario) =>
      planFromState(new OrbitOpsSim(1, { relaxed: false, scenario }).state);
    // A hidden safe mode (and a different hidden truth) changes nothing in the plan ...
    expect(plan(safeMode)).toEqual(plan(quiet));
    // ... while a forecast conjunction is taken into account.
    expect(plan(conjunction).score).toBeLessThanOrEqual(plan(quiet).score);
    expect(
      forecastConditions(new OrbitOpsSim(1, { relaxed: false, scenario: conjunction }).state)[8],
    ).toMatchObject({ gravityFactor: 0 });
    // Hindsight knows the safe mode and expects less than the forecast plan promises.
    expect(hindsightPlan(safeMode).score).toBeLessThanOrEqual(plan(safeMode).score);
  });

  it('actualConditions applies every kind of incident', () => {
    const scenario: Scenario = {
      ...createScenario(1),
      incidents: [
        { block: 3, kind: 'haze' },
        { block: 4, kind: 'safe-mode' },
        { block: 5, kind: 'conjunction' },
        { block: 6, kind: 'clear-view' },
        { block: 7, kind: 'discovery' },
      ],
    };
    const c = actualConditions(scenario, false);
    expect(c[2]).toEqual({ sunlight: 0.7, scienceFactor: 1, gravityFactor: 1, mapsBonus: 0 });
    expect(c[3]).toEqual({ sunlight: 0.25, scienceFactor: 1, gravityFactor: 1, mapsBonus: 0 });
    expect(c[4]).toEqual({ sunlight: 0.2, scienceFactor: 0.5, gravityFactor: 1, mapsBonus: 0 });
    expect(c[5]).toEqual({ sunlight: 0.15, scienceFactor: 1, gravityFactor: 0, mapsBonus: 0 });
    expect(c[6]).toEqual({ sunlight: 0.35, scienceFactor: 1, gravityFactor: 1, mapsBonus: 0 });
    expect(c[7]).toEqual({ sunlight: 0.4, scienceFactor: 1, gravityFactor: 1, mapsBonus: 6 });
    expect(actualConditions(scenario, true)[4]?.scienceFactor).toBe(CONFIG.relaxed.safeModeFactor);
  });

  it('what the rules play is what actualConditions describes', () => {
    // The planner's picture of a block and the simulation's must be the same thing.
    for (let seed = 1; seed <= 25; seed++) {
      const scenario = createScenario(seed);
      const rules = rulesFor(false);
      const sim = new OrbitOpsSim(seed, { relaxed: false });
      const script = playScript(sim, REAL_MISSION_ORDER, scenario.truth);
      const replay = evaluatePlan(
        rules,
        startOf(rules),
        actualConditions(scenario, false),
        REAL_MISSION_ORDER,
      );
      expect(script.completed).toBe(replay.valid);
      if (!replay.valid) continue;
      for (const goal of GOALS) expect(sim.state.goals[goal]).toBe(replay.goals[goal]);
      expect(sim.state.score).toBe(replay.score);
    }
  });
});
