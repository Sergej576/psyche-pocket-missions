/**
 * ORBIT OPS - view model: the words and small decisions the screen needs, worked
 * out from the simulation's state.
 *
 * Everything here is a pure function of the state (and of the player's current
 * selection): no DOM, no canvas, no clocks. That keeps the planner, the scene and
 * the HUD in agreement, and lets the tests check the texts without a browser.
 * Every word comes from src/content/games/orbit-ops.ts.
 */

import { orbitOpsContent } from '@/content/games/orbit-ops';
import type { StatLine } from '@/logic/api';
import { fill } from '@/ui/kit';
import { CONFIG } from '../logic/config';
import {
  type BlockPreview,
  blockCalendar,
  type ClueId,
  clueStory,
  GOALS,
  type GoalId,
  type Goals,
  type Orbit,
  orbitSteps,
  type RejectReason,
  rulesFor,
  type State,
  type Story,
} from '../logic/sim';

/** The game's strings (labels, notices, templates). */
export const TEXT = orbitOpsContent.strings;

/** Display name of each goal ("Maps"). */
export const GOAL_NAMES: Readonly<Record<GoalId, string>> = {
  maps: TEXT['goal.maps'],
  elements: TEXT['goal.elements'],
  gravity: TEXT['goal.gravity'],
  magnetism: TEXT['goal.magnetism'],
};

/** The one-word job of each orbit ("Mapping"). */
export const JOB_NAMES: Readonly<Record<Orbit, string>> = {
  A: TEXT['job.A'],
  B: TEXT['job.B'],
  C: TEXT['job.C'],
  D: TEXT['job.D'],
};

/** Title of each story ("Part of a core"). */
export const STORY_TITLES: Readonly<Record<Story, string>> = {
  core: TEXT['verdict.core'],
  unmelted: TEXT['verdict.unmelted'],
  mixed: TEXT['verdict.mixed'],
};

/** One line under each story title. */
export const STORY_LINES: Readonly<Record<Story, string>> = {
  core: TEXT['story.core'],
  unmelted: TEXT['story.unmelted'],
  mixed: TEXT['story.mixed'],
};

/** Title and one line of every finding the game can reveal. */
export const CLUE_TEXT: Readonly<
  Record<ClueId, { readonly title: string; readonly text: string }>
> = {
  'maps.layered-metal': {
    title: TEXT['clue.maps.layered-metal.title'],
    text: TEXT['clue.maps.layered-metal.text'],
  },
  'maps.uniform-plains': {
    title: TEXT['clue.maps.uniform-plains.title'],
    text: TEXT['clue.maps.uniform-plains.text'],
  },
  'maps.patchwork': {
    title: TEXT['clue.maps.patchwork.title'],
    text: TEXT['clue.maps.patchwork.text'],
  },
  'elements.iron-meteorite': {
    title: TEXT['clue.elements.iron-meteorite.title'],
    text: TEXT['clue.elements.iron-meteorite.text'],
  },
  'elements.unlike-core': {
    title: TEXT['clue.elements.unlike-core.title'],
    text: TEXT['clue.elements.unlike-core.text'],
  },
  'elements.varied': {
    title: TEXT['clue.elements.varied.title'],
    text: TEXT['clue.elements.varied.text'],
  },
  'gravity.dense-centre': {
    title: TEXT['clue.gravity.dense-centre.title'],
    text: TEXT['clue.gravity.dense-centre.text'],
  },
  'gravity.even': {
    title: TEXT['clue.gravity.even.title'],
    text: TEXT['clue.gravity.even.text'],
  },
  'gravity.porous': {
    title: TEXT['clue.gravity.porous.title'],
    text: TEXT['clue.gravity.porous.text'],
  },
  'magnetism.strong': {
    title: TEXT['clue.magnetism.strong.title'],
    text: TEXT['clue.magnetism.strong.text'],
  },
  'magnetism.none': {
    title: TEXT['clue.magnetism.none.title'],
    text: TEXT['clue.magnetism.none.text'],
  },
  'magnetism.weak-patchy': {
    title: TEXT['clue.magnetism.weak-patchy.title'],
    text: TEXT['clue.magnetism.weak-patchy.text'],
  },
};

/** Short month names, January first. */
const MONTHS: readonly string[] = [
  TEXT['month.1'],
  TEXT['month.2'],
  TEXT['month.3'],
  TEXT['month.4'],
  TEXT['month.5'],
  TEXT['month.6'],
  TEXT['month.7'],
  TEXT['month.8'],
  TEXT['month.9'],
  TEXT['month.10'],
  TEXT['month.11'],
  TEXT['month.12'],
];

/** How much of a block a transfer of 1, 2 or 3 steps uses up, in words. */
const TIME_WORDS: readonly string[] = [TEXT['time.1'], TEXT['time.2'], TEXT['time.3']];

/** "Maps +30" and "Gravity +14" become "Maps +30, Gravity +14" (the separator is content). */
function joinList(list: string, item: string): string {
  return fill(TEXT['list.join'], { list, item });
}

/** The items as one list in the content's format: "A, B, D". */
export function listOf(items: readonly string[]): string {
  let text = '';
  for (const item of items) text = text === '' ? item : joinList(text, item);
  return text;
}

/** A fraction 0..1 as a whole percentage. */
export function percent(fraction: number): number {
  return Math.round(fraction * 100);
}

/** "Aug–Sep 2029", or "Dec 2029–Jan 2030" when the block spans a new year. */
export function monthsLabel(block: number): string {
  const c = blockCalendar(block);
  const from = MONTHS[c.startMonth - 1] ?? '';
  const to = MONTHS[c.endMonth - 1] ?? '';
  if (c.startYear === c.endYear) {
    return fill(TEXT['months.sameYear'], { from, to, year: c.startYear });
  }
  return fill(TEXT['months.twoYears'], { from, fromYear: c.startYear, to, toYear: c.endYear });
}

/** True while a block is forecast to get less light than the dark-season threshold. */
export function isDark(sunlight: number): boolean {
  return sunlight < CONFIG.sunlight.darkBelow;
}

// ---------------------------------------------------------------------------
// Which orbits can be chosen
// ---------------------------------------------------------------------------

/** Whether an orbit can be chosen for the block that is (or will next be) decided. */
export type Availability = 'ok' | 'locked' | 'no-xenon';

/**
 * The gravity value that counts for the next decision: while a block is playing,
 * the value it will end on (the same rule previewBlock() uses).
 */
function planningGravity(state: Readonly<State>): number {
  return state.phase === 'busy' ? state.busy.end.gravity : state.goals.gravity;
}

/** Gravity (0..100) the safety gate asks for before `orbit` may be entered. */
function gateFor(state: Readonly<State>, orbit: Orbit): number {
  return rulesFor(state.relaxed).gate[orbit];
}

/**
 * Can `orbit` be chosen for the next decision? Unlike previewBlock().allowed this
 * also answers while a block is playing, so the player can plan ahead.
 */
export function availability(state: Readonly<State>, orbit: Orbit): Availability {
  const steps = orbitSteps(state.orbit, orbit);
  if (steps === 0) return 'ok';
  const rules = rulesFor(state.relaxed);
  if (planningGravity(state) < rules.gate[orbit]) return 'locked';
  if (state.xenon < steps * rules.xenonPerStep) return 'no-xenon';
  return 'ok';
}

// ---------------------------------------------------------------------------
// Texts of the planner
// ---------------------------------------------------------------------------

/** "Maps +30, Gravity +14", or null when nothing is gained. */
export function gainsText(gains: Readonly<Goals>): string | null {
  let text = '';
  for (const goal of GOALS) {
    if (gains[goal] <= 0) continue;
    const part = fill(TEXT['announce.gain'], { goal: GOAL_NAMES[goal], gain: gains[goal] });
    text = text === '' ? part : joinList(text, part);
  }
  return text === '' ? null : text;
}

/** The one-based number of the block the planner is about (the next one while a block plays). */
export function planningBlock(state: Readonly<State>): number {
  return state.phase === 'busy' ? state.block + 1 : state.block;
}

/** What the short note after the status read-out is about (each gets its own icon). */
export type StatusNote = 'dark' | 'conjunction' | 'xenon';

/** The status line in two parts: the main read-out and an optional note. */
export interface StatusParts {
  main: string;
  note: string | null;
  kind: StatusNote | null;
}

/**
 * The line above the Fly button: what the selected orbit costs and why it may not
 * be possible, what is happening during a block, or what the verdict needs. A
 * warning about the choice (little light, no radio, little xenon left) is a
 * separate note, so the planner can show it with an icon.
 */
export function statusParts(
  state: Readonly<State>,
  selected: Orbit,
  preview: Readonly<BlockPreview>,
  story: Story | null,
): StatusParts {
  const parts: StatusParts = { main: '', note: null, kind: null };
  if (state.phase === 'over') {
    parts.main = TEXT['status.over'];
    return parts;
  }
  if (state.phase === 'verdict') {
    if (story !== null)
      parts.main = fill(TEXT['status.verdictPicked'], { story: STORY_TITLES[story] });
    else {
      parts.main =
        state.clueCount === GOALS.length ? TEXT['status.verdict'] : TEXT['status.verdictShort'];
    }
    return parts;
  }
  if (state.phase === 'busy') {
    const last = state.block >= state.blocks.length - 1;
    parts.main = last
      ? fill(TEXT['status.lastBusy'], { orbit: state.orbit })
      : fill(TEXT['status.busy'], { block: state.block + 1, orbit: state.orbit });
    return parts;
  }
  const rules = rulesFor(state.relaxed);
  const open = availability(state, selected);
  if (open === 'locked') {
    parts.main = fill(TEXT['status.locked'], {
      orbit: selected,
      gate: rules.gate[selected],
      gravity: Math.floor(state.goals.gravity),
    });
    return parts;
  }
  if (open === 'no-xenon') {
    parts.main = fill(TEXT['status.noXenon'], {
      orbit: selected,
      cost: preview.xenonCost,
      xenon: state.xenon,
    });
    return parts;
  }
  parts.main =
    preview.steps === 0
      ? fill(TEXT['status.stay'], { orbit: selected })
      : fill(TEXT['status.move'], {
          orbit: selected,
          xenon: preview.xenonCost,
          time: TIME_WORDS[preview.steps - 1] ?? TIME_WORDS[TIME_WORDS.length - 1] ?? '',
        });
  if (preview.conjunction) {
    parts.note = TEXT['status.conjunction'];
    parts.kind = 'conjunction';
  } else if (isDark(preview.sunlight) && rules.yields.maps[selected] >= rules.yields.maps.C) {
    parts.note = fill(TEXT['status.dark'], { sun: percent(preview.sunlight) });
    parts.kind = 'dark';
  } else if (preview.steps > 0 && preview.xenonAfter <= CONFIG.xenon.warnAt) {
    parts.note = fill(TEXT['status.xenonLow'], { left: preview.xenonAfter });
    parts.kind = 'xenon';
  }
  return parts;
}

/** The whole status line as one text (for screen readers and tests). */
export function statusText(
  state: Readonly<State>,
  selected: Orbit,
  preview: Readonly<BlockPreview>,
  story: Story | null,
): string {
  const parts = statusParts(state, selected, preview, story);
  return parts.note === null
    ? parts.main
    : fill(TEXT['status.join'], { main: parts.main, note: parts.note });
}

/** The label of the Fly button and whether it may be pressed. */
export function flyText(
  state: Readonly<State>,
  selected: Orbit,
  story: Story | null,
): { label: string; enabled: boolean } {
  switch (state.phase) {
    case 'over':
      return { label: TEXT['fly.done'], enabled: false };
    case 'verdict':
      return story === null
        ? { label: TEXT['fly.pick'], enabled: false }
        : { label: TEXT['fly.verdict'], enabled: true };
    case 'busy':
      return { label: fill(TEXT['fly.busy'], { block: state.block + 1 }), enabled: false };
    default: {
      const open = availability(state, selected);
      if (open === 'locked') {
        return { label: fill(TEXT['fly.locked'], { orbit: selected }), enabled: false };
      }
      if (open === 'no-xenon') return { label: TEXT['fly.noXenon'], enabled: false };
      return {
        label: fill(TEXT['fly.go'], { block: state.block + 1, orbit: selected }),
        enabled: true,
      };
    }
  }
}

/** The short objective in the HUD for the current phase. */
export function objectiveText(state: Readonly<State>): string {
  const total = state.blocks.length;
  switch (state.phase) {
    case 'decision':
      return fill(TEXT['objective.decide'], { block: state.block + 1, total });
    case 'busy':
      return fill(TEXT['objective.busy'], { block: state.block + 1, total, orbit: state.orbit });
    case 'verdict':
      return TEXT['objective.verdict'];
    default:
      return TEXT['objective.over'];
  }
}

/** What a screen reader says for one orbit button (its visible content in words). */
export function orbitAria(
  state: Readonly<State>,
  orbit: Orbit,
  preview: Readonly<BlockPreview>,
): string {
  let text = fill(TEXT['orbit.aria'], {
    orbit,
    km: CONFIG.orbits.altitudeKm[orbit],
    job: JOB_NAMES[orbit],
  });
  if (orbit === state.orbit) text += ` ${TEXT['orbit.ariaHere']}`;
  const open = availability(state, orbit);
  if (open === 'locked') {
    return `${text} ${fill(TEXT['orbit.ariaLocked'], { gate: gateFor(state, orbit) })}`;
  }
  if (open === 'no-xenon') return `${text} ${TEXT['orbit.ariaNoXenon']}`;
  const gains = gainsText(preview.gains);
  return `${text} ${gains === null ? TEXT['orbit.ariaNoGain'] : fill(TEXT['orbit.ariaGains'], { gains })}`;
}

/** What a screen reader says for one cell of the sunlight forecast. */
export function timelineCellLabel(state: Readonly<State>, block: number): string {
  const info = state.blocks[block];
  if (info === undefined) return '';
  let text = fill(TEXT['timeline.cell'], {
    block: block + 1,
    months: monthsLabel(block),
    sun: percent(info.started ? info.sunlight : info.sunlightForecast),
  });
  if (info.conjunction) text += ` ${TEXT['timeline.conjunction']}`;
  if (info.started) text += ` ${fill(TEXT['timeline.flown'], { orbit: info.orbit })}`;
  else if (block === state.block && state.phase === 'decision') text += ` ${TEXT['timeline.now']}`;
  return text;
}

/** The description of the canvas for screen readers (updated on phase changes). */
export function sceneLabel(state: Readonly<State>, sunlight: number): string {
  let text = fill(TEXT['aria.scene'], { orbit: state.orbit, sun: percent(sunlight) });
  if (state.phase === 'busy') {
    text += ` ${fill(TEXT['aria.sceneBusy'], { block: state.block + 1, orbit: state.orbit })}`;
  } else if (state.phase === 'verdict' || state.phase === 'over') {
    text += ` ${TEXT['aria.sceneVerdict']}`;
  }
  return text;
}

/** The notice for orbits that have just opened ("Orbits C and D are open now"). */
export function unlockText(orbits: readonly Orbit[]): string | null {
  const [first, second] = orbits;
  if (first === undefined) return null;
  if (second === undefined) return fill(TEXT['toast.unlockedOne'], { orbit: first });
  return fill(TEXT['toast.unlockedTwo'], { first, second });
}

/** A friendly reason for an action the rules refuse. */
export function rejectText(state: Readonly<State>, reason: RejectReason, orbit: Orbit): string {
  switch (reason) {
    case 'orbit-locked':
      return fill(TEXT['reject.locked'], { orbit, gate: gateFor(state, orbit) });
    case 'no-xenon':
      return fill(TEXT['reject.noXenon'], { orbit });
    case 'busy':
      return TEXT['reject.busy'];
    case 'verdict-pending':
      return TEXT['reject.verdictPending'];
    case 'verdict-not-open':
      return TEXT['reject.verdictNotOpen'];
    case 'session-over':
      return TEXT['reject.over'];
    default:
      return TEXT['reject.invalid'];
  }
}

// ---------------------------------------------------------------------------
// Clues and the verdict
// ---------------------------------------------------------------------------

/** For each story, the goals whose revealed clue points straight at it (in goal order). */
export function storySupport(
  clues: Readonly<Record<GoalId, ClueId | null>>,
): Record<Story, GoalId[]> {
  const support: Record<Story, GoalId[]> = { core: [], unmelted: [], mixed: [] };
  for (const goal of GOALS) {
    const clue = clues[goal];
    if (clue !== null) support[clueStory(clue)].push(goal);
  }
  return support;
}

/** "3 clues point here", "1 clue points here" or "No clue points here". */
export function pointsLabel(count: number): string {
  if (count <= 0) return TEXT['verdict.pointsNone'];
  if (count === 1) return TEXT['verdict.pointsOne'];
  return fill(TEXT['verdict.pointsMany'], { count });
}

// ---------------------------------------------------------------------------
// The plan as a whole
// ---------------------------------------------------------------------------

/** The orbits flown so far with repeats merged: "A, B, B, D" becomes ['A', 'B', 'D']. */
export function flownOrder(state: Readonly<State>): Orbit[] {
  const order: Orbit[] = [];
  for (const info of state.blocks) {
    if (!info.started) break;
    if (order[order.length - 1] !== info.orbit) order.push(info.orbit);
  }
  return order;
}

/** True when the plan flown so far went through the orbits in the real mission's order. */
export function matchesRealOrder(state: Readonly<State>): boolean {
  const order = flownOrder(state);
  const real = CONFIG.realMission.phases;
  if (order.length !== real.length) return false;
  for (let i = 0; i < real.length; i++) if (order[i] !== real[i]) return false;
  return true;
}

/** The lowest goal at the end, for the outcome screen. */
function lowestGoal(goals: Readonly<Goals>): GoalId {
  let lowest: GoalId = 'maps';
  for (const goal of GOALS) if (goals[goal] < goals[lowest]) lowest = goal;
  return lowest;
}

/** The (at most five) stat lines of the outcome screen. */
export function outcomeStats(state: Readonly<State>): StatLine[] {
  const low = lowestGoal(state.goals);
  const stats: StatLine[] = [
    { label: TEXT['stat.plan'], value: listOf(flownOrder(state)) },
    { label: TEXT['stat.real'], value: TEXT['stat.realValue'] },
    {
      label: TEXT['stat.lowest'],
      value: fill(TEXT['stat.lowestValue'], {
        goal: GOAL_NAMES[low],
        value: Math.floor(state.goals[low]),
      }),
    },
    {
      label: TEXT['stat.xenon'],
      value: fill(TEXT['stat.xenonValue'], { left: state.xenon, tank: state.xenonTank }),
    },
  ];
  if (state.truth !== null) {
    stats.push({ label: TEXT['stat.answer'], value: STORY_TITLES[state.truth] });
  } else {
    stats.push({
      label: TEXT['stat.clues'],
      value: fill(TEXT['stat.cluesValue'], { count: state.clueCount }),
    });
  }
  return stats;
}
