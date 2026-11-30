/**
 * ORBIT OPS - scripted players ("bots").
 *
 * The bots play the real rules through the same Input a human uses. The balance
 * tests run them over hundreds of seeds to prove that the game is winnable, fair
 * and not too easy:
 *
 *  - 'expert'   plans all remaining blocks with the visible forecast and picks the
 *               best plan; gives the verdict that fits the clues best.
 *  - 'casual'   a plausible first-time player: greedy (always works on the lowest
 *               goal), mostly ignores the forecast, sometimes mis-taps or overlooks
 *               an option, and takes its time.
 *  - 'careless' ignores the lesson of the game: any allowed orbit, any verdict.
 *  - 'idle'     never touches anything.
 *
 * Bots only read `sim.state`, which holds what a player can see. They never look
 * at the hidden scenario. Each bot has its own seeded random stream, so a bot
 * session is as repeatable as the rules themselves.
 */

import type { Rng } from '@/engine/api';
import { createRng } from '@/engine/rng';
import { CONFIG } from './config';
import { type Plan, planFromState } from './plan';
import {
  applyGain,
  type BlockInfo,
  type BlockPreview,
  type ClueId,
  createInput,
  GOALS,
  type GoalId,
  type Goals,
  gainOf,
  type Input,
  leadingStories,
  ORBITS,
  type Orbit,
  orbitIndex,
  orbitSteps,
  previewBlock,
  rulesFor,
  STORIES,
  type State,
  type Story,
  tallyClues,
} from './sim';

/** The four scripted players. */
export type BotPolicy = 'expert' | 'casual' | 'careless' | 'idle';

/** All policies, strongest first. */
export const BOT_POLICIES: readonly BotPolicy[] = ['expert', 'casual', 'careless', 'idle'];

/** What a bot needs from a simulation: its visible state. */
export interface BotView {
  readonly state: Readonly<State>;
}

/**
 * A bot: call it once per step with the simulation and pass the result to
 * sim.step(). The returned Input object is reused between calls.
 */
export type Bot = (sim: BotView) => Input;

/** How a policy picks its actions once its thinking time is over. */
interface Brain {
  orbit(state: Readonly<State>): Orbit;
  verdict(state: Readonly<State>): Story;
}

/** Thinking times of a policy (see CONFIG.bots). */
interface Pace {
  readonly thinkSeconds: readonly [number, number];
  readonly firstThinkExtraSeconds: number;
  readonly verdictThinkSeconds: readonly [number, number];
}

/** Marks "the verdict" in the bot's memory of what it has already timed. */
const VERDICT_TURN = -2;

function newPreview(): BlockPreview {
  return {
    orbit: 'A',
    allowed: false,
    reason: null,
    steps: 0,
    xenonCost: 0,
    xenonAfter: 0,
    scienceTime: 1,
    sunlight: 1,
    conjunction: false,
    gains: { maps: 0, elements: 0, gravity: 0, magnetism: 0 },
    after: { maps: 0, elements: 0, gravity: 0, magnetism: 0 },
  };
}

/** The orbits that may be chosen right now (the current orbit is always among them). */
function allowedOrbits(state: Readonly<State>, scratch: BlockPreview): Orbit[] {
  const allowed: Orbit[] = [];
  for (const orbit of ORBITS) {
    if (previewBlock(state, orbit, scratch).allowed) allowed.push(orbit);
  }
  return allowed;
}

/**
 * The expert's verdict: the story that fits the most revealed clues, counting
 * "does not rule it out" as half a fit. Still tied: the story more findings point
 * straight at; then the first in the fixed order (the leading hypothesis).
 */
export function expertVerdict(clues: Readonly<Record<GoalId, ClueId | null>>): Story {
  const best = leadingStories(clues, 'fit');
  const votes = tallyClues(clues, 'votes');
  let pick = best[0] as Story;
  for (const story of best) if (votes[story] > votes[pick]) pick = story;
  return pick;
}

// ---------------------------------------------------------------------------
// expert
// ---------------------------------------------------------------------------

/**
 * Plans the rest of the session with the forecast and follows the plan. After a
 * surprise (the block did not end as forecast) it plans again from where it is.
 */
function expertBrain(): Brain {
  const scratch = newPreview();
  let plan: Plan | null = null;
  // What the plan expects to see at the next decision.
  let expectedBlock = -1;
  let expectedOrbit: Orbit = 'A';
  let expectedXenon = 0;
  const expectedGoals = { maps: 0, elements: 0, gravity: 0, magnetism: 0 };

  const onTrack = (state: Readonly<State>): boolean => {
    if (plan === null || state.block !== expectedBlock) return false;
    if (state.block - plan.startBlock >= plan.orbits.length) return false;
    if (state.orbit !== expectedOrbit || state.xenon !== expectedXenon) return false;
    for (const goal of GOALS) if (state.goals[goal] !== expectedGoals[goal]) return false;
    return true;
  };

  return {
    orbit(state) {
      if (!onTrack(state)) plan = planFromState(state, CONFIG.bots.expert.safetyMargin);
      const current = plan as Plan;
      const choice = current.orbits[state.block - current.startBlock] ?? state.orbit;
      const preview = previewBlock(state, choice, scratch);
      expectedBlock = state.block + 1;
      expectedOrbit = choice;
      expectedXenon = preview.xenonAfter;
      for (const goal of GOALS) expectedGoals[goal] = preview.after[goal];
      return choice;
    },
    verdict(state) {
      return expertVerdict(state.clues);
    },
  };
}

// ---------------------------------------------------------------------------
// casual
// ---------------------------------------------------------------------------

/** True when a later block is forecast clearly brighter than the one being decided. */
function brighterAhead(state: Readonly<State>): boolean {
  const now = (state.blocks[state.block] as BlockInfo).sunlightForecast;
  const clearly = now + CONFIG.bots.casual.worthWaitingFor;
  for (let b = state.block + 1; b < state.blocks.length; b++) {
    if ((state.blocks[b] as BlockInfo).sunlightForecast >= clearly) return true;
  }
  return false;
}

/**
 * Greedy: raise the lowest unfinished goal with the orbit that gains the most for
 * it in this block. When `useForecast` is false the bot judges orbits by their
 * nominal yields, as if the Sun always shone and the radio link never dropped.
 */
function greedyOrbit(
  state: Readonly<State>,
  allowed: readonly Orbit[],
  useForecast: boolean,
  misread: Readonly<Goals>,
  scratch: BlockPreview,
): Orbit {
  const rules = rulesFor(state.relaxed);
  const info = state.blocks[state.block] as BlockInfo;
  // "Lowest" as the bot sees it: the bars are judged by eye, not read to the point.
  const order = GOALS.filter((goal) => state.goals[goal] < rules.goalMax).sort(
    (a, b) => state.goals[a] + misread[a] - (state.goals[b] + misread[b]),
  );
  for (const goal of order) {
    if (
      useForecast &&
      goal === 'maps' &&
      info.sunlightForecast < CONFIG.sunlight.darkBelow &&
      brighterAhead(state)
    ) {
      continue; // cameras need light: come back to the maps when it is brighter
    }
    let best: Orbit | null = null;
    let bestGain = 0;
    let bestSteps = 0;
    for (const orbit of allowed) {
      const steps = orbitSteps(state.orbit, orbit);
      let gain: number;
      if (useForecast) {
        gain = previewBlock(state, orbit, scratch).gains[goal];
      } else {
        const before = state.goals[goal];
        const nominal = gainOf(rules, goal, orbit, steps, 1, 1, 1, 0);
        gain = applyGain(rules, goal, orbit, before, nominal) - before;
      }
      if (gain > bestGain || (gain === bestGain && best !== null && steps < bestSteps)) {
        best = orbit;
        bestGain = gain;
        bestSteps = steps;
      }
    }
    if (best !== null && bestGain > 0) return best;
  }
  return state.orbit;
}

function casualBrain(rng: Rng): Brain {
  const scratch = newPreview();
  const habits = CONFIG.bots.casual;
  const misread: Goals = { maps: 0, elements: 0, gravity: 0, magnetism: 0 };
  return {
    orbit(state) {
      const allowed = allowedOrbits(state, scratch);
      // Misses an opportunity: does not look for a better orbit this time.
      if (rng.chance(habits.missChance)) return state.orbit;
      const useForecast = rng.chance(habits.useForecastChance);
      for (const goal of GOALS) {
        misread[goal] = rng.range(-habits.misreadPoints, habits.misreadPoints);
      }
      const choice = greedyOrbit(state, allowed, useForecast, misread, scratch);
      // Small mistake: taps the button next to the intended one.
      if (rng.chance(habits.slipChance)) {
        const index = orbitIndex(choice);
        const neighbours = allowed.filter((orbit) => Math.abs(orbitIndex(orbit) - index) === 1);
        if (neighbours.length > 0) return rng.pick(neighbours);
      }
      return choice;
    },
    verdict(state) {
      // Simple majority of what the clues point to; a coin toss on a tie.
      return rng.pick(leadingStories(state.clues, 'votes'));
    },
  };
}

// ---------------------------------------------------------------------------
// careless
// ---------------------------------------------------------------------------

function carelessBrain(rng: Rng): Brain {
  const scratch = newPreview();
  return {
    orbit(state) {
      return rng.pick(allowedOrbits(state, scratch));
    },
    verdict() {
      return rng.pick(STORIES);
    },
  };
}

// ---------------------------------------------------------------------------
// createBot
// ---------------------------------------------------------------------------

/**
 * Creates a scripted player.
 *
 *   const sim = new OrbitOpsSim(seed, { relaxed: false });
 *   const bot = createBot('expert', seed);
 *   while (sim.state.phase !== 'over') sim.step(bot(sim), FIXED_DT);
 *
 * `seed` drives the bot's own randomness (thinking times, slips); it is
 * independent of the session's seed even when the same number is used for both.
 */
export function createBot(policy: BotPolicy, seed: number): Bot {
  const input = createInput();
  if (policy === 'idle') return () => input;

  const rng = createRng(seed).fork(`orbit-ops/bot/${policy}`);
  const pace: Pace = CONFIG.bots[policy];
  const brain =
    policy === 'expert'
      ? expertBrain()
      : policy === 'casual'
        ? casualBrain(rng)
        : carelessBrain(rng);

  // The turn (block index, or VERDICT_TURN) the bot is currently thinking about.
  let turn = -1;
  let actAt = 0;
  let acted = false;

  return (sim) => {
    const state = sim.state;
    input.chooseOrbit = null;
    input.chooseVerdict = null;

    if (state.phase === 'decision') {
      if (turn !== state.block) {
        turn = state.block;
        acted = false;
        const extra = state.block === 0 ? pace.firstThinkExtraSeconds : 0;
        const wanted = rng.range(pace.thinkSeconds[0], pace.thinkSeconds[1]) + extra;
        actAt = Math.max(0, Math.min(wanted, state.phaseLimit - CONFIG.bots.timerMarginSeconds));
      }
      if (state.phaseTime >= actAt) {
        // If an earlier choice for this block was refused, fall back to staying.
        input.chooseOrbit = acted ? state.orbit : brain.orbit(state);
        acted = true;
      }
    } else if (state.phase === 'verdict') {
      if (turn !== VERDICT_TURN) {
        turn = VERDICT_TURN;
        const wanted = rng.range(pace.verdictThinkSeconds[0], pace.verdictThinkSeconds[1]);
        actAt = Math.max(0, Math.min(wanted, state.phaseLimit - CONFIG.bots.timerMarginSeconds));
      }
      if (state.phaseTime >= actAt) input.chooseVerdict = brain.verdict(state);
    }
    return input;
  };
}
