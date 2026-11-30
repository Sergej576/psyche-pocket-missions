/**
 * The outcome screen (the OUTCOME state): a game result on a sheet over the
 * dimmed last picture of the game. It reads at a glance, from the top:
 *
 *   hero      the medal (or its empty outline), big, with its name; then
 *             "Mission success" or "Mission failed" with an icon in the status
 *             colour, the title of the result and one short line of why
 *   score     the score as a big number that counts up (not with reduced motion),
 *             with "New best" or the old best (SFR-06)
 *   readouts  a row of small instrument read-outs, an icon and a number each: the
 *             mission time, the score for the next medal (or, after a failure, how
 *             far the mission got) and the number of log entries found
 *   tip       one line of advice (always after a failure, and below gold)
 *   more      behind a "More" button: the game's own numbers, what the player
 *             practised and the log entries, each of which opens the Psyche Info Panel
 *   footer    Missions and Play again, pinned to the bottom while the rest scrolls
 *
 * On a success a few soft glints rise from the medal (not with reduced motion).
 */

import type { GameContent, Medal, OutcomeText } from '@/content/model';
import { formatClock, formatNumber } from '@/engine/math';
import { Particles } from '@/engine/particles';
import { now } from '@/engine/platform';
import { createRng } from '@/engine/rng';
import type { SessionOutcome } from '@/logic/api';
import { clear, h, setAttr, setText } from '@/ui/dom';
import {
  button,
  chip,
  fadeScrollEdges,
  fill,
  type IconName,
  icon,
  medal,
  srOnly,
  uniqueId,
} from '@/ui/kit';
import { animateCanvas } from '@/ui/kit/canvas-animation';
import type { UiContext } from '@/ui/screen';
import { hasOwnEntry, openTopic, topicOf } from './info-panel';

/** How long the burst of sparks lasts, in ms. */
const BURST_MS = 2200;
/** The sparks are drawn at the screen's full rate while they fly. */
const BURST_FPS = 60;
/** Longest step the sparks take at once: a frame that comes late must not make them jump. */
const MAX_BURST_STEP = 1 / 20;
/** Size of the medal picture on the outcome screen, in CSS px. */
const MEDAL_SIZE = 88;
/** How long the score takes to count up to its value, in ms. */
export const COUNT_MS = 900;

/** The medal above another one, and the medal a player without one goes for first. */
const NEXT_MEDAL: Readonly<Record<'none' | Medal, Medal | null>> = {
  none: 'bronze',
  bronze: 'silver',
  silver: 'gold',
  gold: null,
};

/** A medal still to win and the score it takes. */
export interface MedalGoal {
  readonly medal: Medal;
  readonly score: number;
}

/** The next medal after `current` and the score it needs, or null after gold. */
export function nextMedalGoal(
  current: Medal | null,
  thresholds: Readonly<Record<Medal, number>>,
): MedalGoal | null {
  const next = NEXT_MEDAL[current ?? 'none'];
  return next === null ? null : { medal: next, score: thresholds[next] };
}

/**
 * The headline and text for an outcome: the game's text for the reason the game
 * gave, or its 'default' text for that result.
 */
export function outcomeTextFor(game: GameContent, outcome: SessionOutcome): OutcomeText {
  const texts = outcome.result === 'success' ? game.outcomes.success : game.outcomes.failure;
  const own = hasOwnEntry(texts, outcome.reasonId) ? texts[outcome.reasonId] : undefined;
  return own ?? texts.default ?? { title: '', text: '' };
}

/** True when the tip is shown: always after a failure, and after a success below gold. */
export function showsTip(outcome: SessionOutcome, text: OutcomeText): boolean {
  if (!text.tip) return false;
  return outcome.result === 'failure' || outcome.medal !== 'gold';
}

/** What the game screen needs from the outcome screen. */
export interface OutcomeScreen {
  readonly el: HTMLElement;
  readonly isOpen: boolean;
  /** Shows this outcome (built anew each time) and announces it. */
  open(outcome: SessionOutcome): void;
  close(): void;
  /** Moves the keyboard focus to the headline. */
  focus(): void;
  /** The game screen became visible (true) or was covered (false). */
  setVisible(visible: boolean): void;
  destroy(): void;
}

/** Builds the outcome screen. It starts closed. */
export function createOutcome(ui: UiContext): OutcomeScreen {
  const { services } = ui;
  const { content, state } = services;
  const strings = content.ui.session.outcome;
  const kitWords = content.ui.menu.kit;
  const reducedMotion = (): boolean => services.settings.game.reducedMotion;

  const page = h('div', { class: 'pm-outcome__page' });
  const body = h('div', { class: 'pm-scroll pm-outcome__body' }, page);
  const headingId = uniqueId('pm-outcome-title');
  const foot = h(
    'footer',
    { class: 'pm-outcome__foot' },
    button({
      label: strings.missions,
      icon: 'house',
      attrs: { 'data-action': 'missions' },
      onPress: () => state.dispatch({ type: 'EXIT_TO_MENU' }),
    }),
    button({
      label: strings.playAgain,
      icon: 'rotate-ccw',
      variant: 'primary',
      attrs: { 'data-action': 'play-again' },
      onPress: () => state.dispatch({ type: 'RESTART' }),
    }),
  );
  const sheet = h(
    'section',
    { class: 'pm-outcome__sheet', aria: { labelledby: headingId } },
    body,
    foot,
  );
  const el = h(
    'div',
    { class: 'pm-outcome', data: { layer: 'outcome' } },
    h('div', { class: 'pm-outcome__scrim' }),
    sheet,
  );
  el.hidden = true;
  const stopFading = fadeScrollEdges(body);
  sheet.addEventListener('animationend', (event) => {
    if (event.target === sheet) sheet.classList.remove('is-entering');
  });

  // --- The burst of sparks ------------------------------------------------------

  const burstCanvas = h('canvas', { class: 'pm-outcome__burst', aria: { hidden: true } });
  // Warm glints and a little white: the colours of the medal, nothing louder.
  const sparkColors = ['highlight', 'text1']
    .map((name) => content.theme.ui[name])
    .filter((color): color is string => color !== undefined);
  let sparks: Particles | null = null;
  /** True from startBurst() until the first frame has sent the sparks off. */
  let burstPending = false;
  /** Loop time of the previous frame, in seconds. */
  let lastBurstTime = 0;
  let burstTimer = 0;
  const burst = animateCanvas(
    burstCanvas,
    (g, width, height, time) => {
      if (sparks === null) return;
      if (burstPending) {
        burstPending = false;
        lastBurstTime = time;
        // A few small glints that drift up and fade in and out: a quiet "well done".
        sparks.emit({
          x: width / 2,
          y: height * 0.55,
          count: 18,
          speed: [30, 95],
          angle: -Math.PI / 2,
          spread: Math.PI * 1.2,
          life: [1, 1.9],
          size: [2.5, 0.8],
          colors: sparkColors,
          gravity: { x: 0, y: 30 },
          drag: 1.4,
          shape: 'dot',
          fade: 'inout',
        });
      }
      sparks.update(Math.min(MAX_BURST_STEP, Math.max(0, time - lastBurstTime)));
      lastBurstTime = time;
      sparks.draw(g);
    },
    { fps: BURST_FPS, reducedMotion: () => false },
  );

  const stopBurst = (): void => {
    window.clearTimeout(burstTimer);
    burstTimer = 0;
    burst.stop();
    sparks?.clear();
    sparks = null;
    burstPending = false;
    burstCanvas.hidden = true;
  };

  const startBurst = (seed: number): void => {
    stopBurst();
    if (reducedMotion()) return;
    burstCanvas.hidden = false;
    sparks = new Particles({ rng: createRng(seed).fork('outcome'), capacity: 64 });
    burstPending = true;
    burst.start();
    burstTimer = window.setTimeout(stopBurst, BURST_MS);
  };

  // --- The score counting up ---------------------------------------------------

  /** The number on screen while it counts; the final value is in the page for screen readers. */
  let countEl: HTMLElement | null = null;
  let countTarget = 0;
  let countStart = 0;
  let countFrame = 0;

  const finishCount = (): void => {
    if (countFrame !== 0) window.cancelAnimationFrame(countFrame);
    countFrame = 0;
    if (countEl !== null) setText(countEl, formatNumber(countTarget));
  };

  const countStep = (): void => {
    if (countEl === null) return;
    const t = Math.min(1, (now() - countStart) / COUNT_MS);
    // Fast at first, then settling softly on the value.
    const eased = 1 - (1 - t) * (1 - t) * (1 - t);
    setText(countEl, formatNumber(Math.round(countTarget * eased)));
    countFrame = t < 1 ? window.requestAnimationFrame(countStep) : 0;
  };

  const startCount = (): void => {
    finishCount();
    if (countEl === null || countTarget <= 0 || reducedMotion() || !visible) return;
    countStart = now();
    setText(countEl, formatNumber(0));
    countFrame = window.requestAnimationFrame(countStep);
  };

  // --- Building the page ------------------------------------------------------

  let isOpen = false;
  /** True while the game screen can be seen; the sparks only fly then. */
  let visible = false;
  let heading: HTMLElement | null = null;

  const section = (title: string, ...children: Node[]): HTMLElement => {
    const id = uniqueId('pm-outcome-section');
    return h(
      'section',
      { class: 'pm-outcome__section', aria: { labelledby: id } },
      h('h3', { class: 'pm-label', id }, title),
      children,
    );
  };

  /** One read-out of the row: an icon and a number, with a small label under them. */
  const readout = (glyph: IconName, value: string, label: string, name: string): HTMLElement =>
    h(
      'li',
      { class: 'pm-outcome__readout', data: { readout: name } },
      h('span', { class: 'pm-outcome__readout-value' }, icon(glyph, 16), value),
      srOnly(' '),
      h('span', { class: 'pm-outcome__readout-label' }, label),
    );

  const build = (outcome: SessionOutcome): void => {
    clear(page);
    const game = content.games[outcome.gameId];
    const success = outcome.result === 'success';
    const text = outcomeTextFor(game, outcome);
    const statusWord = success ? strings.success : strings.failure;
    const topics = outcome.topics.filter((id) => topicOf(content, id) !== null);

    // --- Hero: the medal first, then what happened.
    const picture = medal(outcome.medal, MEDAL_SIZE);
    picture.setAttribute('aria-hidden', 'true');
    let medalName: string;
    if (!success) medalName = strings.failedMedal;
    else if (outcome.medal === null) medalName = strings.noMedal;
    else medalName = kitWords.medals[outcome.medal];

    heading = h(
      'h2',
      { class: 'pm-outcome__heading', id: headingId, attrs: { tabindex: -1 } },
      h(
        'span',
        { class: 'pm-outcome__status' },
        icon(success ? 'circle-check' : 'circle-x', 20),
        statusWord,
      ),
      srOnly('.'),
      h('span', { class: 'pm-outcome__title' }, text.title),
    );
    page.appendChild(
      h(
        'header',
        { class: 'pm-outcome__hero' },
        h(
          'div',
          { class: 'pm-outcome__medal' },
          h('div', { class: 'pm-outcome__medal-art' }, picture, success ? burstCanvas : null),
          h('p', { class: 'pm-outcome__medal-name' }, medalName),
        ),
        heading,
        text.text === '' ? null : h('p', { class: 'pm-outcome__text pm-selectable' }, text.text),
      ),
    );

    // --- Score: a big number that counts up.
    const scoreText = formatNumber(outcome.score);
    countTarget = Math.max(0, Math.round(outcome.score));
    countEl = h('span', { class: 'pm-outcome__count' }, scoreText);
    const extras: Node[] = [];
    if (outcome.newBest) extras.push(chip(strings.newBest, { tone: 'accent', icon: 'star' }));
    if (outcome.newBest && outcome.previousBest !== null) {
      extras.push(
        h(
          'span',
          { class: 'pm-outcome__previous' },
          fill(strings.previousBest, { score: formatNumber(outcome.previousBest) }),
        ),
      );
    }
    page.appendChild(
      h(
        'div',
        { class: 'pm-outcome__score' },
        h(
          'p',
          { class: 'pm-outcome__score-line' },
          h('span', { class: 'pm-outcome__score-label' }, icon('star', 16), game.scoreLabel),
          srOnly(' '),
          // The visible number may be counting; the sizer keeps its width, screen readers get the value.
          h(
            'span',
            { class: 'pm-outcome__number', aria: { hidden: true } },
            h('span', { class: 'pm-outcome__sizer' }, scoreText),
            countEl,
          ),
          srOnly(scoreText),
        ),
        extras.length > 0 ? h('p', { class: 'pm-outcome__best' }, extras) : null,
      ),
    );

    // --- Read-outs: time, the next medal (or how far a failed mission got), log entries.
    const readouts: HTMLElement[] = [
      readout('clock', formatClock(outcome.elapsedSeconds), strings.time, 'time'),
    ];
    const goal = success ? nextMedalGoal(outcome.medal, game.medals) : null;
    if (!success) {
      const done = `${Math.round(Math.min(1, Math.max(0, outcome.progress)) * 100)}%`;
      readouts.push(readout('target', done, strings.progress, 'progress'));
    } else if (goal !== null) {
      readouts.push(
        readout(
          'target',
          formatNumber(goal.score),
          fill(strings.nextMedal, { medal: strings.medals[goal.medal] }),
          'next-medal',
        ),
      );
    }
    if (topics.length > 0) {
      readouts.push(readout('book-open', String(topics.length), strings.entries, 'entries'));
    }
    page.appendChild(h('ul', { class: 'pm-outcome__readouts' }, readouts));

    if (showsTip(outcome, text)) {
      page.appendChild(
        h(
          'p',
          { class: 'pm-outcome__tip pm-selectable' },
          icon('sparkles', 16),
          srOnly(`${strings.tip}: `),
          h('span', { class: 'pm-outcome__tip-text' }, text.tip ?? ''),
        ),
      );
    }

    // --- More: the game's numbers, what was practised and the log entries.
    const more: HTMLElement[] = [];
    if (outcome.stats.length > 0) {
      more.push(
        section(
          strings.report,
          h(
            'dl',
            { class: 'pm-outcome__stats' },
            outcome.stats.map((line) =>
              h(
                'div',
                { class: 'pm-outcome__stat' },
                h('dt', null, line.label),
                h('dd', { class: 'pm-outcome__stat-value' }, line.value),
              ),
            ),
          ),
        ),
      );
    }
    if (game.learningObjectives.length > 0) {
      more.push(
        section(
          strings.practised,
          h(
            'ul',
            { class: 'pm-outcome__checks' },
            game.learningObjectives.map((objective) =>
              h(
                'li',
                { class: 'pm-outcome__check' },
                icon('check', 18),
                h('span', null, objective),
              ),
            ),
          ),
        ),
      );
    }
    if (topics.length > 0) {
      more.push(
        section(
          strings.entries,
          h(
            'ul',
            { class: 'pm-outcome__notes' },
            topics.map((id) =>
              h(
                'li',
                null,
                button({
                  label: topicOf(content, id)?.title ?? '',
                  icon: 'book-open',
                  block: true,
                  className: 'pm-outcome__note',
                  attrs: { 'data-topic': id },
                  onPress: () => {
                    openTopic(ui, id);
                  },
                }),
              ),
            ),
          ),
        ),
      );
    }
    if (more.length > 0) {
      const region = h('div', { class: 'pm-outcome__more', id: uniqueId('pm-outcome-more') }, more);
      region.hidden = true;
      const toggle = button({
        label: strings.more,
        size: 'sm',
        variant: 'ghost',
        className: 'pm-outcome__more-toggle',
        attrs: { 'data-action': 'report', 'aria-expanded': 'false', 'aria-controls': region.id },
        onPress: () => {
          region.hidden = !region.hidden;
          toggle.setAttribute('aria-expanded', String(!region.hidden));
        },
      });
      const chevron = icon('chevron-right', 16);
      chevron.classList.add('pm-chevron');
      toggle.appendChild(chevron);
      page.append(toggle, region);
    }
    setAttr(el, 'data-result', outcome.result);
  };

  const close = (): void => {
    stopBurst();
    finishCount();
    if (!isOpen) return;
    isOpen = false;
    el.hidden = true;
  };

  return {
    el,
    get isOpen(): boolean {
      return isOpen;
    },
    open(outcome: SessionOutcome): void {
      build(outcome);
      isOpen = true;
      el.hidden = false;
      body.scrollTop = 0;
      sheet.classList.remove('is-entering');
      if (!reducedMotion()) {
        void sheet.offsetWidth;
        sheet.classList.add('is-entering');
      }
      const game = content.games[outcome.gameId];
      const result = outcome.result === 'success' ? strings.success : strings.failure;
      ui.announce(fill(strings.announce, { result, title: outcomeTextFor(game, outcome).title }));
      if (outcome.result === 'success' && visible) startBurst(outcome.seed);
      startCount();
    },
    close,
    focus(): void {
      heading?.focus({ preventScroll: true });
    },
    setVisible(next: boolean): void {
      visible = next;
      if (!next) {
        stopBurst();
        finishCount();
      }
    },
    destroy(): void {
      stopBurst();
      finishCount();
      burst.destroy();
      stopFading();
    },
  };
}
