/**
 * ORBIT OPS - real text over the scene (the game's part of the overlay layer).
 *
 *  - two chips at the bottom of the scene: the months of the block and how much
 *    of the surface is lit (with a sun or a moon icon, so the dark season is
 *    never told by colour alone), put away for the verdict;
 *  - the clue card that slides in when a goal reaches 80%: the finding and the
 *    story it points to; a tap ("Why?") opens the line that explains it;
 *  - during the verdict: the findings, one row per goal, each opening its
 *    explanation with a tap;
 *  - after the verdict: the answer of this game, with the reminder that the real
 *    answer will come from the spacecraft;
 *  - a visually hidden live region for block results (screen readers).
 *
 * The root is placed over the safe rectangle of the canvas, so nothing here can
 * slide under the HUD or the planner. The layer itself ignores the pointer; only
 * the clue card and the findings take taps.
 */

import type { Rect } from '@/engine/api';
import { h, setAttr, setText } from '@/ui/dom';
import { fill, icon } from '@/ui/kit';
import { type ClueId, clueStory, GOALS, type GoalId, type State, type Story } from '../logic/sim';
import { GOAL_GLYPHS, glyph } from './glyphs';
import { CLUE_TEXT, GOAL_NAMES, STORY_TITLES, TEXT } from './model';
import { isCompactScene } from './scene';

/** The game's elements in the overlay layer. */
export class SceneOverlay {
  readonly el: HTMLElement;
  private readonly dateChip: HTMLElement;
  private readonly sunChip: HTMLElement;
  private readonly sunText: HTMLElement;
  private readonly sunIcon: HTMLElement;
  private readonly banner: HTMLElement;
  private readonly bannerKicker: HTMLElement;
  private readonly bannerIcon: HTMLElement;
  private readonly bannerTitle: HTMLElement;
  private readonly bannerText: HTMLElement;
  private readonly bannerStory: HTMLElement;
  private readonly bannerBody: HTMLButtonElement;
  private readonly clueList: HTMLElement;
  private readonly clueItems: HTMLElement;
  private readonly truth: HTMLElement;
  private readonly truthAnswer: HTMLElement;
  private readonly truthVerdict: HTMLElement;
  private readonly live: HTMLElement;
  private lastDark: boolean | null = null;

  constructor() {
    this.dateChip = h('span', { class: 'pm-oo-chip' });
    this.sunIcon = h('span', { class: 'pm-oo-chip__icon' });
    this.sunText = h('span', null);
    this.sunChip = h('span', { class: 'pm-oo-chip pm-oo-chip--sun' }, this.sunIcon, this.sunText);

    this.bannerKicker = h('span', { class: 'pm-oo-banner__kicker' });
    this.bannerIcon = h('span', { class: 'pm-oo-banner__icon', aria: { hidden: true } });
    this.bannerTitle = h('span', { class: 'pm-oo-banner__title' });
    this.bannerText = h('span', { class: 'pm-oo-banner__text' });
    this.bannerStory = h('span', null);
    const close = h(
      'button',
      {
        class: 'pm-oo-banner__close',
        attrs: { type: 'button' },
        aria: { label: TEXT['clue.close'] },
        on: { click: () => this.hideClue() },
      },
      icon('x', 20),
    );
    // The finding and its story; a tap opens the line that explains it.
    this.bannerBody = h(
      'button',
      {
        class: 'pm-oo-banner__body',
        attrs: { type: 'button' },
        aria: { expanded: false },
        on: { click: () => toggle(this.bannerBody) },
      },
      this.bannerKicker,
      this.bannerTitle,
      h(
        'span',
        { class: 'pm-oo-banner__story' },
        this.bannerStory,
        h('span', { class: 'pm-oo-more', aria: { hidden: true } }, TEXT['clue.more']),
      ),
      this.bannerText,
    );
    this.banner = h(
      'div',
      { class: 'pm-oo-banner', role: 'status', attrs: { hidden: true } },
      this.bannerIcon,
      this.bannerBody,
      close,
    );

    this.clueItems = h('ul', { class: 'pm-oo-clues__list' });
    this.clueList = h(
      'section',
      {
        class: 'pm-oo-clues',
        attrs: { hidden: true },
        aria: { label: TEXT['verdict.cluesTitle'] },
      },
      h('h2', { class: 'pm-oo-clues__title' }, TEXT['verdict.cluesTitle']),
      this.clueItems,
      h('p', { class: 'pm-oo-clues__note' }, TEXT['verdict.note']),
    );

    this.truthAnswer = h('span', { class: 'pm-oo-truth__answer' });
    this.truthVerdict = h('span', { class: 'pm-oo-truth__verdict' });
    this.truth = h(
      'div',
      { class: 'pm-oo-truth', role: 'status', attrs: { hidden: true } },
      h('span', { class: 'pm-oo-truth__kicker' }, TEXT['truth.title']),
      this.truthAnswer,
      this.truthVerdict,
      h('span', { class: 'pm-oo-truth__real' }, TEXT['truth.real']),
    );

    this.live = h('p', { class: 'pm-sr-only', aria: { live: 'polite' } });

    this.el = h(
      'div',
      { class: 'pm-oo-overlay' },
      h('div', { class: 'pm-oo-chips', aria: { hidden: true } }, this.dateChip, this.sunChip),
      this.clueList,
      this.banner,
      this.truth,
      this.live,
    );
  }

  /** Puts the layer over the safe rectangle of the canvas. */
  place(safe: Readonly<Rect>): void {
    setAttr(this.el, 'data-compact', isCompactScene(safe.height) ? '' : null);
    const style = this.el.style;
    style.left = `${safe.x}px`;
    style.top = `${safe.y}px`;
    style.width = `${safe.width}px`;
    style.height = `${safe.height}px`;
  }

  /** The months of the block and how much of the surface is lit. */
  setChips(months: string, sunPercent: number, dark: boolean): void {
    setText(this.dateChip, months);
    setText(this.sunText, fill(dark ? TEXT['chip.dark'] : TEXT['chip.lit'], { sun: sunPercent }));
    if (dark !== this.lastDark) {
      this.lastDark = dark;
      this.sunIcon.replaceChildren(dark ? glyph('moon', 16) : icon('sun', 16));
      setAttr(this.sunChip, 'data-dark', dark ? '' : null);
    }
  }

  /** Shows the clue card for a finding. */
  showClue(goal: GoalId, clue: ClueId): void {
    const story = clueStory(clue);
    setText(this.bannerKicker, fill(TEXT['clue.found'], { goal: GOAL_NAMES[goal] }));
    this.bannerIcon.replaceChildren(glyph(GOAL_GLYPHS[goal], 22));
    setAttr(this.banner, 'data-goal', goal);
    setText(this.bannerTitle, CLUE_TEXT[clue].title);
    setText(this.bannerText, CLUE_TEXT[clue].text);
    setText(this.bannerStory, fill(TEXT['clue.pointsTo'], { story: STORY_TITLES[story] }));
    setAttr(this.bannerBody, 'aria-expanded', 'false');
    this.banner.hidden = false;
  }

  /** True while the player has the explanation of the clue card open (it then stays up). */
  get clueOpen(): boolean {
    return !this.banner.hidden && this.bannerBody.getAttribute('aria-expanded') === 'true';
  }

  hideClue(): void {
    this.banner.hidden = true;
  }

  get clueVisible(): boolean {
    return !this.banner.hidden;
  }

  /**
   * The list of findings for the verdict (one line per goal, also the ones without
   * a clue). From here on the date and sunlight chips are put away: they belong
   * to the blocks, which are over.
   */
  showClueList(state: Readonly<State>): void {
    setAttr(this.el, 'data-verdict', '');
    const items: HTMLElement[] = [];
    for (const goal of GOALS) {
      const clue = state.clues[goal];
      if (clue === null) {
        items.push(
          h(
            'li',
            { class: 'pm-oo-clue pm-oo-clue--missing', data: { goal } },
            h(
              'span',
              { class: 'pm-oo-clue__icon', aria: { hidden: true } },
              glyph(GOAL_GLYPHS[goal], 18),
            ),
            h(
              'span',
              { class: 'pm-oo-clue__body' },
              h(
                'span',
                { class: 'pm-oo-clue__text' },
                fill(TEXT['verdict.noClue'], { goal: GOAL_NAMES[goal] }),
              ),
            ),
          ),
        );
        continue;
      }
      const row: HTMLButtonElement = h(
        'button',
        {
          class: 'pm-oo-clue__row',
          attrs: { type: 'button' },
          aria: { expanded: false },
          on: { click: () => toggle(row) },
        },
        h(
          'span',
          { class: 'pm-oo-clue__icon', aria: { hidden: true } },
          glyph(GOAL_GLYPHS[goal], 18),
        ),
        h(
          'span',
          { class: 'pm-oo-clue__body' },
          h('span', { class: 'pm-oo-clue__title' }, CLUE_TEXT[clue].title),
          h(
            'span',
            { class: 'pm-oo-clue__story' },
            h('span', null, fill(TEXT['clue.pointsTo'], { story: STORY_TITLES[clueStory(clue)] })),
            h('span', { class: 'pm-oo-more', aria: { hidden: true } }, TEXT['clue.more']),
          ),
          h('span', { class: 'pm-oo-clue__text' }, CLUE_TEXT[clue].text),
        ),
      );
      items.push(h('li', { class: 'pm-oo-clue', data: { goal } }, row));
    }
    this.clueItems.replaceChildren(...items);
    this.clueList.hidden = false;
  }

  hideClueList(): void {
    this.clueList.hidden = true;
  }

  /** The answer of this game after the verdict. */
  showTruth(truth: Story, choice: Story | null, right: boolean): void {
    setText(this.truthAnswer, STORY_TITLES[truth]);
    let verdict = TEXT['truth.none'];
    if (choice !== null) {
      verdict = right
        ? TEXT['truth.right']
        : fill(TEXT['truth.wrong'], { story: STORY_TITLES[choice] });
    }
    setText(this.truthVerdict, verdict);
    setAttr(this.truth, 'data-right', right ? '' : null);
    this.hideClue();
    this.truth.hidden = false;
  }

  /** Tells screen readers about something that has no toast (block results). */
  announce(text: string): void {
    setText(this.live, text);
  }

  destroy(): void {
    this.el.remove();
  }
}

/** Opens or closes the explanation inside a finding (its aria-expanded drives the looks). */
function toggle(button: HTMLButtonElement): void {
  const open = button.getAttribute('aria-expanded') === 'true';
  button.setAttribute('aria-expanded', open ? 'false' : 'true');
}
