/**
 * ORBIT OPS - tests of the scripted players and of runSession().
 *
 * The balance of the game is measured with these bots (balance.test.ts), so they
 * have to be what they claim to be: repeatable, restricted to what a player can
 * see, and each with its own way of playing.
 */

import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/engine/api';
import { BOT_POLICIES, type BotPolicy, createBot, expertVerdict } from './bots';
import { CONFIG } from './config';
import { actualConditions, evaluatePlan, planFromState } from './plan';
import {
  type ClueId,
  createScenario,
  type GoalId,
  leadingStories,
  maxSessionSeconds,
  type Orbit,
  OrbitOpsSim,
  rulesFor,
  type Scenario,
  STORIES,
  scenarioClue,
} from './sim';
import { hashState, runSession } from './simulate';

const BLOCKS = CONFIG.mission.blockCount;
const NO_CLUES: Record<GoalId, ClueId | null> = {
  maps: null,
  elements: null,
  gravity: null,
  magnetism: null,
};

/** What a bot did in one session of a (possibly hand-made) scenario. */
interface Played {
  sim: OrbitOpsSim;
  /** The orbit chosen for each block, in order. */
  choices: Orbit[];
  /** Game time at which each choice was made. */
  choiceTimes: number[];
  rejected: number;
}

function playBot(policy: BotPolicy, botSeed: number, sim: OrbitOpsSim): Played {
  const bot = createBot(policy, botSeed);
  const played: Played = { sim, choices: [], choiceTimes: [], rejected: 0 };
  let steps = 0;
  while (sim.state.phase !== 'over' && steps < 20000) {
    const input = bot(sim);
    if (input.chooseOrbit !== null) {
      played.choices.push(input.chooseOrbit);
      played.choiceTimes.push(sim.state.time);
    }
    for (const event of sim.step(input, FIXED_DT)) {
      if (event.type === 'rejected') played.rejected += 1;
    }
    steps += 1;
  }
  return played;
}

/** The scenario of a seed without its hidden surprises (a conjunction is forecast, so it stays). */
function withoutSurprises(seed: number): Scenario {
  const scenario = createScenario(seed);
  return { ...scenario, incidents: scenario.incidents.filter((i) => i.kind === 'conjunction') };
}

describe('runSession', () => {
  it('is deterministic: the same arguments give the same summary and hash', () => {
    for (const policy of BOT_POLICIES) {
      const first = runSession(11, policy);
      const second = runSession(11, policy);
      expect(second).toEqual(first);
      expect(first.hash).toMatch(/^[0-9a-f]{8}$/);
    }
    expect(runSession(11, 'casual').hash).not.toBe(runSession(12, 'casual').hash);
    expect(runSession(11, 'casual', { relaxed: true }).hash).not.toBe(
      runSession(11, 'casual').hash,
    );
  });

  it('reports a consistent summary', () => {
    for (const policy of BOT_POLICIES) {
      const s = runSession(21, policy);
      expect(s).toMatchObject({ seed: 21, policy, relaxed: false });
      expect(s.result).not.toBe('unfinished');
      // Every step is FIXED_DT long; only the step that ends the session may stop short.
      expect(s.steps * FIXED_DT - s.seconds).toBeGreaterThanOrEqual(-1e-6);
      expect(s.steps * FIXED_DT - s.seconds).toBeLessThanOrEqual(FIXED_DT + 1e-6);
      expect(s.orbits).toHaveLength(s.blocksPlayed);
      expect(s.orbits[0]).toBe('A');
      expect(s.blocksPlayed + s.blocksLeft).toBe(BLOCKS);
      expect(s.progress).toBeGreaterThanOrEqual(0);
      expect(s.progress).toBeLessThanOrEqual(1);
      expect(s.result === 'success').toBe(s.progress === 1);
      expect(s.reasonId === 'goals-unmet').toBe(s.result === 'failure');
      expect(s.truth).not.toBeNull();
      expect(s.verdictRight).toBe(s.verdict !== null && s.verdict === s.truth);
      expect(s.cluesFound).toBe(Object.values(s.goals).filter((value) => value >= 80).length);
      expect(s.topics[0]).toBe('orbit-a');
      expect(s.topics[s.topics.length - 1]).toBe('stays-in-orbit');
      if (s.result === 'failure') expect(s.medal).toBeNull();
    }
  });

  it('matches a session stepped by hand', () => {
    const summary = runSession(33, 'expert');
    const played = playBot('expert', 33, new OrbitOpsSim(33, { relaxed: false }));
    expect(hashState(played.sim.state)).toBe(summary.hash);
    expect(played.choices.join('')).toBe(summary.orbits);
  });

  it('can be cut short with maxSeconds', () => {
    const cut = runSession(5, 'idle', { maxSeconds: 60 });
    expect(cut.result).toBe('unfinished');
    expect(cut.reasonId).toBeNull();
    expect(cut.truth).toBeNull();
    expect(cut.seconds).toBeLessThanOrEqual(60);
    expect(cut.seconds).toBeGreaterThan(59.9);
  });
});

describe('every bot', () => {
  it('only ever makes choices the rules accept, once per block', () => {
    for (const policy of BOT_POLICIES) {
      for (let seed = 1; seed <= 25; seed++) {
        const s = runSession(seed, policy);
        expect(s.rejected).toBe(0);
        if (policy !== 'idle') expect(s.autoStays).toBe(0);
      }
    }
  });

  it('finishes well inside the session cap', () => {
    for (const policy of BOT_POLICIES) {
      for (let seed = 1; seed <= 25; seed++) {
        const s = runSession(seed, policy, { relaxed: seed % 2 === 0 });
        expect(s.result).not.toBe('unfinished');
        expect(s.seconds).toBeLessThanOrEqual(maxSessionSeconds() + 1e-6);
        expect(s.seconds).toBeLessThanOrEqual(CONFIG.time.capSeconds);
      }
    }
  });

  it('has its own seeded randomness, separate from the session seed', () => {
    const sessions = new Set<string>();
    for (let botSeed = 1; botSeed <= 12; botSeed++) {
      const played = playBot('casual', botSeed, new OrbitOpsSim(7, { relaxed: false }));
      sessions.add(`${played.choices.join('')}@${played.choiceTimes[0]?.toFixed(3)}`);
    }
    // Same puzzle every time, yet different bots play it differently ...
    expect(sessions.size).toBeGreaterThan(6);
    // ... and the same bot seed plays it the same way again.
    const a = playBot('casual', 3, new OrbitOpsSim(7, { relaxed: false }));
    const b = playBot('casual', 3, new OrbitOpsSim(7, { relaxed: false }));
    expect(b.choices).toEqual(a.choices);
    expect(b.choiceTimes).toEqual(a.choiceTimes);
    expect(hashState(b.sim.state)).toBe(hashState(a.sim.state));
  });

  it('reuses one Input object', () => {
    const sim = new OrbitOpsSim(2, { relaxed: false });
    for (const policy of BOT_POLICIES) {
      const bot = createBot(policy, 2);
      const first = bot(sim);
      expect(bot(sim)).toBe(first);
    }
  });
});

describe('idle bot', () => {
  it('never touches anything and never wins', () => {
    const sim = new OrbitOpsSim(4, { relaxed: false });
    const bot = createBot('idle', 4);
    while (sim.state.phase !== 'over') {
      const input = bot(sim);
      expect(input).toEqual({ chooseOrbit: null, chooseVerdict: null });
      sim.step(input, 0.25);
    }
    expect(sim.state.stats.autoStays).toBe(BLOCKS);
    expect(sim.state.blocks.every((b) => b.orbit === 'A' && b.auto)).toBe(true);
    expect(sim.state.verdict).toBeNull();
    expect(sim.state.result).toBe('failure');
    expect(sim.state.time).toBeCloseTo(maxSessionSeconds(), 6);
  });
});

describe('careless bot', () => {
  it('wanders between orbits and guesses the verdict', () => {
    const verdicts = new Set<string>();
    const secondBlocks = new Set<string>();
    let right = 0;
    const seeds = 60;
    for (let seed = 1; seed <= seeds; seed++) {
      const s = runSession(seed, 'careless');
      if (s.verdict) verdicts.add(s.verdict);
      secondBlocks.add(s.orbits[1] as string);
      if (s.verdictRight) right += 1;
    }
    expect(verdicts.size).toBe(STORIES.length);
    // After block 1 only A and B are open; a random player takes either.
    expect([...secondBlocks].sort()).toEqual(['A', 'B']);
    // A random verdict is right about one time in three.
    expect(right / seeds).toBeGreaterThan(0.15);
    expect(right / seeds).toBeLessThan(0.55);
  });
});

describe('casual bot', () => {
  it('is greedy: it works on the lowest goal, which sends it to B and then down to D', () => {
    let secondIsB = 0;
    let reachesD = 0;
    const seeds = 60;
    for (let seed = 1; seed <= seeds; seed++) {
      const s = runSession(seed, 'casual');
      if (s.orbits[1] === 'B') secondIsB += 1;
      if (s.orbits.includes('D')) reachesD += 1;
    }
    // A handful of slips and missed chances aside.
    expect(secondIsB / seeds).toBeGreaterThan(0.75);
    expect(reachesD / seeds).toBeGreaterThan(0.9);
  });

  it('changes orbit far more often than the expert and runs its tank down', () => {
    let casualTransfers = 0;
    let expertTransfers = 0;
    let casualXenon = 0;
    let expertXenon = 0;
    const seeds = 60;
    for (let seed = 1; seed <= seeds; seed++) {
      const casual = runSession(seed, 'casual');
      const expert = runSession(seed, 'expert');
      casualTransfers += casual.transfers;
      expertTransfers += expert.transfers;
      casualXenon += casual.xenonLeft;
      expertXenon += expert.xenonLeft;
    }
    expect(casualTransfers / seeds).toBeGreaterThan(expertTransfers / seeds + 1);
    expect(casualXenon / seeds).toBeLessThan(1.5);
    expect(expertXenon / seeds).toBeGreaterThan(2.5);
  });

  it('takes its time: slower than the expert, but never out of time', () => {
    let casualSeconds = 0;
    let expertSeconds = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const casual = playBot('casual', seed, new OrbitOpsSim(seed, { relaxed: false }));
      const expert = playBot('expert', seed, new OrbitOpsSim(seed, { relaxed: false }));
      casualSeconds += casual.sim.state.time / casual.sim.state.block;
      expertSeconds += expert.sim.state.time / expert.sim.state.block;
      expect(casual.sim.state.stats.autoStays).toBe(0);
    }
    // Seconds per block, averaged over the sessions.
    expect(casualSeconds / 20).toBeGreaterThan(expertSeconds / 20 + 1);
  });
});

describe('expert bot', () => {
  it('follows the best plan when the forecast holds, and scores exactly what the plan promises', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const scenario = withoutSurprises(seed);
      const sim = new OrbitOpsSim(seed, { relaxed: false, scenario });
      const plan = planFromState(sim.state, CONFIG.bots.expert.safetyMargin);
      const played = playBot('expert', seed, sim);
      expect(played.choices).toEqual(plan.orbits);
      expect(sim.state.result).toBe('success');
      expect(sim.state.verdictRight).toBe(true);
      expect(sim.state.score).toBe(plan.score);
    }
  });

  it('plans again after a surprise and does at least as well as sticking to the old plan', () => {
    const rules = rulesFor(false);
    let replanned = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const scenario = createScenario(seed);
      const hidden = scenario.incidents.filter((i) => i.kind !== 'conjunction');
      if (hidden.length !== 1) continue; // exactly one surprise: the comparison below is exact
      const sim = new OrbitOpsSim(seed, { relaxed: false });
      const plan = planFromState(sim.state, CONFIG.bots.expert.safetyMargin);
      const start = {
        block: 0,
        orbit: 'A' as Orbit,
        xenon: rules.xenonTank,
        goals: { maps: 0, elements: 0, gravity: 0, magnetism: 0 },
      };
      const blind = evaluatePlan(rules, start, actualConditions(scenario, false), plan.orbits);
      const played = playBot('expert', seed, sim);
      expect(sim.state.result).toBe('success');
      if (blind.valid && blind.wins) expect(sim.state.score).toBeGreaterThanOrEqual(blind.score);
      if (played.choices.join('') !== plan.orbits.join('')) replanned += 1;
    }
    expect(replanned).toBeGreaterThan(0);
  });

  it('uses only what a player can see: hidden differences do not change its choices', () => {
    const base = createScenario(5);
    const quiet: Scenario = {
      ...base,
      incidents: [],
      truth: 'core',
      oddGoal: 'gravity',
      oddStory: 'mixed',
    };
    // Same forecast, but with a safe mode waiting in block 10 and another truth.
    const loaded: Scenario = {
      ...base,
      incidents: [{ block: 9, kind: 'safe-mode' }],
      truth: 'unmelted',
      oddGoal: 'maps',
      oddStory: 'mixed',
    };
    const a = playBot('expert', 5, new OrbitOpsSim(5, { relaxed: false, scenario: quiet }));
    const b = playBot('expert', 5, new OrbitOpsSim(5, { relaxed: false, scenario: loaded }));
    // Until the surprise is revealed (the choice for block 10 included), both sessions are
    // the same.
    const known = Math.min(10, a.choices.length, b.choices.length);
    expect(known).toBeGreaterThanOrEqual(9);
    expect(b.choices.slice(0, known)).toEqual(a.choices.slice(0, known));
    expect(b.choiceTimes.slice(0, known)).toEqual(a.choiceTimes.slice(0, known));
    // Both end with the right verdict for their own truth.
    expect(a.sim.state.verdict).toBe('core');
    expect(b.sim.state.verdict).toBe('unmelted');
  });

  it('wins every one of the first 40 seeds with the right verdict', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const s = runSession(seed, 'expert');
      expect(s.result).toBe('success');
      expect(s.reasonId).toBe('verdict-right');
      expect(s.cluesFound).toBe(4);
    }
  });
});

describe('verdict rules', () => {
  it('with all four clues, both the expert rule and the simple majority find the truth', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const scenario = createScenario(seed);
      const clues = { ...NO_CLUES };
      for (const goal of ['maps', 'elements', 'gravity', 'magnetism'] as const) {
        clues[goal] = scenarioClue(scenario, goal);
      }
      expect(expertVerdict(clues)).toBe(scenario.truth);
      expect(leadingStories(clues, 'votes')).toEqual([scenario.truth]);
    }
  });

  it('the expert weighs what a clue does not rule out', () => {
    // A strong magnetic field can only mean a core; empty space inside fits a core too.
    const clues = {
      ...NO_CLUES,
      magnetism: 'magnetism.strong',
      gravity: 'gravity.porous',
    } as const;
    // By simple majority this is a tie ...
    expect(leadingStories(clues, 'votes')).toEqual(['core', 'mixed']);
    // ... but the expert knows which of the two findings can mislead.
    expect(expertVerdict(clues)).toBe('core');
    // Layered metal speaks against a jumbled mix; a patchy field does not rule out a core.
    expect(
      expertVerdict({
        ...NO_CLUES,
        maps: 'maps.layered-metal',
        magnetism: 'magnetism.weak-patchy',
      }),
    ).toBe('core');
    // One clue alone: go with what it points to.
    expect(expertVerdict({ ...NO_CLUES, elements: 'elements.unlike-core' })).toBe('unmelted');
    // No clue at all: the leading hypothesis.
    expect(expertVerdict(NO_CLUES)).toBe('core');
    expect(leadingStories(NO_CLUES, 'votes')).toEqual([...STORIES]);
  });
});
