/**
 * ORBIT OPS - the rules of the game as a pure simulation.
 *
 * A turn-based planning puzzle about the 26 months of science at asteroid Psyche.
 * Each of the 13 two-month turns ("blocks") the player picks one of four orbits.
 * Every orbit suits different instruments, cameras need sunlight, transfers cost
 * xenon and time, and low orbits only unlock once the gravity field is known. At
 * the end the player weighs the clues and gives a verdict on what Psyche is.
 *
 * This file knows nothing about the screen: no DOM, no canvas, no audio, no
 * timers and no Math.random(). Time only passes through step(dt), and everything
 * random comes from the seed. The same seed and the same inputs therefore always
 * give exactly the same session, which is what lets the bots (bots.ts) and the
 * tests prove that the game is winnable and fair before any pixel is drawn.
 *
 * HOW A SESSION FLOWS
 *   'decision'  The player picks the orbit of the next block (Input.chooseOrbit).
 *               If the countdown runs out, the current orbit is kept.
 *   'busy'      The block plays out for CONFIG.time.blockSeconds. The goals rise
 *               smoothly; clues and milestones are raised as the bars pass them.
 *               ... 13 blocks, or fewer if all four goals reach 100 early ...
 *   'verdict'   The player says what Psyche is (Input.chooseVerdict).
 *   'over'      describeOutcome(state) tells how it went.
 *
 * FOR THE VIEW
 *   const sim = new OrbitOpsSim(seed, { relaxed });
 *   for (const event of sim.step(input, FIXED_DT)) { ... }   // once per fixed step
 *   previewBlock(sim.state, 'B')    // yields, costs, allowed or why not, before committing
 * Read `sim.state` to draw; never write to it. All numbers live in config.ts.
 *
 * Sections of this file: vocabulary, clues, rule numbers, formulas, the seeded
 * scenario, state, input and events, choice check and preview, score and outcome,
 * and the simulation class itself.
 */

import type { Rng } from '@/engine/api';
import { clamp01, lerp } from '@/engine/math';
import { createRng } from '@/engine/rng';
import { CONFIG } from './config';

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/** One of the four science orbits. A is the highest, D the lowest. */
export type Orbit = 'A' | 'B' | 'C' | 'D';

/** The four science goals, each measured by a different instrument. */
export type GoalId = 'maps' | 'elements' | 'gravity' | 'magnetism';

/**
 * The three ideas about what Psyche is. Which one is true is chosen by the seed.
 *  - 'core':     part of the metal core of an early planetesimal (the leading idea).
 *  - 'unmelted': a metal-rich body that never melted into layers.
 *  - 'mixed':    a jumbled mix of metal, rock and empty space that needs a new explanation.
 * (facts: origin-leading-hypothesis, origin-pi-ranked-ideas, origin-alternatives,
 * origin-density-problem)
 */
export type Story = 'core' | 'unmelted' | 'mixed';

/**
 * Where the session is:
 *  - 'decision': waiting for the player to pick the orbit of the next block.
 *  - 'busy':     a block is playing out (CONFIG.time.blockSeconds).
 *  - 'verdict':  all blocks are done; waiting for the player's verdict.
 *  - 'over':     finished; see describeOutcome().
 */
export type Phase = 'decision' | 'busy' | 'verdict' | 'over';

/**
 * The seeded surprises (the design document calls them "events"):
 *  - 'safe-mode':   a computer reset; the block's science is halved. Not forecast.
 *  - 'conjunction': the Sun blocks the radio path; no gravity science. Forecast from the start.
 *  - 'clear-view':  the lighting is better than forecast. Revealed when the block is played.
 *  - 'haze':        the lighting is worse than forecast. Revealed when the block is played.
 *                   (Only a name: Psyche has no air. Show it as deeper shadows, not weather.)
 *  - 'discovery':   an interesting feature; extra maps if the cameras got any light.
 */
export const INCIDENT_KINDS = [
  'safe-mode',
  'conjunction',
  'clear-view',
  'haze',
  'discovery',
] as const;
/** One of the incident kinds listed in INCIDENT_KINDS. */
export type IncidentKind = (typeof INCIDENT_KINDS)[number];

/** Stable ids of the reasons why an action is refused (each needs a message in the content). */
export const REJECT_REASONS = [
  /** An orbit was chosen while a block is still playing. */
  'busy',
  /** Not enough xenon left for this transfer. */
  'no-xenon',
  /** The safety gate: the gravity field is not known well enough for this orbit yet. */
  'orbit-locked',
  /** More steps than a single transfer can cover (cannot happen with four orbits). */
  'too-far',
  /** The value is not one of the four orbits. */
  'invalid-orbit',
  /** The value is not one of the three stories. */
  'invalid-verdict',
  /** An orbit was chosen but all blocks are done: the verdict is due. */
  'verdict-pending',
  /** A verdict was given before the last block was finished. */
  'verdict-not-open',
  /** The session has ended. */
  'session-over',
] as const;
/** One of the reject reasons listed in REJECT_REASONS. */
export type RejectReason = (typeof REJECT_REASONS)[number];

/**
 * Stable ids of how a session can end. The first three are successes (all four
 * goals reached the required level); they differ in the verdict.
 */
export const REASON_IDS = [
  /** Success, and the verdict was right. */
  'verdict-right',
  /** Success, but the verdict was wrong. */
  'verdict-wrong',
  /** Success, but the verdict timer ran out. */
  'verdict-none',
  /** Failure: at least one goal stayed below the required level. */
  'goals-unmet',
] as const;
/** One of the ending reasons listed in REASON_IDS. */
export type ReasonId = (typeof REASON_IDS)[number];

/** Medal names, as in the content model. */
export type Medal = 'bronze' | 'silver' | 'gold';

/** The four orbits from highest to lowest. Neighbours in this list are one transfer step apart. */
export const ORBITS: readonly Orbit[] = CONFIG.orbits.order;

/** The four goals in the order used everywhere (HUD, events, score). */
export const GOALS: readonly GoalId[] = ['maps', 'elements', 'gravity', 'magnetism'];

/** The three stories in a fixed order. */
export const STORIES: readonly Story[] = ['core', 'unmelted', 'mixed'];

/**
 * The real mission's orbit for each of the 13 blocks (A, B1, D, C, B2). The real
 * plan does not simply step down: it follows the sunlight (fact: orbits-order).
 */
export const REAL_MISSION_ORDER: readonly Orbit[] = CONFIG.realMission.blocks;

/** A value for each of the four goals. */
export interface Goals {
  maps: number;
  elements: number;
  gravity: number;
  magnetism: number;
}

// ---------------------------------------------------------------------------
// Clues
// ---------------------------------------------------------------------------

/**
 * What each instrument can find, by the story the finding points to. Reaching
 * the required level of a goal reveals one of its three findings.
 */
export const CLUES = {
  /** Cameras: what the surface looks like. */
  maps: {
    core: 'maps.layered-metal',
    unmelted: 'maps.uniform-plains',
    mixed: 'maps.patchwork',
  },
  /** Gamma-ray and neutron spectrometer: what the surface is made of. */
  elements: {
    core: 'elements.iron-meteorite',
    unmelted: 'elements.unlike-core',
    mixed: 'elements.varied',
  },
  /** Radio tracking: how the mass is spread inside. */
  gravity: {
    core: 'gravity.dense-centre',
    unmelted: 'gravity.even',
    mixed: 'gravity.porous',
  },
  /** Magnetometer: leftover magnetism. */
  magnetism: {
    core: 'magnetism.strong',
    unmelted: 'magnetism.none',
    mixed: 'magnetism.weak-patchy',
  },
} as const;

/** Stable id of one finding, e.g. 'magnetism.strong'. */
export type ClueId = (typeof CLUES)[GoalId][Story];

/**
 * A single measurement is rarely proof. For each finding this lists the OTHER
 * stories it does not rule out. In every session exactly one clue is such an
 * "odd one out": it points to another story although it also fits the truth, so
 * a verdict is only safe once it agrees with the majority of at least three clues.
 *
 * This table is a gameplay simplification, not a published result. It is anchored
 * to the fact sheets in four places: a strong leftover magnetic field would be
 * strong evidence for a core, so that finding never misleads (fact:
 * why-magnetic-field-test); finding no field would not prove the opposite (fact:
 * magnetometer-what-and-why); the measured density only fits a core if the body
 * is full of empty space (fact: origin-density-problem); and telescopes already
 * suggest a patchwork surface while the core idea still leads (fact:
 * asteroid-surface-varied).
 */
export const CLUE_ALSO_FITS: Readonly<Record<ClueId, readonly Story[]>> = {
  'maps.layered-metal': [],
  'maps.uniform-plains': ['core', 'mixed'],
  'maps.patchwork': ['core', 'unmelted'],
  'elements.iron-meteorite': ['mixed'],
  'elements.unlike-core': ['mixed'],
  'elements.varied': ['core', 'unmelted'],
  'gravity.dense-centre': ['mixed'],
  'gravity.even': ['core', 'mixed'],
  'gravity.porous': ['core', 'unmelted'],
  'magnetism.strong': [],
  'magnetism.none': ['core', 'mixed'],
  'magnetism.weak-patchy': ['core'],
};

/** The story a finding points to on its face (the column of CLUES it sits in). */
export function clueStory(clue: ClueId): Story {
  for (let g = 0; g < GOALS.length; g++) {
    const row = CLUES[GOALS[g] as GoalId];
    for (let i = 0; i < STORIES.length; i++) {
      const story = STORIES[i] as Story;
      if (row[story] === clue) return story;
    }
  }
  return 'core';
}

/**
 * How well a story fits one finding: 1 when the finding points straight at it,
 * 0.5 when the finding merely does not rule it out, 0 when it speaks against it.
 */
export function clueFit(clue: ClueId, story: Story): number {
  if (clueStory(clue) === story) return 1;
  return CLUE_ALSO_FITS[clue].includes(story) ? 0.5 : 0;
}

/**
 * Adds up the revealed clues for each story.
 * - 'votes' counts only what each finding points to (a simple majority).
 * - 'fit' also gives half a point to stories a finding does not rule out.
 * The view can use it to show how the evidence is stacking up.
 */
export function tallyClues(
  clues: Readonly<Record<GoalId, ClueId | null>>,
  mode: 'votes' | 'fit',
): Record<Story, number> {
  const tally: Record<Story, number> = { core: 0, unmelted: 0, mixed: 0 };
  for (let g = 0; g < GOALS.length; g++) {
    const clue = clues[GOALS[g] as GoalId];
    if (clue === null) continue;
    for (let i = 0; i < STORIES.length; i++) {
      const story = STORIES[i] as Story;
      const fit = clueFit(clue, story);
      tally[story] += mode === 'votes' ? (fit === 1 ? 1 : 0) : fit;
    }
  }
  return tally;
}

/**
 * The stories the revealed clues favour most (see tallyClues for the two modes).
 * More than one story on a tie; all three while no clue is revealed.
 */
export function leadingStories(
  clues: Readonly<Record<GoalId, ClueId | null>>,
  mode: 'votes' | 'fit',
): Story[] {
  const tally = tallyClues(clues, mode);
  const best = Math.max(tally.core, tally.unmelted, tally.mixed);
  return STORIES.filter((story) => tally[story] === best);
}

// ---------------------------------------------------------------------------
// Rules of one mode (normal or relaxed)
// ---------------------------------------------------------------------------

/** The numbers of config.ts as the rules use them, with relaxed mode already applied. */
export interface Rules {
  readonly relaxed: boolean;
  readonly blockCount: number;
  readonly xenonTank: number;
  readonly xenonPerStep: number;
  readonly timePerStep: number;
  readonly maxSteps: number;
  readonly required: number;
  readonly goalMax: number;
  readonly coarseMapsCap: number;
  readonly gate: Readonly<Record<Orbit, number>>;
  readonly yields: Readonly<Record<GoalId, Readonly<Record<Orbit, number>>>>;
  readonly safeModeFactor: number;
  readonly sunlightShift: number;
  readonly discoveryMaps: number;
}

/** Builds the rule numbers of one mode from CONFIG. */
function buildRules(relaxed: boolean): Rules {
  return Object.freeze({
    relaxed,
    blockCount: CONFIG.mission.blockCount,
    xenonTank: relaxed ? CONFIG.relaxed.xenonTank : CONFIG.xenon.tank,
    xenonPerStep: CONFIG.xenon.perStep,
    timePerStep: CONFIG.transfer.timePerStep,
    maxSteps: CONFIG.transfer.maxSteps,
    required: CONFIG.goals.required,
    goalMax: CONFIG.goals.max,
    coarseMapsCap: CONFIG.goals.coarseMapsCap,
    gate: CONFIG.orbits.gravityGate,
    yields: CONFIG.yields,
    safeModeFactor: relaxed ? CONFIG.relaxed.safeModeFactor : CONFIG.incidents.safeModeFactor,
    sunlightShift: CONFIG.incidents.sunlightShift,
    discoveryMaps: CONFIG.incidents.discoveryMaps,
  });
}

// Built once and frozen: constants, not state. Sessions only ever read them.
const NORMAL_RULES = buildRules(false);
const RELAXED_RULES = buildRules(true);

/** The rule numbers for normal or relaxed mode. */
export function rulesFor(relaxed: boolean): Rules {
  return relaxed ? RELAXED_RULES : NORMAL_RULES;
}

// ---------------------------------------------------------------------------
// Small formulas (shared by the rules, the preview, the planner and the bots)
// ---------------------------------------------------------------------------

/** Position of an orbit in the height order: A = 0 (highest) ... D = 3 (lowest). */
export function orbitIndex(orbit: Orbit): number {
  return orbit === 'A' ? 0 : orbit === 'B' ? 1 : orbit === 'C' ? 2 : 3;
}

/** True for the four orbit letters; guards against bad values from outside TypeScript. */
export function isOrbit(value: unknown): value is Orbit {
  return value === 'A' || value === 'B' || value === 'C' || value === 'D';
}

/** True for the three story ids. */
export function isStory(value: unknown): value is Story {
  return value === 'core' || value === 'unmelted' || value === 'mixed';
}

/** Number of transfer steps between two orbits (neighbours are 1 step apart; staying is 0). */
export function orbitSteps(from: Orbit, to: Orbit): number {
  return Math.abs(orbitIndex(from) - orbitIndex(to));
}

/**
 * Share of a block that is left for science after a transfer of `steps` steps.
 * Real transfers between Psyche's orbits take weeks to months of gentle thrusting
 * (facts: orbit-b, orbit-d), so moving costs observing time.
 */
export function scienceTime(steps: number): number {
  return Math.max(0, 1 - CONFIG.transfer.timePerStep * steps);
}

/** What the instruments have to work with during one block. */
export interface BlockConditions {
  /** Sunlight the cameras get, 0..1. */
  sunlight: number;
  /** 1 normally; less when the spacecraft spent part of the block in safe mode. */
  scienceFactor: number;
  /** 1 normally; 0 during a solar conjunction (no radio tracking). */
  gravityFactor: number;
  /** Extra maps points from a discovery (given only if there is any light). */
  mapsBonus: number;
}

/**
 * Whole points one goal gains in one block, before the caps of applyGain().
 * Gains are rounded to whole points so that the HUD, the preview and the result
 * always agree.
 *
 * @param sunlight       sunlight the cameras get, 0..1
 * @param scienceFactor  1 normally; less when part of the block was lost to safe mode
 * @param gravityFactor  1 normally; 0 during a solar conjunction
 * @param mapsBonus      extra maps points from a discovery (only with some light)
 */
export function gainOf(
  rules: Rules,
  goal: GoalId,
  orbit: Orbit,
  steps: number,
  sunlight: number,
  scienceFactor: number,
  gravityFactor: number,
  mapsBonus: number,
): number {
  // A transfer uses up part of the block; what is left is observing time.
  const time = Math.max(0, 1 - rules.timePerStep * steps);
  let raw = rules.yields[goal][orbit] * time * scienceFactor;
  if (goal === 'maps') {
    // Cameras need sunlight: no light, no maps.
    raw *= sunlight;
    if (sunlight > 0) raw += mapsBonus;
  } else if (goal === 'gravity') {
    // Gravity is measured by tracking the radio signal from Earth.
    raw *= gravityFactor;
  }
  // The tiny offset makes exact halves round up even after floating-point noise.
  return Math.round(raw + 1e-9);
}

/** gainOf() for a set of block conditions. */
export function blockGain(
  rules: Rules,
  goal: GoalId,
  orbit: Orbit,
  steps: number,
  conditions: Readonly<BlockConditions>,
): number {
  return gainOf(
    rules,
    goal,
    orbit,
    steps,
    conditions.sunlight,
    conditions.scienceFactor,
    conditions.gravityFactor,
    conditions.mapsBonus,
  );
}

/**
 * Fills `out` with what the instruments really get in a block: the forecast
 * sunlight, changed by the block's incident (or 'none'). The one place where the
 * effect of each incident is written down.
 */
export function blockConditions(
  rules: Rules,
  sunlightForecast: number,
  incident: IncidentKind | 'none',
  out: BlockConditions,
): BlockConditions {
  out.sunlight = sunlightForecast;
  out.scienceFactor = 1;
  out.gravityFactor = 1;
  out.mapsBonus = 0;
  if (incident === 'safe-mode') {
    // A computer reset: the spacecraft waits for instructions and loses observing time.
    out.scienceFactor = rules.safeModeFactor;
  } else if (incident === 'conjunction') {
    // The Sun blocks the radio path to Earth: no tracking, so no gravity science.
    out.gravityFactor = 0;
  } else if (incident === 'clear-view') {
    out.sunlight = Math.round(clamp01(sunlightForecast + rules.sunlightShift) * 100) / 100;
  } else if (incident === 'haze') {
    out.sunlight = Math.round(clamp01(sunlightForecast - rules.sunlightShift) * 100) / 100;
  } else if (incident === 'discovery') {
    out.mapsBonus = rules.discoveryMaps;
  }
  return out;
}

/** Value of a goal after gaining `gain` points in `orbit`, with the caps applied. */
export function applyGain(
  rules: Rules,
  goal: GoalId,
  orbit: Orbit,
  before: number,
  gain: number,
): number {
  if (goal === 'maps' && orbit === 'A') {
    // Maps made from the highest orbit are coarse: they never lift the goal past the cap.
    return Math.max(before, Math.min(rules.coarseMapsCap, before + gain));
  }
  return Math.min(rules.goalMax, before + gain);
}

/** PROGRESS: average over the four goals of min(goal, required) / required. 0..1. */
export function progressOf(goals: Readonly<Goals>): number {
  const required = CONFIG.goals.required;
  return (
    (Math.min(goals.maps, required) +
      Math.min(goals.elements, required) +
      Math.min(goals.gravity, required) +
      Math.min(goals.magnetism, required)) /
    (4 * required)
  );
}

/** True when all four goals have reached `level`. */
export function allGoalsAt(goals: Readonly<Goals>, level: number): boolean {
  return (
    goals.maps >= level &&
    goals.elements >= level &&
    goals.gravity >= level &&
    goals.magnetism >= level
  );
}

/** The medal a final score earns. Medals are only given for successful missions. */
export function medalFor(score: number, success: boolean): Medal | null {
  if (!success) return null;
  if (score >= CONFIG.medals.gold) return 'gold';
  if (score >= CONFIG.medals.silver) return 'silver';
  if (score >= CONFIG.medals.bronze) return 'bronze';
  return null;
}

/**
 * Seconds the player gets for one orbit decision.
 *
 * Normally CONFIG.time.decisionSeconds, but all decisions of a session share one
 * planning-time bank. When the bank runs low the limit shrinks, yet never below
 * CONFIG.time.minDecisionSeconds for this and every later decision.
 */
export function decisionLimit(thinkBank: number, decisionsAfterThis: number): number {
  const t = CONFIG.time;
  const spare = thinkBank - decisionsAfterThis * t.minDecisionSeconds;
  return Math.min(t.decisionSeconds, Math.max(t.minDecisionSeconds, spare));
}

/**
 * Seconds the player gets for the verdict: CONFIG.time.verdictSeconds plus
 * whatever is left in the planning-time bank, up to CONFIG.time.verdictMaxSeconds.
 * A player who planned quickly gets more time to weigh the clues.
 */
export function verdictLimit(thinkBank: number): number {
  const t = CONFIG.time;
  return Math.min(t.verdictMaxSeconds, t.verdictSeconds + Math.max(0, thinkBank));
}

/**
 * The longest a session can possibly last, whatever the player does: the whole
 * planning-time bank (spent on decisions or carried over to the verdict), every
 * block played out and the basic verdict timer. This is the rule that guarantees
 * an end.
 */
export function maxSessionSeconds(): number {
  const t = CONFIG.time;
  return t.thinkBankSeconds + CONFIG.mission.blockCount * t.blockSeconds + t.verdictSeconds;
}

/** The calendar months one block covers; block 0 is August to September 2029. */
export function blockCalendar(block: number): {
  startYear: number;
  startMonth: number;
  endYear: number;
  endMonth: number;
} {
  const m = CONFIG.mission;
  const first = m.startMonth - 1 + block * m.monthsPerBlock;
  const last = first + m.monthsPerBlock - 1;
  return {
    startYear: m.startYear + Math.floor(first / 12),
    startMonth: (first % 12) + 1,
    endYear: m.startYear + Math.floor(last / 12),
    endMonth: (last % 12) + 1,
  };
}

// ---------------------------------------------------------------------------
// Scenario: everything the seed decides
// ---------------------------------------------------------------------------

/** One seeded surprise and the block (0-based) in which it happens. */
export interface Incident {
  block: number;
  kind: IncidentKind;
}

/**
 * Everything the seed decides. The sunlight forecast and a conjunction are shown
 * to the player from the start; the other incidents, the truth and the odd clue
 * stay hidden inside the simulation until they are revealed by play.
 */
export interface Scenario {
  /** The seed as actually used (a whole number 0 .. 4294967295). */
  seed: number;
  /** Forecast sunlight per block, 0..1. */
  sunlight: number[];
  /** Two or three incidents in different blocks, sorted by block; never in the first block. */
  incidents: Incident[];
  /** What Psyche really is in this session. */
  truth: Story;
  /** The goal whose clue is the odd one out. */
  oddGoal: GoalId;
  /** The story that odd clue points to instead of the truth. */
  oddStory: Story;
}

/** Rounds a sunlight value to the forecast's step size and keeps it in 0..1. */
function quantizeSunlight(value: number): number {
  const steps = CONFIG.sunlight.stepsPerUnit;
  return Math.round(clamp01(value) * steps) / steps;
}

/** The reference season read at a fractional block position (straight lines between blocks). */
function exampleSunlightAt(position: number): number {
  const example = CONFIG.sunlight.example;
  const last = example.length - 1;
  if (position <= 0) return example[0];
  if (position >= last) return example[last] as number;
  const index = Math.floor(position);
  return lerp(example[index] as number, example[index + 1] as number, position - index);
}

/**
 * The sunlight forecast of a seed: the reference season, moved, stretched and
 * deepened a little. The reference seed plays the reference season unchanged.
 */
function createForecast(root: Rng): number[] {
  const cfg = CONFIG.sunlight;
  const example = cfg.example;
  if (root.seed === cfg.referenceSeed) return example.slice();

  const rng = root.fork('orbit-ops/sunlight');
  const shift = rng.range(-cfg.maxShiftBlocks, cfg.maxShiftBlocks);
  const stretch = rng.range(cfg.stretchMin, cfg.stretchMax);
  const floor = quantizeSunlight(rng.range(cfg.floorMin, cfg.floorMax));

  let darkest = 0;
  for (let b = 1; b < example.length; b++) {
    if ((example[b] as number) < (example[darkest] as number)) darkest = b;
  }
  // Scale the dip so that the darkest point lands on `floor`.
  const depth = (1 - floor) / (1 - (example[darkest] as number));

  const forecast: number[] = [];
  for (let b = 0; b < CONFIG.mission.blockCount; b++) {
    const position = darkest + (b - darkest - shift) / stretch;
    forecast.push(quantizeSunlight(1 - (1 - exampleSunlightAt(position)) * depth));
  }
  return forecast;
}

/**
 * True when an incident of this kind may fall in this block (0-based): incidents
 * that cost science stay out of the opening blocks, and better or worse light than
 * forecast only happens where the forecast leaves room for it.
 */
function incidentFits(kind: IncidentKind, block: number, sunlight: number): boolean {
  const cfg = CONFIG.incidents;
  if (kind === 'safe-mode' || kind === 'conjunction') return block >= cfg.firstLossBlock - 1;
  if (kind === 'clear-view') return sunlight <= 1 - cfg.sunlightShift + 1e-9;
  if (kind === 'haze') return sunlight >= cfg.sunlightShift - 1e-9;
  return true;
}

/** Draws two or three incidents of different kinds in different blocks. */
function createIncidents(rng: Rng, sunlight: readonly number[]): Incident[] {
  const cfg = CONFIG.incidents;
  const count = rng.int(cfg.countMin, cfg.countMax);
  const kinds = rng.shuffle(INCIDENT_KINDS.slice());
  const free: number[] = [];
  for (let b = cfg.firstBlock - 1; b < sunlight.length; b++) free.push(b);

  const incidents: Incident[] = [];
  for (const kind of kinds) {
    if (incidents.length === count) break;
    const fitting = free.filter((b) => incidentFits(kind, b, sunlight[b] as number));
    // A kind with no block to fall in is skipped; the next kind takes its place.
    if (fitting.length === 0) continue;
    const block = rng.pick(fitting);
    free.splice(free.indexOf(block), 1);
    incidents.push({ block, kind });
  }
  incidents.sort((a, b) => a.block - b.block);
  return incidents;
}

/** Every (goal, story) pair that may be the odd clue when `truth` is true. */
export function oddClueOptions(truth: Story): { goal: GoalId; story: Story }[] {
  const options: { goal: GoalId; story: Story }[] = [];
  for (const goal of GOALS) {
    for (const story of STORIES) {
      if (story !== truth && CLUE_ALSO_FITS[CLUES[goal][story]].includes(truth)) {
        options.push({ goal, story });
      }
    }
  }
  return options;
}

/**
 * Everything the seed decides, as plain data. Pure: the same seed always gives
 * the same scenario. Each part uses its own random stream, so changing how one
 * part is generated never reshuffles the others.
 *
 * Bots must not call this: it contains what the player cannot see.
 */
export function createScenario(seed: number): Scenario {
  const root = createRng(seed);
  const sunlight = createForecast(root);
  const incidents = createIncidents(root.fork('orbit-ops/incidents'), sunlight);
  const truthRng = root.fork('orbit-ops/truth');
  const truth = truthRng.pick(STORIES);
  const odd = truthRng.pick(oddClueOptions(truth));
  return { seed: root.seed, sunlight, incidents, truth, oddGoal: odd.goal, oddStory: odd.story };
}

/** The finding a goal reveals in this scenario (the odd clue points away from the truth). */
export function scenarioClue(scenario: Readonly<Scenario>, goal: GoalId): ClueId {
  return CLUES[goal][goal === scenario.oddGoal ? scenario.oddStory : scenario.truth];
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** What the player knows about one block: the forecast, and what happened once it is played. */
export interface BlockInfo {
  /** Forecast sunlight for this block, 0..1. Visible from the start. */
  sunlightForecast: number;
  /** True when a solar conjunction is forecast for this block. Visible from the start. */
  conjunction: boolean;
  /** True once the block has started; the fields below are meaningful from then on. */
  started: boolean;
  /** True once the block has been played to its end. */
  done: boolean;
  /** Orbit flown in this block (the start orbit until the block starts). */
  orbit: Orbit;
  /** Transfer steps made at the start of this block. */
  steps: number;
  /** True when the orbit was kept automatically because no choice was made in time. */
  auto: boolean;
  /** Sunlight the cameras really got (equals the forecast until the block starts). */
  sunlight: number;
  /** The incident revealed when this block started, or 'none'. */
  incident: IncidentKind | 'none';
  /** Whole points each goal gained in this block (all zero until it starts). */
  gains: Goals;
}

/** The block that is playing out. Meaningful while phase is 'busy'. */
export interface BusyInfo {
  /** Orbit the spacecraft came from. */
  from: Orbit;
  /** Orbit of this block. */
  to: Orbit;
  /** Transfer steps between them. */
  steps: number;
  /** Goal values when the block started. */
  start: Goals;
  /** Goal values the block ends on. */
  end: Goals;
}

/** One-time notices that have already been raised (so they are not repeated). */
export interface Notices {
  darkSeason: boolean;
  lightReturns: boolean;
  xenonLow: boolean;
  xenonEmpty: boolean;
  /** Raised for the current decision or verdict countdown. */
  timerLow: boolean;
  /** A transfer has happened but its explanation has not been raised yet. */
  transferPending: boolean;
  allRequired: boolean;
  atRisk: Record<GoalId, boolean>;
}

/** Counters for the outcome screen and the tests. */
export interface Stats {
  /** Blocks that began with a transfer. */
  transfers: number;
  xenonUsed: number;
  /** Blocks in which the orbit was kept because no choice was made in time. */
  autoStays: number;
  /** Incidents revealed so far. */
  incidents: number;
  /** Blocks flown in each orbit. */
  blocksIn: Record<Orbit, number>;
}

/**
 * The complete visible state of a session: plain data only (numbers, strings,
 * booleans, null, arrays and nested plain objects), so it can be copied, compared
 * and hashed. Read it; never write to it.
 *
 * It holds what the PLAYER can know. The hidden parts of the scenario (surprise
 * incidents, the truth, the odd clue) stay inside the simulation until play
 * reveals them.
 */
export interface State {
  /** The seed of this session. */
  seed: number;
  relaxed: boolean;
  /** False until the first step(). */
  started: boolean;
  /** Seconds of step() time since the session started. Stops when the session is over. */
  time: number;
  phase: Phase;
  /** Seconds spent in the current phase. */
  phaseTime: number;
  /**
   * Length of the current phase in seconds: the block animation while 'busy', the
   * countdown to auto-stay in 'decision' (see decisionLimit), the countdown to no
   * verdict in 'verdict' (see verdictLimit). `phaseLimit - phaseTime` is the time
   * left. 0 when over.
   */
  phaseLimit: number;
  /** Seconds left in the planning-time bank shared by all orbit decisions. */
  thinkBank: number;
  /**
   * Index (0-based) of the block being decided or played. Equals the number of
   * blocks once the last one is done.
   */
  block: number;
  /** Current orbit (the destination while a transfer block is playing). */
  orbit: Orbit;
  /** Xenon units left for transfers. */
  xenon: number;
  /** Size of the xenon tank in this mode. */
  xenonTank: number;
  /**
   * The four science goals, 0..100. Whole numbers between blocks; while a block is
   * playing they rise smoothly.
   */
  goals: Goals;
  /** Orbits the safety gate currently allows. */
  unlocked: Record<Orbit, boolean>;
  /** One entry per block: the forecast, and what happened. */
  blocks: BlockInfo[];
  busy: BusyInfo;
  /** The finding each goal has revealed, or null while it is below the required level. */
  clues: Record<GoalId, ClueId | null>;
  clueCount: number;
  /** Goals that have reached 100. */
  complete: Record<GoalId, boolean>;
  /**
   * While playing: science points so far (goals and clues). When over: the final
   * score including the verdict, xenon and early-finish bonuses.
   */
  score: number;
  /** Objective completion 0..1 (see progressOf). */
  progress: number;
  /** Blocks left unplayed because all four goals reached 100 early; 0 otherwise. */
  blocksLeft: number;
  /** The player's verdict; null until given (and when the verdict timer ran out). */
  verdict: Story | null;
  /** What Psyche really is. Hidden (null) until the session is over. */
  truth: Story | null;
  /** The goal whose clue was the odd one out. Hidden (null) until the session is over. */
  oddGoal: GoalId | null;
  verdictRight: boolean;
  result: 'success' | 'failure' | null;
  reasonId: ReasonId | null;
  /** Teaching topics raised so far, in order, without duplicates. */
  taught: TeachTopic[];
  notices: Notices;
  stats: Stats;
}

// ---------------------------------------------------------------------------
// Input and events
// ---------------------------------------------------------------------------

/**
 * The player's intent for one step. Both fields are one-shot actions: set them
 * for a single step, then back to null.
 */
export interface Input {
  /** Play the next block in this orbit (stay or transfer). */
  chooseOrbit: Orbit | null;
  /** Give the verdict. Any choice ends the session. */
  chooseVerdict: Story | null;
}

/** A fresh input with no action. */
export function createInput(): Input {
  return { chooseOrbit: null, chooseVerdict: null };
}

/**
 * Stable ids of the short real-world explanations the game can raise, roughly in
 * the order a session raises them. Each is raised at most once per session, at
 * the moment it fits naturally. The comments say when, and which entries of the
 * fact sheets the explanation should be written from.
 */
export const TEACH_TOPICS = [
  /** The session starts, in orbit A. (facts: orbit-a, imager-resolution-by-altitude) */
  'orbit-a',
  /**
   * Orbit B unlocks: the safety gate opens for the first time.
   * (facts: gravity-science-question-and-constraints, arrival-approach-phase)
   */
  'safety-gate',
  /** The first block flown in orbit B starts. (facts: orbit-b, science-mapping-requirement) */
  'orbit-b',
  /**
   * The first block that began with a transfer ends.
   * (facts: sep-how-it-works, thrust-magnitude-aa-battery, orbit-b, orbit-d)
   */
  'electric-transfer',
  /**
   * The first decision for a block in the dark season.
   * (facts: asteroid-rotates-on-side, imager-lighting-and-exposure-constraints)
   */
  'sideways-spin',
  /**
   * The first block flown in orbit D starts.
   * (facts: orbit-d, grns-altitude-and-time-constraints, grns-what-it-measures)
   */
  'orbit-d',
  /**
   * The first block flown in orbit C starts.
   * (facts: orbit-c, gravity-science-question-and-constraints)
   */
  'orbit-c',
  /**
   * The first transfer back UP to a higher orbit starts.
   * (facts: orbits-order, imager-lighting-and-exposure-constraints)
   */
  'out-of-order',
  /** A 'safe-mode' incident is revealed. (facts: safe-mode, fault-protection-autonomy) */
  'safe-mode',
  /**
   * The block of the forecast 'conjunction' starts.
   * (facts: solar-conjunction, gravity-science-how)
   */
  'conjunction',
  /**
   * A 'haze' or 'clear-view' incident is revealed.
   * (facts: asteroid-3d-model, asteroid-how-we-know, arrival-approach-phase)
   */
  'forecast-uncertainty',
  /** A 'discovery' incident is revealed. (facts: asteroid-what-to-expect) */
  'discovery',
  /**
   * The maps goal reaches the required level.
   * (facts: science-mapping-requirement, imager-science-questions)
   */
  'mapping-requirement',
  /**
   * The elements goal reaches the required level.
   * (facts: grns-what-it-measures, science-objectives-verbatim)
   */
  'light-elements',
  /**
   * The gravity goal reaches the required level.
   * (facts: origin-density-problem, asteroid-density, gravity-science-question-and-constraints)
   */
  'density-puzzle',
  /**
   * The magnetism goal reaches the required level.
   * (facts: why-magnetic-field-test, magnetometer-what-and-why)
   */
  'magnetic-test',
  /**
   * The verdict phase begins.
   * (facts: origin-leading-hypothesis, origin-pi-ranked-ideas, origin-alternatives)
   */
  'three-stories',
  /** The verdict phase begins early, with blocks left over. (fact: prime-mission-duration-end) */
  'mission-margin',
  /**
   * The session ends and the truth is revealed.
   * (facts: origin-crater-simulations-2026, origin-pi-ranked-ideas, magnetometer-what-and-why)
   */
  'weigh-the-evidence',
  /** The session ends. (fact: end-of-mission) */
  'stays-in-orbit',
] as const;
/** One of the teaching topics listed in TEACH_TOPICS. */
export type TeachTopic = (typeof TEACH_TOPICS)[number];

/** Things the player should be warned about. */
export const WARNING_KINDS = [
  /** Few xenon units left. */
  'xenon-low',
  /** No xenon left: the spacecraft stays in this orbit for good. */
  'xenon-empty',
  /** The countdown of the current decision or verdict is nearly over. */
  'timer-low',
  /** The block being decided is the first with little sunlight. */
  'dark-season',
  /** By the forecast, this goal can no longer reach the required level. */
  'goal-at-risk',
  /** The block being decided is the last one. */
  'final-block',
] as const;
/** One of the warning kinds listed in WARNING_KINDS. */
export type WarningKind = (typeof WARNING_KINDS)[number];

/**
 * Everything that can happen during a step. The view turns these into sound,
 * animation and HUD changes.
 */
export type Event =
  /** An action was refused. Nothing changed. */
  | { type: 'rejected'; reason: RejectReason }
  /** A new phase began. `block` is the block being decided or played. */
  | { type: 'phase'; phase: Phase; block: number }
  /** A block started to play. `steps` > 0 means it began with a transfer. */
  | {
      type: 'block-started';
      block: number;
      from: Orbit;
      orbit: Orbit;
      steps: number;
      xenonSpent: number;
      xenonLeft: number;
      /** Sunlight the cameras really get in this block. */
      sunlight: number;
      /** True when the orbit was kept automatically. */
      auto: boolean;
    }
  /** No orbit was chosen in time: the current orbit is kept. Followed by 'block-started'. */
  | { type: 'auto-stay'; block: number }
  /** A seeded surprise was revealed for the block that just started. */
  | { type: 'incident'; kind: IncidentKind; block: number }
  /** The gravity field is now known well enough for this orbit (an opportunity). */
  | { type: 'orbit-unlocked'; orbit: Orbit }
  /** A goal (or all four, then `goal` is null) reached the required level or 100. */
  | {
      type: 'milestone';
      kind: 'goal-required' | 'goal-complete' | 'all-required' | 'all-complete';
      goal: GoalId | null;
    }
  /** A goal reached the required level and revealed its finding. */
  | { type: 'clue'; goal: GoalId; clue: ClueId; suggests: Story; clueCount: number }
  /** A block finished; the numbers are the whole points each goal gained. */
  | {
      type: 'block-finished';
      block: number;
      orbit: Orbit;
      maps: number;
      elements: number;
      gravity: number;
      magnetism: number;
    }
  /** Something the player should be warned about. `goal` is only set for 'goal-at-risk'. */
  | { type: 'warning'; kind: WarningKind; goal: GoalId | null }
  /** The dark season is over: the next block has good light again. */
  | { type: 'opportunity'; kind: 'light-returns' }
  /** The verdict was given (`choice` is null when the timer ran out) and the truth is revealed. */
  | { type: 'verdict'; choice: Story | null; truth: Story; right: boolean }
  /** The session is over. */
  | {
      type: 'result';
      result: 'success' | 'failure';
      reasonId: ReasonId;
      score: number;
      medal: Medal | null;
    }
  /** A good moment for a short real-world explanation. */
  | { type: 'teach'; topic: TeachTopic };

/** This game's Input under a name that does not clash with the other games' types. */
export type OrbitOpsInput = Input;
/** This game's State under a name that does not clash with the other games' types. */
export type OrbitOpsState = State;
/** This game's Event under a name that does not clash with the other games' types. */
export type OrbitOpsEvent = Event;

/** One shared, frozen event object per reject reason, so refusing an action allocates nothing. */
function rejection(reason: RejectReason): Event {
  return Object.freeze({ type: 'rejected', reason } as const);
}

const REJECTED: Readonly<Record<RejectReason, Event>> = {
  busy: rejection('busy'),
  'no-xenon': rejection('no-xenon'),
  'orbit-locked': rejection('orbit-locked'),
  'too-far': rejection('too-far'),
  'invalid-orbit': rejection('invalid-orbit'),
  'invalid-verdict': rejection('invalid-verdict'),
  'verdict-pending': rejection('verdict-pending'),
  'verdict-not-open': rejection('verdict-not-open'),
  'session-over': rejection('session-over'),
};

/** The teaching topic raised when a goal reaches the required level. */
const GOAL_TOPIC: Readonly<Record<GoalId, TeachTopic>> = {
  maps: 'mapping-requirement',
  elements: 'light-elements',
  gravity: 'density-puzzle',
  magnetism: 'magnetic-test',
};

/** The teaching topic raised the first time an orbit is flown. */
const ORBIT_TOPIC: Readonly<Record<Orbit, TeachTopic>> = {
  A: 'orbit-a',
  B: 'orbit-b',
  C: 'orbit-c',
  D: 'orbit-d',
};

/** The teaching topic raised when an incident is revealed. */
const INCIDENT_TOPIC: Readonly<Record<IncidentKind, TeachTopic>> = {
  'safe-mode': 'safe-mode',
  conjunction: 'conjunction',
  'clear-view': 'forecast-uncertainty',
  haze: 'forecast-uncertainty',
  discovery: 'discovery',
};

/** Slack for comparing accumulated step times with phase lengths. */
const TIME_EPSILON = 1e-9;

/** The planning-time bank is kept in whole steps of 1 / BANK_GRAIN seconds (microseconds). */
const BANK_GRAIN = 1e6;

// ---------------------------------------------------------------------------
// Choice check and preview
// ---------------------------------------------------------------------------

/**
 * Why choosing `orbit` right now would be refused, or null when it is allowed.
 * The single place where the rules decide this; the simulation and the preview
 * both use it.
 */
export function choiceProblem(
  rules: Rules,
  state: Readonly<State>,
  orbit: Orbit,
): RejectReason | null {
  if (state.phase === 'over') return 'session-over';
  if (state.phase === 'verdict') return 'verdict-pending';
  if (state.phase === 'busy') return 'busy';
  if (!isOrbit(orbit)) return 'invalid-orbit';
  const steps = orbitSteps(state.orbit, orbit);
  if (steps === 0) return null;
  if (steps > rules.maxSteps) return 'too-far';
  // Flying low over a lumpy, barely known body is dangerous: map the gravity first.
  if (state.goals.gravity < rules.gate[orbit]) return 'orbit-locked';
  if (state.xenon < steps * rules.xenonPerStep) return 'no-xenon';
  return null;
}

/** What choosing an orbit for the next block would do, according to the forecast. */
export interface BlockPreview {
  orbit: Orbit;
  /** False when the choice would be refused right now. */
  allowed: boolean;
  /** Why it would be refused, or null. */
  reason: RejectReason | null;
  /** Transfer steps from the current orbit. */
  steps: number;
  xenonCost: number;
  xenonAfter: number;
  /** Share of the block left for science after the transfer, 0..1. */
  scienceTime: number;
  /** Forecast sunlight of the block. */
  sunlight: number;
  /** True when a conjunction is forecast for the block (no gravity science). */
  conjunction: boolean;
  /** Whole points each goal is forecast to gain, caps included. */
  gains: Goals;
  /** Forecast goal values after the block. */
  after: Goals;
}

/**
 * What would happen if `orbit` were chosen for the next block: the forecast
 * yields, the costs, and whether the choice is allowed (and why not). Surprise
 * incidents are not included, because the player cannot know them. The view shows
 * this before the player commits.
 *
 * While a block is still playing, the preview is for the block AFTER it, counted
 * from the values the playing block will end on, so the view can prepare the next
 * decision early; `allowed` is false ('busy') until that decision opens.
 *
 * Pass `out` to reuse an object instead of creating one.
 */
export function previewBlock(
  state: Readonly<State>,
  orbit: Orbit,
  out?: BlockPreview,
): BlockPreview {
  const rules = rulesFor(state.relaxed);
  const preview: BlockPreview = out ?? {
    orbit,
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
  const playing = state.phase === 'busy';
  const block = playing ? state.block + 1 : state.block;
  const from = playing ? state.busy.end : state.goals;
  const info = block < state.blocks.length ? state.blocks[block] : undefined;
  const steps = isOrbit(orbit) ? orbitSteps(state.orbit, orbit) : 0;
  const reason = choiceProblem(rules, state, orbit);

  preview.orbit = orbit;
  preview.reason = reason;
  preview.allowed = reason === null;
  preview.steps = steps;
  preview.xenonCost = steps * rules.xenonPerStep;
  preview.xenonAfter = state.xenon - preview.xenonCost;
  preview.scienceTime = Math.max(0, 1 - rules.timePerStep * steps);
  preview.sunlight = info ? info.sunlightForecast : 0;
  preview.conjunction = info ? info.conjunction : false;

  // Nothing is gained when there is no block left to play.
  const known = info !== undefined && isOrbit(orbit) && !allGoalsAt(from, rules.goalMax);
  const gravityFactor = preview.conjunction ? 0 : 1;
  for (let g = 0; g < GOALS.length; g++) {
    const goal = GOALS[g] as GoalId;
    const before = from[goal];
    const gain = known
      ? gainOf(rules, goal, orbit, steps, preview.sunlight, 1, gravityFactor, 0)
      : 0;
    const after = known ? applyGain(rules, goal, orbit, before, gain) : before;
    preview.after[goal] = after;
    preview.gains[goal] = after - before;
  }
  return preview;
}

// ---------------------------------------------------------------------------
// Score and outcome
// ---------------------------------------------------------------------------

/** The parts a score is made of. */
export interface ScoreParts {
  /** 2.5 points per goal point. */
  goals: number;
  /** Points for revealed clues. */
  clues: number;
  /** Points for the right verdict (0 until the session is over). */
  verdict: number;
  /** Points for xenon left in the tank. */
  xenon: number;
  /** Points for blocks left over after all four goals reached 100. */
  early: number;
  total: number;
}

/**
 * The score of a state, split into its parts. During play the xenon part shows
 * what the tank would be worth if the session ended now.
 */
export function scoreParts(state: Readonly<State>): ScoreParts {
  const s = CONFIG.score;
  const g = state.goals;
  const goals = Math.round(s.perGoalPoint * (g.maps + g.elements + g.gravity + g.magnetism));
  const clues = s.perClue * state.clueCount;
  const verdict = state.verdictRight ? s.rightVerdict : 0;
  const xenon = s.perXenonLeft * state.xenon;
  const early = s.perBlockLeft * state.blocksLeft;
  return { goals, clues, verdict, xenon, early, total: goals + clues + verdict + xenon + early };
}

/** The result of a finished session. */
export interface Outcome {
  result: 'success' | 'failure';
  reasonId: ReasonId;
  /** Final score. */
  score: number;
  parts: ScoreParts;
  /** Medal earned (successes only). */
  medal: Medal | null;
  /** Objective completion 0..1. */
  progress: number;
  /** Seconds of step() time the session took. */
  seconds: number;
  goals: Goals;
  cluesFound: number;
  xenonLeft: number;
  blocksPlayed: number;
  /** Blocks left over because all four goals reached 100 early. */
  blocksLeft: number;
  /** The player's verdict, or null when the timer ran out. */
  verdict: Story | null;
  truth: Story;
  verdictRight: boolean;
  /** The goal whose clue was the odd one out. */
  oddGoal: GoalId;
}

/**
 * Describes how the session ended, or returns null while it is still running.
 * Success means all four goals reached the required level; the verdict only
 * changes the reason id and the score.
 */
export function describeOutcome(state: Readonly<State>): Outcome | null {
  if (
    state.phase !== 'over' ||
    state.result === null ||
    state.reasonId === null ||
    state.truth === null ||
    state.oddGoal === null
  ) {
    return null;
  }
  const parts = scoreParts(state);
  return {
    result: state.result,
    reasonId: state.reasonId,
    score: state.score,
    parts,
    medal: medalFor(state.score, state.result === 'success'),
    progress: state.progress,
    seconds: state.time,
    goals: { ...state.goals },
    cluesFound: state.clueCount,
    xenonLeft: state.xenon,
    blocksPlayed: state.block,
    blocksLeft: state.blocksLeft,
    verdict: state.verdict,
    truth: state.truth,
    verdictRight: state.verdictRight,
    oddGoal: state.oddGoal,
  };
}

// ---------------------------------------------------------------------------
// The simulation
// ---------------------------------------------------------------------------

/** Options of a session. */
export interface SimOptions {
  /** Relaxed mode: same puzzle, more generous margins (CONFIG.relaxed). */
  relaxed: boolean;
  /**
   * Play this scenario instead of the one the seed would give. For tests and
   * hand-made tutorial scenarios.
   */
  scenario?: Scenario;
}

function zeroGoals(): Goals {
  return { maps: 0, elements: 0, gravity: 0, magnetism: 0 };
}

/**
 * One session of Orbit Ops.
 *
 *   const sim = new OrbitOpsSim(seed, { relaxed: false });
 *   const events = sim.step(input, FIXED_DT);   // 60 times per second
 *
 * step() changes `state` in place and returns the events of that step in an array
 * that is REUSED by the next call: handle the events at once, do not keep the array.
 */
export class OrbitOpsSim {
  /** Everything the player can see. Plain data; treat it as read-only. */
  readonly state: State;

  private readonly rules: Rules;
  /** The seeded scenario, including the parts the player cannot see yet. */
  private readonly scenario: Scenario;
  /** Reused between steps. */
  private readonly events: Event[] = [];
  /** Scratch object, reused for every block. */
  private readonly conditions: BlockConditions = {
    sunlight: 1,
    scienceFactor: 1,
    gravityFactor: 1,
    mapsBonus: 0,
  };

  constructor(seed: number, options: SimOptions) {
    const relaxed = options.relaxed === true;
    const rules = rulesFor(relaxed);
    const scenario = options.scenario ?? createScenario(seed);
    this.rules = rules;
    this.scenario = scenario;

    const start: Orbit = CONFIG.orbits.start;
    const blocks: BlockInfo[] = [];
    for (let b = 0; b < rules.blockCount; b++) {
      const sunlight = b < scenario.sunlight.length ? (scenario.sunlight[b] as number) : 1;
      blocks.push({
        sunlightForecast: sunlight,
        conjunction: false,
        started: false,
        done: false,
        orbit: start,
        steps: 0,
        auto: false,
        sunlight,
        incident: 'none',
        gains: zeroGoals(),
      });
    }
    // A conjunction is predictable, so it is part of the forecast from the start.
    for (const incident of scenario.incidents) {
      const info = blocks[incident.block];
      if (incident.kind === 'conjunction' && info) info.conjunction = true;
    }

    this.state = {
      seed: scenario.seed,
      relaxed,
      started: false,
      time: 0,
      phase: 'decision',
      phaseTime: 0,
      phaseLimit: decisionLimit(CONFIG.time.thinkBankSeconds, rules.blockCount - 1),
      thinkBank: CONFIG.time.thinkBankSeconds,
      block: 0,
      orbit: start,
      xenon: rules.xenonTank,
      xenonTank: rules.xenonTank,
      goals: zeroGoals(),
      unlocked: {
        A: rules.gate.A <= 0,
        B: rules.gate.B <= 0,
        C: rules.gate.C <= 0,
        D: rules.gate.D <= 0,
      },
      blocks,
      busy: { from: start, to: start, steps: 0, start: zeroGoals(), end: zeroGoals() },
      clues: { maps: null, elements: null, gravity: null, magnetism: null },
      clueCount: 0,
      complete: { maps: false, elements: false, gravity: false, magnetism: false },
      score: 0,
      progress: 0,
      blocksLeft: 0,
      verdict: null,
      truth: null,
      oddGoal: null,
      verdictRight: false,
      result: null,
      reasonId: null,
      taught: [],
      notices: {
        darkSeason: false,
        lightReturns: false,
        xenonLow: false,
        xenonEmpty: false,
        timerLow: false,
        transferPending: false,
        allRequired: false,
        atRisk: { maps: false, elements: false, gravity: false, magnetism: false },
      },
      stats: {
        transfers: 0,
        xenonUsed: 0,
        autoStays: 0,
        incidents: 0,
        blocksIn: { A: 0, B: 0, C: 0, D: 0 },
      },
    };
  }

  /**
   * Advances the session by exactly `dt` seconds (always FIXED_DT in the game).
   *
   * One-shot actions in `input` are handled first; an action that is not allowed
   * right now changes nothing and produces a 'rejected' event. Then time passes:
   * a playing block accrues its yields, countdowns run, and phases follow each
   * other until `dt` is used up or the session is over.
   *
   * Returns the events of this step. The array is reused by the next call.
   */
  step(input: Readonly<Input>, dt: number): readonly Event[] {
    const s = this.state;
    const events = this.events;
    events.length = 0;

    if (!s.started) {
      s.started = true;
      events.push({ type: 'phase', phase: 'decision', block: 0 });
      this.teach(ORBIT_TOPIC[s.orbit]);
      this.announceDecision();
    }

    const orbit = input.chooseOrbit;
    if (orbit !== null && orbit !== undefined) this.handleOrbit(orbit);
    const verdict = input.chooseVerdict;
    if (verdict !== null && verdict !== undefined) this.handleVerdict(verdict);

    let left = dt > 0 && Number.isFinite(dt) ? dt : 0;
    while (left > 0 && s.phase !== 'over') {
      const room = s.phaseLimit - s.phaseTime;
      if (left < room - TIME_EPSILON) {
        this.spend(left);
        left = 0;
      } else {
        // The phase ends inside this step; what is left of dt runs on in the next phase.
        this.spend(room);
        left = left - room > TIME_EPSILON ? left - room : 0;
        s.phaseTime = s.phaseLimit;
        if (s.phase === 'busy') this.finishBlock();
        else if (s.phase === 'decision') this.autoStay();
        else this.finish(null);
      }
    }
    return events;
  }

  // -- actions ---------------------------------------------------------------

  private handleOrbit(orbit: Orbit): void {
    const reason = choiceProblem(this.rules, this.state, orbit);
    if (reason !== null) {
      this.events.push(REJECTED[reason]);
      return;
    }
    this.startBlock(orbit, false);
  }

  private handleVerdict(story: Story): void {
    const s = this.state;
    if (s.phase === 'over') {
      this.events.push(REJECTED['session-over']);
    } else if (s.phase !== 'verdict') {
      this.events.push(REJECTED['verdict-not-open']);
    } else if (!isStory(story)) {
      this.events.push(REJECTED['invalid-verdict']);
    } else {
      this.finish(story);
    }
  }

  // -- time ------------------------------------------------------------------

  /** Lets `seconds` pass inside the current phase (never past its end). */
  private spend(seconds: number): void {
    const s = this.state;
    if (seconds <= 0) return;
    s.time += seconds;
    s.phaseTime += seconds;
    if (s.phase === 'busy') {
      this.accrue(s.phaseLimit > 0 ? s.phaseTime / s.phaseLimit : 1);
      return;
    }
    if (s.phase === 'decision') s.thinkBank = Math.max(0, s.thinkBank - seconds);
    if (!s.notices.timerLow && s.phaseLimit - s.phaseTime <= CONFIG.time.warnSeconds) {
      s.notices.timerLow = true;
      this.events.push({ type: 'warning', kind: 'timer-low', goal: null });
    }
  }

  /** Sets the goals to their value at `fraction` (0..1) of the playing block. */
  private accrue(fraction: number): void {
    const s = this.state;
    const busy = s.busy;
    for (let g = 0; g < GOALS.length; g++) {
      const goal = GOALS[g] as GoalId;
      // Straight line from start to end, so the view's bars rise smoothly.
      s.goals[goal] =
        fraction >= 1 ? busy.end[goal] : lerp(busy.start[goal], busy.end[goal], fraction);
    }
    s.progress = progressOf(s.goals);
    this.checkThresholds();
  }

  /** Raises the events for everything the goals have just grown past. */
  private checkThresholds(): void {
    const s = this.state;
    const rules = this.rules;

    for (let o = 0; o < ORBITS.length; o++) {
      const orbit = ORBITS[o] as Orbit;
      if (!s.unlocked[orbit] && s.goals.gravity >= rules.gate[orbit]) {
        s.unlocked[orbit] = true;
        this.events.push({ type: 'orbit-unlocked', orbit });
        this.teach('safety-gate');
      }
    }

    for (let g = 0; g < GOALS.length; g++) {
      const goal = GOALS[g] as GoalId;
      if (s.clues[goal] === null && s.goals[goal] >= rules.required) {
        // The data are clues: a goal that reaches the required level reveals a finding.
        const clue = scenarioClue(this.scenario, goal);
        s.clues[goal] = clue;
        s.clueCount += 1;
        this.events.push({ type: 'milestone', kind: 'goal-required', goal });
        this.events.push({
          type: 'clue',
          goal,
          clue,
          suggests: clueStory(clue),
          clueCount: s.clueCount,
        });
        this.teach(GOAL_TOPIC[goal]);
      }
      if (!s.complete[goal] && s.goals[goal] >= rules.goalMax) {
        s.complete[goal] = true;
        this.events.push({ type: 'milestone', kind: 'goal-complete', goal });
      }
    }

    if (!s.notices.allRequired && s.clueCount === GOALS.length) {
      s.notices.allRequired = true;
      this.events.push({ type: 'milestone', kind: 'all-required', goal: null });
    }
  }

  // -- blocks ----------------------------------------------------------------

  /** The hidden incident of a block, or 'none'. */
  private incidentAt(block: number): IncidentKind | 'none' {
    const incidents = this.scenario.incidents;
    for (let i = 0; i < incidents.length; i++) {
      const incident = incidents[i] as Incident;
      if (incident.block === block) return incident.kind;
    }
    return 'none';
  }

  /** Starts playing the current block in `orbit`. The choice must already be checked. */
  private startBlock(orbit: Orbit, auto: boolean): void {
    const s = this.state;
    const rules = this.rules;
    const block = s.block;
    const info = s.blocks[block] as BlockInfo;
    const from = s.orbit;
    const steps = orbitSteps(from, orbit);
    const cost = steps * rules.xenonPerStep;
    const incident = this.incidentAt(block);

    // What the instruments get in this block, surprises included.
    const c = blockConditions(rules, info.sunlightForecast, incident, this.conditions);

    // The decision is over. Thousands of tiny time steps leave rounding noise in the
    // planning-time bank; settle it to whole microseconds so the countdowns stay clean.
    s.thinkBank = Math.round(s.thinkBank * BANK_GRAIN) / BANK_GRAIN;

    s.xenon -= cost;
    s.orbit = orbit;
    s.busy.from = from;
    s.busy.to = orbit;
    s.busy.steps = steps;
    for (let g = 0; g < GOALS.length; g++) {
      const goal = GOALS[g] as GoalId;
      const before = s.goals[goal];
      const after = applyGain(rules, goal, orbit, before, blockGain(rules, goal, orbit, steps, c));
      s.busy.start[goal] = before;
      s.busy.end[goal] = after;
      info.gains[goal] = after - before;
    }

    info.started = true;
    info.orbit = orbit;
    info.steps = steps;
    info.auto = auto;
    info.sunlight = c.sunlight;
    info.incident = incident;

    s.stats.blocksIn[orbit] += 1;
    if (auto) s.stats.autoStays += 1;
    if (steps > 0) {
      s.stats.transfers += 1;
      s.stats.xenonUsed += cost;
      s.notices.transferPending = true;
    }

    s.phase = 'busy';
    s.phaseTime = 0;
    s.phaseLimit = CONFIG.time.blockSeconds;

    const events = this.events;
    events.push({ type: 'phase', phase: 'busy', block });
    events.push({
      type: 'block-started',
      block,
      from,
      orbit,
      steps,
      xenonSpent: cost,
      xenonLeft: s.xenon,
      sunlight: c.sunlight,
      auto,
    });
    this.teach(ORBIT_TOPIC[orbit]);
    if (steps > 0 && orbitIndex(orbit) < orbitIndex(from)) {
      // Going back UP is what the real mission does too: A, B, D, then C, then B again.
      this.teach('out-of-order');
    }
    if (incident !== 'none') {
      s.stats.incidents += 1;
      events.push({ type: 'incident', kind: incident, block });
      this.teach(INCIDENT_TOPIC[incident]);
    }
    if (steps > 0) {
      if (s.xenon <= 0 && !s.notices.xenonEmpty) {
        s.notices.xenonEmpty = true;
        s.notices.xenonLow = true;
        events.push({ type: 'warning', kind: 'xenon-empty', goal: null });
      } else if (s.xenon <= CONFIG.xenon.warnAt && !s.notices.xenonLow) {
        s.notices.xenonLow = true;
        events.push({ type: 'warning', kind: 'xenon-low', goal: null });
      }
    }
  }

  /** No choice was made in time: keep the current orbit so that the session always ends. */
  private autoStay(): void {
    const s = this.state;
    this.events.push({ type: 'auto-stay', block: s.block });
    this.startBlock(s.orbit, true);
  }

  /** The playing block is over: settle the goals and move on. */
  private finishBlock(): void {
    const s = this.state;
    const rules = this.rules;
    const block = s.block;
    const info = s.blocks[block] as BlockInfo;

    this.accrue(1);
    info.done = true;
    s.block = block + 1;
    const parts = scoreParts(s);
    s.score = parts.goals + parts.clues;

    this.events.push({
      type: 'block-finished',
      block,
      orbit: info.orbit,
      maps: info.gains.maps,
      elements: info.gains.elements,
      gravity: info.gains.gravity,
      magnetism: info.gains.magnetism,
    });
    if (s.notices.transferPending) {
      s.notices.transferPending = false;
      this.teach('electric-transfer');
    }

    const allComplete = allGoalsAt(s.goals, rules.goalMax);
    if (allComplete) this.events.push({ type: 'milestone', kind: 'all-complete', goal: null });

    if (allComplete || s.block >= rules.blockCount) {
      // The science is done (or time is up): on to the verdict.
      s.blocksLeft = allComplete ? rules.blockCount - s.block : 0;
      s.phase = 'verdict';
      s.phaseTime = 0;
      s.phaseLimit = verdictLimit(s.thinkBank);
      s.notices.timerLow = false;
      this.events.push({ type: 'phase', phase: 'verdict', block: s.block });
      this.teach('three-stories');
      if (s.blocksLeft > 0) this.teach('mission-margin');
    } else {
      s.phase = 'decision';
      s.phaseTime = 0;
      s.phaseLimit = decisionLimit(s.thinkBank, rules.blockCount - s.block - 1);
      s.notices.timerLow = false;
      this.events.push({ type: 'phase', phase: 'decision', block: s.block });
      this.announceDecision();
    }
  }

  /** Warnings and opportunities for the block that is about to be decided. */
  private announceDecision(): void {
    const s = this.state;
    const rules = this.rules;
    const events = this.events;
    const info = s.blocks[s.block] as BlockInfo;
    const dark = info.sunlightForecast < CONFIG.sunlight.darkBelow;

    if (dark && !s.notices.darkSeason) {
      s.notices.darkSeason = true;
      events.push({ type: 'warning', kind: 'dark-season', goal: null });
      // Psyche spins on its side, so the sunlit part of the surface changes with its seasons.
      this.teach('sideways-spin');
    } else if (!dark && s.notices.darkSeason && !s.notices.lightReturns) {
      s.notices.lightReturns = true;
      events.push({ type: 'opportunity', kind: 'light-returns' });
    }
    if (s.block === rules.blockCount - 1) {
      events.push({ type: 'warning', kind: 'final-block', goal: null });
    }
    for (let g = 0; g < GOALS.length; g++) {
      const goal = GOALS[g] as GoalId;
      if (!s.notices.atRisk[goal] && bestCaseGoal(rules, s, goal) < rules.required) {
        s.notices.atRisk[goal] = true;
        events.push({ type: 'warning', kind: 'goal-at-risk', goal });
      }
    }
    if (!s.notices.timerLow && s.phaseLimit <= CONFIG.time.warnSeconds) {
      s.notices.timerLow = true;
      events.push({ type: 'warning', kind: 'timer-low', goal: null });
    }
  }

  // -- ending ----------------------------------------------------------------

  /** Ends the session with the player's verdict (null when the timer ran out). */
  private finish(choice: Story | null): void {
    const s = this.state;
    const scenario = this.scenario;
    const success = allGoalsAt(s.goals, this.rules.required);

    s.verdict = choice;
    s.truth = scenario.truth;
    s.oddGoal = scenario.oddGoal;
    s.verdictRight = choice === scenario.truth;
    s.result = success ? 'success' : 'failure';
    // Meeting the science goals is what makes the mission a success; the verdict is a bonus.
    s.reasonId = !success
      ? 'goals-unmet'
      : choice === null
        ? 'verdict-none'
        : s.verdictRight
          ? 'verdict-right'
          : 'verdict-wrong';
    s.progress = progressOf(s.goals);
    s.score = scoreParts(s).total;
    s.phase = 'over';
    s.phaseTime = 0;
    s.phaseLimit = 0;

    const events = this.events;
    events.push({ type: 'verdict', choice, truth: scenario.truth, right: s.verdictRight });
    events.push({ type: 'phase', phase: 'over', block: s.block });
    events.push({
      type: 'result',
      result: s.result,
      reasonId: s.reasonId,
      score: s.score,
      medal: medalFor(s.score, success),
    });
    this.teach('weigh-the-evidence');
    this.teach('stays-in-orbit');
  }

  /** Raises a teaching topic unless this session already has. */
  private teach(topic: TeachTopic): void {
    const taught = this.state.taught;
    if (taught.includes(topic)) return;
    taught.push(topic);
    this.events.push({ type: 'teach', topic });
  }
}

/**
 * The most a goal can still reach by the forecast if every remaining block were
 * spent in the best orbit the xenon still allows, ignoring transfer time and the
 * safety gate. If even this is below the required level, the goal is lost (by the
 * forecast); the view can use it to warn the player.
 */
export function bestCaseGoal(rules: Rules, state: Readonly<State>, goal: GoalId): number {
  // While a block is playing, count from the value it will end on.
  let value = state.phase === 'busy' ? state.busy.end[goal] : state.goals[goal];
  for (let b = state.block; b < state.blocks.length; b++) {
    const info = state.blocks[b] as BlockInfo;
    if (info.started) continue;
    const gravityFactor = info.conjunction ? 0 : 1;
    let best = value;
    for (let o = 0; o < ORBITS.length; o++) {
      const orbit = ORBITS[o] as Orbit;
      if (orbitSteps(state.orbit, orbit) * rules.xenonPerStep > state.xenon) continue;
      const gain = gainOf(rules, goal, orbit, 0, info.sunlightForecast, 1, gravityFactor, 0);
      const after = applyGain(rules, goal, orbit, value, gain);
      if (after > best) best = after;
    }
    value = best;
  }
  return value;
}
