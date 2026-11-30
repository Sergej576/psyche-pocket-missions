// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameState } from '@/logic/api';
import { mountShell, type Shell } from '@/ui/app';
import { pressKey } from '@/ui/kit/testing';
import {
  createMockServices,
  type MockServices,
} from '../../../tests/e2e/fixtures/ui-gallery/mock-services';
import { type Briefing, briefingCards, createBriefing, partAt } from './briefing';

describe('the cards of a briefing', () => {
  it('are the mission, one card per step and the hardware, in that order', () => {
    const mocks = createMockServices();
    const game = mocks.content.games['cruise-control'];
    const cards = briefingCards(game);
    expect(cards.map((card) => card.kind)).toEqual([
      'mission',
      ...game.briefing.steps.map(() => 'step'),
      'hardware',
    ]);
    expect(cards[1]).toMatchObject({ kind: 'step', number: 1, step: game.briefing.steps[0] });
  });

  it("light the mission's parts one after another, and none when there are none", () => {
    const parts = ['laser', 'antenna', 'bus'] as const;
    expect(partAt(parts, 0)).toBe('laser');
    expect(partAt(parts, 2.5)).toBe('antenna');
    expect(partAt(parts, 5)).toBe('bus');
    expect(partAt(parts, 7.3)).toBe('laser');
    expect(partAt([], 3)).toBeNull();
  });
});

describe('the briefing', () => {
  let mocks: MockServices;
  let shell: Shell;
  let briefing: Briefing;

  /** A control of the briefing; "more" is the one on the card on screen. */
  const action = (name: string): HTMLButtonElement | null =>
    briefing.el.querySelector(
      name === 'more'
        ? '.pm-brief__card.is-current [data-action="more"]'
        : `[data-action="${name}"]`,
    );
  const current = (): HTMLElement =>
    briefing.el.querySelector('.pm-brief__card.is-current') as HTMLElement;
  const heading = (): string | null =>
    current().querySelector('.pm-brief__heading')?.textContent ?? null;
  const shown = (control: HTMLElement | null): boolean =>
    control !== null && !control.hidden && !control.classList.contains('is-hidden');
  const total = (): number => briefing.el.querySelectorAll('.pm-brief__card').length;
  const sheet = (): HTMLElement | null => document.querySelector('.pm-brief-more');

  beforeEach(() => {
    mocks = createMockServices({ settings: { reducedMotion: 'on' } });
    shell = mountShell(document.body, mocks);
    mocks.mock.setState({ state: GameState.INSTRUCTIONS, gameId: 'cruise-control' });
    briefing = createBriefing(shell.ui);
    shell.layers.game.appendChild(briefing.el);
    briefing.setVisible(true);
  });

  afterEach(() => {
    briefing.destroy();
    shell.destroy();
  });

  describe('before a mission', () => {
    beforeEach(() => {
      briefing.open('cruise-control', 'first');
    });

    it('starts on the mission card: phase, title and goal, named for screen readers', () => {
      const game = mocks.content.games['cruise-control'];
      expect(briefing.card).toBe(0);
      expect(heading()).toBe('Cruise Control');
      expect(current().textContent).toContain(game.phase);
      expect(current().querySelector('.pm-brief__line')?.textContent).toBe(
        `Your goal: ${game.briefing.goal}`,
      );
      expect(current().getAttribute('aria-roledescription')).toBe('card');
      expect(current().getAttribute('aria-label')).toBe(`1 of ${total()}`);
      expect(current().querySelector('.pm-brief__counter')?.textContent).toBe(`1 / ${total()}`);
      const deck = briefing.el.querySelector('.pm-brief__deck') as HTMLElement;
      const name = (deck.getAttribute('aria-labelledby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent)
        .join(', ');
      expect(name).toBe('Mission briefing, Cruise Control');
      expect(shown(action('previous'))).toBe(false);
      expect(shown(action('next'))).toBe(true);
      expect(shown(action('start'))).toBe(false);
    });

    it('hides every card but the one on screen from screen readers', () => {
      const cards = Array.from(briefing.el.querySelectorAll<HTMLElement>('.pm-brief__card'));
      expect(cards.filter((card) => card.getAttribute('aria-hidden') !== 'true')).toEqual([
        current(),
      ]);
    });

    it('goes through the steps with Next and back, and says which card came up', () => {
      const steps = mocks.content.games['cruise-control'].briefing.steps;
      action('next')?.click();
      expect(briefing.card).toBe(1);
      expect(heading()).toBe(steps[0]?.title);
      expect(current().querySelector('.pm-brief__line')?.textContent).toBe(steps[0]?.text);
      expect(current().querySelector('canvas.pm-brief__art')).not.toBeNull();
      const live = briefing.el.querySelector('[aria-live="polite"]');
      expect(live?.textContent).toBe(`2 of ${total()}: ${steps[0]?.title}. ${steps[0]?.text}`);
      expect(shown(action('previous'))).toBe(true);
      action('previous')?.click();
      expect(briefing.card).toBe(0);
    });

    it('goes on with a tap on the card, a swipe or the arrow keys', () => {
      current().querySelector<HTMLElement>('.pm-brief__line')?.click();
      expect(briefing.card).toBe(1);
      const stage = briefing.el.querySelector('.pm-brief__stage') as HTMLElement;
      const pointer = (type: string, x: number): void => {
        stage.dispatchEvent(
          new PointerEvent(type, { clientX: x, clientY: 300, pointerId: 1, isPrimary: true }),
        );
      };
      pointer('pointerdown', 300);
      pointer('pointerup', 200);
      expect(briefing.card).toBe(2);
      pointer('pointerdown', 100);
      pointer('pointerup', 220);
      expect(briefing.card).toBe(1);
      briefing.focus();
      pressKey(document.activeElement as HTMLElement, 'ArrowRight');
      expect(briefing.card).toBe(2);
      // The focus was on the old card's heading: it moves to the new one.
      expect(document.activeElement?.textContent).toBe(heading());
      pressKey(document.activeElement as HTMLElement, 'ArrowLeft');
      expect(briefing.card).toBe(1);
    });

    it('ends on the hardware card with "Start mission", and starts the mission from it', () => {
      for (let i = 0; i < total(); i++) action('next')?.click();
      expect(briefing.card).toBe(total() - 1);
      expect(heading()).toBe('Meet the hardware');
      expect(shown(action('next'))).toBe(false);
      expect(shown(action('start'))).toBe(true);
      action('start')?.click();
      expect(mocks.save.record('cruise-control').briefingSeen).toBe(true);
      expect(mocks.state.snapshot.state).toBe(GameState.PLAYING);
    });

    it('moves the focus from Next to "Start mission" when the last card comes up', () => {
      const next = action('next') as HTMLButtonElement;
      next.focus();
      for (let i = 0; i < total(); i++) next.click();
      expect(document.activeElement).toBe(action('start'));
    });

    it('starts the mission at once with "Skip" at the top right', () => {
      const skip = action('skip') as HTMLButtonElement;
      expect(skip.textContent).toBe('Skip the briefing and start');
      skip.click();
      expect(mocks.state.snapshot.state).toBe(GameState.PLAYING);
    });

    it('goes back to the missions with the back arrow', () => {
      action('back')?.click();
      expect(mocks.state.snapshot.state).toBe(GameState.MAIN_MENU);
    });

    it('tells the story and how the game differs from the real mission behind "More"', () => {
      // The mock content is shared by all tests: the note is added for this test only.
      const briefingText = mocks.content.games['cruise-control'].briefing as {
        realityCheck?: string;
      };
      briefingText.realityCheck = 'The trip is much shorter here.';
      try {
        briefing.open('cruise-control', 'first');
        const more = action('more') as HTMLButtonElement;
        expect(more.textContent).toBe('More about Cruise Control');
        more.click();
        const text = sheet()?.textContent ?? '';
        expect(text).toContain(mocks.content.games['cruise-control'].briefing.story);
        expect(text).toContain('How this game differs from the real mission');
        expect(text).toContain('The trip is much shorter here.');
      } finally {
        delete briefingText.realityCheck;
      }
    });

    it('explains a step in full, with the controls, behind its "More"', () => {
      const game = mocks.content.games['cruise-control'];
      action('next')?.click();
      action('more')?.click();
      expect(sheet()?.querySelector('.pm-dialog__title')?.textContent).toBe(
        game.briefing.steps[0]?.title,
      );
      expect(sheet()?.textContent).toContain(game.briefing.steps[0]?.details);
      expect(sheet()?.textContent).toContain(game.briefing.controls);
    });

    it("names each of the mission's parts and what it is for behind the hardware card's More (SFR-07)", () => {
      const game = mocks.content.games['cruise-control'];
      for (let i = 0; i < total(); i++) action('next')?.click();
      expect(current().querySelector('.pm-brief__line')?.textContent).toBe(
        `These ${game.components.length} parts matter in this mission.`,
      );
      const drawing = current().querySelector('canvas.pm-brief__diagram');
      expect(drawing?.getAttribute('role')).toBe('img');
      expect(drawing?.getAttribute('aria-label')).toContain(
        mocks.content.components[game.components[0] as 'bus'].name,
      );
      action('more')?.click();
      const parts = Array.from(sheet()?.querySelectorAll('.pm-brief-more__part') ?? []);
      expect(parts).toHaveLength(game.components.length);
      game.components.forEach((id, index) => {
        expect(parts[index]?.textContent).toContain(mocks.content.components[id].name);
        expect(parts[index]?.textContent).toContain(mocks.content.components[id].purpose);
      });
    });
  });

  describe('while the game is still loading', () => {
    beforeEach(() => {
      mocks.mock.setSessionStatus('loading');
      briefing.open('cruise-control', 'returning');
    });

    it('keeps "Start mission" disabled, with a busy label, until the game is ready', () => {
      for (let i = 0; i < total(); i++) action('next')?.click();
      const start = action('start') as HTMLButtonElement;
      expect(start.getAttribute('aria-disabled')).toBe('true');
      expect(start.classList.contains('is-busy')).toBe(true);
      expect(start.textContent).toBe('Getting ready…');
      start.click();
      expect(mocks.state.snapshot.state).toBe(GameState.INSTRUCTIONS);

      mocks.mock.setSessionStatus('ready');
      expect(start.getAttribute('aria-disabled')).toBeNull();
      expect(start.textContent).toBe('Start mission');
    });

    it('goes to the last card with Skip, where "Start mission" waits for the game', () => {
      action('skip')?.click();
      expect(mocks.state.snapshot.state).toBe(GameState.INSTRUCTIONS);
      expect(briefing.card).toBe(total() - 1);
      expect(document.activeElement).toBe(action('start'));
    });
  });

  it('shows a returning player the same cards, and does not mark the briefing as seen again', () => {
    mocks.mock.setRecord('cruise-control', { briefingSeen: true });
    briefing.open('cruise-control', 'returning');
    expect(heading()).toBe('Cruise Control');
    const markBriefingSeen = vi.spyOn(mocks.save, 'markBriefingSeen');
    action('skip')?.click();
    expect(markBriefingSeen).not.toHaveBeenCalled();
    expect(mocks.state.snapshot.state).toBe(GameState.PLAYING);
  });

  it('in review mode shows the same cards, "Done" instead of Skip, and no "Start mission"', () => {
    mocks.mock.setState({
      state: GameState.INSTRUCTIONS,
      instructionsMode: 'review',
    });
    briefing.open('cruise-control', 'review');
    const done = briefing.el.querySelector('.pm-brief__skip') as HTMLButtonElement;
    expect(done.textContent).toBe('Done');
    expect(done.dataset.action).toBe('return');
    expect(action('back')?.getAttribute('aria-label')).toBe('Back to the pause menu');
    for (let i = 0; i < total(); i++) action('next')?.click();
    expect(shown(action('start'))).toBe(false);
    expect(shown(briefing.el.querySelector('.pm-brief__return'))).toBe(true);
    done.click();
    expect(mocks.state.snapshot.state).toBe(GameState.PAUSED);
  });

  it('builds every card afresh when it opens again, and starts on the first', () => {
    briefing.open('cruise-control', 'first');
    action('next')?.click();
    briefing.open('laser-link', 'first');
    expect(briefing.card).toBe(0);
    expect(heading()).toBe(mocks.content.games['laser-link'].title);
    expect(total()).toBe(mocks.content.games['laser-link'].briefing.steps.length + 2);
    briefing.close();
    expect(briefing.el.hidden).toBe(true);
    expect(briefing.el.querySelectorAll('.pm-brief__card')).toHaveLength(0);
  });
});
