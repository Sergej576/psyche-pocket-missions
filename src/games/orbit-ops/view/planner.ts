/**
 * ORBIT OPS - the planner: the control deck at the bottom of the screen.
 *
 * From top to bottom:
 *   - the sunlight forecast: 13 small bars, one per block (the dark season is the
 *     valley), with the orbit flown under each played block;
 *   - the four science goals as bars with the 80% line; while the player looks at
 *     an orbit, the part it would add this block shows as a lighter segment and
 *     "+N";
 *   - the four orbit buttons (height, job, and four tiny bars that preview what
 *     the orbit would bring this block, in the goal order above), or the three
 *     story cards of the verdict;
 *   - a short status read-out (cost of the choice, or why it is not possible)
 *     with an optional note under it marked by an icon (little light, no radio,
 *     little xenon left), the countdown, and the Fly button.
 *
 * The planner only shows what it is given and turns presses into GameInput
 * actions (bindTap): the game decides what they mean. DOM writes happen only
 * when a shown value changes; the per-frame updates (goal bars while a block
 * plays, the countdown) use precomputed strings, so they allocate nothing.
 */

import type { Unsubscribe } from '@/engine/api';
import { clamp01 } from '@/engine/math';
import type { GameInput } from '@/logic/api';
import { h, setAttr, setText } from '@/ui/dom';
import { bindTap, fill, icon, uniqueId } from '@/ui/kit';
import { CONFIG } from '../logic/config';
import {
  type BlockPreview,
  GOALS,
  type GoalId,
  type Goals,
  ORBITS,
  type Orbit,
  STORIES,
  type State,
  type Story,
} from '../logic/sim';
import { GOAL_GLYPHS, glyph } from './glyphs';
import {
  availability,
  GOAL_NAMES,
  isDark,
  JOB_NAMES,
  orbitAria,
  percent,
  pointsLabel,
  STORY_LINES,
  STORY_TITLES,
  type StatusParts,
  storySupport,
  TEXT,
  timelineCellLabel,
} from './model';

/** Steps of the goal bars and the countdown (precomputed transforms). */
const FILL_STEPS = 400;
/** The largest gain any orbit can bring a goal in one block: the full height of a spark bar. */
const SPARK_FULL = 30;

/** "scaleX(0.0000)" .. "scaleX(1.0000)", made once. */
const SCALE_X: readonly string[] = Array.from(
  { length: FILL_STEPS + 1 },
  (_, i) => `scaleX(${(i / FILL_STEPS).toFixed(4)})`,
);

/** "0%" .. "100%" in the content's format, made once. */
const PERCENT_TEXT: readonly string[] = Array.from({ length: 101 }, (_, i) =>
  fill(TEXT['goal.value'], { value: i }),
);

/** Action names the planner's controls send. */
export const ORBIT_ACTION: Readonly<Record<Orbit, string>> = {
  A: 'orbit-A',
  B: 'orbit-B',
  C: 'orbit-C',
  D: 'orbit-D',
};
export const STORY_ACTION: Readonly<Record<Story, string>> = {
  core: 'story-core',
  unmelted: 'story-unmelted',
  mixed: 'story-mixed',
};
export const FLY_ACTION = 'fly';

interface Cell {
  readonly el: HTMLElement;
  readonly sun: HTMLElement;
  readonly mark: HTMLElement;
  readonly label: HTMLElement;
}

interface GoalRow {
  readonly el: HTMLElement;
  readonly value: HTMLElement;
  readonly gain: HTMLElement;
  readonly fill: HTMLElement;
  readonly ghost: HTMLElement;
  lastFill: number;
  lastValue: number;
}

interface OrbitButton {
  readonly el: HTMLButtonElement;
  readonly bars: Record<GoalId, HTMLElement>;
  readonly state: HTMLElement;
  readonly stateText: HTMLElement;
  readonly stateIcon: HTMLElement;
}

interface StoryCard {
  readonly el: HTMLButtonElement;
  readonly icons: HTMLElement;
  readonly count: HTMLElement;
}

/** The control deck of Orbit Ops. */
export class Planner {
  /** The root element, appended to the game's panel. */
  readonly el: HTMLElement;
  /** The Fly button (also the verdict's confirm button). */
  readonly fly: HTMLButtonElement;

  private readonly cells: Cell[] = [];
  private readonly goals = {} as Record<GoalId, GoalRow>;
  private readonly orbits = {} as Record<Orbit, OrbitButton>;
  private readonly stories = {} as Record<Story, StoryCard>;
  private readonly planBox: HTMLElement;
  private readonly verdictBox: HTMLElement;
  private readonly status: HTMLElement;
  private readonly statusMain: HTMLElement;
  private readonly statusNote: HTMLElement;
  private readonly statusNoteText: HTMLElement;
  private readonly statusIcon: HTMLElement;
  private readonly flyLabel: HTMLElement;
  private readonly timerText: HTMLElement;
  private readonly countdownFill: HTMLElement;
  private readonly unbinders: Unsubscribe[] = [];
  private lastCountdown = -1;
  private lastSeconds = -1;
  private mode: 'plan' | 'verdict' = 'plan';

  constructor(input: GameInput) {
    // --- sunlight forecast --------------------------------------------------
    const timeline = h('ol', {
      class: 'pm-oo-timeline',
      aria: { label: TEXT['timeline.label'] },
    });
    for (let block = 0; block < CONFIG.mission.blockCount; block++) {
      const sun = h('span', { class: 'pm-oo-cell__sun' });
      const mark = h('span', { class: 'pm-oo-cell__mark', aria: { hidden: true } });
      const label = h('span', { class: 'pm-sr-only' });
      const el = h(
        'li',
        { class: 'pm-oo-cell', data: { state: 'next' } },
        h(
          'span',
          { class: 'pm-oo-cell__track', aria: { hidden: true } },
          sun,
          h('span', { class: 'pm-oo-cell__conj' }, glyph('signal-zero', 12)),
        ),
        mark,
        label,
      );
      timeline.appendChild(el);
      this.cells.push({ el, sun, mark, label });
    }

    // --- goals ---------------------------------------------------------------
    const goalGrid = h('div', {
      class: 'pm-oo-goals',
      role: 'group',
      aria: { label: TEXT['goals.label'] },
    });
    for (const goal of GOALS) {
      const value = h('span', { class: 'pm-oo-goal__value' }, PERCENT_TEXT[0] ?? '');
      const gain = h('span', { class: 'pm-oo-goal__gain' });
      const fillBar = h('span', { class: 'pm-oo-goal__fill' });
      const ghost = h('span', { class: 'pm-oo-goal__ghost' });
      const el = h(
        'div',
        { class: 'pm-oo-goal', data: { goal } },
        h(
          'span',
          { class: 'pm-oo-goal__head' },
          h(
            'span',
            { class: 'pm-oo-goal__icon', aria: { hidden: true } },
            glyph(GOAL_GLYPHS[goal], 16),
          ),
          h('span', { class: 'pm-oo-goal__met', aria: { hidden: true } }, icon('circle-check', 16)),
          h('span', { class: 'pm-oo-goal__name' }, GOAL_NAMES[goal]),
          value,
        ),
        h(
          'span',
          { class: 'pm-oo-goal__row' },
          h(
            'span',
            { class: 'pm-oo-goal__track', aria: { hidden: true } },
            ghost,
            fillBar,
            h('span', { class: 'pm-oo-goal__req' }),
          ),
          gain,
        ),
      );
      goalGrid.appendChild(el);
      this.goals[goal] = { el, value, gain, fill: fillBar, ghost, lastFill: -1, lastValue: -1 };
    }

    // --- orbit buttons ----------------------------------------------------------
    const orbitRow = h('div', { class: 'pm-oo-orbits', role: 'group' });
    for (const orbit of ORBITS) {
      const bars = {} as Record<GoalId, HTMLElement>;
      const spark = h(
        'span',
        { class: 'pm-oo-orbit__spark', aria: { hidden: true } },
        h('span', { class: 'pm-oo-orbit__here' }, icon('satellite', 14)),
      );
      for (const goal of GOALS) {
        const bar = h('span', { class: 'pm-oo-orbit__bar', data: { goal } });
        bars[goal] = bar;
        spark.appendChild(h('span', { class: 'pm-oo-orbit__slot', data: { goal } }, bar));
      }
      const stateIcon = h('span', { class: 'pm-oo-orbit__state-icon' }, icon('lock', 14));
      const stateText = h('span', null, TEXT['orbit.locked']);
      const stateRow = h(
        'span',
        { class: 'pm-oo-orbit__state', aria: { hidden: true } },
        stateIcon,
        stateText,
      );
      const el = h(
        'button',
        {
          class: 'pm-oo-orbit',
          attrs: { type: 'button' },
          aria: { pressed: false },
          data: { orbit },
        },
        h(
          'span',
          { class: 'pm-oo-orbit__head', aria: { hidden: true } },
          h('span', { class: 'pm-oo-orbit__letter' }, orbit),
          h(
            'span',
            { class: 'pm-oo-orbit__km' },
            fill(TEXT['orbit.km'], { km: CONFIG.orbits.altitudeKm[orbit] }),
          ),
        ),
        h('span', { class: 'pm-oo-orbit__job', aria: { hidden: true } }, JOB_NAMES[orbit]),
        spark,
        stateRow,
      );
      orbitRow.appendChild(el);
      this.orbits[orbit] = { el, bars, state: stateRow, stateText, stateIcon };
      this.unbinders.push(bindTap(el, input, ORBIT_ACTION[orbit]));
    }

    // --- verdict cards -----------------------------------------------------------
    const promptId = uniqueId('pm-oo-prompt');
    const storyList = h('div', { class: 'pm-oo-stories' });
    for (const story of STORIES) {
      const icons = h('span', { class: 'pm-oo-story__icons', aria: { hidden: true } });
      const count = h('span', { class: 'pm-oo-story__count' });
      const el = h(
        'button',
        {
          class: 'pm-oo-story',
          attrs: { type: 'button' },
          aria: { pressed: false },
          data: { story },
        },
        h('span', { class: 'pm-oo-story__title' }, STORY_TITLES[story]),
        // The title says it; the longer line is for screen readers (the topic explains more).
        h('span', { class: 'pm-sr-only' }, STORY_LINES[story]),
        h('span', { class: 'pm-oo-story__support' }, icons, count),
      );
      storyList.appendChild(el);
      this.stories[story] = { el, icons, count };
      this.unbinders.push(bindTap(el, input, STORY_ACTION[story]));
    }
    this.verdictBox = h(
      'div',
      {
        class: 'pm-oo-verdict',
        role: 'group',
        aria: { labelledby: promptId },
        attrs: { hidden: true },
      },
      h(
        'p',
        { class: 'pm-oo-verdict__head' },
        h('span', { class: 'pm-oo-verdict__prompt', id: promptId }, TEXT['verdict.prompt']),
      ),
      storyList,
    );

    // --- status and Fly (the countdown runs along the bottom of the button) -----------
    const statusId = uniqueId('pm-oo-status');
    this.statusMain = h('span', { class: 'pm-oo-status__main' });
    this.statusIcon = h('span', { class: 'pm-oo-status__icon', aria: { hidden: true } });
    this.statusNoteText = h('span', null);
    this.statusNote = h(
      'span',
      { class: 'pm-oo-status__note', attrs: { hidden: true } },
      this.statusIcon,
      this.statusNoteText,
    );
    this.status = h(
      'p',
      { class: 'pm-oo-status', id: statusId, aria: { live: 'polite' } },
      this.statusMain,
      this.statusNote,
    );
    this.flyLabel = h('span', { class: 'pm-button__label' });
    this.timerText = h('span', { class: 'pm-oo-fly__time', attrs: { hidden: true } });
    this.countdownFill = h('span', { class: 'pm-oo-fly__left' });
    this.fly = h(
      'button',
      {
        class: 'pm-button pm-button--primary pm-button--md pm-button--block pm-oo-fly',
        attrs: { type: 'button' },
        aria: { describedby: statusId },
      },
      this.flyLabel,
      this.timerText,
      h('span', { class: 'pm-oo-fly__bar', aria: { hidden: true } }, this.countdownFill),
    );
    this.unbinders.push(bindTap(this.fly, input, FLY_ACTION));

    this.planBox = h('div', { class: 'pm-oo-plan' }, timeline, goalGrid, orbitRow);
    this.el = h(
      'section',
      { class: 'pm-oo-deck', aria: { label: TEXT['deck.label'] } },
      this.planBox,
      this.verdictBox,
      this.status,
      this.fly,
    );
  }

  /** Switches between planning the blocks and giving the verdict. */
  setMode(mode: 'plan' | 'verdict'): void {
    if (mode === this.mode) return;
    const focusWasInside = this.el.contains(document.activeElement);
    this.mode = mode;
    this.planBox.hidden = mode !== 'plan';
    this.verdictBox.hidden = mode !== 'verdict';
    if (mode === 'verdict' && focusWasInside) this.stories.core.el.focus();
  }

  /** The sunlight forecast: one bar per block, the orbit flown under played blocks. */
  setTimeline(state: Readonly<State>, selected: Orbit | null): void {
    for (let block = 0; block < this.cells.length; block++) {
      const cell = this.cells[block] as Cell;
      const info = state.blocks[block];
      if (info === undefined) continue;
      const sunlight = info.started ? info.sunlight : info.sunlightForecast;
      const deciding = block === state.block && state.phase === 'decision';
      const playing = block === state.block && state.phase === 'busy';
      const stateName = info.done ? 'done' : deciding || playing ? 'now' : 'next';
      setAttr(cell.el, 'data-state', stateName);
      setAttr(cell.el, 'data-dark', isDark(sunlight) ? '' : null);
      setAttr(cell.el, 'data-conj', info.conjunction ? '' : null);
      cell.sun.style.height = `${Math.max(6, percent(sunlight))}%`;
      let mark = '';
      if (info.started) mark = info.orbit;
      else if (deciding && selected !== null) mark = selected;
      setText(cell.mark, mark);
      setText(cell.label, timelineCellLabel(state, block));
    }
  }

  /** Goal bars: the values (call every step while a block plays; cheap when nothing changed). */
  setGoalValues(goals: Readonly<Goals>): void {
    for (const goal of GOALS) {
      const row = this.goals[goal];
      const value = goals[goal];
      const step = Math.round(clamp01(value / CONFIG.goals.max) * FILL_STEPS);
      if (step !== row.lastFill) {
        row.lastFill = step;
        row.fill.style.transform = SCALE_X[step] ?? '';
      }
      const whole = Math.max(0, Math.min(100, Math.floor(value + 1e-6)));
      if (whole !== row.lastValue) {
        row.lastValue = whole;
        setText(row.value, PERCENT_TEXT[whole] ?? '');
        setAttr(row.el, 'data-met', whole >= CONFIG.goals.required ? '' : null);
      }
    }
  }

  /** The lighter "would add" segments on the goal bars, or none (null). */
  setPreview(goals: Readonly<Goals>, gains: Readonly<Goals> | null): void {
    for (const goal of GOALS) {
      const row = this.goals[goal];
      const gain = gains === null ? 0 : gains[goal];
      if (gain <= 0) {
        row.ghost.style.transform = SCALE_X[0] ?? '';
        setText(row.gain, '');
        setAttr(row.el, 'data-gain', null);
        continue;
      }
      const start = clamp01(goals[goal] / CONFIG.goals.max);
      const width = clamp01(gain / CONFIG.goals.max);
      row.ghost.style.transform = `translateX(${(start * 100).toFixed(2)}%) scaleX(${width.toFixed(4)})`;
      setText(row.gain, fill(TEXT['goal.gain'], { gain }));
      setAttr(row.el, 'data-gain', '');
    }
  }

  /** The orbit buttons: selection, locks, where the spacecraft is, and the preview bars. */
  setOrbits(
    state: Readonly<State>,
    previews: Readonly<Record<Orbit, BlockPreview>>,
    selected: Orbit | null,
    planningBlock: number,
  ): void {
    const group = this.orbits.A.el.parentElement;
    if (group !== null) {
      setAttr(group, 'aria-label', fill(TEXT['orbit.group'], { block: planningBlock + 1 }));
    }
    for (const orbit of ORBITS) {
      const button = this.orbits[orbit];
      const preview = previews[orbit];
      const open = availability(state, orbit);
      setAttr(button.el, 'aria-pressed', selected === orbit ? 'true' : 'false');
      setAttr(button.el, 'data-here', orbit === state.orbit ? '' : null);
      setAttr(button.el, 'data-closed', open === 'ok' ? null : open);
      setAttr(button.el, 'aria-label', orbitAria(state, orbit, preview));
      if (open !== 'ok') {
        setText(button.stateText, open === 'locked' ? TEXT['orbit.locked'] : TEXT['orbit.noXenon']);
        const name = open === 'locked' ? 'lock' : 'fuel';
        if (button.stateIcon.getAttribute('data-icon') !== name) {
          button.stateIcon.replaceChildren(icon(name, 14));
          button.stateIcon.setAttribute('data-icon', name);
        }
      }
      for (const goal of GOALS) {
        const gain = open === 'ok' ? preview.gains[goal] : 0;
        // Square root: small gains stay visible, big ones still clearly bigger.
        const height = gain <= 0 ? 0 : Math.min(1, Math.sqrt(gain / SPARK_FULL));
        button.bars[goal].style.transform = `scaleY(${height.toFixed(3)})`;
      }
    }
  }

  /** The status read-out above the Fly button, and its note with an icon (or none). */
  setStatus(parts: Readonly<StatusParts>): void {
    setText(this.statusMain, parts.main);
    this.statusNote.hidden = parts.note === null;
    if (parts.note === null || parts.kind === null) return;
    setText(this.statusNoteText, parts.note);
    if (this.statusNote.getAttribute('data-kind') !== parts.kind) {
      this.statusNote.setAttribute('data-kind', parts.kind);
      this.statusIcon.replaceChildren(
        parts.kind === 'xenon'
          ? icon('fuel', 14)
          : glyph(parts.kind === 'dark' ? 'moon' : 'signal-zero', 14),
      );
    }
  }

  /** The Fly button's label and whether it may be pressed (disabled stays focusable). */
  setFly(label: string, enabled: boolean): void {
    setText(this.flyLabel, label);
    setAttr(this.fly, 'aria-disabled', enabled ? null : 'true');
  }

  /**
   * The countdown of the decision, along the bottom of the Fly button: the part of
   * the time that is left and, when it is short, the seconds. A negative fraction
   * hides both.
   */
  setCountdown(fraction: number, seconds: number | null): void {
    const step = fraction < 0 ? -1 : Math.round(clamp01(fraction) * FILL_STEPS);
    if (step !== this.lastCountdown) {
      this.lastCountdown = step;
      setAttr(this.fly, 'data-timed', step < 0 ? null : '');
      if (step >= 0) this.countdownFill.style.transform = SCALE_X[step] ?? '';
    }
    const whole = seconds === null ? -1 : Math.max(0, Math.ceil(seconds));
    if (whole !== this.lastSeconds) {
      this.lastSeconds = whole;
      this.timerText.hidden = whole < 0;
      if (whole >= 0) setText(this.timerText, fill(TEXT['timer.seconds'], { seconds: whole }));
    }
  }

  /** The story cards: which clues point to each, and which one is picked. */
  setVerdict(state: Readonly<State>, picked: Story | null): void {
    const support = storySupport(state.clues);
    for (const story of STORIES) {
      const card = this.stories[story];
      setAttr(card.el, 'aria-pressed', picked === story ? 'true' : 'false');
      const goals = support[story];
      setText(card.count, pointsLabel(goals.length));
      if (card.icons.getAttribute('data-goals') !== goals.join(' ')) {
        card.icons.replaceChildren(...goals.map((goal) => glyph(GOAL_GLYPHS[goal], 16)));
        card.icons.setAttribute('data-goals', goals.join(' '));
      }
    }
  }

  /** The story card element (for focus). */
  storyButton(story: Story): HTMLButtonElement {
    return this.stories[story].el;
  }

  /** True when an element of the planner has the keyboard focus. */
  hasFocus(): boolean {
    return this.el.contains(document.activeElement);
  }

  destroy(): void {
    for (const unbind of this.unbinders) unbind();
    this.unbinders.length = 0;
    this.el.remove();
  }
}
