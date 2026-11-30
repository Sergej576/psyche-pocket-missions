/**
 * ORBIT OPS - plan search.
 *
 * Finds the best sequence of orbits for the remaining blocks. It is used
 *  - by the expert bot, which plans with what the player can see (the forecast),
 *  - to calibrate medals (bestPlanScore), and
 *  - by tests, to prove that no seed is unwinnable.
 *
 * HOW IT WORKS (dynamic programming with dominance pruning)
 * There are 4^13 = 67 million orbit sequences, far too many to try one by one.
 * But many of them lead to the same situation, and most situations are simply
 * worse than another one: same block, same orbit, same xenon, and no goal higher.
 * Whatever the worse one can still do, the better one can do at least as well,
 * because having more of a goal or more xenon never hurts in these rules. So the
 * search walks block by block and keeps only the situations that nothing else
 * beats on every count. A few hundred per block survive instead of millions of
 * sequences, a whole plan takes well under a millisecond, and the result is still
 * exactly the best plan (plan.test.ts compares it with trying every sequence).
 *
 * Like the rules, this file is pure: no randomness, no time, no shared state.
 */

import { CONFIG } from './config';
import {
  allGoalsAt,
  applyGain,
  type BlockConditions,
  blockConditions,
  createScenario,
  GOALS,
  type GoalId,
  type Goals,
  gainOf,
  ORBITS,
  type Orbit,
  OrbitOpsSim,
  orbitIndex,
  orbitSteps,
  type RejectReason,
  type Rules,
  rulesFor,
  type Scenario,
  type State,
} from './sim';

/** Where a plan starts: the situation at the beginning of a block. */
export interface PlanStart {
  /** Index (0-based) of the first block to plan. */
  block: number;
  orbit: Orbit;
  xenon: number;
  goals: Readonly<Goals>;
}

/** A plan and what it is expected to achieve under the conditions it was made for. */
export interface Plan {
  /** Index (0-based) of the block the first entry of `orbits` is for. */
  startBlock: number;
  /**
   * Orbit for each block from `startBlock` on. Shorter than the blocks left when
   * the plan brings all four goals to 100 early.
   */
  orbits: Orbit[];
  /** True when the plan ends with every goal at the required level. */
  wins: boolean;
  /** Final score, assuming the verdict is right. */
  score: number;
  /** Goal values at the end. */
  goals: Goals;
  xenonLeft: number;
  /** Blocks left over because all four goals reached 100 early. */
  blocksLeft: number;
}

/** What following a fixed list of orbits leads to (see evaluatePlan). */
export interface PlanReplay {
  /** False when one of the choices would be refused by the rules. */
  valid: boolean;
  /** Index into the orbit list of the refused choice, or -1. */
  rejectedAt: number;
  reason: RejectReason | null;
  /** Blocks actually played. */
  blocksPlayed: number;
  wins: boolean;
  /** Final score, assuming the verdict is right. */
  score: number;
  goals: Goals;
  xenonLeft: number;
  blocksLeft: number;
}

/** Bits used to pack one goal value (0..100) into a number. */
const GOAL_BITS = 7;
const GOAL_MASK = (1 << GOAL_BITS) - 1;
/**
 * Upper limit on the number of situations per block. It lets a situation and the
 * index of its parent share one number, so that both can be sorted together.
 */
const PARENT_RANGE = 2 ** 21;

// Not game numbers, only the order of priorities in the search: a win outweighs
// any margin, and one point of margin outweighs any difference in score.
const WIN_VALUE = 1e7;
const MARGIN_VALUE = 1e4;

/**
 * Score of a finished plan, assuming the verdict is right: the same formula as
 * scoreParts() in sim.ts, written for bare numbers.
 */
export function planScore(
  rules: Rules,
  goals: Readonly<Goals>,
  xenonLeft: number,
  blocksLeft: number,
): number {
  const s = CONFIG.score;
  let clues = 0;
  for (const goal of GOALS) if (goals[goal] >= rules.required) clues += 1;
  return (
    Math.round(s.perGoalPoint * (goals.maps + goals.elements + goals.gravity + goals.magnetism)) +
    s.perClue * clues +
    s.rightVerdict +
    s.perXenonLeft * xenonLeft +
    s.perBlockLeft * blocksLeft
  );
}

/**
 * How good an end situation is, as one number: winning comes first, then (if a
 * safety margin is asked for) how far the weakest goal is above the required
 * level, then the score.
 */
function endValue(
  rules: Rules,
  goals: Readonly<Goals>,
  xenonLeft: number,
  blocksLeft: number,
  safetyMargin: number,
): number {
  const weakest = Math.min(goals.maps, goals.elements, goals.gravity, goals.magnetism);
  let value = planScore(rules, goals, xenonLeft, blocksLeft);
  if (weakest >= rules.required) value += WIN_VALUE;
  if (safetyMargin > 0) {
    value += MARGIN_VALUE * Math.max(0, Math.min(safetyMargin, weakest - rules.required));
  }
  return value;
}

/** The conditions the player can foresee for every block: the forecast, without surprises. */
export function forecastConditions(state: Readonly<State>): BlockConditions[] {
  return state.blocks.map((info) => ({
    sunlight: info.sunlightForecast,
    scienceFactor: 1,
    gravityFactor: info.conjunction ? 0 : 1,
    mapsBonus: 0,
  }));
}

/**
 * The conditions each block of a scenario REALLY has, surprises included. Only
 * for tests and calibration: the player (and therefore every bot) cannot know them.
 */
export function actualConditions(
  scenario: Readonly<Scenario>,
  relaxed: boolean,
): BlockConditions[] {
  const rules = rulesFor(relaxed);
  return scenario.sunlight.map((sunlight, block) => {
    const incident = scenario.incidents.find((i) => i.block === block);
    return blockConditions(rules, sunlight, incident ? incident.kind : 'none', {
      sunlight,
      scienceFactor: 1,
      gravityFactor: 1,
      mapsBonus: 0,
    });
  });
}

/**
 * Finds the best plan from `start` to the end of the session under the given
 * block conditions (one entry per block of the session, indexed by block).
 *
 * "Best" means: win if at all possible; among those, with `safetyMargin` > 0,
 * keep the weakest goal up to that many points above the required level; then
 * the highest score. The search is exact (see the file comment).
 */
export function searchPlan(
  rules: Rules,
  start: Readonly<PlanStart>,
  conditions: readonly Readonly<BlockConditions>[],
  safetyMargin = 0,
): Plan {
  const blockCount = Math.min(rules.blockCount, conditions.length);
  const xenonSlots = rules.xenonTank + 1;
  const bucketCount = ORBITS.length * xenonSlots;
  const max = rules.goalMax;
  const complete = max | (max << GOAL_BITS) | (max << (2 * GOAL_BITS)) | (max << (3 * GOAL_BITS));

  // One "layer" per block boundary. A situation is three numbers at the same index:
  // its four goals packed into one key, its bucket (orbit and xenon), and its parent
  // in the layer before (to read the plan back at the end).
  const layerKeys: number[][] = [];
  const layerBuckets: number[][] = [];
  const layerParents: number[][] = [];

  const g0 = start.goals;
  layerKeys.push([
    g0.maps |
      (g0.elements << GOAL_BITS) |
      (g0.gravity << (2 * GOAL_BITS)) |
      (g0.magnetism << (3 * GOAL_BITS)),
  ]);
  layerBuckets.push([orbitIndex(start.orbit) * xenonSlots + start.xenon]);
  layerParents.push([-1]);

  let bestValue = Number.NEGATIVE_INFINITY;
  let bestLayer = 0;
  let bestIndex = 0;
  const scratch: Goals = { maps: 0, elements: 0, gravity: 0, magnetism: 0 };

  /** Scores the situation `index` of `layer` as an end point and remembers the best. */
  const consider = (layer: number, index: number, blocksLeft: number): void => {
    const key = (layerKeys[layer] as number[])[index] as number;
    scratch.maps = key & GOAL_MASK;
    scratch.elements = (key >> GOAL_BITS) & GOAL_MASK;
    scratch.gravity = (key >> (2 * GOAL_BITS)) & GOAL_MASK;
    scratch.magnetism = key >>> (3 * GOAL_BITS);
    const xenon = ((layerBuckets[layer] as number[])[index] as number) % xenonSlots;
    const value = endValue(rules, scratch, xenon, blocksLeft, safetyMargin);
    if (value > bestValue) {
      bestValue = value;
      bestLayer = layer;
      bestIndex = index;
    }
  };

  const firstBlock = Math.min(Math.max(0, start.block), blockCount);
  if (firstBlock >= blockCount || (layerKeys[0] as number[])[0] === complete) {
    consider(0, 0, (layerKeys[0] as number[])[0] === complete ? blockCount - firstBlock : 0);
  }

  // Whole-point gains of this block by [steps][orbit][goal].
  const gains = new Int32Array((rules.maxSteps + 1) * ORBITS.length * GOALS.length);
  const candidates: number[][] = [];
  for (let i = 0; i < bucketCount; i++) candidates.push([]);

  for (let block = firstBlock; block < blockCount; block++) {
    const layer = block - firstBlock;
    const keys = layerKeys[layer] as number[];
    const buckets = layerBuckets[layer] as number[];
    const c = conditions[block] as BlockConditions;

    for (let steps = 0; steps <= rules.maxSteps; steps++) {
      for (let o = 0; o < ORBITS.length; o++) {
        for (let g = 0; g < GOALS.length; g++) {
          gains[(steps * ORBITS.length + o) * GOALS.length + g] = gainOf(
            rules,
            GOALS[g] as GoalId,
            ORBITS[o] as Orbit,
            steps,
            c.sunlight,
            c.scienceFactor,
            c.gravityFactor,
            c.mapsBonus,
          );
        }
      }
    }

    // 1. Every allowed choice from every surviving situation.
    for (let i = 0; i < bucketCount; i++) (candidates[i] as number[]).length = 0;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i] as number;
      if (key === complete) continue; // all goals at 100: this plan has already ended
      const bucket = buckets[i] as number;
      const from = Math.floor(bucket / xenonSlots);
      const xenon = bucket % xenonSlots;
      const maps = key & GOAL_MASK;
      const elements = (key >> GOAL_BITS) & GOAL_MASK;
      const gravity = (key >> (2 * GOAL_BITS)) & GOAL_MASK;
      const magnetism = key >>> (3 * GOAL_BITS);
      for (let to = 0; to < ORBITS.length; to++) {
        const steps = to > from ? to - from : from - to;
        const cost = steps * rules.xenonPerStep;
        if (steps > 0) {
          if (steps > rules.maxSteps || cost > xenon) continue;
          if (gravity < rules.gate[ORBITS[to] as Orbit]) continue;
        }
        const base = (steps * ORBITS.length + to) * GOALS.length;
        const mapsGain = gains[base] as number;
        const mapsAfter =
          to === 0
            ? Math.max(maps, Math.min(rules.coarseMapsCap, maps + mapsGain))
            : Math.min(max, maps + mapsGain);
        const elementsAfter = Math.min(max, elements + (gains[base + 1] as number));
        const gravityAfter = Math.min(max, gravity + (gains[base + 2] as number));
        const magnetismAfter = Math.min(max, magnetism + (gains[base + 3] as number));
        const nextKey =
          mapsAfter |
          (elementsAfter << GOAL_BITS) |
          (gravityAfter << (2 * GOAL_BITS)) |
          (magnetismAfter << (3 * GOAL_BITS));
        (candidates[to * xenonSlots + (xenon - cost)] as number[]).push(nextKey * PARENT_RANGE + i);
      }
    }

    // 2. Per bucket, keep only the situations that no other one beats on every goal.
    const nextKeys: number[] = [];
    const nextBuckets: number[] = [];
    const nextParents: number[] = [];
    for (let bucket = 0; bucket < bucketCount; bucket++) {
      const list = candidates[bucket] as number[];
      if (list.length === 0) continue;
      // Highest key first: a situation can only be beaten by one with a higher key,
      // so one pass against the ones already kept is enough.
      list.sort(descending);
      const keptFrom = nextKeys.length;
      let previousKey = -1;
      for (let n = 0; n < list.length; n++) {
        const packed = list[n] as number;
        const key = Math.floor(packed / PARENT_RANGE);
        if (key === previousKey) continue;
        previousKey = key;
        const maps = key & GOAL_MASK;
        const elements = (key >> GOAL_BITS) & GOAL_MASK;
        const gravity = (key >> (2 * GOAL_BITS)) & GOAL_MASK;
        const magnetism = key >>> (3 * GOAL_BITS);
        let beaten = false;
        for (let k = keptFrom; k < nextKeys.length; k++) {
          const other = nextKeys[k] as number;
          if (
            (other & GOAL_MASK) >= maps &&
            ((other >> GOAL_BITS) & GOAL_MASK) >= elements &&
            ((other >> (2 * GOAL_BITS)) & GOAL_MASK) >= gravity &&
            other >>> (3 * GOAL_BITS) >= magnetism
          ) {
            beaten = true;
            break;
          }
        }
        if (beaten) continue;
        nextKeys.push(key);
        nextBuckets.push(bucket);
        nextParents.push(packed - key * PARENT_RANGE);
      }
    }
    layerKeys.push(nextKeys);
    layerBuckets.push(nextBuckets);
    layerParents.push(nextParents);

    // 3. Plans end after the last block, or as soon as all four goals are at 100.
    const last = block === blockCount - 1;
    for (let i = 0; i < nextKeys.length; i++) {
      if (last) consider(layer + 1, i, 0);
      else if (nextKeys[i] === complete) consider(layer + 1, i, blockCount - block - 1);
    }
  }

  // Read the best plan back through the parents.
  const orbits: Orbit[] = [];
  let index = bestIndex;
  for (let layer = bestLayer; layer > 0; layer--) {
    const bucket = (layerBuckets[layer] as number[])[index] as number;
    orbits.push(ORBITS[Math.floor(bucket / xenonSlots)] as Orbit);
    index = (layerParents[layer] as number[])[index] as number;
  }
  orbits.reverse();

  const endKey = (layerKeys[bestLayer] as number[])[bestIndex] as number;
  const goals: Goals = {
    maps: endKey & GOAL_MASK,
    elements: (endKey >> GOAL_BITS) & GOAL_MASK,
    gravity: (endKey >> (2 * GOAL_BITS)) & GOAL_MASK,
    magnetism: endKey >>> (3 * GOAL_BITS),
  };
  const xenonLeft = ((layerBuckets[bestLayer] as number[])[bestIndex] as number) % xenonSlots;
  const blocksLeft = endKey === complete ? blockCount - firstBlock - bestLayer : 0;
  return {
    startBlock: firstBlock,
    orbits,
    wins: allGoalsAt(goals, rules.required),
    score: planScore(rules, goals, xenonLeft, blocksLeft),
    goals,
    xenonLeft,
    blocksLeft,
  };
}

function descending(a: number, b: number): number {
  return b - a;
}

/**
 * Follows a fixed list of orbits from `start` under the given conditions and
 * reports where it leads, or which choice the rules would refuse. Used to check
 * plans (for example the real mission's order) without running a full session.
 */
export function evaluatePlan(
  rules: Rules,
  start: Readonly<PlanStart>,
  conditions: readonly Readonly<BlockConditions>[],
  orbits: readonly Orbit[],
): PlanReplay {
  const blockCount = Math.min(rules.blockCount, conditions.length);
  const goals: Goals = { ...start.goals };
  let orbit = start.orbit;
  let xenon = start.xenon;
  let block = start.block;
  let rejectedAt = -1;
  let reason: RejectReason | null = null;

  for (let i = 0; i < orbits.length && block < blockCount; i++) {
    if (allGoalsAt(goals, rules.goalMax)) break;
    const to = orbits[i] as Orbit;
    const steps = orbitSteps(orbit, to);
    if (steps > 0) {
      if (steps > rules.maxSteps) reason = 'too-far';
      else if (goals.gravity < rules.gate[to]) reason = 'orbit-locked';
      else if (xenon < steps * rules.xenonPerStep) reason = 'no-xenon';
      if (reason !== null) {
        rejectedAt = i;
        break;
      }
    }
    const c = conditions[block] as BlockConditions;
    for (const goal of GOALS) {
      const gain = gainOf(
        rules,
        goal,
        to,
        steps,
        c.sunlight,
        c.scienceFactor,
        c.gravityFactor,
        c.mapsBonus,
      );
      goals[goal] = applyGain(rules, goal, to, goals[goal], gain);
    }
    xenon -= steps * rules.xenonPerStep;
    orbit = to;
    block += 1;
  }

  const blocksLeft = allGoalsAt(goals, rules.goalMax) ? blockCount - block : 0;
  return {
    valid: reason === null,
    rejectedAt,
    reason,
    blocksPlayed: block - start.block,
    wins: allGoalsAt(goals, rules.required),
    score: planScore(rules, goals, xenon, blocksLeft),
    goals,
    xenonLeft: xenon,
    blocksLeft,
  };
}

/**
 * The best plan for the rest of a session, using only what the player can see in
 * `state`: the forecast. Surprise incidents are not known, so they are ignored.
 *
 * While a block is still playing, the plan starts with the block after it.
 */
export function planFromState(state: Readonly<State>, safetyMargin = 0): Plan {
  const playing = state.phase === 'busy';
  const goals = playing ? state.busy.end : state.goals;
  const start: PlanStart = {
    block: playing ? state.block + 1 : state.block,
    orbit: state.orbit,
    xenon: state.xenon,
    goals: {
      maps: goals.maps,
      elements: goals.elements,
      gravity: goals.gravity,
      magnetism: goals.magnetism,
    },
  };
  return searchPlan(rulesFor(state.relaxed), start, forecastConditions(state), safetyMargin);
}

/** The best plan for a whole session of this seed, by the forecast (surprises ignored). */
export function bestPlan(seed: number, options: { relaxed?: boolean } = {}): Plan {
  const sim = new OrbitOpsSim(seed, { relaxed: options.relaxed === true });
  return planFromState(sim.state);
}

/**
 * The score of the best plan for this seed by the forecast, assuming the verdict
 * is right. Surprise incidents are ignored, so a real session can end a little
 * above or below it. For medal calibration and tests.
 */
export function bestPlanScore(seed: number, options: { relaxed?: boolean } = {}): number {
  return bestPlan(seed, options).score;
}

/**
 * The best plan for a scenario when its surprises are known in advance. No player
 * can do this; tests use it to prove that a seed is winnable at all.
 */
export function hindsightPlan(scenario: Readonly<Scenario>, relaxed = false): Plan {
  const rules = rulesFor(relaxed);
  const start: PlanStart = {
    block: 0,
    orbit: CONFIG.orbits.start,
    xenon: rules.xenonTank,
    goals: { maps: 0, elements: 0, gravity: 0, magnetism: 0 },
  };
  return searchPlan(rules, start, actualConditions(scenario, relaxed), 0);
}

/** hindsightPlan() for the scenario a seed generates. */
export function hindsightPlanForSeed(seed: number, relaxed = false): Plan {
  return hindsightPlan(createScenario(seed), relaxed);
}
