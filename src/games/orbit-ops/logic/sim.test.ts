/**
 * ORBIT OPS - rules tests.
 *
 * One group per rule of the design document. Most tests play a hand-made scenario
 * (full sunlight, no surprises unless the test adds one) so that every expected
 * number can be worked out from the yield table in config.ts.
 */

import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/engine/api';
import { createBot } from './bots';
import { CONFIG } from './config';
import { actualConditions, evaluatePlan, forecastConditions } from './plan';
import {
  blockCalendar,
  CLUE_ALSO_FITS,
  CLUES,
  choiceProblem,
  clueFit,
  clueStory,
  createInput,
  createScenario,
  decisionLimit,
  describeOutcome,
  type Event,
  GOALS,
  type GoalId,
  gainOf,
  INCIDENT_KINDS,
  type Incident,
  type IncidentKind,
  type Input,
  maxSessionSeconds,
  medalFor,
  ORBITS,
  type Orbit,
  OrbitOpsSim,
  oddClueOptions,
  orbitSteps,
  previewBlock,
  progressOf,
  REAL_MISSION_ORDER,
  REASON_IDS,
  REJECT_REASONS,
  rulesFor,
  type Scenario,
  STORIES,
  type Story,
  scenarioClue,
  scienceTime,
  scoreParts,
  TEACH_TOPICS,
  tallyClues,
  verdictLimit,
  WARNING_KINDS,
} from './sim';
import { hashState, playScript, runSession } from './simulate';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const BLOCKS = CONFIG.mission.blockCount;
const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1);
const BLOCK_STEPS = Math.round(CONFIG.time.blockSeconds / FIXED_DT);

/** A scenario with full sunlight and no incidents, unless `changes` says otherwise. */
function scenario(changes: Partial<Scenario> = {}): Scenario {
  return {
    seed: 0,
    sunlight: Array.from({ length: BLOCKS }, () => 1),
    incidents: [],
    truth: 'core',
    oddGoal: 'maps',
    oddStory: 'mixed',
    ...changes,
  };
}

function newSim(changes: Partial<Scenario> = {}, relaxed = false): OrbitOpsSim {
  return new OrbitOpsSim(0, { relaxed, scenario: scenario(changes) });
}

/** One step with the given actions; returns a copy of the events (the array is reused). */
function act(sim: OrbitOpsSim, actions: Partial<Input> = {}, dt = FIXED_DT): Event[] {
  return [...sim.step({ ...createInput(), ...actions }, dt)];
}

/** Steps until the playing block is over; returns all events. */
function finishBlock(sim: OrbitOpsSim): Event[] {
  const events: Event[] = [];
  for (let i = 0; i < 2 * BLOCK_STEPS && sim.state.phase === 'busy'; i++) {
    events.push(...act(sim));
  }
  return events;
}

/** Chooses `orbit` and plays the block to its end; returns all events. */
function playBlock(sim: OrbitOpsSim, orbit: Orbit): Event[] {
  return [...act(sim, { chooseOrbit: orbit }), ...finishBlock(sim)];
}

/** Plays one block per letter, e.g. play(sim, 'ABBD'). */
function play(sim: OrbitOpsSim, orbits: string): Event[] {
  const events: Event[] = [];
  for (const orbit of orbits) events.push(...playBlock(sim, orbit as Orbit));
  return events;
}

function ofType<T extends Event['type']>(events: Event[], type: T): Extract<Event, { type: T }>[] {
  return events.filter((e): e is Extract<Event, { type: T }> => e.type === type);
}

function rejections(events: Event[]): string[] {
  return ofType(events, 'rejected').map((e) => e.reason);
}

function goalsOf(sim: OrbitOpsSim): number[] {
  return GOALS.map((goal) => sim.state.goals[goal]);
}

// Three plans for the full-sunlight scenario, worked out by hand from the yield table:
/** The real mission's order: wins after all 13 blocks with goals 100/98/100/100 and 3 xenon left. */
const REAL = 'ABBDDDDCCBBBB';
/** Brings every goal to 100 in 10 blocks, with 4 xenon left. */
const FAST = 'ABBDDDDDCC';
/** One block too few in orbit D: ends with elements at 76. */
const SHORT = 'ABBDDDCCCBBBB';

// ---------------------------------------------------------------------------
// The seeded scenario
// ---------------------------------------------------------------------------

describe('scenario: sunlight forecast', () => {
  it('seed 1 plays the reference season exactly', () => {
    expect(createScenario(1).sunlight).toEqual([...CONFIG.sunlight.example]);
    expect(
      new OrbitOpsSim(1, { relaxed: false }).state.blocks.map((b) => b.sunlightForecast),
    ).toEqual([1.0, 0.9, 0.7, 0.4, 0.2, 0.15, 0.2, 0.4, 0.6, 0.8, 1.0, 1.0, 1.0]);
  });

  it('every seed has 13 values in 0..1 in steps of 0.05: bright start, dark middle, bright end', () => {
    for (const seed of SEEDS) {
      const { sunlight } = createScenario(seed);
      expect(sunlight).toHaveLength(BLOCKS);
      for (const value of sunlight) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
        expect(Math.abs(value * 20 - Math.round(value * 20))).toBeLessThan(1e-9);
      }
      const darkest = Math.min(...sunlight);
      const darkestAt = sunlight.indexOf(darkest);
      expect(sunlight[0]).toBeGreaterThanOrEqual(0.7);
      expect(sunlight[BLOCKS - 1]).toBeGreaterThanOrEqual(0.9);
      expect(darkest).toBeLessThanOrEqual(CONFIG.sunlight.floorMax);
      expect(darkestAt).toBeGreaterThanOrEqual(3);
      expect(darkestAt).toBeLessThanOrEqual(8);
      // The season is one dip: light only falls before the darkest block and only rises after it.
      for (let b = 1; b < BLOCKS; b++) {
        const change = (sunlight[b] as number) - (sunlight[b - 1] as number);
        if (b <= darkestAt) expect(change).toBeLessThanOrEqual(1e-9);
        else expect(change).toBeGreaterThanOrEqual(-1e-9);
      }
    }
  });

  it('seeds vary the depth, length and position of the dark season', () => {
    const depths = new Set<number>();
    const positions = new Set<number>();
    const lengths = new Set<number>();
    for (const seed of SEEDS) {
      const { sunlight } = createScenario(seed);
      const darkest = Math.min(...sunlight);
      depths.add(darkest);
      positions.add(sunlight.indexOf(darkest));
      lengths.add(sunlight.filter((v) => v < CONFIG.sunlight.darkBelow).length);
    }
    expect(depths.size).toBeGreaterThanOrEqual(5);
    expect(positions.size).toBeGreaterThanOrEqual(3);
    expect(lengths.size).toBeGreaterThanOrEqual(3);
  });
});

describe('scenario: incidents', () => {
  it('two or three per session, different kinds, different blocks, never in block 1', () => {
    const counts = new Set<number>();
    const kindsSeen = new Set<IncidentKind>();
    for (const seed of SEEDS) {
      const { incidents } = createScenario(seed);
      counts.add(incidents.length);
      expect(incidents.length).toBeGreaterThanOrEqual(CONFIG.incidents.countMin);
      expect(incidents.length).toBeLessThanOrEqual(CONFIG.incidents.countMax);
      expect(new Set(incidents.map((i) => i.kind)).size).toBe(incidents.length);
      expect(new Set(incidents.map((i) => i.block)).size).toBe(incidents.length);
      for (const incident of incidents) {
        kindsSeen.add(incident.kind);
        expect(incident.block).toBeGreaterThanOrEqual(1);
        expect(incident.block).toBeLessThan(BLOCKS);
      }
      expect(incidents.map((i) => i.block)).toEqual(
        incidents.map((i) => i.block).sort((a, b) => a - b),
      );
    }
    expect([...counts].sort()).toEqual([2, 3]);
    expect(kindsSeen.size).toBe(INCIDENT_KINDS.length);
  });

  it('incidents that cost science stay out of the opening blocks', () => {
    for (const seed of SEEDS) {
      for (const incident of createScenario(seed).incidents) {
        if (incident.kind === 'safe-mode' || incident.kind === 'conjunction') {
          expect(incident.block).toBeGreaterThanOrEqual(CONFIG.incidents.firstLossBlock - 1);
        }
      }
    }
  });

  it('haze and clear view only happen where the forecast leaves room for them', () => {
    const shift = CONFIG.incidents.sunlightShift;
    for (const seed of SEEDS) {
      const { incidents, sunlight } = createScenario(seed);
      for (const incident of incidents) {
        const forecast = sunlight[incident.block] as number;
        if (incident.kind === 'haze') expect(forecast).toBeGreaterThanOrEqual(shift - 1e-9);
        if (incident.kind === 'clear-view') expect(forecast).toBeLessThanOrEqual(1 - shift + 1e-9);
      }
    }
  });
});

describe('scenario: truth and clues', () => {
  it('each of the three stories is the truth for a fair share of seeds', () => {
    const count: Record<Story, number> = { core: 0, unmelted: 0, mixed: 0 };
    for (const seed of SEEDS) count[createScenario(seed).truth] += 1;
    for (const story of STORIES) expect(count[story]).toBeGreaterThan(SEEDS.length * 0.2);
  });

  it('exactly one clue per session is ambiguous: it points elsewhere but still fits the truth', () => {
    for (const seed of SEEDS) {
      const s = createScenario(seed);
      expect(s.oddStory).not.toBe(s.truth);
      let odd = 0;
      for (const goal of GOALS) {
        const clue = scenarioClue(s, goal);
        // Every clue is consistent with the truth ...
        expect(clueFit(clue, s.truth)).toBeGreaterThan(0);
        // ... and all but one point straight at it.
        if (clueStory(clue) !== s.truth) {
          odd += 1;
          expect(goal).toBe(s.oddGoal);
          expect(clueStory(clue)).toBe(s.oddStory);
          expect(CLUE_ALSO_FITS[clue]).toContain(s.truth);
        }
      }
      expect(odd).toBe(1);
    }
  });

  it('a verdict is safe once it follows the majority of at least three clues', () => {
    const none = { maps: null, elements: null, gravity: null, magnetism: null };
    for (const seed of SEEDS) {
      const s = createScenario(seed);
      const all = { ...none } as Record<GoalId, ReturnType<typeof scenarioClue> | null>;
      for (const goal of GOALS) all[goal] = scenarioClue(s, goal);
      // All four clues, and every choice of three: the truth has the most votes.
      const subsets = [all, ...GOALS.map((left) => ({ ...all, [left]: null }))];
      for (const clues of subsets) {
        const votes = tallyClues(clues, 'votes');
        for (const story of STORIES) {
          if (story !== s.truth) expect(votes[s.truth]).toBeGreaterThan(votes[story]);
        }
      }
      // One clue alone is not safe: the odd one points at the wrong story.
      const oddOnly = { ...none, [s.oddGoal]: scenarioClue(s, s.oddGoal) };
      expect(tallyClues(oddOnly, 'votes')[s.truth]).toBe(0);
      expect(tallyClues(oddOnly, 'votes')[s.oddStory]).toBe(1);
    }
  });

  it('the clue tables are consistent', () => {
    const ids = new Set<string>();
    for (const goal of GOALS) {
      for (const story of STORIES) {
        const clue = CLUES[goal][story];
        ids.add(clue);
        expect(clue.startsWith(`${goal}.`)).toBe(true);
        expect(clueStory(clue)).toBe(story);
        expect(clueFit(clue, story)).toBe(1);
        expect(CLUE_ALSO_FITS[clue]).not.toContain(story);
      }
    }
    expect(ids.size).toBe(12);
    // Every truth leaves a choice of odd clues.
    for (const truth of STORIES) expect(oddClueOptions(truth).length).toBeGreaterThanOrEqual(3);
    // A strong leftover magnetic field is the mission's key test for a core: it never misleads.
    expect(CLUE_ALSO_FITS['magnetism.strong']).toEqual([]);
  });

  it('the same seed always gives the same scenario; other seeds give other scenarios', () => {
    expect(createScenario(77)).toEqual(createScenario(77));
    const distinct = new Set(
      SEEDS.map((seed) => JSON.stringify({ ...createScenario(seed), seed: 0 })),
    );
    expect(distinct.size).toBeGreaterThan(SEEDS.length * 0.95);
  });
});

// ---------------------------------------------------------------------------
// Start, orbits, transfers, safety gate
// ---------------------------------------------------------------------------

describe('start of a session', () => {
  it('starts in orbit A at block 1 with a full tank and nothing achieved', () => {
    const { state } = new OrbitOpsSim(5, { relaxed: false });
    expect(state.phase).toBe('decision');
    expect(state.block).toBe(0);
    expect(state.orbit).toBe('A');
    expect(state.xenon).toBe(CONFIG.xenon.tank);
    expect(state.goals).toEqual({ maps: 0, elements: 0, gravity: 0, magnetism: 0 });
    expect(state.progress).toBe(0);
    expect(state.score).toBe(0);
    expect(state.blocks).toHaveLength(13);
    expect(state.unlocked).toEqual({ A: true, B: false, C: false, D: false });
  });

  it('shows the forecast and a conjunction from the start, but no surprise and no truth', () => {
    const incidents: Incident[] = [
      { block: 4, kind: 'safe-mode' },
      { block: 6, kind: 'conjunction' },
      { block: 8, kind: 'haze' },
    ];
    const { state } = newSim({ incidents, truth: 'mixed', oddGoal: 'gravity', oddStory: 'core' });
    expect(state.blocks.map((b) => b.conjunction)).toEqual(
      Array.from({ length: BLOCKS }, (_, b) => b === 6),
    );
    expect(state.blocks.every((b) => b.incident === 'none')).toBe(true);
    expect(state.blocks.every((b) => b.sunlight === b.sunlightForecast)).toBe(true);
    expect(state.truth).toBeNull();
    expect(state.oddGoal).toBeNull();
    const visible = JSON.stringify(state);
    expect(visible).not.toContain('safe-mode');
    expect(visible).not.toContain('haze');
    expect(visible).not.toContain('mixed');
  });

  it('uses the real orbit heights and the real mission calendar', () => {
    expect(CONFIG.orbits.altitudeKm).toEqual({ A: 709, B: 303, C: 190, D: 75 });
    const heights = ORBITS.map((orbit) => CONFIG.orbits.altitudeKm[orbit]);
    expect(heights).toEqual([...heights].sort((a, b) => b - a));
    expect(BLOCKS * CONFIG.mission.monthsPerBlock).toBe(CONFIG.mission.primeMissionMonths);
    expect(blockCalendar(0)).toEqual({
      startYear: 2029,
      startMonth: 8,
      endYear: 2029,
      endMonth: 9,
    });
    expect(blockCalendar(2)).toEqual({
      startYear: 2029,
      startMonth: 12,
      endYear: 2030,
      endMonth: 1,
    });
    expect(blockCalendar(12)).toEqual({
      startYear: 2031,
      startMonth: 8,
      endYear: 2031,
      endMonth: 9,
    });
  });
});

describe('transfers', () => {
  it('neighbouring orbits are one step apart', () => {
    expect(orbitSteps('A', 'A')).toBe(0);
    expect(orbitSteps('A', 'B')).toBe(1);
    expect(orbitSteps('B', 'D')).toBe(2);
    expect(orbitSteps('D', 'A')).toBe(3);
    expect(scienceTime(0)).toBe(1);
    expect(scienceTime(1)).toBe(0.75);
    expect(scienceTime(2)).toBe(0.5);
    expect(scienceTime(3)).toBe(0.25);
  });

  it('cost 1 xenon and a quarter of the block per step', () => {
    const sim = newSim();
    play(sim, 'A'); // gravity 8: B unlocks
    expect(sim.state.xenon).toBe(8);

    const oneStep = playBlock(sim, 'B');
    expect(sim.state.xenon).toBe(7);
    expect(ofType(oneStep, 'block-started')[0]).toMatchObject({
      from: 'A',
      orbit: 'B',
      steps: 1,
      xenonSpent: 1,
      xenonLeft: 7,
    });
    // 30 x 0.75 = 22.5 -> 23 maps, 14 x 0.75 = 10.5 -> 11 gravity, 12 x 0.75 = 9 magnetism
    expect(ofType(oneStep, 'block-finished')[0]).toMatchObject({
      maps: 23,
      elements: 0,
      gravity: 11,
      magnetism: 9,
    });

    play(sim, 'B'); // gravity 33: C and D unlock
    const twoSteps = playBlock(sim, 'D');
    expect(sim.state.xenon).toBe(5);
    // 26 x 0.5 = 13 elements, 6 x 0.5 = 3 gravity and magnetism, 2 x 0.5 = 1 maps
    expect(ofType(twoSteps, 'block-finished')[0]).toMatchObject({
      maps: 1,
      elements: 13,
      gravity: 3,
      magnetism: 3,
    });

    const threeSteps = playBlock(sim, 'A');
    expect(sim.state.xenon).toBe(2);
    // 8 x 0.25 = 2 gravity, 6 x 0.25 = 1.5 -> 2 magnetism; maps are already past orbit A's cap
    expect(ofType(threeSteps, 'block-finished')[0]).toMatchObject({
      maps: 0,
      elements: 0,
      gravity: 2,
      magnetism: 2,
    });
    expect(sim.state.stats).toMatchObject({ transfers: 3, xenonUsed: 6 });
  });

  it("rejects a transfer the tank cannot pay for with 'no-xenon' and changes nothing", () => {
    const sim = newSim();
    const twin = newSim();
    play(sim, 'ABBDA');
    play(twin, 'ABBDA');
    expect(sim.state.xenon).toBe(2);

    const events = act(sim, { chooseOrbit: 'D' }); // 3 steps, 2 units left
    act(twin);
    expect(rejections(events)).toEqual(['no-xenon']);
    expect(sim.state.phase).toBe('decision');
    // Apart from the refusal, the step did exactly what a step without input does.
    expect(sim.state).toEqual(twin.state);

    expect(rejections(act(sim, { chooseOrbit: 'C' }))).toEqual([]); // 2 steps: affordable
    expect(sim.state.xenon).toBe(0);
    finishBlock(sim);
    expect(rejections(act(sim, { chooseOrbit: 'B' }))).toEqual(['no-xenon']);
    // Staying never needs xenon.
    expect(rejections(act(sim, { chooseOrbit: 'C' }))).toEqual([]);
  });

  it('a transfer of more steps than allowed cannot happen', () => {
    const sim = newSim();
    const rules = { ...rulesFor(false), maxSteps: 2, gate: { A: 0, B: 0, C: 0, D: 0 } };
    expect(choiceProblem(rules, sim.state, 'D')).toBe('too-far');
    expect(choiceProblem(rules, sim.state, 'C')).toBeNull();
  });

  it('warns when xenon runs low and when it is gone', () => {
    const sim = newSim();
    const events = play(sim, 'ABBDAC');
    const warnings = ofType(events, 'warning').map((e) => e.kind);
    expect(warnings.filter((k) => k === 'xenon-low')).toHaveLength(1);
    expect(warnings.filter((k) => k === 'xenon-empty')).toHaveLength(1);
    expect(warnings.indexOf('xenon-low')).toBeLessThan(warnings.indexOf('xenon-empty'));
  });
});

describe('safety gate', () => {
  it('B needs gravity 8; C and D need gravity 30', () => {
    expect(CONFIG.orbits.gravityGate).toEqual({ A: 0, B: 8, C: 30, D: 30 });
    const sim = newSim();
    const twin = newSim();
    for (const orbit of ['B', 'C', 'D'] as const) {
      const events = act(sim, { chooseOrbit: orbit });
      act(twin);
      expect(rejections(events)).toEqual(['orbit-locked']);
      expect(sim.state).toEqual(twin.state);
    }

    const first = play(sim, 'A');
    expect(sim.state.goals.gravity).toBe(8);
    expect(ofType(first, 'orbit-unlocked').map((e) => e.orbit)).toEqual(['B']);
    expect(rejections(act(sim, { chooseOrbit: 'C' }))).toEqual(['orbit-locked']);
    expect(rejections(act(sim, { chooseOrbit: 'D' }))).toEqual(['orbit-locked']);

    play(sim, 'B');
    expect(sim.state.goals.gravity).toBe(19);
    expect(rejections(act(sim, { chooseOrbit: 'D' }))).toEqual(['orbit-locked']);

    const third = play(sim, 'B');
    expect(sim.state.goals.gravity).toBe(33);
    expect(ofType(third, 'orbit-unlocked').map((e) => e.orbit)).toEqual(['C', 'D']);
    expect(sim.state.unlocked).toEqual({ A: true, B: true, C: true, D: true });
    expect(rejections(act(sim, { chooseOrbit: 'D' }))).toEqual([]);
  });

  it('is checked before the xenon: a locked orbit is reported as locked', () => {
    const sim = newSim();
    const rules = { ...rulesFor(false), xenonPerStep: 9 };
    expect(choiceProblem(rules, sim.state, 'B')).toBe('orbit-locked');
  });
});

// ---------------------------------------------------------------------------
// Science yields
// ---------------------------------------------------------------------------

describe('science yields', () => {
  it('a full block in full sunlight gains exactly the yield table', () => {
    const rules = rulesFor(false);
    for (const goal of GOALS) {
      for (const orbit of ORBITS) {
        expect(gainOf(rules, goal, orbit, 0, 1, 1, 1, 0)).toBe(CONFIG.yields[goal][orbit]);
      }
    }
    const sim = newSim();
    expect(ofType(play(sim, 'A'), 'block-finished')[0]).toMatchObject({
      maps: 12,
      elements: 0,
      gravity: 8,
      magnetism: 6,
    });
    play(sim, 'B');
    expect(ofType(play(sim, 'B'), 'block-finished')[0]).toMatchObject({
      maps: 30,
      elements: 0,
      gravity: 14,
      magnetism: 12,
    });
    play(sim, 'C');
    expect(ofType(play(sim, 'C'), 'block-finished')[0]).toMatchObject({
      maps: 16,
      elements: 4,
      gravity: 30,
      magnetism: 28,
    });
    play(sim, 'D');
    expect(ofType(play(sim, 'D'), 'block-finished')[0]).toMatchObject({
      maps: 2,
      elements: 26,
      gravity: 6,
      magnetism: 6,
    });
  });

  it('each orbit is the best place for a different goal: lower is not always better', () => {
    const y = CONFIG.yields;
    const best = (goal: GoalId): Orbit =>
      [...ORBITS].sort((a, b) => y[goal][b] - y[goal][a])[0] as Orbit;
    expect(best('maps')).toBe('B');
    expect(best('elements')).toBe('D');
    expect(best('gravity')).toBe('C');
    expect(best('magnetism')).toBe('C');
    // The spectrometer only works well very close.
    expect(y.elements.A).toBe(0);
    expect(y.elements.B).toBe(0);
    expect(y.elements.C).toBeLessThan(y.elements.D / 4);
  });

  it('maps are multiplied by the sunlight of the block; the other goals are not', () => {
    const sunlight = [1, 0.5, 0.2, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1];
    const sim = newSim({ sunlight });
    play(sim, 'A');
    // 30 x 0.5 x 0.75 = 11.25 -> 11
    expect(ofType(play(sim, 'B'), 'block-finished')[0]).toMatchObject({
      maps: 11,
      gravity: 11,
      magnetism: 9,
    });
    // 30 x 0.2 = 6
    expect(ofType(play(sim, 'B'), 'block-finished')[0]).toMatchObject({
      maps: 6,
      gravity: 14,
      magnetism: 12,
    });
    // no light, no maps
    expect(ofType(play(sim, 'B'), 'block-finished')[0]).toMatchObject({
      maps: 0,
      gravity: 14,
      magnetism: 12,
    });
  });

  it('orbit A alone cannot raise maps above 30, and never lowers them', () => {
    const sim = newSim();
    play(sim, 'A');
    expect(sim.state.goals.maps).toBe(12);
    play(sim, 'A');
    expect(sim.state.goals.maps).toBe(24);
    play(sim, 'A');
    expect(sim.state.goals.maps).toBe(CONFIG.goals.coarseMapsCap);
    play(sim, 'A');
    expect(sim.state.goals.maps).toBe(30);
    play(sim, 'B');
    expect(sim.state.goals.maps).toBe(53);
    play(sim, 'A');
    expect(sim.state.goals.maps).toBe(53);
  });

  it('goals stop at 100', () => {
    const sim = newSim();
    play(sim, 'ABBBBBBB');
    expect(sim.state.goals.maps).toBe(100);
    expect(sim.state.goals.gravity).toBe(100);
    expect(sim.state.complete).toMatchObject({ maps: true, gravity: true, elements: false });
    for (const info of sim.state.blocks) {
      for (const goal of GOALS) expect(info.gains[goal]).toBeGreaterThanOrEqual(0);
    }
  });
});

// ---------------------------------------------------------------------------
// Incidents
// ---------------------------------------------------------------------------

describe('incidents', () => {
  it("'safe-mode' halves the science of its block and is not forecast", () => {
    const sim = newSim({ incidents: [{ block: 1, kind: 'safe-mode' }] });
    play(sim, 'A');
    expect(sim.state.blocks[1]?.incident).toBe('none');
    const preview = previewBlock(sim.state, 'A');
    expect(preview.gains).toEqual({ maps: 12, elements: 0, gravity: 8, magnetism: 6 });

    const events = play(sim, 'A');
    expect(ofType(events, 'incident')).toEqual([{ type: 'incident', kind: 'safe-mode', block: 1 }]);
    expect(ofType(events, 'block-finished')[0]).toMatchObject({
      maps: 6,
      gravity: 4,
      magnetism: 3,
    });
    expect(sim.state.blocks[1]?.incident).toBe('safe-mode');
    expect(sim.state.stats.incidents).toBe(1);
  });

  it("'conjunction' is forecast and stops gravity science for one block", () => {
    const sim = newSim({ incidents: [{ block: 2, kind: 'conjunction' }] });
    expect(sim.state.blocks[2]?.conjunction).toBe(true);
    play(sim, 'AB');
    const preview = previewBlock(sim.state, 'B');
    expect(preview.conjunction).toBe(true);
    expect(preview.gains.gravity).toBe(0);
    expect(preview.gains.magnetism).toBe(12);

    const events = play(sim, 'B');
    expect(ofType(events, 'incident')).toEqual([
      { type: 'incident', kind: 'conjunction', block: 2 },
    ]);
    expect(ofType(events, 'block-finished')[0]).toMatchObject({
      maps: 30,
      gravity: 0,
      magnetism: 12,
    });
    // The block after it is back to normal.
    expect(ofType(play(sim, 'B'), 'block-finished')[0]).toMatchObject({ gravity: 14 });
  });

  it("'haze' and 'clear-view' shift the sunlight by 0.15, revealed when the block is played", () => {
    const sunlight = [1, 0.5, 0.5, 0.5, 1, 1, 1, 1, 1, 1, 1, 1, 1];
    const sim = newSim({
      sunlight,
      incidents: [
        { block: 1, kind: 'haze' },
        { block: 2, kind: 'clear-view' },
      ],
    });
    play(sim, 'A');
    expect(previewBlock(sim.state, 'A').sunlight).toBe(0.5);
    expect(sim.state.blocks[1]?.sunlight).toBe(0.5);

    const hazy = play(sim, 'A');
    expect(ofType(hazy, 'block-started')[0]?.sunlight).toBe(0.35);
    expect(sim.state.blocks[1]).toMatchObject({
      sunlightForecast: 0.5,
      sunlight: 0.35,
      incident: 'haze',
    });
    // 12 x 0.35 = 4.2 -> 4
    expect(ofType(hazy, 'block-finished')[0]?.maps).toBe(4);

    const clear = play(sim, 'A');
    expect(sim.state.blocks[2]).toMatchObject({
      sunlightForecast: 0.5,
      sunlight: 0.65,
      incident: 'clear-view',
    });
    // 12 x 0.65 = 7.8 -> 8
    expect(ofType(clear, 'block-finished')[0]?.maps).toBe(8);
    // Without a surprise the forecast holds: 12 x 0.5 = 6
    expect(ofType(play(sim, 'A'), 'block-finished')[0]?.maps).toBe(6);
  });

  it("'discovery' adds 6 maps if the cameras got any light", () => {
    const lit = newSim({ incidents: [{ block: 1, kind: 'discovery' }] });
    play(lit, 'A');
    expect(ofType(play(lit, 'A'), 'block-finished')[0]?.maps).toBe(
      12 + CONFIG.incidents.discoveryMaps,
    );

    const sunlight = [1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
    const dark = newSim({ sunlight, incidents: [{ block: 1, kind: 'discovery' }] });
    play(dark, 'A');
    expect(ofType(play(dark, 'A'), 'block-finished')[0]?.maps).toBe(0);
  });

  it('relaxed mode softens safe mode and enlarges the tank, but keeps the same puzzle', () => {
    const normal = new OrbitOpsSim(9, { relaxed: false });
    const relaxed = new OrbitOpsSim(9, { relaxed: true });
    expect(relaxed.state.blocks.map((b) => b.sunlightForecast)).toEqual(
      normal.state.blocks.map((b) => b.sunlightForecast),
    );
    expect(relaxed.state.xenon).toBe(CONFIG.relaxed.xenonTank);
    expect(relaxed.state.xenonTank).toBeGreaterThan(normal.state.xenonTank);

    const sim = newSim({ incidents: [{ block: 1, kind: 'safe-mode' }] }, true);
    play(sim, 'A');
    // 8 x 0.75 = 6 gravity instead of 4
    expect(ofType(play(sim, 'A'), 'block-finished')[0]?.gravity).toBe(6);
  });
});

// ---------------------------------------------------------------------------
// Time: busy phase, countdowns, guaranteed end
// ---------------------------------------------------------------------------

describe('playing a block', () => {
  it("takes CONFIG.time.blockSeconds and rejects orbit choices with 'busy' meanwhile", () => {
    const sim = newSim();
    const twin = newSim();
    const started = act(sim, { chooseOrbit: 'A' });
    act(twin, { chooseOrbit: 'A' });
    expect(sim.state.phase).toBe('busy');
    expect(sim.state.phaseLimit).toBe(CONFIG.time.blockSeconds);
    expect(ofType(started, 'phase').map((e) => e.phase)).toEqual(['decision', 'busy']);

    const refused = act(sim, { chooseOrbit: 'A' });
    act(twin);
    expect(rejections(refused)).toEqual(['busy']);
    expect(sim.state).toEqual(twin.state);

    let steps = 2;
    while (sim.state.phase === 'busy') {
      act(sim);
      steps += 1;
    }
    expect(steps).toBe(BLOCK_STEPS);
    expect(sim.state.phase).toBe('decision');
    expect(sim.state.block).toBe(1);
  });

  it('lets the yields accrue smoothly and ends on whole numbers', () => {
    const sim = newSim();
    act(sim, { chooseOrbit: 'A' });
    let previous = 0;
    let sawFraction = false;
    while (sim.state.phase === 'busy') {
      act(sim);
      const maps = sim.state.goals.maps;
      expect(maps).toBeGreaterThanOrEqual(previous);
      expect(maps).toBeLessThanOrEqual(12);
      if (!Number.isInteger(maps)) sawFraction = true;
      if (sim.state.phase === 'busy' && Math.abs(sim.state.phaseTime - 1.75) < FIXED_DT / 2) {
        expect(maps).toBeCloseTo(6, 1); // halfway through the block: half of the yield
      }
      previous = maps;
    }
    expect(sawFraction).toBe(true);
    expect(goalsOf(sim)).toEqual([12, 0, 8, 6]);
    expect(sim.state.progress).toBeCloseTo((12 + 0 + 8 + 6) / 320, 12);
  });

  it('gives the same result whatever the step size', () => {
    const fine = newSim();
    const coarse = newSim();
    const input = { ...createInput(), chooseOrbit: 'A' as Orbit };
    fine.step(input, FIXED_DT);
    coarse.step(input, 1);
    while (fine.state.phase === 'busy') fine.step(createInput(), FIXED_DT);
    while (coarse.state.phase === 'busy') coarse.step(createInput(), 1);
    expect(coarse.state.goals).toEqual(fine.state.goals);
    expect(coarse.state.block).toBe(fine.state.block);
    expect(fine.state.time).toBeCloseTo(3.5, 9);
    // The block took 3.5 s of the coarse run's four 1 s steps; the unused half second
    // ran on into the next decision.
    expect(coarse.state.time).toBeCloseTo(4, 9);
    expect(coarse.state.phaseTime).toBeCloseTo(0.5, 9);
    expect(coarse.state.thinkBank).toBeCloseTo(CONFIG.time.thinkBankSeconds - 0.5, 9);
  });

  it('ignores steps that are not a positive amount of time', () => {
    const sim = newSim();
    for (const dt of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      sim.step(createInput(), dt);
      expect(sim.state.time).toBe(0);
    }
    // Actions are still handled.
    sim.step({ ...createInput(), chooseOrbit: 'A' }, 0);
    expect(sim.state.phase).toBe('busy');
  });
});

describe('countdowns and the guaranteed end', () => {
  it('keeps the current orbit automatically after 45 s without a choice', () => {
    const sim = newSim();
    let events: Event[] = [];
    let steps = 0;
    while (sim.state.phase === 'decision') {
      events = act(sim);
      steps += 1;
    }
    expect(steps).toBe(Math.round(CONFIG.time.decisionSeconds / FIXED_DT));
    expect(ofType(events, 'auto-stay')).toEqual([{ type: 'auto-stay', block: 0 }]);
    expect(ofType(events, 'block-started')[0]).toMatchObject({ orbit: 'A', steps: 0, auto: true });
    expect(sim.state.stats.autoStays).toBe(1);
    expect(sim.state.blocks[0]).toMatchObject({ auto: true, orbit: 'A' });
  });

  it('warns once when the countdown is nearly over', () => {
    const sim = newSim();
    const warnedAt: number[] = [];
    while (sim.state.phase === 'decision') {
      const events = act(sim);
      if (ofType(events, 'warning').some((e) => e.kind === 'timer-low')) {
        warnedAt.push(sim.state.phaseLimit - sim.state.phaseTime);
      }
    }
    expect(warnedAt).toHaveLength(1);
    expect(warnedAt[0]).toBeCloseTo(CONFIG.time.warnSeconds, 1);
  });

  it('shares one planning-time bank between all decisions, with a minimum for each', () => {
    const t = CONFIG.time;
    expect(decisionLimit(t.thinkBankSeconds, 12)).toBe(t.decisionSeconds);
    expect(decisionLimit(40, 0)).toBe(40);
    expect(decisionLimit(100, 10)).toBe(100 - 10 * t.minDecisionSeconds);
    expect(decisionLimit(0, 5)).toBe(t.minDecisionSeconds);
    // The bank is big enough for the minimum in every block.
    expect(t.thinkBankSeconds).toBeGreaterThanOrEqual(BLOCKS * t.minDecisionSeconds);

    // A player who never chooses uses up the bank: the countdowns shrink to the minimum.
    const sim = newSim();
    const limits: number[] = [];
    while (sim.state.phase !== 'verdict') {
      const events = act(sim);
      if (ofType(events, 'phase').some((e) => e.phase === 'decision')) {
        limits.push(sim.state.phaseLimit);
      }
    }
    expect(limits).toHaveLength(BLOCKS);
    expect(limits[0]).toBe(t.decisionSeconds);
    expect(limits[BLOCKS - 1]).toBe(t.minDecisionSeconds);
    for (let i = 1; i < limits.length; i++) {
      expect(limits[i]).toBeLessThanOrEqual(limits[i - 1] as number);
      expect(limits[i]).toBeGreaterThanOrEqual(t.minDecisionSeconds);
    }
    const total = limits.reduce((sum, limit) => sum + limit, 0);
    expect(total).toBeCloseTo(t.thinkBankSeconds, 6);
    expect(sim.state.thinkBank).toBeCloseTo(0, 6);
  });

  it('always ends: a player who never touches anything is done within the cap', () => {
    expect(maxSessionSeconds()).toBeLessThanOrEqual(CONFIG.time.capSeconds);
    const sim = newSim();
    let steps = 0;
    while (sim.state.phase !== 'over' && steps < 20000) {
      sim.step(createInput(), FIXED_DT);
      steps += 1;
    }
    expect(sim.state.phase).toBe('over');
    expect(sim.state.time).toBeLessThanOrEqual(maxSessionSeconds() + 1e-6);
    expect(sim.state.time).toBeLessThanOrEqual(CONFIG.time.capSeconds);
    expect(sim.state.stats.autoStays).toBe(BLOCKS);
    expect(sim.state.verdict).toBeNull();
    expect(sim.state.result).toBe('failure');
    expect(sim.state.reasonId).toBe('goals-unmet');
  });

  it('stays within the cap however slowly the player decides', () => {
    const longest = maxSessionSeconds();
    for (const wait of [0, 7, 16.9, 30, 44.9]) {
      const sim = newSim();
      const input = createInput();
      while (sim.state.phase !== 'over') {
        // Chooses only after `wait` seconds, every time, and never gives a verdict.
        const ready = sim.state.phase === 'decision' && sim.state.phaseTime >= wait;
        input.chooseOrbit = ready ? 'A' : null;
        sim.step(input, FIXED_DT);
      }
      // (The bank is kept in whole microseconds, hence the small tolerance.)
      expect(sim.state.time, `waiting ${wait} s`).toBeLessThanOrEqual(longest + 1e-3);
      // Time not used for planning went to the verdict countdown, never beyond its maximum.
      const planning = CONFIG.time.thinkBankSeconds - sim.state.thinkBank;
      const verdict = sim.state.time - planning - BLOCKS * CONFIG.time.blockSeconds;
      expect(verdict).toBeGreaterThanOrEqual(CONFIG.time.verdictSeconds - 1e-3);
      expect(verdict).toBeLessThanOrEqual(CONFIG.time.verdictMaxSeconds + 1e-3);
    }
  });

  it('one huge step plays the whole session', () => {
    const sim = newSim();
    const events = act(sim, {}, 1000);
    expect(sim.state.phase).toBe('over');
    expect(ofType(events, 'block-finished')).toHaveLength(BLOCKS);
    expect(ofType(events, 'auto-stay')).toHaveLength(BLOCKS);
    expect(sim.state.time).toBeCloseTo(maxSessionSeconds(), 6);
  });
});

// ---------------------------------------------------------------------------
// Clues, verdict, ending, score
// ---------------------------------------------------------------------------

describe('clues', () => {
  it('a goal that first reaches 80 reveals its finding', () => {
    const sim = newSim({ truth: 'core', oddGoal: 'gravity', oddStory: 'mixed' });
    const events = play(sim, 'ABBB');
    // maps: 12, 35, 65, 95 -> the maps clue appears in the fourth block
    expect(sim.state.goals.maps).toBe(95);
    expect(ofType(events, 'clue')).toEqual([
      { type: 'clue', goal: 'maps', clue: 'maps.layered-metal', suggests: 'core', clueCount: 1 },
    ]);
    expect(sim.state.clues).toEqual({
      maps: 'maps.layered-metal',
      elements: null,
      gravity: null,
      magnetism: null,
    });
    expect(ofType(events, 'milestone').filter((e) => e.kind === 'goal-required')).toHaveLength(1);

    // It is revealed in the middle of the block, at the moment the bar passes 80.
    const again = newSim({ truth: 'core', oddGoal: 'gravity', oddStory: 'mixed' });
    play(again, 'ABB');
    act(again, { chooseOrbit: 'B' });
    while (again.state.clues.maps === null) act(again);
    expect(again.state.phase).toBe('busy');
    expect(again.state.goals.maps).toBeGreaterThanOrEqual(80);
    expect(again.state.goals.maps).toBeLessThan(81);
  });

  it('the odd clue points to another story; the others point to the truth', () => {
    const sim = newSim({ truth: 'core', oddGoal: 'gravity', oddStory: 'mixed' });
    const events = play(sim, FAST);
    expect(sim.state.clues).toEqual({
      maps: 'maps.layered-metal',
      elements: 'elements.iron-meteorite',
      gravity: 'gravity.porous',
      magnetism: 'magnetism.strong',
    });
    expect(sim.state.clueCount).toBe(4);
    expect(
      ofType(events, 'clue')
        .map((e) => e.suggests)
        .sort(),
    ).toEqual(['core', 'core', 'core', 'mixed']);
    expect(ofType(events, 'milestone').filter((e) => e.kind === 'all-required')).toHaveLength(1);
    expect(tallyClues(sim.state.clues, 'votes')).toEqual({ core: 3, unmelted: 0, mixed: 1 });
  });
});

describe('verdict and ending', () => {
  it('opens after the last block; any choice ends the session', () => {
    const sim = newSim();
    play(sim, REAL.slice(0, 12));
    expect(sim.state.phase).toBe('decision');
    expect(rejections(act(sim, { chooseVerdict: 'core' }))).toEqual(['verdict-not-open']);

    const last = play(sim, 'B');
    expect(sim.state.phase).toBe('verdict');
    expect(sim.state.block).toBe(BLOCKS);
    expect(ofType(last, 'phase').map((e) => e.phase)).toContain('verdict');
    // The whole planning-time bank is unused here, so the verdict gets its longest countdown.
    expect(sim.state.phaseLimit).toBe(CONFIG.time.verdictMaxSeconds);
    expect(verdictLimit(0)).toBe(CONFIG.time.verdictSeconds);
    expect(verdictLimit(12)).toBe(CONFIG.time.verdictSeconds + 12);
    expect(verdictLimit(500)).toBe(CONFIG.time.verdictMaxSeconds);
    expect(rejections(act(sim, { chooseOrbit: 'B' }))).toEqual(['verdict-pending']);
    expect(rejections(act(sim, { chooseVerdict: 'banana' as Story }))).toEqual(['invalid-verdict']);
    expect(sim.state.truth).toBeNull();

    const end = act(sim, { chooseVerdict: 'unmelted' });
    expect(sim.state.phase).toBe('over');
    expect(ofType(end, 'verdict')).toEqual([
      { type: 'verdict', choice: 'unmelted', truth: 'core', right: false },
    ]);
    expect(ofType(end, 'result')[0]).toMatchObject({
      result: 'success',
      reasonId: 'verdict-wrong',
    });
    expect(sim.state.truth).toBe('core');
    expect(sim.state.oddGoal).toBe('maps');
  });

  it('success needs all four goals at 80; the verdict decides the reason', () => {
    const right = newSim();
    play(right, REAL);
    expect(goalsOf(right)).toEqual([100, 98, 100, 100]);
    act(right, { chooseVerdict: 'core' });
    expect(describeOutcome(right.state)).toMatchObject({
      result: 'success',
      reasonId: 'verdict-right',
      verdictRight: true,
    });

    const wrong = newSim();
    play(wrong, REAL);
    act(wrong, { chooseVerdict: 'mixed' });
    expect(describeOutcome(wrong.state)).toMatchObject({
      result: 'success',
      reasonId: 'verdict-wrong',
      verdictRight: false,
    });

    const silent = newSim();
    play(silent, REAL);
    let events: Event[] = [];
    while (silent.state.phase === 'verdict') events = act(silent);
    expect(ofType(events, 'verdict')[0]).toMatchObject({ choice: null, right: false });
    expect(describeOutcome(silent.state)).toMatchObject({
      result: 'success',
      reasonId: 'verdict-none',
      verdict: null,
    });
    expect(silent.state.time).toBeCloseTo(
      BLOCKS * CONFIG.time.blockSeconds + CONFIG.time.verdictMaxSeconds,
      1,
    );

    // One goal short: a failure, even with the right verdict.
    const short = newSim();
    play(short, SHORT);
    expect(goalsOf(short)).toEqual([100, 76, 100, 100]);
    act(short, { chooseVerdict: 'core' });
    expect(describeOutcome(short.state)).toMatchObject({
      result: 'failure',
      reasonId: 'goals-unmet',
      verdictRight: true,
      medal: null,
    });
  });

  it('opens early as soon as all four goals reach 100', () => {
    const sim = newSim();
    const events = play(sim, FAST);
    expect(goalsOf(sim)).toEqual([100, 100, 100, 100]);
    expect(sim.state.phase).toBe('verdict');
    expect(sim.state.block).toBe(10);
    expect(sim.state.blocksLeft).toBe(3);
    expect(ofType(events, 'milestone').filter((e) => e.kind === 'all-complete')).toHaveLength(1);
    expect(rejections(act(sim, { chooseOrbit: 'C' }))).toEqual(['verdict-pending']);
    act(sim, { chooseVerdict: 'core' });
    expect(describeOutcome(sim.state)).toMatchObject({ blocksPlayed: 10, blocksLeft: 3 });
    expect(scoreParts(sim.state).early).toBe(3 * CONFIG.score.perBlockLeft);
  });

  it('nothing changes after the end', () => {
    const sim = newSim();
    play(sim, REAL);
    act(sim, { chooseVerdict: 'core' });
    const before = JSON.stringify(sim.state);
    expect(rejections(act(sim, { chooseOrbit: 'A' }))).toEqual(['session-over']);
    expect(rejections(act(sim, { chooseVerdict: 'mixed' }))).toEqual(['session-over']);
    expect(act(sim)).toEqual([]);
    expect(JSON.stringify(sim.state)).toBe(before);
  });

  it('describeOutcome is null until the session is over', () => {
    const sim = newSim();
    expect(describeOutcome(sim.state)).toBeNull();
    play(sim, REAL);
    expect(describeOutcome(sim.state)).toBeNull();
    act(sim, { chooseVerdict: 'core' });
    expect(describeOutcome(sim.state)).not.toBeNull();
  });
});

describe('progress and score', () => {
  it('progress is the average of min(goal, 80) / 80', () => {
    expect(progressOf({ maps: 0, elements: 0, gravity: 0, magnetism: 0 })).toBe(0);
    expect(progressOf({ maps: 80, elements: 100, gravity: 80, magnetism: 95 })).toBe(1);
    expect(progressOf({ maps: 40, elements: 0, gravity: 100, magnetism: 80 })).toBeCloseTo(
      0.625,
      12,
    );
    const sim = newSim();
    play(sim, 'ABB');
    expect(goalsOf(sim)).toEqual([65, 0, 33, 27]);
    expect(sim.state.progress).toBeCloseTo((65 + 0 + 33 + 27) / 320, 12);
  });

  it('the score follows the formula of the design document', () => {
    const sim = newSim();
    play(sim, SHORT);
    // During play the score counts the science so far: goals and clues.
    const g = sim.state.goals;
    const science =
      Math.round(2.5 * (g.maps + g.elements + g.gravity + g.magnetism)) + 60 * sim.state.clueCount;
    expect(sim.state.score).toBe(science);
    expect(sim.state.xenon).toBe(3);

    act(sim, { chooseVerdict: 'core' });
    const parts = scoreParts(sim.state);
    expect(parts).toEqual({
      goals: science - 60 * sim.state.clueCount,
      clues: 60 * sim.state.clueCount,
      verdict: 300,
      xenon: 40 * 3,
      early: 0,
      total: science + 300 + 120,
    });
    expect(sim.state.score).toBe(parts.total);
    expect(describeOutcome(sim.state)?.score).toBe(parts.total);

    const real = newSim();
    play(real, REAL);
    act(real, { chooseVerdict: 'core' });
    // 2.5 x 398 + 4 clues x 60 + 300 + 3 xenon x 40
    expect(real.state.score).toBe(995 + 240 + 300 + 120);

    const fast = newSim();
    play(fast, FAST);
    act(fast, { chooseVerdict: 'core' });
    // 4 x 250 + 4 clues x 60 + 300 + 4 xenon x 40 + 3 blocks x 80
    expect(fast.state.score).toBe(1000 + 240 + 300 + 160 + 240);
  });

  it('medals follow CONFIG.medals and are only given for successes', () => {
    const { bronze, silver, gold } = CONFIG.medals;
    expect(bronze).toBeLessThan(silver);
    expect(silver).toBeLessThan(gold);
    expect(medalFor(gold, true)).toBe('gold');
    expect(medalFor(gold - 1, true)).toBe('silver');
    expect(medalFor(silver - 1, true)).toBe('bronze');
    expect(medalFor(bronze - 1, true)).toBeNull();
    expect(medalFor(gold + 500, false)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

describe('previewBlock', () => {
  it('predicts exactly what happens when there is no surprise', () => {
    const sunlight = createScenario(1).sunlight;
    const sim = newSim({ sunlight, incidents: [{ block: 5, kind: 'conjunction' }] });
    for (const orbit of 'ABBDDDDCCBBBB') {
      const preview = previewBlock(sim.state, orbit as Orbit);
      expect(preview.allowed).toBe(true);
      const xenonBefore = sim.state.xenon;
      playBlock(sim, orbit as Orbit);
      expect(sim.state.goals).toEqual(preview.after);
      expect(sim.state.blocks[sim.state.block - 1]?.gains).toEqual(preview.gains);
      expect(sim.state.xenon).toBe(preview.xenonAfter);
      expect(xenonBefore - sim.state.xenon).toBe(preview.xenonCost);
    }
  });

  it('says whether a choice is allowed, and why not', () => {
    const sim = newSim();
    expect(previewBlock(sim.state, 'A')).toMatchObject({
      allowed: true,
      reason: null,
      steps: 0,
      xenonCost: 0,
      scienceTime: 1,
    });
    expect(previewBlock(sim.state, 'B')).toMatchObject({
      allowed: false,
      reason: 'orbit-locked',
      steps: 1,
      xenonCost: 1,
      scienceTime: 0.75,
    });
    expect(previewBlock(sim.state, 'D')).toMatchObject({
      allowed: false,
      reason: 'orbit-locked',
      steps: 3,
      scienceTime: 0.25,
    });
    act(sim, { chooseOrbit: 'A' });
    expect(previewBlock(sim.state, 'A')).toMatchObject({ allowed: false, reason: 'busy' });
    finishBlock(sim);
    play(sim, 'BBDA'); // two xenon units left, three steps away from orbit D
    expect(previewBlock(sim.state, 'D')).toMatchObject({
      allowed: false,
      reason: 'no-xenon',
      xenonCost: 3,
    });
    expect(previewBlock(sim.state, 'X' as Orbit)).toMatchObject({
      allowed: false,
      reason: 'invalid-orbit',
    });
  });

  it('agrees with what the simulation accepts, in every situation of a random session', () => {
    for (const seed of [3, 14, 15, 92]) {
      const sim = new OrbitOpsSim(seed, { relaxed: false });
      let pick = seed;
      while (sim.state.phase === 'decision') {
        pick = (pick * 7 + 3) % 4;
        const orbit = ORBITS[pick] as Orbit;
        const preview = previewBlock(sim.state, orbit);
        const events = act(sim, { chooseOrbit: orbit });
        expect(rejections(events)).toEqual(preview.allowed ? [] : [preview.reason]);
        if (!preview.allowed) act(sim, { chooseOrbit: sim.state.orbit });
        finishBlock(sim);
      }
    }
  });

  it('while a block is playing, previews the block after it', () => {
    const sim = newSim({ sunlight: createScenario(1).sunlight });
    play(sim, 'AB');
    act(sim, { chooseOrbit: 'B' });
    for (let i = 0; i < 50; i++) act(sim);
    expect(sim.state.phase).toBe('busy');
    const early = ORBITS.map((orbit) => previewBlock(sim.state, orbit));
    finishBlock(sim);
    const atDecision = ORBITS.map((orbit) => previewBlock(sim.state, orbit));
    early.forEach((preview, i) => {
      expect(preview).toMatchObject({ allowed: false, reason: 'busy' });
      expect({ ...preview, allowed: true, reason: null }).toEqual({
        ...atDecision[i],
        allowed: true,
        reason: null,
      });
    });
    // Orbit D just unlocked, so the decision itself allows everything.
    expect(atDecision.every((preview) => preview.allowed)).toBe(true);
  });

  it('can write into an object it is given', () => {
    const sim = newSim();
    const first = previewBlock(sim.state, 'A');
    const again = previewBlock(sim.state, 'B', first);
    expect(again).toBe(first);
    expect(again.orbit).toBe('B');
  });
});

// ---------------------------------------------------------------------------
// Determinism and purity
// ---------------------------------------------------------------------------

describe('determinism', () => {
  /** A fixed, slightly clumsy way of playing: tries an orbit by a formula, stays when refused. */
  function scripted(sim: OrbitOpsSim, log: string[]): void {
    const input = createInput();
    let n = 0;
    while (sim.state.phase !== 'over') {
      input.chooseOrbit = null;
      input.chooseVerdict = null;
      if (sim.state.phase === 'decision' && sim.state.phaseTime > 0.5) {
        input.chooseOrbit = ORBITS[(n * 5 + sim.state.block) % 4] as Orbit;
        n += 1;
      } else if (sim.state.phase === 'verdict' && sim.state.phaseTime > 1) {
        input.chooseVerdict = 'mixed';
      }
      for (const event of sim.step(input, FIXED_DT)) log.push(JSON.stringify(event));
    }
  }

  it('the same seed and the same inputs give the same events and the same state', () => {
    const a = new OrbitOpsSim(2024, { relaxed: false });
    const b = new OrbitOpsSim(2024, { relaxed: false });
    const logA: string[] = [];
    const logB: string[] = [];
    scripted(a, logA);
    scripted(b, logB);
    expect(logA.length).toBeGreaterThan(50);
    expect(logB).toEqual(logA);
    expect(b.state).toEqual(a.state);
    expect(hashState(b.state)).toBe(hashState(a.state));
  });

  it('two simulations running interleaved do not influence each other', () => {
    const alone = new OrbitOpsSim(31, { relaxed: false });
    const aloneLog: string[] = [];
    scripted(alone, aloneLog);

    const first = new OrbitOpsSim(31, { relaxed: false });
    const second = new OrbitOpsSim(32, { relaxed: true });
    const firstLog: string[] = [];
    const input = createInput();
    let n = 0;
    while (first.state.phase !== 'over') {
      input.chooseOrbit = null;
      input.chooseVerdict = null;
      if (first.state.phase === 'decision' && first.state.phaseTime > 0.5) {
        input.chooseOrbit = ORBITS[(n * 5 + first.state.block) % 4] as Orbit;
        n += 1;
      } else if (first.state.phase === 'verdict' && first.state.phaseTime > 1) {
        input.chooseVerdict = 'mixed';
      }
      for (const event of first.step(input, FIXED_DT)) firstLog.push(JSON.stringify(event));
      // The other session is stepped in between, with different actions.
      second.step({ chooseOrbit: ORBITS[n % 4] as Orbit, chooseVerdict: 'core' }, FIXED_DT * 3);
    }
    expect(firstLog).toEqual(aloneLog);
    expect(hashState(first.state)).toBe(hashState(alone.state));
  });

  it('different seeds give different sessions', () => {
    const sessions = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const sim = new OrbitOpsSim(seed, { relaxed: false });
      scripted(sim, []);
      // Compare what happened, not the seed number itself.
      sessions.add(JSON.stringify([sim.state.blocks, sim.state.goals, sim.state.truth]));
    }
    expect(sessions.size).toBeGreaterThanOrEqual(39);
  });

  it('the state is plain data', () => {
    const sim = new OrbitOpsSim(8, { relaxed: false });
    const check = (value: unknown, path: string): void => {
      if (value === null) return;
      const type = typeof value;
      if (type === 'number') {
        expect(Number.isFinite(value), path).toBe(true);
        return;
      }
      if (type === 'string' || type === 'boolean') return;
      expect(type, path).toBe('object');
      const proto = Object.getPrototypeOf(value);
      expect(proto === Object.prototype || proto === Array.prototype, path).toBe(true);
      for (const [key, child] of Object.entries(value as object)) check(child, `${path}.${key}`);
    };
    check(sim.state, 'state');
    scripted(sim, []);
    check(sim.state, 'state');
    expect(JSON.parse(JSON.stringify(sim.state))).toEqual(sim.state);
  });

  it('step() reuses its event array and never changes the input', () => {
    const sim = newSim();
    const input: Input = { chooseOrbit: 'A', chooseVerdict: null };
    const first = sim.step(input, FIXED_DT);
    expect(first.length).toBeGreaterThan(0);
    const second = sim.step(createInput(), FIXED_DT);
    expect(second).toBe(first);
    expect(second).toHaveLength(0);
    expect(input).toEqual({ chooseOrbit: 'A', chooseVerdict: null });
  });

  it('rejects values that are not orbits without touching the state', () => {
    const sim = newSim();
    const twin = newSim();
    for (const value of ['E', '', 'a', 7, {}]) {
      const events = act(sim, { chooseOrbit: value as Orbit });
      act(twin);
      expect(rejections(events)).toEqual(['invalid-orbit']);
      expect(sim.state).toEqual(twin.state);
    }
  });
});

// ---------------------------------------------------------------------------
// Events for the view
// ---------------------------------------------------------------------------

describe('events for the view', () => {
  it('announces the dark season, the returning light and the final block', () => {
    const sim = new OrbitOpsSim(1, { relaxed: false });
    const seen: { block: number; what: string }[] = [];
    const input = createInput();
    while (sim.state.phase !== 'over') {
      input.chooseOrbit = sim.state.phase === 'decision' ? sim.state.orbit : null;
      for (const event of sim.step(input, FIXED_DT)) {
        if (
          event.type === 'warning' &&
          event.kind !== 'timer-low' &&
          event.kind !== 'goal-at-risk'
        ) {
          seen.push({ block: sim.state.block, what: event.kind });
        }
        if (event.type === 'opportunity') seen.push({ block: sim.state.block, what: event.kind });
      }
    }
    // Reference season: 0.4 at block 4 (index 3), back to 0.6 at block 9 (index 8).
    expect(seen).toEqual([
      { block: 3, what: 'dark-season' },
      { block: 8, what: 'light-returns' },
      { block: 12, what: 'final-block' },
    ]);
  });

  it('warns as soon as a goal can no longer reach 80 by the forecast', () => {
    const sim = newSim();
    // Out of xenon far from orbit D: the elements goal is lost.
    const events = play(sim, 'ABBDACCC');
    const atRisk = ofType(events, 'warning').filter((e) => e.kind === 'goal-at-risk');
    expect(atRisk.map((e) => e.goal)).toEqual(['elements']);
  });

  it('raises each teaching topic at most once, at the moment it fits', () => {
    const sim = newSim({
      sunlight: createScenario(1).sunlight,
      incidents: [
        { block: 4, kind: 'safe-mode' },
        { block: 5, kind: 'conjunction' },
        { block: 9, kind: 'discovery' },
      ],
    });
    const topics: { topic: string; block: number; phase: string }[] = [];
    const input = createInput();
    const plan = 'ABBDDDDDCCB';
    while (sim.state.phase !== 'over') {
      input.chooseOrbit = sim.state.phase === 'decision' ? (plan[sim.state.block] as Orbit) : null;
      input.chooseVerdict = sim.state.phase === 'verdict' ? 'core' : null;
      for (const event of sim.step(input, FIXED_DT)) {
        if (event.type === 'teach')
          topics.push({ topic: event.topic, block: sim.state.block, phase: sim.state.phase });
      }
    }
    const names = topics.map((t) => t.topic);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(sim.state.taught);
    const at = (topic: string) => topics.find((t) => t.topic === topic);
    expect(names[0]).toBe('orbit-a');
    expect(at('safety-gate')?.block).toBe(1); // orbit B unlocks at the end of block 1
    expect(at('orbit-b')).toMatchObject({ block: 1, phase: 'busy' });
    expect(at('electric-transfer')?.block).toBe(2); // after the first transfer block
    expect(at('sideways-spin')).toMatchObject({ block: 3, phase: 'decision' });
    expect(at('orbit-d')).toMatchObject({ block: 3, phase: 'busy' });
    expect(at('safe-mode')).toMatchObject({ block: 4, phase: 'busy' });
    expect(at('conjunction')).toMatchObject({ block: 5, phase: 'busy' });
    expect(at('orbit-c')).toMatchObject({ block: 8, phase: 'busy' });
    expect(at('out-of-order')).toMatchObject({ block: 8, phase: 'busy' }); // first move back up
    expect(at('discovery')).toMatchObject({ block: 9, phase: 'busy' });
    for (const topic of [
      'mapping-requirement',
      'light-elements',
      'density-puzzle',
      'magnetic-test',
    ]) {
      expect(names).toContain(topic);
    }
    expect(at('three-stories')?.phase).toBe('verdict');
    expect(names.slice(-2)).toEqual(['weigh-the-evidence', 'stays-in-orbit']);
  });
});

describe('stable ids', () => {
  it('every teaching topic is raised by some session, and nothing else is', () => {
    const raised = new Set<string>();
    for (const policy of ['expert', 'casual', 'careless', 'idle'] as const) {
      for (let seed = 1; seed <= 30; seed++) {
        for (const topic of runSession(seed, policy).topics) raised.add(topic);
      }
    }
    expect([...raised].sort()).toEqual([...TEACH_TOPICS].sort());
    expect(new Set(TEACH_TOPICS).size).toBe(TEACH_TOPICS.length);
  });

  it('every reject reason except the impossible one can really happen, and never changes the state', () => {
    const sim = newSim();
    // The twin gets every accepted action, and a step without action for every refused one.
    const twin = newSim();
    const seen: string[] = [];
    const refused = (actions: Partial<Input>): void => {
      const events = act(sim, actions);
      act(twin);
      expect(rejections(events)).toHaveLength(1);
      seen.push(...rejections(events));
      expect(sim.state).toEqual(twin.state);
    };
    const both = (orbits: string): void => {
      play(sim, orbits);
      play(twin, orbits);
    };

    refused({ chooseOrbit: 'B' }); // orbit-locked
    refused({ chooseOrbit: 'Z' as Orbit }); // invalid-orbit
    refused({ chooseVerdict: 'core' }); // verdict-not-open
    act(sim, { chooseOrbit: 'A' });
    act(twin, { chooseOrbit: 'A' });
    refused({ chooseOrbit: 'A' }); // busy
    refused({ chooseVerdict: 'core' }); // verdict-not-open, also while a block plays
    finishBlock(sim);
    finishBlock(twin);
    both('BBDA');
    refused({ chooseOrbit: 'D' }); // no-xenon
    both('AAAAAAAA');
    expect(sim.state.phase).toBe('verdict');
    refused({ chooseOrbit: 'A' }); // verdict-pending
    refused({ chooseVerdict: 'maybe' as Story }); // invalid-verdict
    act(sim, { chooseVerdict: 'core' });
    act(twin, { chooseVerdict: 'core' });
    refused({ chooseOrbit: 'A' }); // session-over
    refused({ chooseVerdict: 'mixed' }); // session-over

    expect([...new Set(seen)].sort()).toEqual(REJECT_REASONS.filter((r) => r !== 'too-far').sort());
    expect(new Set(REJECT_REASONS).size).toBe(REJECT_REASONS.length);
  });

  it('every way of ending and every warning can really happen', () => {
    const reasons = new Set<string>();
    const endWith = (plan: string, verdict: Story | null): void => {
      const sim = newSim();
      play(sim, plan);
      if (verdict === null) sim.step(createInput(), CONFIG.time.verdictMaxSeconds);
      else act(sim, { chooseVerdict: verdict });
      if (sim.state.reasonId) reasons.add(sim.state.reasonId);
    };
    endWith(REAL, 'core'); // the truth of the hand-made scenario
    endWith(REAL, 'unmelted');
    endWith(REAL, null);
    endWith(SHORT, 'core');
    expect([...reasons].sort()).toEqual([...REASON_IDS].sort());

    const warnings = new Set<string>();
    for (const policy of ['casual', 'careless', 'idle'] as const) {
      for (let seed = 1; seed <= 10; seed++) {
        const sim = new OrbitOpsSim(seed, { relaxed: false });
        const bot = createBot(policy, seed);
        while (sim.state.phase !== 'over') {
          for (const event of sim.step(bot(sim), FIXED_DT)) {
            if (event.type === 'warning') warnings.add(event.kind);
          }
        }
      }
    }
    expect([...warnings].sort()).toEqual([...WARNING_KINDS].sort());
  });
});

// ---------------------------------------------------------------------------
// The real mission
// ---------------------------------------------------------------------------

describe('the real mission order', () => {
  const start = {
    block: 0,
    orbit: 'A' as Orbit,
    xenon: CONFIG.xenon.tank,
    goals: { maps: 0, elements: 0, gravity: 0, magnetism: 0 },
  };

  it('is A, B1, D, C, B2 over the 13 blocks', () => {
    expect(REAL_MISSION_ORDER.join('')).toBe('ABBDDDDCCBBBB');
    expect(REAL_MISSION_ORDER.join('').replace(/(.)\1+/g, '$1')).toBe(
      CONFIG.realMission.phases.join(''),
    );
  });

  it('is a winning plan in the reference season (seed 1)', () => {
    const sim = new OrbitOpsSim(1, { relaxed: false });
    const script = playScript(sim, REAL_MISSION_ORDER, 'core');
    expect(script).toEqual({ completed: true, rejectedAt: -1, reason: null });
    expect(sim.state.result).toBe('success');
    expect(sim.state.blocks.filter((b) => b.started).map((b) => b.orbit)).toEqual([
      ...REAL_MISSION_ORDER,
    ]);
    for (const goal of GOALS) expect(sim.state.goals[goal]).toBeGreaterThanOrEqual(80);

    const relaxed = new OrbitOpsSim(1, { relaxed: true });
    expect(playScript(relaxed, REAL_MISSION_ORDER, 'core').completed).toBe(true);
    expect(relaxed.state.result).toBe('success');
  });

  it('wins the reference season whatever incidents the seed could have drawn', () => {
    const rules = rulesFor(false);
    const sunlight = [...CONFIG.sunlight.example];
    const firstLoss = CONFIG.incidents.firstLossBlock - 1;
    const allowedBlocks = (kind: IncidentKind): number[] => {
      const blocks: number[] = [];
      for (let b = 1; b < BLOCKS; b++) {
        const light = sunlight[b] as number;
        if ((kind === 'safe-mode' || kind === 'conjunction') && b < firstLoss) continue;
        if (kind === 'clear-view' && light > 1 - CONFIG.incidents.sunlightShift + 1e-9) continue;
        if (kind === 'haze' && light < CONFIG.incidents.sunlightShift - 1e-9) continue;
        blocks.push(b);
      }
      return blocks;
    };
    let checked = 0;
    const tryAll = (kinds: IncidentKind[], chosen: Incident[]): void => {
      if (chosen.length >= 2) {
        const replay = evaluatePlan(
          rules,
          start,
          actualConditions(scenario({ sunlight, incidents: chosen }), false),
          REAL_MISSION_ORDER,
        );
        checked += 1;
        if (!replay.valid || !replay.wins) {
          throw new Error(
            `real order fails with ${JSON.stringify(chosen)}: ${JSON.stringify(replay)}`,
          );
        }
      }
      if (chosen.length === 3) return;
      for (const kind of kinds) {
        if (chosen.some((i) => i.kind === kind)) continue;
        // Kinds in a fixed order, so that each set of incidents is tried once.
        if (
          chosen.length > 0 &&
          INCIDENT_KINDS.indexOf(kind) <
            INCIDENT_KINDS.indexOf((chosen[chosen.length - 1] as Incident).kind)
        )
          continue;
        for (const block of allowedBlocks(kind)) {
          if (chosen.some((i) => i.block === block)) continue;
          tryAll(kinds, [...chosen, { block, kind }]);
        }
      }
    };
    tryAll([...INCIDENT_KINDS], []);
    expect(checked).toBeGreaterThan(5000);
  });

  it('beats simply stepping down: diving to the lowest orbit and staying there fails', () => {
    const rules = rulesFor(false);
    const sim = new OrbitOpsSim(1, { relaxed: false });
    const forecast = forecastConditions(sim.state);
    const run = (orbits: string) =>
      evaluatePlan(rules, start, forecast, orbits.split('') as Orbit[]);

    expect(run(REAL_MISSION_ORDER.join(''))).toMatchObject({ valid: true, wins: true });
    // Straight down to D as soon as it unlocks: plenty of elements, far too few maps.
    const dive = run('ABBDDDDDDDDDD');
    expect(dive).toMatchObject({ valid: true, wins: false });
    expect(dive.goals.elements).toBe(100);
    expect(dive.goals.maps).toBeLessThan(80);
    // Stepping down A, B, C, D and staying low fails too: the cameras miss the returning light.
    expect(run('ABBCDDDDDDDDD')).toMatchObject({ valid: true, wins: false });
    expect(run('ABBCCDDDDDDDD')).toMatchObject({ valid: true, wins: false });
    // Never leaving the mapping orbit, or the highest orbit, fails as well.
    expect(run('ABBBBBBBBBBBB').wins).toBe(false);
    expect(run('AAAAAAAAAAAAA').wins).toBe(false);
  });
});
